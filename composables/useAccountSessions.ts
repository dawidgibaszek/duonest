import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import type { User } from 'firebase/auth'
import { readonly, shallowRef } from 'vue'
import { describeAccountSessionDevice, type AccountSessionDeviceKind } from '~/utils/duoAccountSessionDevice'
import { getFirebaseBridge } from './useFirebaseBridge'
import { withDeadline } from '~/utils/asyncDeadline'

export interface AccountSession {
  id: string
  name: string
  kind: AccountSessionDeviceKind
  lastActiveAt: number
  createdAt: number
}

const endpoint = '/api/account/sessions'
const accountSessionId = shallowRef<string | null>(null)
const currentAccountSessionId = readonly(accountSessionId)
type TrackedSession = {
  user: User
  key: string
  id: string
  replaces?: string
  ended: boolean
  onEnded: () => void
  check?: Promise<void>
  disconnect?: () => void
}
let tracked: TrackedSession | undefined

function localSessionId(key: string) {
  try {
    const existing = localStorage.getItem(key)
    if (existing) return existing
    const id = crypto.randomUUID()
    localStorage.setItem(key, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

function isCurrent(entry: TrackedSession) {
  return tracked === entry && getFirebaseBridge().auth.currentUser === entry.user
}

function markEnded(entry: TrackedSession) {
  if (!isCurrent(entry) || entry.ended) return
  entry.ended = true
  entry.disconnect?.()
  entry.onEnded()
}

function touch(entry: TrackedSession) {
  if (!isCurrent(entry) || entry.ended) return Promise.reject(new Error('account_session_ended'))
  if (entry.check) return entry.check
  const request = withDeadline(12000, signal => getFirebaseBridge().callApi<{ active: true }>(endpoint, {
    action: 'touch', sessionId: entry.id, device: describeAccountSessionDevice(navigator, Capacitor.getPlatform())
  }, signal)).then(response => {
    if (response?.active !== true) throw new Error('account_session_unavailable')
  }).catch(error => {
    if (error instanceof Error && error.message === 'account_session_ended') markEnded(entry)
    throw error
  }).finally(() => {
    if (entry.check === request) entry.check = undefined
  })
  entry.check = request
  return request
}

function watchSession(entry: TrackedSession) {
  let foreground = true
  let disconnected = false
  const refresh = () => {
    if (foreground && !document.hidden) void touch(entry).catch(() => {})
  }
  const unwatch = getFirebaseBridge().observeDocument(`account_sessions/${entry.user.uid}/devices`, entry.id, doc => {
    if (typeof doc?.endedAt === 'number') markEnded(entry)
  })
  const timer = setInterval(refresh, 60_000)
  const appListener = Capacitor.isNativePlatform() ? App.addListener('appStateChange', state => {
    foreground = state.isActive
    if (foreground) refresh()
  }) : undefined
  void appListener?.catch(() => {})
  addEventListener('online', refresh)
  document.addEventListener('visibilitychange', refresh)
  entry.disconnect = () => {
    if (disconnected) return
    disconnected = true
    unwatch()
    clearInterval(timer)
    void appListener?.then(handle => handle.remove()).catch(() => {})
    removeEventListener('online', refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
}

export async function connectAccountSession(user: User, onEnded: () => void) {
  const { authTime } = await withDeadline(12000, () => user.getIdTokenResult())
  if (getFirebaseBridge().auth.currentUser !== user) throw new Error('account_session_changed')
  const storageKey = `duonest_account_session:${user.uid}:${Date.parse(authTime)}`
  if (tracked?.key !== storageKey || tracked.user !== user) {
    const replaces = tracked?.user === user ? tracked.id : undefined
    disconnectAccountSession()
    tracked = { user, key: storageKey, id: localSessionId(storageKey), replaces, ended: false, onEnded }
  }
  const entry = tracked
  await touch(entry)
  if (!isCurrent(entry) || entry.ended) throw new Error('account_session_changed')
  accountSessionId.value = entry.id
  if (!entry.disconnect) watchSession(entry)
  if (entry.replaces) {
    void endAccountSession(entry.replaces).then(() => { entry.replaces = undefined }).catch(() => {})
  }
}

export function disconnectAccountSession(forget = false) {
  const entry = tracked
  tracked = undefined
  accountSessionId.value = null
  entry?.disconnect?.()
  if (forget && entry) {
    try { localStorage.removeItem(entry.key) } catch { /* Storage may be disabled. */ }
  }
}

async function endAccountSession(id: string) {
  const entry = tracked
  if (!entry || !isCurrent(entry) || entry.ended) throw new Error('account_session_unavailable')
  await getFirebaseBridge().callApi(endpoint, { action: 'end', sessionId: entry.id, targetId: id })
  if (id === entry.id) markEnded(entry)
}

export function closeLocalAccountSession() {
  return tracked && !tracked.ended ? endAccountSession(tracked.id) : Promise.resolve()
}

export function useAccountSessions() {
  return {
    currentAccountSessionId,
    async loadAccountSessions() {
      const entry = tracked
      if (!entry || !isCurrent(entry) || entry.ended) throw new Error('account_session_unavailable')
      const response = await getFirebaseBridge().callApi<{ sessions: AccountSession[] }>(endpoint, {
        action: 'list', sessionId: entry.id
      })
      if (!isCurrent(entry) || entry.ended) throw new Error('account_session_changed')
      return response.sessions
    },
    endAccountSession
  }
}
