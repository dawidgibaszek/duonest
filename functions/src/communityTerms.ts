import type { Firestore } from 'firebase-admin/firestore'
import { DuoDataError } from './partnershipAccess'

export const COMMUNITY_TERMS_VERSION = 1
export const communityTermsRef = (db: Firestore, uid: string) => db.collection('community_terms').doc(uid)

export async function requireCommunityTerms(db: Firestore, uid: string) {
  const terms = await communityTermsRef(db, uid).get()
  if (terms.get('version') !== COMMUNITY_TERMS_VERSION) {
    throw new DuoDataError(403, 'Zaakceptuj regulamin DuoNest w aktualnej wersji aplikacji.')
  }
}

// Keep in sync with the Firestore text validator for SDK writes.
const prohibitedText = /(?:^|[^\p{L}\p{N}])(?:zabiję\s+cię|zabije\s+cie|zamorduję\s+cię|zamorduje\s+cie|zgwałcę\s+cię|zgwalce\s+cie|kill\s+yourself)(?=$|[^\p{L}\p{N}])/iu

export function checkCommunityText(value: unknown): void {
  if (typeof value === 'string' && prohibitedText.test(value)) {
    throw new DuoDataError(400, 'Ten tekst zawiera niedozwolone sformułowanie. Zmień jego treść i spróbuj ponownie.')
  }
  if (Array.isArray(value)) value.forEach(checkCommunityText)
  else if (value && typeof value === 'object') Object.values(value).forEach(checkCommunityText)
}

export function userBlockRef(db: Firestore, ownerUid: string, targetUid: string) {
  return db.collection('user_blocks').doc(ownerUid).collection('blocked_users').doc(targetUid)
}
