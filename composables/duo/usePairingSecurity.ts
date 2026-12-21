import { trackDuoPairing } from '~/composables/useDuoAnalytics'
import { getFirebaseBridge as getDb } from '../useFirebaseBridge'
import { requestProfileAvatar } from '~/utils/avatarStorage'
import { stopPartnershipRealtime } from './useRealtimeSync'
import { pairingInput } from '~/utils/pairing'
import { withDeadline } from '~/utils/asyncDeadline'
import { purgeShoppingOutboxes } from '~/utils/shoppingOutboxStorage'
import {
  currentUser,
  partnerUser,
  partnership,
  authUser,
  isPaired,
  isLoggingOut,
  nestLevel,
  resetPartnershipState
} from './state'
import {
  saveToStorage,
  normalizePairingCode,
  getCleanAccentColor,
  createInitialProfile
} from './utils'
import { translateAppError } from '~/utils/errorTranslator'
import type { Profile, Partnership } from '~/types/duo'
import { mergePartnership } from '~/utils/partnershipSync'

let verification: { scope: string; account: object; result: Promise<boolean>; verifiedAt?: number } | undefined

export function usePairingSecurity(options: {
  triggerToast: (msg: string, opts?: any) => void
  subscribeToPartnershipRealtime?: (partnershipId: string) => void
  broadcastToPartner?: (action: string, data: any) => void | Promise<void>
}) {
  const clearPartnershipData = () => {
    stopPartnershipRealtime()
    resetPartnershipState()
    currentUser.value.partnership_id = null
    currentUser.value.pairing_code = ''
    currentUser.value.points = 0
    saveToStorage('duonest_current_user', currentUser.value)
  }

  const readPartnership = async (pid: string, profileId: string, serverOnly: boolean) => {
    const bridge = getDb()
    const { data: nest, error } = await bridge.from('partnerships', serverOnly).eq('id', pid).maybeSingle()
    if (error || !nest) return
    const partnerId = nest.partner1_id === profileId ? nest.partner2_id
      : nest.partner2_id === profileId ? nest.partner1_id : null
    if (!partnerId || partnerId === profileId) return
    const { data: partner, error: partnerError } = await bridge.from('partner_profiles', serverOnly)
      .eq('id', partnerId).maybeSingle()
    if (partnerError || partner?.partnership_id !== pid) return
    return { nest, partner }
  }

  const storePartnership = (nest: Partnership, partner: Profile, uid: string) => {
    partnerUser.value = {
      ...createInitialProfile(),
      ...partner,
      name: partner.name || '',
      avatar_color: getCleanAccentColor(partner.avatar_color, '#0d9488'),
      points: Number(partner.points) || 0
    }
    partnership.value = mergePartnership(partnership.value, { ...nest, nest_level: nestLevel.value })
    saveToStorage('duonest_partner_user', partnerUser.value)
    saveToStorage('duonest_partnership', partnership.value)
    trackDuoPairing(uid)
  }

  const loadPartnershipAndPartner = async (partnershipId: string, currentUserId: string, serverOnly = false): Promise<boolean> => {
    const bridge = getDb()
    const account = bridge.auth.currentUser
    const isCurrent = () => account && bridge.auth.currentUser === account && !isLoggingOut.value &&
      currentUser.value.id === currentUserId && currentUser.value.partnership_id === partnershipId
    if (!isCurrent()) return false
    const previousNest = partnership.value
    const previousPartner = partnerUser.value
    const result = serverOnly
      ? await withDeadline(12000, () => readPartnership(partnershipId, currentUserId, true))
      : await readPartnership(partnershipId, currentUserId, false)
    if (!result || !isCurrent()) return false
    const nest = previousNest !== partnership.value && partnership.value?.id === partnershipId ? partnership.value : result.nest
    const partner = previousPartner !== partnerUser.value && partnerUser.value?.id === result.partner.id ? partnerUser.value : result.partner
    storePartnership(nest, partner, account.uid)
    return true
  }

  // One observer belongs to one mounted pairing screen and one signed-in profile.
  let pairingSession: { current: () => boolean; refresh: () => Promise<void>; request?: AbortController } | undefined

  const finishPairing = (nest: Partnership, partner: Profile, points: number, name: string) => {
    const uid = currentUser.value.auth_user_id
    if (!uid || isPaired.value) return
    currentUser.value = { ...currentUser.value, partnership_id: nest.id, points, name }
    storePartnership(nest, partner, uid)
    saveToStorage('duonest_current_user', currentUser.value)
    options.triggerToast('Konta zostały połączone.', { type: 'love' })
    options.subscribeToPartnershipRealtime?.(nest.id)
  }

  const subscribeToPairingChannel = () => {
    const bridge = getDb()
    const account = bridge.auth.currentUser
    const id = currentUser.value.id
    if (!account || !id || account.uid !== currentUser.value.auth_user_id) return
    let stopped = false
    let revision = 0
    let unsubscribe: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const current = () => !stopped && !isLoggingOut.value && bridge.auth.currentUser === account &&
      authUser.value?.id === account.uid && currentUser.value.id === id && currentUser.value.auth_user_id === account.uid

    // A snapshot supersedes older polls. Never publish a partial pair or undo a completed POST.
    const refresh = async (snapshot?: Profile) => {
      if (!current() || isPaired.value) return
      const version = revision
      const usable = () => current() && !isPaired.value && version === revision
      try {
        const profile = snapshot ?? await withDeadline(6000, async () => {
          const { data, error } = await bridge.from('profiles', true).eq('id', id).maybeSingle()
          return error ? null : data
        })
        if (!usable() || profile?.auth_user_id !== account.uid || profile.id !== id) return
        const pid = profile.partnership_id
        if (!pid) {
          if (profile.pairing_code && currentUser.value.pairing_code !== profile.pairing_code) {
            currentUser.value.pairing_code = profile.pairing_code
            saveToStorage('duonest_current_user', currentUser.value)
          }
          return
        }
        const result = await withDeadline(10000, () => readPartnership(pid, id, true))
        if (result && usable()) {
          finishPairing(result.nest, result.partner, Number(profile.points) || 0, profile.name || '')
        }
      } catch {
        // Transient failures leave the observer and the next server check active.
      }
    }
    pairingSession = { current, refresh }
    const resume = () => {
      clearTimeout(timer)
      if (!current() || isPaired.value || document.hidden) return
      if (!unsubscribe) {
        unsubscribe = bridge.observeDocument('profiles', id, profile => {
          revision++
          if (profile) void refresh(profile)
        }, () => { unsubscribe = undefined })
      }
      void refresh().finally(() => {
        if (current() && !isPaired.value && !document.hidden) {
          clearTimeout(timer)
          timer = setTimeout(resume, unsubscribe ? 12000 : 3000)
        }
      })
    }
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    resume()
    return () => {
      stopped = true
      if (pairingSession?.current === current) {
        pairingSession.request?.abort()
        pairingSession = undefined
      }
      clearTimeout(timer)
      unsubscribe?.()
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }

  const pairWithCode = async (rawInput: string, displayName?: string): Promise<{ success: boolean; error?: string }> => {
    const session = pairingSession
    const failure = (error: string) => ({ success: false, error })
    const changed = () => failure('Sesja się zmieniła. Otwórz parowanie ponownie.')
    if (!session?.current()) return changed()
    if (isPaired.value) return { success: true }
    if (session.request) return failure('Łączenie kont już trwa.')
    if (!rawInput.trim()) return failure('Wprowadź kod parowania.')
    if (rawInput.includes('@')) return failure(translateAppError('pairing_code_required'))
    const code = pairingInput(rawInput)
    if (!code) return failure(translateAppError('invalid_pairing_input'))
    const ownCode = currentUser.value.pairing_code
    if (code === pairingInput(ownCode)) {
      return failure('To Twój kod. Wpisz kod z drugiego telefonu.')
    }

    const id = currentUser.value.id
    const name = displayName?.trim() || currentUser.value.name
    session.request = new AbortController()
    const { data, error } = await withDeadline(20000,
      signal => getDb().pairWithCode(code, name || null, signal), session.request
    ).catch(error => ({ data: null, error })).finally(() => { session.request = undefined })

    if (!session.current()) return changed()
    if (isPaired.value) return { success: true }
    // A newer unpaired profile with a rotated code supersedes a delayed success response.
    if (currentUser.value.pairing_code !== ownCode) return failure('Kod się zmienił. Sprawdź aktualny kod na drugim telefonie.')
    const nest = data?.partnership
    const partner = data?.partner
    if (!error && !data?.error && nest?.id && partner?.id && partner.id !== id &&
        partner.partnership_id === nest.id &&
        ((nest.partner1_id === id && nest.partner2_id === partner.id) ||
         (nest.partner2_id === id && nest.partner1_id === partner.id))) {
      finishPairing(nest, partner, Number(data.points) || 0, name)
      return { success: true }
    }

    // A successful transaction rotates both codes. Recover by reading membership, never replay the POST.
    const uncertain = error ? !error.status || error.status === 408 || error.status >= 500 : !data?.error
    if (uncertain || data?.error === 'partner_unavailable' || data?.error === 'already paired') {
      await session.refresh()
      if (!session.current()) return changed()
      if (isPaired.value) return { success: true }
      if (uncertain) return failure('Brak potwierdzenia połączenia kont. Sprawdzimy stan automatycznie. Jeśli konta pozostaną osobno, spróbuj ponownie.')
    }
    const retryAfter = error?.retryAfterSeconds
    if (error?.status === 429 && Number.isSafeInteger(retryAfter) && retryAfter > 0) {
      return failure(`Zbyt wiele prób parowania. Spróbuj ponownie za ${retryAfter} s.`)
    }
    return failure(translateAppError(error || data?.error))
  }

  const disconnectPartnership = async (blockPartnershipId?: string): Promise<boolean> => {
    const bridge = getDb()
    const account = bridge.auth.currentUser
    const profileId = currentUser.value.id
    const pid = blockPartnershipId ?? currentUser.value.partnership_id
    if (!account || !pid || isLoggingOut.value || currentUser.value.auth_user_id !== account.uid ||
        currentUser.value.partnership_id !== pid) {
      options.triggerToast('Brak połączenia. Spróbuj ponownie.', { type: 'warning' })
      return false
    }

    try {
      await bridge.disconnectPartnership(pid, Boolean(blockPartnershipId))
    } catch (err) {
      // Do not pretend it worked – after a reload the nest would come back.
      console.warn('Błąd podczas rozłączania związku:', err)
      options.triggerToast(blockPartnershipId ? 'Nie udało się zablokować kontaktu.' : 'Nie udało się rozłączyć kont.', { type: 'warning' })
      return false
    }

    purgeShoppingOutboxes(account.uid, { onlyPartnershipId: pid })
    if (bridge.auth.currentUser !== account || isLoggingOut.value || currentUser.value.id !== profileId ||
        currentUser.value.partnership_id !== pid) return true

    clearPartnershipData()
    options.triggerToast(blockPartnershipId ? 'Kontakt został zablokowany.' : 'Konta zostały rozłączone.', { type: 'warning' })

    if (typeof window !== 'undefined') {
      navigateTo('/pairing', { replace: true })
    }
    return true
  }

  const updateMyName = async (newName: string) => {
    const name = newName.trim()
    if (!name) return false
    if (name === currentUser.value.name) return true
    return updateMyProfile({ name })
  }

  const updateMyProfile = async (updates: Partial<Profile>) => {
    const id = currentUser.value.id
    if (!id) return false
    await getDb().updateById('profiles', id, updates)
    if (currentUser.value.id !== id) return false
    currentUser.value = { ...currentUser.value, ...updates }
    saveToStorage('duonest_current_user', currentUser.value)
    return true
  }

  const changeMyAvatar = async (method: 'POST' | 'DELETE', file?: File) => {
    const bridge = getDb()
    const account = bridge.auth.currentUser
    const id = currentUser.value.id
    if (!account || !id) {
      throw new Error('Sesja wygasła. Zaloguj się ponownie.')
    }
    const response = await requestProfileAvatar(account, null, method, file)
    if (!response.ok) {
      const details = await response.json().catch(() => null)
      const message = response.status < 500 && typeof details?.userMessage === 'string' ? details.userMessage : null
      throw new Error(message || 'Nie udało się zapisać zdjęcia profilowego.')
    }
    const { avatar_url, avatar_updated_at } = await response.json()
    if (bridge.auth.currentUser !== account || currentUser.value.id !== id) {
      throw new Error('Sesja się zmieniła. Otwórz profil ponownie.')
    }
    currentUser.value = { ...currentUser.value, avatar_url, avatar_updated_at }
    saveToStorage('duonest_current_user', currentUser.value)
    return true
  }

  const uploadMyAvatar = (file: File) => changeMyAvatar('POST', file)
  const removeMyAvatar = () => changeMyAvatar('DELETE')

  const updatePartnershipSettings = async (updates: Partial<Partnership>) => {
    const pid = partnership.value?.id
    const profileId = currentUser.value.id
    if (!pid) return false
    await getDb().updateById('partnerships', pid, updates)
    if (partnership.value?.id !== pid || currentUser.value.id !== profileId) return false
    partnership.value = { ...partnership.value, ...updates }
    saveToStorage('duonest_partnership', partnership.value)

    if (options.broadcastToPartner) {
      await options.broadcastToPartner('PARTNERSHIP_SETTINGS_UPDATE', { updates })
    }
    return true
  }

  const verifyUserAndPartnershipAccess = async (force: boolean = false): Promise<boolean> => {
    if (typeof window === 'undefined' || !authUser.value?.id || isLoggingOut.value) return false
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true

    const bridge = getDb()
    const account = bridge.auth.currentUser
    const uid = authUser.value.id
    const profileId = currentUser.value.id
    const pid = currentUser.value.partnership_id
    if (!account || account.uid !== uid || !profileId || !pid) return false
    const scope = JSON.stringify([uid, profileId, pid])
    if (verification?.account === account && verification.scope === scope &&
        (!verification.verifiedAt || (!force && Date.now() - verification.verifiedAt < 5000))) {
      return verification.result
    }

    const stillCurrent = () => !isLoggingOut.value && authUser.value?.id === uid && bridge.auth.currentUser === account &&
      currentUser.value.id === profileId && currentUser.value.partnership_id === pid
    const check = async () => {
      const previous = currentUser.value
      const [member, { data: dbProfile }] = await Promise.all([
        bridge.syncAccount(true),
        withDeadline(12000, () => bridge.from('profiles', true).eq('id', profileId).maybeSingle().executeFetch())
      ])
      if (!member || !stillCurrent()) return false
      if (member.profile_id !== profileId || member.partnership_id !== pid) {
        window.location.replace('/')
        return false
      }
      if (dbProfile?.auth_user_id !== uid || dbProfile.partnership_id !== pid) return false
      if (currentUser.value === previous) {
        currentUser.value = {
          ...currentUser.value,
          ...dbProfile,
          name: dbProfile.name || currentUser.value.name || '',
          avatar_color: getCleanAccentColor(dbProfile.avatar_color, currentUser.value.avatar_color || '#0f172a'),
          partnership_id: dbProfile.partnership_id || null,
          points: Number(dbProfile.points) || 0
        }
      }
      return true
    }
    const result = check().catch(() => false)
    verification = { account, scope, result }
    const valid = await result
    if (verification?.result === result) {
      if (valid) verification.verifiedAt = Date.now()
      else verification = undefined
    }
    if (!valid && stillCurrent()) options.triggerToast('Nie udało się potwierdzić dostępu. Spróbuj ponownie.', { type: 'warning' })
    return valid
  }

  return {
    clearPartnershipData,
    readPartnership,
    storePartnership,
    loadPartnershipAndPartner,
    subscribeToPairingChannel,
    pairWithCode,
    disconnectPartnership,
    updateMyName,
    updateMyProfile,
    uploadMyAvatar,
    removeMyAvatar,
    updatePartnershipSettings,
    verifyUserAndPartnershipAccess,
    normalizePairingCode
  }
}
