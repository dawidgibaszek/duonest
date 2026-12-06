import { Capacitor, registerPlugin } from '@capacitor/core'
import { shallowRef } from 'vue'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import type { DuoDoodle } from '~/types/duo'
import type { PetSpecies } from '~/functions/src/petSpecies'

export interface DuoWidgetSession {
  uid?: string
  profileId?: string
  partnershipId?: string
  partnerName?: string
  credential?: string
}

interface DuoWidgetPlugin {
  setSession(session: DuoWidgetSession): Promise<void>
  setPet(options: Required<Pick<DuoWidgetSession, 'uid' | 'profileId' | 'partnershipId'>> & {
    pet: { name: string; mood: string; animation: number; sleeping: boolean; room?: string; species: PetSpecies; revision: number } | null
  }): Promise<void>
  hasPetWidget(): Promise<{ installed: boolean; motionKey?: string; sleepMotionKey?: string }>
  setPetPortrait(options: Required<Pick<DuoWidgetSession, 'uid' | 'profileId' | 'partnershipId'>> & {
    frames: string[]; animation: number; motionKey: string; offset: number; total: number; fromScreen?: boolean
  }): Promise<{ saved: boolean }>
  setDoodle(options: {
    uid: string
    profileId: string
    partnershipId: string
    doodle: Pick<DuoDoodle, 'id' | 'updated_at' | 'author_name' | 'strokes'> | null
  }): Promise<void>
  refresh?(): Promise<void>
  refreshLocation(): Promise<void>
  hasReadAccess(options: { uid: string; partnershipId: string }): Promise<{ valid: boolean }>
  getPushToken(): Promise<{ token?: string; environment?: 'production' | 'development' }>
}

export const DuoWidget = registerPlugin<DuoWidgetPlugin>('DuoWidget')
export const nativeWidgetSession = shallowRef<string | null>(null)
export const IOS_WIDGET_CREDENTIAL_KEY = 'duonest_widget_read_credential'
export const UPLOADED_WIDGET_PUSH_KEY = 'duonest_widget_push_token'
const WIDGET_REVOCATION_PREFIX = 'duonest_widget_revoke:'
const WIDGET_SESSION_LIFETIME = 14 * 24 * 60 * 60_000
let revocationsInFlight: Promise<PromiseSettledResult<void>[]> | undefined

export function getWidgetCredential(uid: string): string {
  const stored = localStorage.getItem(IOS_WIDGET_CREDENTIAL_KEY)?.split(':')
  if (stored?.[0] === uid && stored[1]) return stored[1]
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
    byte.toString(16).padStart(2, '0')).join('')
  localStorage.setItem(IOS_WIDGET_CREDENTIAL_KEY, `${uid}:${token}`)
  return token
}

export function queueWidgetRevocation(token: string) {
  if (/^[a-f0-9]{64}$/.test(token)) {
    const key = WIDGET_REVOCATION_PREFIX + token
    localStorage.setItem(key, String(Math.max(Date.now(), Number(localStorage.getItem(key)) + 1)))
  }
  return revocationsInFlight ? revocationsInFlight.then(() => retryWidgetRevocations()) : retryWidgetRevocations()
}

export async function revokeWidgetAccess() {
  if (!Capacitor.isNativePlatform()) return
  const bridge = getFirebaseBridge()
  const token = localStorage.getItem(IOS_WIDGET_CREDENTIAL_KEY)?.split(':')[1]
  localStorage.removeItem(IOS_WIDGET_CREDENTIAL_KEY)
  localStorage.removeItem(UPLOADED_WIDGET_PUSH_KEY)
  const clear = DuoWidget.setSession({})
  const remote = async () => {
    await Promise.allSettled([
      token ? queueWidgetRevocation(token) : retryWidgetRevocations(),
      Capacitor.getPlatform() === 'ios' ? DuoWidget.getPushToken().then(({ token: widgetPushToken }) =>
        widgetPushToken ? bridge.callApi('/api/push/unsubscribe', { widgetPushToken }) : null) : null
    ])
  }
  await Promise.allSettled([clear, remote()])
}

export function retryWidgetRevocations() {
  if (revocationsInFlight) return revocationsInFlight
  const keys = Object.keys(localStorage).filter(key => key.startsWith(WIDGET_REVOCATION_PREFIX))
  revocationsInFlight = Promise.allSettled(keys.map(async key => {
    const queuedAt = localStorage.getItem(key)
    if (Date.now() - Number(queuedAt) <= WIDGET_SESSION_LIFETIME) {
      const token = key.slice(WIDGET_REVOCATION_PREFIX.length)
      const response = await fetch('/api/widget/session', {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
        redirect: 'error', signal: AbortSignal.timeout(8_000)
      })
      if (response.status !== 204) return
    }
    if (localStorage.getItem(key) === queuedAt) localStorage.removeItem(key)
  })).finally(() => { revocationsInFlight = undefined })
  return revocationsInFlight
}
