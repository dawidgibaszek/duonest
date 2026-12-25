import { stopDuoLocation } from '~/composables/useDuoLocation'
import { isNativeHistory, nativeHistoryStatus, stopLocationHistory } from '~/composables/useDuoLocationHistory'
import { trackDuoEmailVerified, trackDuoSignup } from '~/composables/useDuoAnalytics'
import { withDeadline } from '~/utils/asyncDeadline'
import type { Partnership, Profile } from '~/types/duo'
import { purgeShoppingOutboxes } from '~/utils/shoppingOutboxStorage'
import { closeLocalAccountSession, connectAccountSession, disconnectAccountSession } from '~/composables/useAccountSessions'
import { ACCOUNT_DELETION_RECEIPT_KEY, type AccountDeletionResult } from '~/utils/accountDeletion'
import { getFirebaseBridge as getDb } from '../useFirebaseBridge'
import { stopPartnershipRealtime } from './useRealtimeSync'
import { detachNativePushOnLogout, isNativeApp } from '../usePushNotifications'
import {
  currentUser,
  partnership,
  authUser,
  authSession,
  isAuthLoading,
  authRestoreFailed,
  isStateInitialized,
  isLoggingOut,
  resetPartnershipState,
  lastNudgeSentAt,
  recentNudgeTimestamps,
  loginFailures,
  loginLockoutUntil
} from './state'
import {
  saveToStorage,
  loadFromStorage,
  sanitizeEmail,
  getCleanAccentColor,
  createInitialProfile
} from './utils'
import { revokeWidgetAccess } from '~/utils/iosWidgetAccess'
import { appErrorWithMessage, translateAppError } from '~/utils/errorTranslator'

let hasAttachedAuthListener = false
// One profile sync per user at a time (getSession + onAuthStateChange both fire on start)
let profileSyncInFlight: { uid: string; promise: Promise<boolean> } | null = null
let retryDelay = 1500
let restoreTimer: ReturnType<typeof setTimeout> | undefined
let restorableSessionConfirmed = false
let deletionInFlight = false

export const SESSION_EXPIRED_NOTICE = 'duonest_session_expired'

function sessionRejected(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string }
  return message === 'account_session_ended' || message === 'account_deletion_pending' ||
    ['auth/user-disabled', 'auth/user-not-found', 'auth/user-token-expired', 'auth/invalid-user-token',
      'auth/id-token-revoked', 'auth/invalid-refresh-token'].includes(code ?? '')
}

export const requiresVerifiedEmail = (user: any) => Boolean(user && !user.email_confirmed_at &&
  (!user.providers || user.providers.includes('password')))


const PUBLIC_ROUTES = ['/welcome', '/login', '/register', '/verified', '/reset-password', '/auth/action', '/admin', '/']

/** Firebase has no session, but the UI still shows a cached one → send the user to /welcome. */
const leaveProtectedRoute = () => {
  if (typeof window === 'undefined') return
  if (!PUBLIC_ROUTES.includes(window.location.pathname)) {
    window.location.replace('/welcome')
  }
}

export function useAuthSession(options: {
  readPartnership: (pid: string, profileId: string, serverOnly: boolean) => Promise<{ nest: Partnership; partner: Profile } | undefined>
  storePartnership: (nest: Partnership, partner: Profile, uid: string) => void
  startRealtime: (pid: string, verified: { profile_id: string; partnership_id: string }) => void
  triggerToast: (message: string, opts?: { type: 'warning' }) => void
}) {
  const clearAllDuoState = () => {
    stopPartnershipRealtime()
    currentUser.value = createInitialProfile()
    resetPartnershipState()
    lastNudgeSentAt.value = null
    recentNudgeTimestamps.value = []
    for (const key of ['auth_user', 'auth_session', 'user_pwd_hash', 'current_user']) {
      saveToStorage('duonest_' + key, null)
    }
  }

  const initializeClientState = () => {
    if (typeof window === 'undefined' || isStateInitialized.value) return
    isStateInitialized.value = true
    for (const key of ['auth_user', 'auth_session', 'user_pwd_hash']) saveToStorage('duonest_' + key, null)
    const bridge = getDb()
    if (!hasAttachedAuthListener) {
      hasAttachedAuthListener = true
      // The first token notification may itself be waiting for a network refresh.
      restoreTimer = setTimeout(() => {
        if (isAuthLoading.value && !restorableSessionConfirmed) {
          void retrySessionRestore()
        }
      }, 12000)
      bridge.auth.onAuthStateChange((event: string, session: any, error?: unknown) => {
        if (isLoggingOut.value) return
        if (event === 'SIGNED_OUT') {
          if (bridge.auth.currentUser) return
          if (authUser.value) {
            void expireSession()
            return
          }
          // Firebase can discard an invalidated account before the first notification.
          // The cached profile is only a hint for the notice, never proof of authentication.
          const lostSession = !restorableSessionConfirmed && loadFromStorage<Profile | null>('duonest_current_user', null)?.auth_user_id
          acceptSession(null, false)
          if (lostSession) options.triggerToast('Sesja wygasła', { type: 'warning' })
          return
        }
        if (event === 'SESSION_ERROR') {
          if (sessionRejected(error)) {
            void expireSession()
            return
          }
          if (bridge.auth.currentUser && bridge.auth.currentUser.uid !== authUser.value?.id) {
            disconnectAccountSession()
            authUser.value = null
            authSession.value = null
            restorableSessionConfirmed = false
            isAuthLoading.value = true
            profileSyncInFlight = null
            clearAllDuoState()
          }
          if (isAuthLoading.value) scheduleRestoreRetry()
          return
        }
        acceptSession(session, event === 'SIGNED_IN')
      })
    }
  }

  const acceptSession = (session: any, syncProfile: boolean) => {
    const user = session?.user
    if (user && getDb().auth.currentUser?.uid !== user.id) return
    if (user?.email_confirmed_at) trackDuoEmailVerified(user.id)
    const oldUid = authUser.value?.id
    if ((!user || oldUid !== user.id) && isNativeHistory()) {
      void nativeHistoryStatus().then(history => {
        const uid = getDb().auth.currentUser?.uid
        if (history.uid && history.uid !== uid) return stopLocationHistory({ expectedExpiresAt: history.expiresAt })
      }).catch(() => {})
    }
    if (!user) {
      disconnectAccountSession()
      clearTimeout(restoreTimer)
      profileSyncInFlight = null
      retryDelay = 1500
      authUser.value = null
      authSession.value = null
      clearAllDuoState()
      restorableSessionConfirmed = true
      authRestoreFailed.value = false
      isAuthLoading.value = false
      if (oldUid && !isLoggingOut.value) leaveProtectedRoute()
      return
    }
    if (oldUid !== user.id) {
      if (oldUid) clearAllDuoState()
      retryDelay = 1500
      authRestoreFailed.value = false
    }
    restorableSessionConfirmed = true
    authUser.value = user
    authSession.value = session

    if (requiresVerifiedEmail(user)) {
      clearTimeout(restoreTimer)
      authRestoreFailed.value = false
      isAuthLoading.value = false
      return
    }
    if (syncProfile || isAuthLoading.value || currentUser.value.auth_user_id !== user.id) {
      void syncUserProfileWithAuth(user)
    } else {
      const firebaseUser = getDb().auth.currentUser
      if (firebaseUser) void connectAccountSession(firebaseUser, expireSession).catch(() => {})
    }
  }

  const scheduleRestoreRetry = () => {
    if (typeof window === 'undefined' || isLoggingOut.value || authRestoreFailed.value) return
    clearTimeout(restoreTimer)
    restoreTimer = setTimeout(() => { void retrySessionRestore() }, retryDelay)
    retryDelay = Math.min(retryDelay * 2, 30000)
  }

  const retrySessionRestore = async () => {
    if (isLoggingOut.value || !isAuthLoading.value) return
    clearTimeout(restoreTimer)
    authRestoreFailed.value = false
    if (restorableSessionConfirmed && authUser.value && getDb().auth.currentUser?.uid === authUser.value.id) {
      await syncUserProfileWithAuth(authUser.value)
      return
    }
    const account = getDb().auth.currentUser
    try {
      const { data } = await withDeadline(12000, async () => await getDb().auth.getSession())
      if (!isAuthLoading.value || isLoggingOut.value || profileSyncInFlight) return
      if ((data?.session?.user?.id ?? null) !== (getDb().auth.currentUser?.uid ?? null)) {
        scheduleRestoreRetry()
        return
      }
      acceptSession(data?.session, true)
    } catch (error) {
      if (!isAuthLoading.value || isLoggingOut.value || profileSyncInFlight) return
      if (account && getDb().auth.currentUser === account && sessionRejected(error)) await expireSession()
      else scheduleRestoreRetry()
    }
  }

  const hydrateCurrentUserFromProfile = (profile: any, user: any) => {
    if (!profile) return
    currentUser.value = {
      ...createInitialProfile(),
      ...profile,
      email: user?.email || profile.email || null,
      pairing_code: profile.pairing_code || '',
      avatar_color: getCleanAccentColor(profile.avatar_color, '#0284c7'),
      points: Number(profile.points) || 0
    }
    saveToStorage('duonest_current_user', currentUser.value)
  }

  const syncUserProfileWithAuth = (user: any): Promise<boolean> => {
    if (!user?.id || requiresVerifiedEmail(user) || isLoggingOut.value) return Promise.resolve(false)
    const pending = profileSyncInFlight
    if (pending && pending.uid === user.id) return pending.promise
    clearTimeout(restoreTimer)
    isAuthLoading.value = true
    const promise = runProfileSync(user).finally(() => {
      if (profileSyncInFlight?.promise !== promise) return
      profileSyncInFlight = null
      // An account change during an await can also end a sync without a result.
      if (isAuthLoading.value && !isLoggingOut.value) scheduleRestoreRetry()
    })
    profileSyncInFlight = { uid: user.id, promise }
    return promise
  }

  const runProfileSync = async (user: any, refreshed = false): Promise<boolean> => {
    const bridge = getDb()
    const firebaseUser = bridge.auth.currentUser
    const stillSignedIn = () => !isLoggingOut.value && authUser.value?.id === user.id &&
      firebaseUser?.uid === user.id && bridge.auth.currentUser === firebaseUser
    try {
      if (!firebaseUser) return false
      await connectAccountSession(firebaseUser, expireSession)
      if (!stillSignedIn()) return false
      const member = await bridge.syncAccount(true)
      if (!stillSignedIn()) return false
      if (!member?.profile_id) throw new Error('Missing account profile')
      // Membership supplies both IDs. Read in parallel but expose neither
      // response until the session, profile and pair agree.
      const { profile_id, partnership_id } = member
      const [{ data: profile, error }, pair] = await Promise.all([
        withDeadline(12000, () => bridge.from('profiles', true).eq('id', profile_id).maybeSingle().executeFetch()),
        partnership_id ? withDeadline(12000, () => options.readPartnership(partnership_id, profile_id, true)) : undefined
      ])
      if (!stillSignedIn()) return false
      if (error) throw error
      if (profile?.auth_user_id !== user.id || !profile.pairing_code ||
          (profile.partnership_id || null) !== member.partnership_id) throw new Error('Profile membership is not ready')
      if (partnership_id && !pair) throw new Error('Partnership data is not ready')

      purgeShoppingOutboxes(user.id, member.partnership_id
        ? { keepPartnershipId: member.partnership_id, keepProfileId: profile.id }
        : undefined)
      if (partnership.value && (partnership.value.id !== member.partnership_id || currentUser.value.id !== profile.id)) {
        clearAllDuoState()
      }
      hydrateCurrentUserFromProfile(profile, user)
      if (pair) options.storePartnership(pair.nest, pair.partner, firebaseUser.uid)
      if (!stillSignedIn()) return false
      if (currentUser.value.partnership_id !== member.partnership_id) throw new Error('Membership changed during loading')
      retryDelay = 1500
      authRestoreFailed.value = false
      isAuthLoading.value = false
      if (partnership_id && (import.meta.dev || isNativeApp())) {
        options.startRealtime(partnership_id, { profile_id, partnership_id })
      }
      return true
    } catch (error) {
      if (!stillSignedIn()) return false
      const { status, message } = (error ?? {}) as { status?: number; message?: string }
      if (sessionRejected(error) || (status === 401 && refreshed)) {
        await expireSession()
      } else if (status === 401) {
        // A cached ID token may have expired. Recheck both the device and membership with a fresh one.
        try {
          await withDeadline(12000, () => firebaseUser.getIdToken(true))
        } catch (refreshError) {
          if (stillSignedIn() && sessionRejected(refreshError)) await expireSession()
          return false
        }
        if (stillSignedIn()) return runProfileSync(user, true)
      } else if (status === 400 || message === 'unauthorized_app') {
        // Repeating an invalid request or using an unrecognised client cannot repair the session.
        authRestoreFailed.value = true
      }
      return false
    }
  }

  const signInWithEmail = async (email: string, password: string) => {
    const bridge = getDb()
    const cleanEmail = sanitizeEmail(email)

    if (!bridge) return { data: null, error: new Error('Brak połączenia z systemem') }
    if (!cleanEmail) return { data: null, error: new Error('Wprowadź adres e-mail') }
    if (cleanEmail.length > 254 || password.length > 4096) {
      return { data: null, error: new Error('Adres e-mail lub hasło jest za długie.') }
    }

    if (loginLockoutUntil.value > Date.now()) {
      const waitSec = Math.ceil((loginLockoutUntil.value - Date.now()) / 1000)
      return { data: null, error: new Error(`Zbyt wiele nieudanych prób logowania. Odczekaj ${waitSec} s przed kolejną próbą.`) }
    }

    try {
      const result = await bridge.auth.signInWithPassword({ email: cleanEmail, password })

      const { data, error } = result
      if (error || !data?.session || !data?.user) {
        loginFailures.value++
        if (loginFailures.value >= 5) loginLockoutUntil.value = Date.now() + 30000
        const friendlyMessage = translateAppError(error || 'Nieprawidłowy login lub hasło')
        return { data: null, error: new Error(friendlyMessage) }
      }

      loginFailures.value = 0
      loginLockoutUntil.value = 0
      acceptSession(data.session, true)
      return { data: { user: data.user, session: data.session }, error: null }
    } catch (err: any) {
      const friendlyMessage = translateAppError(err)
      return { data: null, error: new Error(friendlyMessage) }
    }
  }

  const signUpWithEmail = async (email: string, password: string, name?: string) => {
    const bridge = getDb()
    if (!bridge) return { data: null, error: new Error('Brak połączenia z systemem') }
    const cleanEmail = sanitizeEmail(email)
    const cleanName = (name || '').trim().slice(0, 60) || 'Użytkownik'

    if (!cleanEmail || cleanEmail.length > 254 || !cleanEmail.includes('@')) {
      return { data: null, error: new Error('Wprowadź prawidłowy adres e-mail.') }
    }
    if (password.length < 6) {
      return { data: null, error: new Error('Hasło musi mieć co najmniej 6 znaków.') }
    }
    if (password.length > 4096) {
      return { data: null, error: new Error('Hasło jest za długie.') }
    }

    try {
      const { data, error } = await bridge.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: { name: cleanName }
        }
      })

      if (error) {
        return { data: null, error: appErrorWithMessage(translateAppError(error)) }
      }

      if (data?.user) trackDuoSignup(data.user.id, 'email')
      if (data?.session && data?.user) {
        acceptSession(data.session, true)
      }

      return {
        data: {
          needsEmailVerification: !data?.user?.email_confirmed_at,
          email: cleanEmail,
          session: data?.session,
          user: data?.user
        },
        error: null
      }
    } catch (err: any) {
      return { data: null, error: appErrorWithMessage(translateAppError(err)) }
    }
  }

  const unsubscribeDevicePush = async () => {
    if (typeof window === 'undefined') return
    if (isNativeApp()) {
      await detachNativePushOnLogout()
      return
    }
    if (!('serviceWorker' in navigator)) return
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.getRegistration(),
        new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 2000))
      ])
      const sub = await reg?.pushManager?.getSubscription()
      if (!sub) return
      const token = await getDb()?.auth?.currentUser?.getIdToken?.().catch(() => null)
      if (token) {
        await $fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: { endpoint: sub.endpoint },
          timeout: 4000
        }).catch(() => {})
      }
      await sub.unsubscribe().catch(() => {})
    } catch (_) {}
  }

  const expireSession = async () => {
    if (!deletionInFlight) await endSession(undefined, true)
  }

  const endSession = async (deletionStatus?: AccountDeletionResult, expired = false) => {
    if (isLoggingOut.value) return
    isLoggingOut.value = true
    clearTimeout(restoreTimer)
    let pushTimeout: ReturnType<typeof setTimeout> | undefined
    try {
      const bridge = getDb()
      const account = bridge.auth.currentUser
      // Network cleanup must not prevent the local Firebase session from signing out.
      await Promise.race([
        Promise.allSettled([closeLocalAccountSession(), unsubscribeDevicePush(), revokeWidgetAccess(), stopDuoLocation(true), stopLocationHistory()]),
        new Promise<void>(resolve => { pushTimeout = setTimeout(resolve, 2500) })
      ])
      if (bridge.auth.currentUser && bridge.auth.currentUser !== account) {
        isAuthLoading.value = true
        return
      }
      const result = await withDeadline(12000, async () => await bridge.auth.signOut())
      if (result?.error && bridge.auth.currentUser) throw result.error

      disconnectAccountSession(true)
      profileSyncInFlight = null
      acceptSession(null, false)
      if (typeof window !== 'undefined' && window.location.pathname !== '/welcome') {
        if (expired) {
          try { sessionStorage.setItem(SESSION_EXPIRED_NOTICE, '1') } catch { /* Storage may be disabled. */ }
        }
        if (deletionStatus) {
          try { localStorage.setItem(ACCOUNT_DELETION_RECEIPT_KEY, JSON.stringify(deletionStatus)) } catch (_) {}
        }
        window.location.replace('/welcome')
      } else if (expired) {
        options.triggerToast('Sesja wygasła', { type: 'warning' })
      }
    } catch {
      if (expired) {
        isAuthLoading.value = true
        authRestoreFailed.value = true
      } else options.triggerToast('Błąd wylogowania', { type: 'warning' })
    } finally {
      clearTimeout(pushTimeout)
      isLoggingOut.value = false
      if (isAuthLoading.value) scheduleRestoreRetry()
    }
  }

  const signOutUser = async () => {
    if (!deletionInFlight) await endSession()
  }

  const deleteUserAccount = async (password: string) => {
    if (isLoggingOut.value || deletionInFlight) throw new Error('auth/requires-recent-login')
    const bridge = getDb()
    const account = bridge.auth.currentUser
    if (!account) throw new Error('auth/requires-recent-login')
    deletionInFlight = true
    try {
      const deletionStatus = await bridge.deleteAccount(password)
      purgeShoppingOutboxes(account.uid)
      if (!bridge.auth.currentUser || bridge.auth.currentUser.uid === account.uid) {
        await endSession(deletionStatus)
      }
    } finally {
      deletionInFlight = false
    }
  }

  const requestPasswordReset = async (email: string) => {
    const bridge = getDb()
    if (!bridge) return { data: null, error: new Error('Brak połączenia z systemem') }
    const cleanEmail = sanitizeEmail(email)
    if (!cleanEmail) return { data: null, error: new Error('Wprowadź adres e-mail.') }

    try {
      const { error } = await bridge.auth.resetPasswordForEmail(cleanEmail)
      if (error) {
        return { data: null, error: appErrorWithMessage(translateAppError(error)) }
      }
      return { data: { success: true }, error: null }
    } catch (err) {
      return { data: null, error: appErrorWithMessage(translateAppError(err)) }
    }
  }

  /**
   * Sets a new password.
   * - With `oobCode` (Firebase reset link): confirms the reset, then signs in.
   * - Without it: changes the password of the signed-in user.
   */
  const completePasswordReset = async (password: string, email?: string, _accessToken?: string, oobCode?: string) => {
    if (password.length > 4096) return { data: null, error: new Error('Hasło jest za długie.') }
    const bridge = getDb()
    if (!bridge) return { data: null, error: new Error('Brak połączenia z systemem') }
    try {
      if (oobCode) {
        const { error: resetError } = await bridge.auth.confirmPasswordReset(oobCode, password)
        if (resetError) {
          return { data: null, error: appErrorWithMessage(translateAppError(resetError)) }
        }
        const cleanEmail = sanitizeEmail(email || '')
        if (cleanEmail) {
          try {
            await bridge.auth.signInWithPassword({ email: cleanEmail, password })
          } catch (_) {}
        }
        return { data: { success: true }, error: null }
      }

      const { error } = await bridge.auth.updateUser({ password })
      if (error) {
        return { data: null, error: appErrorWithMessage(translateAppError(error)) }
      }
      return { data: { success: true }, error: null }
    } catch (err) {
      return { data: null, error: appErrorWithMessage(translateAppError(err)) }
    }
  }

  const changeUserPassword = async (newPassword: string) => {
    return completePasswordReset(newPassword)
  }

  /** Re-reads the Firebase user; returns true once the e-mail address is verified. */
  const refreshEmailVerification = async (): Promise<boolean> => {
    const bridge = getDb()
    const account = bridge.auth.currentUser
    if (!account || !bridge.auth.reloadUser) return false
    const { data, error } = await bridge.auth.reloadUser()
    if (error || data?.user?.id !== account.uid || bridge.auth.currentUser !== account ||
        authUser.value?.id !== account.uid || isLoggingOut.value) return false
    if (data.user.email_confirmed_at) trackDuoEmailVerified(data.user.id)
    authUser.value = data.user
    if (authSession.value?.user?.id === account.uid) {
      authSession.value = { ...authSession.value, user: data.user }
    }
    if (data.user.email_confirmed_at && currentUser.value.auth_user_id !== data.user.id) {
      void syncUserProfileWithAuth(data.user)
    }
    return Boolean(data.user.email_confirmed_at)
  }

  /** Applies the oobCode from a verification e-mail (mode=verifyEmail). */
  const confirmEmailVerification = async (oobCode: string) => {
    const bridge = getDb()
    if (!bridge) return { data: null, error: new Error('Brak połączenia z systemem') }
    const { data, error } = await bridge.auth.applyEmailVerificationCode(oobCode)
    if (error) return { data: null, error: appErrorWithMessage(translateAppError(error)) }
    // Same browser as the session → refresh it so the gate opens immediately
    try { await bridge.auth.authStateReady?.() } catch (_) {}
    if (bridge.auth.currentUser) await refreshEmailVerification().catch(() => false)
    return { data: { email: sanitizeEmail(data?.email || '') }, error: null }
  }

  const resendVerificationEmail = async () => {
    const bridge = getDb()
    if (!bridge) return { data: null, error: new Error('Brak połączenia z systemem') }
    try {
      const { error } = await bridge.auth.sendEmailVerification()
      if (error) return { data: null, error: appErrorWithMessage(translateAppError(error)) }
      return { data: { success: true }, error: null }
    } catch (err) {
      return { data: null, error: appErrorWithMessage(translateAppError(err)) }
    }
  }

  return {
    initializeClientState,
    retrySessionRestore,
    syncUserProfileWithAuth,
    signInWithEmail,
    signUpWithEmail,
    signOutUser,
    deleteUserAccount,
    requestPasswordReset,
    completePasswordReset,
    changeUserPassword,
    refreshEmailVerification,
    confirmEmailVerification,
    resendVerificationEmail,
    clearAllDuoState
  }
}
