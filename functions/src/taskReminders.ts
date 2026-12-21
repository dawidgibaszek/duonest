import type { Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore'
import type { Messaging } from 'firebase-admin/messaging'
import { documentId, DuoDataError } from './partnershipAccess'
import { notifyTaskReminder } from './pushCore'
import { isTaskPending } from './taskSchedule'

const LOOKBACK_MS = 60 * 60_000
const PAGE_SIZE = 50

function storedDocumentId(value: unknown): string | undefined {
  try {
    return documentId(value)
  } catch (error) {
    if (!(error instanceof DuoDataError)) throw error
  }
}

async function claimReminder(db: Firestore, candidate: QueryDocumentSnapshot, now: number): Promise<string[]> {
  const scheduledFor = candidate.get('reminder_at')
  if (typeof scheduledFor !== 'string' || candidate.get('reminder_sent_for') === scheduledFor) return []
  const scheduledTime = Date.parse(scheduledFor)
  if (!Number.isFinite(scheduledTime) || scheduledTime > now || scheduledTime < now - LOOKBACK_MS) return []

  return db.runTransaction(async tx => {
    const task = (await tx.get(candidate.ref)).data()
    if (!task || task.deleted_at || !isTaskPending(task, now) || task.reminder_at !== scheduledFor ||
        task.reminder_sent_for === scheduledFor) return []
    const pid = storedDocumentId(task.partnership_id)
    if (!pid) return []
    const pair = (await tx.get(db.doc(`partnerships/${pid}`))).data()
    const first = storedDocumentId(pair?.partner1_id)
    const second = storedDocumentId(pair?.partner2_id)
    if (!first || !second || first === second) return []

    const targets = task.assigned_to == null ? [first, second]
      : [first, second].filter(id => id === task.assigned_to)
    const recipients: string[] = []
    for (const id of targets) {
      const profile = (await tx.get(db.doc(`profiles/${id}`))).data()
      const uid = storedDocumentId(profile?.auth_user_id)
      if (!uid || profile?.partnership_id !== pid) continue
      const member = (await tx.get(db.doc(`members/${uid}`))).data()
      if (member?.profile_id === id && member.partnership_id === pid) recipients.push(id)
    }

    // Claim before contacting push providers so overlapping scheduler runs cannot send twice.
    if (recipients.length) tx.update(candidate.ref, { reminder_sent_for: scheduledFor })
    return recipients
  })
}

export async function sendDueTaskReminders(db: Firestore, messaging: Messaging, now = Date.now()) {
  const query = db.collection('tasks')
    .where('reminder_at', '>=', new Date(now - LOOKBACK_MS).toISOString())
    .where('reminder_at', '<=', new Date(now).toISOString())
    .orderBy('reminder_at')
    .limit(PAGE_SIZE)
  let cursor: QueryDocumentSnapshot | undefined
  do {
    const page = await (cursor ? query.startAfter(cursor) : query).get()
    for (const task of page.docs) {
      const recipients = await claimReminder(db, task, now)
      await Promise.all(recipients.map(id => notifyTaskReminder(db, messaging, id)))
    }
    cursor = page.size === PAGE_SIZE ? page.docs[page.size - 1] : undefined
  } while (cursor)
}
