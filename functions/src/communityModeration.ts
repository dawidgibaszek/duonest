import type { Auth } from 'firebase-admin/auth'
import { FieldValue, type Firestore } from 'firebase-admin/firestore'
import { accountDeletionRef, blockPartnership, disconnectPartnership } from './duoAccount'
import { COMMUNITY_TERMS_VERSION, communityTermsRef, userBlockRef } from './communityTerms'
import { documentId, DuoDataError, requirePartnership } from './partnershipAccess'
import { sha256Hex } from './sha256'
import { findAuthUser } from './authUser'

const reportAreas = ['profile', 'drawing', 'note', 'lists', 'other']
const reportReasons = ['harassment', 'sexual', 'violence', 'privacy', 'other']
const reportRef = (db: Firestore, id: string) => db.collection('community_reports').doc(id)
type Rtdb = Parameters<typeof disconnectPartnership>[1]

async function mirrorTerms(db: Firestore, rtdb: Rtdb, uid: string) {
  if (!rtdb) throw new DuoDataError(503, 'Nie udało się teraz potwierdzić akceptacji regulaminu.')
  const ref = rtdb.ref(`community_terms/${uid}`)
  await ref.set(COMMUNITY_TERMS_VERSION)
  if ((await accountDeletionRef(db, uid).get()).exists) {
    await ref.remove()
    throw new DuoDataError(403, 'Konto jest w trakcie usuwania.')
  }
}

export async function manageCommunity(db: Firestore, rtdb: Rtdb, uid: string, input: Record<string, unknown> = {}) {
  switch (input.action) {
    case 'terms': {
      const terms = await communityTermsRef(db, uid).get()
      const accepted = terms.get('version') === COMMUNITY_TERMS_VERSION
      if (accepted) await mirrorTerms(db, rtdb, uid)
      return { accepted, version: COMMUNITY_TERMS_VERSION }
    }
    case 'accept': {
      if (input.version !== COMMUNITY_TERMS_VERSION || input.accepted !== true) {
        throw new DuoDataError(400, 'Przeczytaj aktualny regulamin i potwierdź akceptację.')
      }
      if (!rtdb) throw new DuoDataError(503, 'Nie udało się teraz zapisać akceptacji regulaminu.')
      await db.runTransaction(async tx => {
        const [deletion, terms] = await tx.getAll(accountDeletionRef(db, uid), communityTermsRef(db, uid))
        if (deletion.exists) throw new DuoDataError(403, 'Konto jest w trakcie usuwania.')
        if (terms.get('version') !== COMMUNITY_TERMS_VERSION) {
          tx.set(terms.ref, { version: COMMUNITY_TERMS_VERSION, acceptedAt: FieldValue.serverTimestamp() })
        }
      })
      await mirrorTerms(db, rtdb, uid)
      return { accepted: true }
    }
    case 'report': {
      const pid = documentId(input.partnershipId)
      const requestId = documentId(input.requestId)
      if (!/^[a-f0-9-]{36}$/.test(requestId)) throw new DuoDataError(400, 'Nieprawidłowy identyfikator zgłoszenia.')
      const { kind, area, reason } = input
      const details = typeof input.details === 'string' ? input.details.trim() : ''
      if ((kind !== 'person' && kind !== 'content') || typeof reason !== 'string' || !reportReasons.includes(reason) ||
          (kind === 'content' && (typeof area !== 'string' || !reportAreas.includes(area))) ||
          details.length > 1000 || (kind === 'content' && !details)) {
        throw new DuoDataError(400, 'Wybierz powód i uzupełnij opis zgłoszenia.')
      }
      const id = sha256Hex(uid + ':' + requestId)
      return db.runTransaction(async tx => {
        const ref = reportRef(db, id)
        if ((await tx.get(ref)).exists) return { accepted: true }
        const { partnership, partnershipId, profileId } = await requirePartnership(tx, db, uid)
        if (pid !== partnershipId) throw new DuoDataError(409, 'Gniazdko nie jest już aktywne.')
        const peerId = documentId(partnership.partner1_id === profileId ? partnership.partner2_id : partnership.partner1_id)
        const peer = (await tx.get(db.collection('profiles').doc(peerId))).data()
        if (typeof peer?.auth_user_id !== 'string' || peer.auth_user_id === uid || peer.partnership_id !== pid) {
          throw new DuoDataError(409, 'Nie udało się potwierdzić drugiego konta w Gniazdku.')
        }
        tx.create(ref, {
          reporterUid: uid, targetUid: peer.auth_user_id, partnershipId,
          kind, area: kind === 'content' ? area : null, reason, details, status: 'pending', createdAt: FieldValue.serverTimestamp()
        })
        return { accepted: true }
      })
    }
    case 'block': {
      return blockPartnership(db, rtdb, uid, documentId(input.partnershipId))
    }
    case 'blocks': {
      const blocks = await db.collection('user_blocks').doc(uid).collection('blocked_users').orderBy('createdAt', 'desc').get()
      return { blocks: blocks.docs.map(doc => ({ id: doc.id, name: doc.get('name') ?? '', createdAt: doc.get('createdAt') })) }
    }
    case 'unblock': {
      await userBlockRef(db, uid, documentId(input.id)).delete()
      return { success: true }
    }
    default: throw new DuoDataError(400, 'Nieznana operacja.')
  }
}

export async function listCommunityReports(db: Firestore) {
  const queue = await db.collection('community_reports')
    .where('status', '==', 'pending').limit(100).get()
  return queue.docs.map(doc => {
    const data = doc.data()
    return { id: doc.id, kind: data.kind, area: data.area, reason: data.reason, details: data.details,
      createdAt: data.createdAt?.toDate().toISOString() }
  }).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
}

export async function reviewCommunityReport(
  db: Firestore, rtdb: Rtdb, auth: Auth, adminUid: string, rawId: unknown, action: unknown
) {
  if (action !== 'dismiss' && action !== 'disable') throw new DuoDataError(400, 'Nieznana decyzja.')
  const ref = reportRef(db, documentId(rawId))
  const finalStatus = action === 'disable' ? 'disabled' : 'dismissed'
  let target: string | undefined
  let account: Awaited<ReturnType<typeof findAuthUser>> = null
  if (action === 'disable') {
    const report = (await ref.get()).data()
    if (report?.status === finalStatus) return { success: true }
    if (report?.status !== 'pending') throw new DuoDataError(404, 'Zgłoszenie jest już zamknięte.')
    target = documentId(report.targetUid)
    account = await findAuthUser(auth, target)
    if (account) {
      if (target === adminUid || account.customClaims?.duoAdmin || account.customClaims?.duoAdminViewer) {
        throw new DuoDataError(409, 'Tego konta nie można wstrzymać z panelu zgłoszeń.')
      }
      if (!rtdb) throw new DuoDataError(503, 'Nie można teraz wstrzymać konta.')
    }
  }
  const complete = await db.runTransaction(async tx => {
    const report = (await tx.get(ref)).data()
    if (report?.status === finalStatus) return true
    if (report?.status !== 'pending') throw new DuoDataError(404, 'Zgłoszenie jest już zamknięte.')
    if (action === 'dismiss') {
      if (report.disableRequestedBy) throw new DuoDataError(409, 'Wstrzymanie zgłoszonego konta jest w toku.')
      tx.update(ref, { status: finalStatus, reviewedAt: FieldValue.serverTimestamp(), reviewedBy: adminUid })
      return true
    }
    if (report.targetUid !== target) throw new DuoDataError(409, 'Zgłoszenie zostało zmienione.')
    if (!report.disableRequestedBy) tx.update(ref, { disableRequestedBy: adminUid })
    return false
  })

  if (!complete && target) {
    if (account && !account.disabled) {
      try {
        await auth.updateUser(target, { disabled: true })
      } catch (error) {
        if ((error as { code?: string })?.code !== 'auth/user-not-found') throw error
      }
    }
    if (account) await disconnectPartnership(db, rtdb, { uid: target })
    await db.runTransaction(async tx => {
      const report = (await tx.get(ref)).data()
      if (report?.status !== 'pending' || !report.disableRequestedBy || report.targetUid !== target) return
      tx.update(ref, {
        status: finalStatus, reviewedAt: FieldValue.serverTimestamp(), reviewedBy: report.disableRequestedBy,
        disableRequestedBy: FieldValue.delete()
      })
    })
  }
  return { success: true }
}
