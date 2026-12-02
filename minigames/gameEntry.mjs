import { ErrorCode, ServerError } from '@colyseus/core'
import { getFirestore } from 'firebase-admin/firestore'
import { requirePartnership } from '../functions/src/partnershipAccess.ts'
import { calculatePetCare, createPetCareState, PET_LIMITS } from '../functions/src/petCare.ts'
import { MEMORY_ENTRY_ENERGY, MEMORY_INSUFFICIENT_ENERGY } from './memoryRules.ts'

const receiptTtlMs = 7 * 24 * 60 * 60_000

export function currentPetCare(stored, now) {
  const initial = createPetCareState(now)
  return calculatePetCare({ ...initial, ...stored, stats: { ...initial.stats, ...stored?.stats } }, now)
}

export function requireEntryEnergy(state) {
  if (state.stats.energy < MEMORY_ENTRY_ENERGY) {
    throw new ServerError(MEMORY_INSUFFICIENT_ENERGY, 'Not enough pet energy')
  }
}

export function refundEntryEnergy(state) {
  state.stats.energy = Math.min(PET_LIMITS.full, state.stats.energy + MEMORY_ENTRY_ENERGY)
  state.revision++
}

export function chargeGameEntry({ uid, partnershipId, receiptId, canStart }) {
  const db = getFirestore()
  const pairRef = db.collection('partnerships').doc(partnershipId)
  const receiptRef = pairRef.collection('pet_care_requests').doc(receiptId)
  return db.runTransaction(async tx => {
    const access = await requirePartnership(tx, db, uid)
    if (access.partnershipId !== partnershipId || !access.partnership.partner1_id || !access.partnership.partner2_id) {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
    }
    if ((await tx.get(receiptRef)).exists) return true
    if (!canStart()) return false
    const now = Date.now()
    const state = currentPetCare(access.partnership.pet_care, now)
    requireEntryEnergy(state)
    state.stats.energy -= MEMORY_ENTRY_ENERGY
    state.revision++
    tx.update(pairRef, { pet_care: state })
    tx.create(receiptRef, { profileId: access.profileId, expires_at: new Date(now + receiptTtlMs) })
    return true
  })
}
