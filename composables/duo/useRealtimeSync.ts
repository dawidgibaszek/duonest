import { ref, watch } from 'vue'
import { needsPairingOnboarding } from '~/composables/useDuoPersonalization'
import { getFirebaseBridge } from '../useFirebaseBridge'
import {
  currentUser,
  partnerUser,
  partnership,
  authUser,
  realtimeStatus,
  isPartnerOnline,
  partnerLastSeenAt,
  minigameLobbyInvites,
  shoppingItems,
  shoppingCategoryState,
  tasksList,
  eventsList,
  nudgesList,
  wishlistItems,
  moviesList,
  milestonesList,
  mealsList,
  savingsGoals,
  savingsContributions,
  ownDoodle,
  partnerDoodle,
  ownDoodleLoaded,
  partnerDoodleLoaded,
  isAuthLoading,
  isLoggingOut,
  activeToastItem,
  activeToastMessage
} from './state'
import {
  saveToStorage,
  deduplicateMoviesList,
  inferToastMetadata,
  createInitialProfile
} from './utils'
import type { DuoDailyDoodle, DuoDoodle, DuoDoodleStroke, SavingsContribution, SavingsGoal, WishlistItem, ToastType } from '~/types/duo'
import { normalizeEventRecord } from '~/functions/src/eventRecord'
import { isMinigameRoomId, MINIGAME_INVITE_MAX_AGE_MS, MINIGAME_LABELS, minigameInviteCollection, type MinigameName } from '~/functions/src/minigameInvite'
import { combineWishlist, readWishlist, wishlistFilters } from './useWishlist'
import { getPartnerNoun, conjugateVerbPast3rd, resolveGrammaticalGender } from './useGrammar'
import { doodleDayKey } from '~/utils/duoDoodle'
import { readPartnerPresence } from '~/utils/duoPresence'
import { shoppingCategoryCollection, shoppingCategoryOrderId, type ShoppingCategoryRecord } from '~/utils/shoppingList'

let activePartnershipChannel: any = null
let activePartnershipId: string | null = null
let activePartnershipUid: string | null = null
let nativeRealtimeSuspended = false
const nativeAppForeground = ref(true)
let partnershipDisposers: Array<() => void> = []
let activeSecurityChannel: any = null
let activeSecurityUserId: string | null = null
let activeSecurityPartnershipId: string | null = null
let activeInitSyncPromise: Promise<void> | null = null
let heartbeatTimer: any = null
let lastHeartbeatSentAt = 0
let minigameToastScope = ''
const shownMinigameInvites = new Map<MinigameName, string>()
export function stopPartnershipRealtime() {
  const channel = activePartnershipChannel
  activePartnershipChannel = null
  activePartnershipId = null
  activePartnershipUid = null
  for (const stop of partnershipDisposers.splice(0)) stop()
  minigameLobbyInvites.value = {}
  if (channel) getFirebaseBridge().removeChannel(channel)
  realtimeStatus.value = 'disconnected'
  isPartnerOnline.value = false
}

function normalizeStroke(raw: DuoDoodleStroke & { size?: number }): DuoDoodleStroke | null {
  const width = raw?.width ?? raw?.size
  if (!Array.isArray(raw?.points) || raw.points.length < 2 || raw.points.length > 100_000 || raw.points.length % 2 !== 0 ||
      !raw.points.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) ||
      typeof raw.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(raw.color) ||
      typeof width !== 'number' || !Number.isFinite(width) || width <= 0 || width > 100) return null
  const id = typeof raw.id === 'string' && /^[a-z0-9-]{1,64}$/i.test(raw.id) ? raw.id : undefined
  return { ...(id ? { id } : {}), points: raw.points, color: raw.color, width, isEraser: raw.isEraser === true }
}

const byNewest = (a: { created_at?: string }, b: { created_at?: string }) =>
  String(b.created_at || '').localeCompare(String(a.created_at || ''))

function normalizeDoodle<T extends DuoDoodle>(doc: T): T {
  return {
    ...doc,
    strokes: Array.isArray(doc.strokes)
      ? doc.strokes.map(stroke => normalizeStroke(stroke)).filter(stroke => stroke !== null)
      : []
  }
}

export function useRealtimeSync(options?: {
  loadPartnershipAndPartner?: (partnershipId: string, currentUserId: string) => Promise<boolean>
  restoreAccount?: () => void
}) {
  const getDb = () => getFirebaseBridge()

  const dismissToast = () => {
    activeToastItem.value = null
    activeToastMessage.value = null
  }

  const triggerToast = (
    msgOrPayload: string | { message: string; title?: string; type?: ToastType; duration?: number },
    toastOptions?: { title?: string; type?: ToastType; duration?: number }
  ) => {
    const rawMsg = typeof msgOrPayload === 'string' ? msgOrPayload : msgOrPayload.message
    if (!rawMsg) {
      dismissToast()
      return
    }

    const inferred = inferToastMetadata(rawMsg)
    const title = (typeof msgOrPayload === 'object' && msgOrPayload.title) || toastOptions?.title || inferred.title
    const type = (typeof msgOrPayload === 'object' && msgOrPayload.type) || toastOptions?.type || inferred.type
    const duration = (typeof msgOrPayload === 'object' && msgOrPayload.duration) || toastOptions?.duration || 2400

    activeToastMessage.value = rawMsg
    activeToastItem.value = {
      id: 'toast_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      message: rawMsg,
      title,
      type,
      duration
    }
  }

  const syncAllToStorage = () => {
    saveToStorage('duonest_shopping', shoppingItems.value)
    saveToStorage('duonest_tasks', tasksList.value)
    saveToStorage('duonest_events', eventsList.value)
    saveToStorage('duonest_nudges', nudgesList.value)
    saveToStorage('duonest_wishlist', wishlistItems.value)
    saveToStorage('duonest_movies', moviesList.value)
    saveToStorage('duonest_meals', mealsList.value)
    saveToStorage('duonest_milestones', milestonesList.value)
    saveToStorage('duonest_savings_goals', savingsGoals.value)
    saveToStorage('duonest_savings_contributions', savingsContributions.value)
    if (partnership.value) saveToStorage('duonest_partnership', partnership.value)
    if (partnerUser.value) saveToStorage('duonest_partner_user', partnerUser.value)
  }

  const broadcastToPartner = async (action: string, payload: any): Promise<void> => {
    if (typeof window !== 'undefined' && (currentUser.value?.partnership_id || partnerUser.value?.id)) {
      const actionsForPush = [
        'NUDGE_SEND',
        'MOOD_UPDATE',
        'SHOPPING_ADD',
        'SHOPPING_TOGGLE',
        'TASK_ADD',
        'TASK_TOGGLE',
        'EVENT_ADD',
        'EVENT_UPDATE',
        'EVENT_TOGGLE_COMPLETED',
        'WISHLIST_ADD',
        'WISHLIST_UPDATE',
        'WISHLIST_TOGGLE',
        'MOVIE_ADD',
        'MOVIE_UPDATE',
        'MOVIE_TOGGLE_WATCHED',
        'MILESTONE_CLAIM',
        'MEAL_ADD',
        'MEAL_UPDATE',
        'MEAL_TOGGLE',
        'SAVINGS_GOAL_ADD',
        'SAVINGS_CONTRIBUTION_ADD',
        'SAVINGS_GOAL_UPDATE'
      ]

      if (actionsForPush.includes(action)) void sendPartnerPush(action, payload)
    }
  }

  const sendPartnerPush = (action: string, payload: any) => {
    return getDb().callApi('/api/push/send', { action, payload }).catch((err) => {
      console.warn('[Push] Nie udało się wysłać powiadomienia:', err?.statusCode)
    })
  }

  const saveDoodle = async (strokes: DuoDoodleStroke[], day: Date, share: boolean): Promise<DuoDailyDoodle | null> => {
    const pid = partnership.value?.id
    const authorId = currentUser.value.id
    if (!pid || !authorId || !ownDoodleLoaded.value || needsPairingOnboarding.value) return null

    const dayKey = doodleDayKey(day)
    const id = `${pid}~${dayKey}~${authorId}`
    const previous = ownDoodle.value
    const now = new Date().toISOString()
    const doodle: DuoDailyDoodle = {
      id,
      partnership_id: pid,
      day_key: dayKey,
      strokes,
      author_id: authorId,
      author_name: (currentUser.value.name || '').slice(0, 60),
      created_at: previous?.id === id ? previous.created_at : now,
      updated_at: now,
      ...(share ? { shared_at: now } : {})
    }
    const { error } = await getDb().from('daily_doodles').upsert(doodle)
    if (error || partnership.value?.id !== pid || currentUser.value.id !== authorId) return null
    if (ownDoodle.value === previous && (!previous || previous.day_key <= dayKey)) {
      ownDoodle.value = doodle
    }
    return doodle
  }

  const readDoodleMonth = async (pid: string, month: Date) => {
    const start = new Date(month.getFullYear(), month.getMonth(), 1)
    const end = new Date(month.getFullYear(), month.getMonth() + 1, 1)
    const ownId = currentUser.value.id
    const nest = partnership.value
    const partnerId = nest?.partner1_id === ownId ? nest.partner2_id : nest?.partner1_id
    const byDay = new Map<string, { own?: DuoDailyDoodle; partner?: DuoDailyDoodle; legacy?: DuoDoodle }>()
    const readAuthor = async (authorId: string, role: 'own' | 'partner') => {
      const { data, error } = await getDb().from('daily_doodles', true)
        .eq('partnership_id', pid).eq('author_id', authorId)
        .gte('day_key', doodleDayKey(start)).lt('day_key', doodleDayKey(end)).order('day_key', { ascending: false }).executeFetch()
      if (error) throw error
      for (const row of data ?? []) {
        const entry = byDay.get(row.day_key) ?? {}
        entry[role] = normalizeDoodle<DuoDailyDoodle>(row)
        byDay.set(row.day_key, entry)
      }
    }
    const [legacy] = await Promise.all([
      getDb().from('partnership_doodles', true).eq('partnership_id', pid)
        .gte('updated_at', start.toISOString()).lt('updated_at', end.toISOString()).order('updated_at', { ascending: false }).executeFetch(),
      readAuthor(ownId, 'own'),
      partnerId ? readAuthor(partnerId, 'partner') : undefined
    ])
    if (legacy.error) throw legacy.error
    for (const row of legacy.data ?? []) {
      const key = doodleDayKey(new Date(row.updated_at))
      // Personal boards take precedence. For older boards the last save includes clears.
      if (!byDay.has(key)) byDay.set(key, { legacy: normalizeDoodle<DuoDoodle>(row) })
    }
    return byDay
  }

  const readOwnDoodleForDay = async (pid: string, day: Date) => {
    const { data, error } = await getDb().from('daily_doodles', true)
      .eq('partnership_id', pid).eq('day_key', doodleDayKey(day)).eq('author_id', currentUser.value.id)
      .maybeSingle()
    if (error) throw error
    return data ? normalizeDoodle<DuoDailyDoodle>(data) : null
  }

  const subscribeToPartnershipRealtime = (pid: string) => {
    if (typeof window === 'undefined' || !pid || nativeRealtimeSuspended || needsPairingOnboarding.value) return
    const bridge = getDb()
    const uid = bridge.auth.currentUser?.uid
    const profileId = currentUser.value.id
    if (!uid || !profileId || (activePartnershipUid === uid && activePartnershipId === pid)) return

    stopPartnershipRealtime()
    activePartnershipUid = uid
    activePartnershipId = pid
    realtimeStatus.value = 'connecting'

    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    partnershipDisposers.push(() => {
      stopped = true
      clearTimeout(retry)
    })
    const isCurrent = () => !stopped && activePartnershipUid === uid && activePartnershipId === pid &&
      bridge.auth.currentUser?.uid === uid && currentUser.value.id === profileId
    let retryDelay = 1000
    const connect = async () => {
      const member = await bridge.syncAccount(true)
      if (!isCurrent()) return
      if (!member) {
        retry = setTimeout(() => void connect(), retryDelay)
        retryDelay = Math.min(retryDelay * 2, 30000)
        return
      }
      if (member.profile_id !== profileId || member.partnership_id !== pid) {
        stopPartnershipRealtime()
        options?.restoreAccount?.()
        return
      }
      startPartnershipListeners(pid, uid, profileId, isCurrent)
    }
    void connect()
  }

  const startPartnershipListeners = (pid: string, uid: string, profileId: string, isCurrent: () => boolean) => {
    const bridge = getDb()
    setupHeartbeat()
    void sendHeartbeat()
    const inviteScope = `${uid}/${pid}`
    if (minigameToastScope !== inviteScope) {
      minigameToastScope = inviteScope
      shownMinigameInvites.clear()
    }
    let invitationToast: { game: MinigameName; roomId: string; id: string } | undefined
    for (const game of Object.keys(MINIGAME_LABELS) as MinigameName[]) {
      partnershipDisposers.push(bridge.observeDocument(minigameInviteCollection(pid), game, invite => {
        if (!isCurrent()) return
        const roomId = invite?.recipientId === profileId && isMinigameRoomId(invite.roomId) ? invite.roomId : null
        minigameLobbyInvites.value[game] = roomId
        if (invitationToast?.game === game && invitationToast.roomId !== roomId) {
          if (invitationToast.id === activeToastItem.value?.id) dismissToast()
          invitationToast = undefined
        }
        if (!roomId || typeof invite.createdAt !== 'number' || Date.now() - invite.createdAt > MINIGAME_INVITE_MAX_AGE_MS ||
            document.visibilityState !== 'visible' || shownMinigameInvites.get(game) === roomId) return
        shownMinigameInvites.set(game, roomId)
        triggerToast('Druga osoba czeka na Ciebie w poczekalni.', { title: MINIGAME_LABELS[game], type: 'minigames', duration: 5000 })
        const id = activeToastItem.value?.id
        if (id) invitationToast = { game, roomId, id }
      }))
    }
    const filters = { partnership_id: pid }
    const observe = (table: string, apply: (rows: any[]) => void, order?: { field: string; limit: number }) => {
      partnershipDisposers.push(bridge.observeCollection(table, filters, rows => {
        if (!isCurrent()) return
        apply(rows)
      }, order))
    }
    const observeDoodle = (authorId: string, drawing: typeof ownDoodle, loaded: typeof ownDoodleLoaded) => {
      let receivedSnapshot = false
      return bridge.observeCollection('daily_doodles', { ...filters, author_id: authorId }, rows => {
        if (!isCurrent()) return
        const next = rows[0] ? normalizeDoodle<DuoDailyDoodle>(rows[0]) : null
        if (authorId !== profileId && receivedSnapshot && next?.shared_at &&
            next.shared_at !== drawing.value?.shared_at && next.strokes.length &&
            document.visibilityState === 'visible') {
          triggerToast('Nowy rysunek', { type: 'love' })
        }
        receivedSnapshot = true
        drawing.value = next
        loaded.value = true
      }, { field: 'day_key', limit: 1 })
    }

    partnershipDisposers.push(observeDoodle(profileId, ownDoodle, ownDoodleLoaded))

    partnershipDisposers.push(bridge.observeDocument('members', uid, member => {
      if (!isCurrent() || (member?.partnership_id === pid && member.profile_id === profileId)) return
      stopPartnershipRealtime()
      options?.restoreAccount?.()
    }))

    partnershipDisposers.push(bridge.observeDocument('profiles', profileId, profile => {
      if (!isCurrent() || !profile || profile.auth_user_id !== uid || profile.partnership_id !== pid) return
      currentUser.value = {
        ...currentUser.value,
        ...profile,
        email: authUser.value?.email || currentUser.value.email,
        points: Number(profile.points) || 0
      }
      saveToStorage('duonest_current_user', currentUser.value)
    }))

    let stopPartner: (() => void) | undefined
    let stopPartnerDoodle: (() => void) | undefined
    let observedPartnerId: string | null = null
    let profileHeartbeat = 0
    let receivedPartnerProfile = false
    let presenceBaseline = false
    let presenceExpiry: ReturnType<typeof setTimeout> | undefined
    partnershipDisposers.push(() => {
      stopPartner?.()
      stopPartnerDoodle?.()
      clearTimeout(presenceExpiry)
    })
    partnershipDisposers.push(bridge.observeDocument('partnerships', pid, row => {
      if (!isCurrent() || !row) return
      partnership.value = { ...partnership.value, ...row }
      saveToStorage('duonest_partnership', partnership.value)

      const partnerId = (row.partner1_id === profileId ? row.partner2_id : row.partner1_id) || null
      if (observedPartnerId === partnerId) return
      observedPartnerId = partnerId
      profileHeartbeat = 0
      receivedPartnerProfile = false
      presenceBaseline = false
      partnerLastSeenAt.value = null
      syncPresence(false)
      stopPartner?.()
      stopPartnerDoodle?.()
      if (partnerDoodle.value?.author_id !== partnerId || partnerDoodle.value?.partnership_id !== pid) {
        partnerDoodle.value = null
        partnerDoodleLoaded.value = false
      }
      if (!partnerId) return
      stopPartnerDoodle = observeDoodle(partnerId, partnerDoodle, partnerDoodleLoaded)
      stopPartner = bridge.observeDocument('partner_profiles', partnerId, profile => {
        if (!isCurrent() || !profile || profile.partnership_id !== pid) return
        const previousMood = partnerUser.value?.mood_updated_at
        partnerUser.value = { ...createInitialProfile(), ...profile, points: Number(profile.points) || 0 }
        saveToStorage('duonest_partner_user', partnerUser.value)
        profileHeartbeat = Date.parse(profile.last_seen_at) || 0
        receivedPartnerProfile = true
        syncPresence()
        if (previousMood && profile.mood_updated_at && previousMood !== profile.mood_updated_at &&
            (typeof document === 'undefined' || document.visibilityState === 'visible')) {
          const partnerGrammar = resolveGrammaticalGender(profile)
          const verb = conjugateVerbPast3rd('zmienił', partnerGrammar)
          const subject = profile.name || getPartnerNoun('mianownik', partnerGrammar)
          triggerToast(partnerGrammar === 'impersonal' || !profile.name && partnerGrammar === 'neutral' ? 'Zmieniono nastrój' : `${subject} ${verb} nastrój`, { type: 'mood' })
        }
      })
    }))

    observe('shopping_items', rows => {
      shoppingItems.value = rows.sort(byNewest)
      saveToStorage('duonest_shopping', shoppingItems.value)
    })
    partnershipDisposers.push(bridge.observeCollection(shoppingCategoryCollection(pid), {}, rows => {
      if (!isCurrent()) return
      const records = new Map<string, ShoppingCategoryRecord>()
      for (const row of rows) {
        if (row.id === shoppingCategoryOrderId && Array.isArray(row.order)) records.set(row.id, { order: row.order })
        else if (typeof row.category === 'string') records.set(row.id, {
          category: row.category,
          display_name: typeof row.display_name === 'string' ? row.display_name : undefined
        })
      }
      shoppingCategoryState.value = { pairId: pid, records }
    }))
    observe('tasks', rows => {
      tasksList.value = rows.filter(row => !row.deleted_at).sort(byNewest)
      saveToStorage('duonest_tasks', tasksList.value)
    })
    observe('events', rows => {
      eventsList.value = rows.map(normalizeEventRecord).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
      saveToStorage('duonest_events', eventsList.value)
    })
    observe('nudges', rows => {
      nudgesList.value = rows.sort(byNewest)
      saveToStorage('duonest_nudges', nudgesList.value)
    }, { field: 'created_at', limit: 40 })
    observe('milestones', rows => {
      milestonesList.value = rows.sort(byNewest)
      saveToStorage('duonest_milestones', milestonesList.value)
    })
    observe('movies', rows => {
      moviesList.value = deduplicateMoviesList(rows.sort(byNewest))
      saveToStorage('duonest_movies', moviesList.value)
    })
    observe('meals', rows => {
      mealsList.value = rows.sort((a, b) => String(a.date).localeCompare(String(b.date)))
      saveToStorage('duonest_meals', mealsList.value)
    })

    const wishQueries = wishlistFilters(profileId, uid)
    const wishParts = new Map<number, WishlistItem[]>()
    wishQueries.forEach((where, index) => {
      partnershipDisposers.push(bridge.observeCollection('wishlist_items', { ...filters, ...where }, rows => {
        if (!isCurrent()) return
        wishParts.set(index, rows)
        if (wishParts.size !== wishQueries.length) return
        wishlistItems.value = combineWishlist([...wishParts.values()])
        saveToStorage('duonest_wishlist', wishlistItems.value)
      }))
    })

    let goalIds: Set<string> | null = null
    let contributions: SavingsContribution[] | null = null
    function applyContributions() {
      if (!goalIds || !contributions) return
      savingsContributions.value = contributions.filter(item => goalIds!.has(item.goal_id)).sort(byNewest)
      saveToStorage('duonest_savings_contributions', savingsContributions.value)
    }
    observe('savings_goals', rows => {
      savingsGoals.value = rows.filter(row => !row.deleted_at).sort(byNewest)
      goalIds = new Set(savingsGoals.value.map(row => row.id))
      saveToStorage('duonest_savings_goals', savingsGoals.value)
      applyContributions()
    })
    observe('savings_contributions', rows => {
      contributions = rows
      applyContributions()
    })

    const channel = bridge.channel(`duonest_channel_${pid}`, { config: { presence: { key: profileId } } })
    activePartnershipChannel = channel
    function syncPresence(announce = true) {
      if (!isCurrent()) return
      clearTimeout(presenceExpiry)

      const wasOnline = isPartnerOnline.value
      const state = channel.presenceState()
      const serverNow = channel.presenceServerNow()
      const sessions = (observedPartnerId && state?.[observedPartnerId]) || {}
      const { lastActiveAt, expiresAt } = readPartnerPresence(sessions, serverNow, profileHeartbeat)
      if (lastActiveAt > (Date.parse(partnerLastSeenAt.value || '') || 0)) {
        partnerLastSeenAt.value = new Date(lastActiveAt).toISOString()
        saveToStorage('duonest_partner_last_seen', partnerLastSeenAt.value)
      }

      const online = expiresAt > serverNow
      isPartnerOnline.value = online
      if (online) presenceExpiry = setTimeout(() => syncPresence(false), expiresAt - serverNow)
      if (announce && presenceBaseline && online && !wasOnline &&
          !isLoggingOut.value && nativeAppForeground.value && document.visibilityState === 'visible') {
        const profile = partnerUser.value
        triggerToast(`${profile?.name || getPartnerNoun('mianownik', resolveGrammaticalGender(profile))} jest online`)
      }
      presenceBaseline = Boolean(state && observedPartnerId && receivedPartnerProfile)
    }

    // Account sync has published membership before the presence listener is attached.
    channel.on('presence', { event: 'sync' }, () => syncPresence())
    const syncVisibility = () => {
      if (!isCurrent()) return
      if (!isLoggingOut.value && nativeAppForeground.value && document.visibilityState === 'visible') channel.track()
      else void channel.untrack()
      syncPresence(false)
    }
    partnershipDisposers.push(watch([nativeAppForeground, isLoggingOut], syncVisibility, { flush: 'sync' }))
    document.addEventListener('visibilitychange', syncVisibility)
    partnershipDisposers.push(() => document.removeEventListener('visibilitychange', syncVisibility))
    syncVisibility()

    channel.subscribe((status: string) => {
      if (!isCurrent()) return
      realtimeStatus.value = status === 'SUBSCRIBED' ? 'connected' : 'disconnected'
    })
  }

  const setNativeRealtimeActive = (isActive: boolean, isForeground: boolean) => {
    nativeAppForeground.value = isForeground
    const suspended = !isActive
    if (nativeRealtimeSuspended === suspended) return
    nativeRealtimeSuspended = suspended
    if (suspended) stopPartnershipRealtime()
    getDb().setRealtimeConnectionActive(isActive)
    const pid = currentUser.value.partnership_id
    if (isActive && !isAuthLoading.value && !isLoggingOut.value && authUser.value?.id && pid) {
      subscribeToPartnershipRealtime(pid)
      void sendHeartbeat(true)
    }
  }

  const subscribeToSecurityChannel = (userId: string, partnershipId?: string | null) => {
    const bridge = getDb()
    if (!bridge || typeof window === 'undefined' || !userId) return

    const channelName = `duonest_sec_${userId}`
    const targetPartnershipId = partnershipId || null

    if (
      activeSecurityChannel &&
      activeSecurityUserId === userId &&
      activeSecurityPartnershipId === targetPartnershipId &&
      (activeSecurityChannel.state === 'joined' || activeSecurityChannel.state === 'joining')
    ) {
      return
    }

    if (activeSecurityChannel) {
      try {
        bridge.removeChannel(activeSecurityChannel)
      } catch (_) {}
      activeSecurityChannel = null
    }

    activeSecurityUserId = userId
    activeSecurityPartnershipId = targetPartnershipId

    const channel = bridge.channel(channelName, { config: { private: true } })
    activeSecurityChannel = channel

    channel.subscribe((status: string) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (activeSecurityChannel === channel) {
          activeSecurityChannel = null
          activeSecurityUserId = null
          activeSecurityPartnershipId = null
        }
      }
    })
  }

  const loadPartnershipData = async (partnershipId: string, serverOnly = false): Promise<boolean> => {
    const bridge = getDb()
    if (!bridge || !partnershipId || needsPairingOnboarding.value) return false
    const profileId = currentUser.value.id
    const uid = bridge.auth.currentUser?.uid
    try {
      const [shops, tasks, evts, ndgs, wishes, movs, mls, mlsList, svgGoals, svgContribs] = await Promise.all([
        bridge.from('shopping_items', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false }),
        bridge.from('tasks', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false }),
        bridge.from('events', serverOnly).eq('partnership_id', partnershipId).order('start_time', { ascending: true }),
        bridge.from('nudges', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false }).limit(40),
        readWishlist(partnershipId, profileId, uid, serverOnly).catch(error => {
          if (serverOnly) throw error
          return null
        }),
        bridge.from('movies', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false }),
        bridge.from('milestones', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false }),
        bridge.from('meals', serverOnly).eq('partnership_id', partnershipId).order('date', { ascending: true }),
        bridge.from('savings_goals', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false }),
        bridge.from('savings_contributions', serverOnly).eq('partnership_id', partnershipId).order('created_at', { ascending: false })
      ])

      if (serverOnly && [shops, tasks, evts, ndgs, movs, mls, mlsList, svgGoals, svgContribs].some(result => result.error)) return false
      if (isLoggingOut.value || needsPairingOnboarding.value || bridge.auth.currentUser?.uid !== uid || currentUser.value.id !== profileId ||
          (partnership.value?.id || currentUser.value.partnership_id) !== partnershipId) return false
      if (shops.data) shoppingItems.value = shops.data
      if (tasks.data) tasksList.value = tasks.data.filter((row: { deleted_at?: string }) => !row.deleted_at)
      if (evts.data) eventsList.value = evts.data.map(normalizeEventRecord).sort((a: any, b: any) => String(a.start_time).localeCompare(String(b.start_time)))
      if (ndgs.data) nudgesList.value = [...ndgs.data].sort(byNewest)
      if (wishes) wishlistItems.value = wishes
      if (movs?.data) moviesList.value = deduplicateMoviesList(movs.data)
      if (mls?.data) milestonesList.value = mls.data
      if (mlsList?.data) mealsList.value = mlsList.data
      if (svgGoals?.data) savingsGoals.value = svgGoals.data.filter((goal: SavingsGoal & { deleted_at?: string }) => !goal.deleted_at)
      if (svgContribs?.data) {
        const activeGoals = new Set(savingsGoals.value.map(goal => goal.id))
        savingsContributions.value = svgContribs.data.filter((entry: SavingsContribution) => activeGoals.has(entry.goal_id))
      }

      syncAllToStorage()
      return true
    } catch (e) {
      if (import.meta.dev) console.warn('Błąd ładowania danych partnerstwa:', e)
      return false
    }
  }

  const sendHeartbeat = async (force: boolean = false) => {
    if (typeof window === 'undefined') return
    if (!nativeAppForeground.value || document.visibilityState !== 'visible') return
    if (isAuthLoading.value || isLoggingOut.value || needsPairingOnboarding.value || !currentUser.value?.id || !authUser.value?.id) return
    const now = Date.now()
    if (!force && now - lastHeartbeatSentAt < 30000) return
    lastHeartbeatSentAt = now

    const nowIso = new Date(now).toISOString()
    currentUser.value.last_seen_at = nowIso

    const bridge = getDb()
    if (bridge && currentUser.value.id) {
      try {
        await bridge
          .from('profiles')
          .update({ last_seen_at: nowIso, updated_at: nowIso })
          .eq('id', currentUser.value.id)
      } catch (_) {}
    }
  }

  const setupHeartbeat = () => {
    if (typeof window === 'undefined' || heartbeatTimer) return
    heartbeatTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        sendHeartbeat()
      }
    }, 45000)

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        sendHeartbeat(true)
      }
    })
  }

  const initFirebaseSync = async (force: boolean = false): Promise<void> => {
    if (activeInitSyncPromise && !force) {
      return activeInitSyncPromise
    }

    activeInitSyncPromise = (async () => {
      const bridge = getDb()
      if (!bridge || isAuthLoading.value || isLoggingOut.value || !authUser.value?.id) return

      try {
        const pid = currentUser.value.partnership_id
        const profileId = currentUser.value.id
        if (pid && profileId && !needsPairingOnboarding.value) {
          await options?.loadPartnershipAndPartner?.(pid, profileId)
          await loadPartnershipData(pid)
          if (currentUser.value.id === profileId && currentUser.value.partnership_id === pid) {
            subscribeToPartnershipRealtime(pid)
          }
        }

        setupHeartbeat()
        sendHeartbeat(false)
      } catch (err) {
        console.warn('Błąd podczas synchronizacji inicjalnej:', err)
      }
    })().finally(() => {
      setTimeout(() => {
        activeInitSyncPromise = null
      }, 500)
    })

    return activeInitSyncPromise
  }

  return {
    triggerToast,
    dismissToast,
    broadcastToPartner,
    saveDoodle,
    readDoodleMonth,
    readOwnDoodleForDay,
    subscribeToPartnershipRealtime,
    setNativeRealtimeActive,
    subscribeToSecurityChannel,
    loadPartnershipData,
    sendHeartbeat,
    setupHeartbeat,
    initFirebaseSync
  }
}
