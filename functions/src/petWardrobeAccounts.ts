import type { Auth, UserRecord } from 'firebase-admin/auth'
import { FieldPath, type Firestore } from 'firebase-admin/firestore'
import { documentId, DuoDataError } from './partnershipAccess'
import { PET_WARDROBE_ACCOUNT_STATUSES, type PetWardrobeAccountPage, type PetWardrobePair, type PetWardrobePairPage } from './petWardrobe'

const pageSize = 20
const batchSize = 200
const pairBatchSize = 40

function searchKey(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/ł/g, 'l')
}

function parseCursor(value: unknown): { token?: string; offset: number } {
  if (value === undefined) return { offset: 0 }
  if (typeof value === 'string' && value.length <= 4096 && /^[A-Za-z0-9_-]+$/.test(value)) {
    try {
      const { token, offset } = JSON.parse(Buffer.from(value, 'base64url').toString())
      if ((token === undefined || (typeof token === 'string' && token.length <= 3000)) &&
        Number.isInteger(offset) && offset >= 0 && offset < batchSize) return { token, offset }
    } catch {
      // Invalid cursors are rejected below.
    }
  }
  throw new DuoDataError(400, 'Nieprawidłowa strona listy kont.')
}

export function wardrobeAccountFilter(query: unknown) {
  if (query != null && (typeof query !== 'object' || Array.isArray(query))) {
    throw new DuoDataError(400, 'Nieprawidłowy filtr kont.')
  }
  const { q = '', status = 'all' } = (query ?? {}) as Record<string, unknown>
  if (typeof q !== 'string' || q.length > 254 || typeof status !== 'string' || !Object.hasOwn(PET_WARDROBE_ACCOUNT_STATUSES, status)) {
    throw new DuoDataError(400, 'Nieprawidłowy filtr kont.')
  }
  const needle = searchKey(q.trim())
  return (account: Partial<Pick<UserRecord, 'uid' | 'disabled' | 'emailVerified' | 'email' | 'displayName'>>, profileName?: string) => {
    const { uid, disabled, emailVerified, email, displayName } = account
    if ((status === 'active' && disabled !== false) || (status === 'disabled' && disabled !== true) ||
      (status === 'verified' && emailVerified !== true) || (status === 'unverified' && emailVerified !== false)) return false
    return !needle || [profileName, displayName, email, uid].some(value => value && searchKey(value).includes(needle))
  }
}

function nonemptyText(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export async function readPetWardrobePairBatch(
  db: Firestore, auth: Pick<Auth, 'getUsers'>, matches: ReturnType<typeof wardrobeAccountFilter>, after: string | null
): Promise<PetWardrobePairPage> {
  const ordered = db.collection('partnerships').orderBy(FieldPath.documentId())
  const snapshot = await (after ? ordered.startAfter(after) : ordered).limit(pairBatchSize + 1)
    .select('partner1_id', 'partner2_id', 'nest_name').get()
  const batch = snapshot.docs.slice(0, pairBatchSize)
  const entries = batch.flatMap(doc => {
    const first = doc.get('partner1_id')
    const second = doc.get('partner2_id')
    return typeof first === 'string' && typeof second === 'string' && first !== second &&
      first && second && !first.includes('/') && !second.includes('/')
      ? [{ doc, first, second }] : []
  })
  const profileIds = [...new Set(entries.flatMap(({ first, second }) => [first, second]))]
  const profiles = profileIds.length ? await db.getAll(...profileIds.map(id => db.collection('profiles').doc(id))) : []
  const byProfileId = new Map(profiles.map(doc => [doc.id, doc.data()]))
  const uids = [...new Set(profiles.flatMap(doc => {
    const uid = doc.get('auth_user_id')
    return typeof uid === 'string' && uid ? [uid] : []
  }))]
  const accounts = uids.length ? (await auth.getUsers(uids.map(uid => ({ uid })))).users : []
  const byUid = new Map(accounts.map(account => [account.uid, account]))

  const pairs: PetWardrobePair[] = []
  for (const { doc, first, second } of entries) {
    const member = (id: string) => {
      const profile = byProfileId.get(id)
      if (!profile || profile.partnership_id !== doc.id) return { name: null, email: null, matches: false }
      const uid = nonemptyText(profile.auth_user_id)
      const account = uid ? byUid.get(uid) : undefined
      const profileName = nonemptyText(profile.name)
      const email = account?.email || nonemptyText(profile.email)
      return {
        name: profileName || account?.displayName || null,
        email: email || null,
        matches: matches({
          uid, email, displayName: account?.displayName,
          disabled: account?.disabled, emailVerified: account?.emailVerified
        }, profileName)
      }
    }
    const one = member(first)
    const two = member(second)
    if (one.matches || two.matches) pairs.push({
      id: doc.id, name: nonemptyText(doc.get('nest_name')) ?? null,
      members: [{ name: one.name, email: one.email }, { name: two.name, email: two.email }]
    })
  }

  return { pairs, nextCursor: snapshot.size > pairBatchSize ? batch[batch.length - 1].id : null }
}

export async function listPetWardrobePairs(
  db: Firestore, auth: Pick<Auth, 'getUsers'>, query: Record<string, unknown>
): Promise<PetWardrobePairPage> {
  const matches = wardrobeAccountFilter(query)
  let cursor = query.cursor === undefined ? null : documentId(query.cursor)
  const pairs: PetWardrobePair[] = []
  do {
    const batch = await readPetWardrobePairBatch(db, auth, matches, cursor)
    for (const pair of batch.pairs) {
      if (pairs.length === pageSize) return { pairs, nextCursor: pairs[pairs.length - 1].id }
      pairs.push(pair)
    }
    cursor = batch.nextCursor
  } while (cursor)
  return { pairs, nextCursor: null }
}

export async function listPetWardrobeAccounts(
  auth: Pick<Auth, 'listUsers'>, query: Record<string, unknown>
): Promise<PetWardrobeAccountPage> {
  const matches = wardrobeAccountFilter(query)
  let { token, offset } = parseCursor(query.cursor)
  const users: PetWardrobeAccountPage['users'] = []

  do {
    const batch = await auth.listUsers(batchSize, token)
    for (let index = offset; index < batch.users.length; index++) {
      const account = batch.users[index]
      if (!matches(account)) continue
      const { uid, disabled, emailVerified, email = null, displayName = null } = account
      if (users.length === pageSize) {
        const nextCursor = Buffer.from(JSON.stringify({ token, offset: index })).toString('base64url')
        return { users, nextCursor }
      }
      users.push({ uid, disabled, emailVerified, email, displayName })
    }
    token = batch.pageToken
    offset = 0
  } while (token)

  return { users, nextCursor: null }
}
