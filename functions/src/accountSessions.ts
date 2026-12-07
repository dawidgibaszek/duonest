import type { Firestore } from 'firebase-admin/firestore'
import { DuoDataError } from './partnershipAccess'

const SESSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const DEVICE_KINDS = ['phone', 'tablet', 'computer', 'unknown'] as const
const TOUCH_INTERVAL_MS = 60_000

type DeviceKind = typeof DEVICE_KINDS[number]

interface AccountSession {
  authTime: number
  name: string
  kind: DeviceKind
  createdAt: number
  lastActiveAt: number
  endedAt: number | null
}

function sessionId(value: unknown): string {
  if (typeof value !== 'string' || !SESSION_ID.test(value)) {
    throw new DuoDataError(400, 'Nieprawidłowy identyfikator sesji.')
  }
  return value
}

function readDevice(value: unknown) {
  if (typeof value !== 'object' || value === null || !('name' in value) || !('kind' in value) ||
      typeof value.name !== 'string' || !DEVICE_KINDS.some(kind => kind === value.kind)) {
    throw new DuoDataError(400, 'Nieprawidłowe dane urządzenia.')
  }
  const name = value.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  if (!name || name.length > 100) throw new DuoDataError(400, 'Nieprawidłowa nazwa urządzenia.')
  return { name, kind: value.kind as DeviceKind }
}

export async function manageAccountSessions(
  db: Firestore,
  user: { uid: string; auth_time: number },
  body: { action?: unknown; sessionId?: unknown; targetId?: unknown; device?: unknown }
) {
  if (!Number.isSafeInteger(user.auth_time) || user.auth_time <= 0) {
    throw new DuoDataError(401, 'Zaloguj się ponownie i spróbuj jeszcze raz.')
  }

  const id = sessionId(body.sessionId)
  const devices = db.collection('account_sessions').doc(user.uid).collection('devices')
  const currentRef = devices.doc(id)

  switch (body.action) {
    case 'touch': {
      const { name, kind } = readDevice(body.device)
      return db.runTransaction(async tx => {
        const now = Date.now()
        const current = (await tx.get(currentRef)).data() as AccountSession | undefined
        if (current && (current.endedAt !== null || current.authTime !== user.auth_time)) {
          throw new DuoDataError(403, 'account_session_ended')
        }
        if (!current) {
          const record: AccountSession = {
            authTime: user.auth_time, name, kind, createdAt: now, lastActiveAt: now, endedAt: null
          }
          tx.create(currentRef, record)
        } else if (now - current.lastActiveAt >= TOUCH_INTERVAL_MS || name !== current.name || kind !== current.kind) {
          tx.update(currentRef, { name, kind, lastActiveAt: now })
        }
        return { active: true }
      })
    }

    case 'list':
      return db.runTransaction(async tx => {
        const current = (await tx.get(currentRef)).data() as AccountSession | undefined
        if (!current || current.endedAt !== null || current.authTime !== user.auth_time) {
          throw new DuoDataError(403, 'account_session_ended')
        }
        const snapshot = await tx.get(devices.where('endedAt', '==', null))
        return {
          sessions: snapshot.docs.map(doc => {
            const { name, kind, lastActiveAt, createdAt } = doc.data() as AccountSession
            return { id: doc.id, name, kind, lastActiveAt, createdAt }
          }).sort((a, b) => b.lastActiveAt - a.lastActiveAt || b.createdAt - a.createdAt)
        }
      }, { readOnly: true })

    case 'end': {
      const targetId = sessionId(body.targetId)
      const targetRef = devices.doc(targetId)
      return db.runTransaction(async tx => {
        const current = (await tx.get(currentRef)).data() as AccountSession | undefined
        if (!current || current.authTime !== user.auth_time) {
          throw new DuoDataError(403, 'account_session_ended')
        }
        if (current.endedAt !== null) {
          if (targetId === id) return { ok: true }
          throw new DuoDataError(403, 'account_session_ended')
        }
        const target = targetId === id ? current : (await tx.get(targetRef)).data() as AccountSession | undefined
        if (!target) throw new DuoDataError(404, 'Sesja nie istnieje.')
        if (target.endedAt === null) tx.update(targetRef, { endedAt: Date.now() })
        return { ok: true }
      })
    }

    default:
      throw new DuoDataError(400, 'Nieprawidłowa operacja na sesji.')
  }
}
