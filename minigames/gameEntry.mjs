import { setTimeout as delay } from 'node:timers/promises'
import { ErrorCode, ServerError } from '@colyseus/core'
import { getFirestore, GrpcStatus } from 'firebase-admin/firestore'
import { requirePartnership } from '../functions/src/partnershipAccess.ts'
import { calculatePetCare, createPetCareState, PET_LIMITS } from '../functions/src/petCare.ts'
import { MEMORY_ENTRY_ENERGY, MEMORY_INSUFFICIENT_ENERGY } from './memoryRules.ts'

const receiptTtlMs = 7 * 24 * 60 * 60_000
export const gameLeaseMs = 60_000
export const pendingGamesCollection = 'minigame_pending'
const retryableTransactionErrors = new Set([
  GrpcStatus.ABORTED, GrpcStatus.DEADLINE_EXCEEDED, GrpcStatus.INTERNAL,
  GrpcStatus.RESOURCE_EXHAUSTED, GrpcStatus.UNAVAILABLE, GrpcStatus.UNKNOWN,
  409
])

export async function retryGameTransaction(write, { attempts = 2, onRetry, wait = delay } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write()
    } catch (error) {
      if (attempt >= attempts || !retryableTransactionErrors.has(error?.code)) throw error
      onRetry?.()
      // Reuse the receipt in each transaction so even an ambiguous commit is applied once.
      await wait(750 * 2 ** (attempt - 1))
    }
  }
}

export function currentPetCare(stored, now) {
  const initial = createPetCareState(now)
  return calculatePetCare({ ...initial, ...stored, stats: { ...initial.stats, ...stored?.stats } }, now)
}

export function requireEntryEnergy(state) {
  if (state.stats.energy < MEMORY_ENTRY_ENERGY) {
    throw new ServerError(MEMORY_INSUFFICIENT_ENERGY, 'Not enough pet energy')
  }
}

// Receipts written before the price change were charged 10 energy.
export function refundEntryEnergy(state, entryEnergy = 10) {
  state.stats.energy = Math.min(PET_LIMITS.full, state.stats.energy + entryEnergy)
  state.revision++
}

export function chargeGameEntry({ uid, partnershipId, receiptId, canStart, game, mode }) {
  const db = getFirestore()
  const pairRef = db.collection('partnerships').doc(partnershipId)
  const receiptRef = pairRef.collection('pet_care_requests').doc(receiptId)
  return db.runTransaction(async tx => {
    const access = await requirePartnership(tx, db, uid)
    if (access.partnershipId !== partnershipId || !access.partnership.partner1_id || !access.partnership.partner2_id) {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
    }
    const receipt = (await tx.get(receiptRef)).data()
    if (receipt) return !receipt.completed
    if (!canStart()) return false
    const now = Date.now()
    const state = currentPetCare(access.partnership.pet_care, now)
    requireEntryEnergy(state)
    state.stats.energy -= MEMORY_ENTRY_ENERGY
    state.revision++
    tx.update(pairRef, { pet_care: state })
    tx.create(receiptRef, {
      profileId: access.profileId, entryEnergy: MEMORY_ENTRY_ENERGY, expires_at: new Date(now + receiptTtlMs),
      ...(game ? { game } : {}),
      ...(mode === 'solo' ? { soloOwnerUid: uid } : {})
    })
    if (game) tx.create(db.collection(pendingGamesCollection).doc(receiptId), {
      partnershipId, recoverAt: new Date(now + gameLeaseMs)
    })
    return true
  })
}

export function cancelGameEntry({ partnershipId, receiptId, game }) {
  const db = getFirestore()
  const pairRef = db.collection('partnerships').doc(partnershipId)
  const receiptRef = pairRef.collection('pet_care_requests').doc(receiptId)
  return db.runTransaction(async tx => {
    const [pair, snapshot] = await tx.getAll(pairRef, receiptRef)
    const pendingRef = db.collection(pendingGamesCollection).doc(receiptId)
    if (!pair.get('partner1_id') || !pair.get('partner2_id')) {
      if (game) tx.delete(pendingRef)
      return
    }
    const receipt = snapshot.data()
    if (receipt?.completed) return
    if (game) tx.delete(pendingRef)

    const now = Date.now()
    if (!receipt) {
      // Recording cancellation also prevents an unresolved charge from committing later.
      tx.create(receiptRef, { completed: true, expires_at: new Date(now + receiptTtlMs) })
      return
    }

    const state = currentPetCare(pair.get('pet_care'), now)
    refundEntryEnergy(state, receipt.entryEnergy)
    tx.update(pairRef, { pet_care: state })
    tx.update(receiptRef, { completed: true })
  })
}
