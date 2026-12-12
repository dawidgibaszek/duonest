import { getFirebaseBridge } from './useFirebaseBridge'
import { withDeadline } from '~/utils/asyncDeadline'

let acceptedUid: string | undefined
let acceptanceRead: { uid: string; result: Promise<{ accepted: boolean; version: number }> } | undefined

export async function readCommunityTerms(uid: string) {
  if (acceptedUid === uid) return { accepted: true, version: 0 }
  if (acceptanceRead?.uid === uid) return acceptanceRead.result
  const result = withDeadline(12000, signal =>
    getFirebaseBridge().callApi<{ accepted: boolean; version: number }>('/api/community', { action: 'terms' }, signal))
  acceptanceRead = { uid, result }
  try {
    const status = await result
    if (status.accepted) acceptedUid = uid
    return status
  } finally {
    if (acceptanceRead?.result === result) acceptanceRead = undefined
  }
}

export async function acceptCommunityTerms(uid: string, version: number) {
  const result = await getFirebaseBridge().callApi<{ accepted: boolean }>('/api/community', { action: 'accept', accepted: true, version })
  if (!result.accepted) throw new Error('Zapis akceptacji nie został potwierdzony.')
  acceptedUid = uid
}
