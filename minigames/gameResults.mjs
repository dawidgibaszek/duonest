import { randomInt } from 'node:crypto'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { markPetInteraction, PET_LIMITS } from '../functions/src/petCare.ts'
import { readPetWallet } from '../functions/src/petWallet.ts'
import { currentPetCare, gameLeaseMs, pendingGamesCollection, refundEntryEnergy } from './gameEntry.mjs'

export function rollHappinessReward() {
  return randomInt(20, 41)
}

export function rewardPetHappiness(storedCare, points, profileId) {
  const care = currentPetCare(storedCare, Date.now())
  care.stats.happiness = Math.min(PET_LIMITS.full, care.stats.happiness + points)
  markPetInteraction(care, 'play', profileId)
  return care
}

function gameRefs(db, { partnershipId, receiptId }) {
  const pairRef = db.collection('partnerships').doc(partnershipId)
  return {
    pairRef,
    receiptRef: pairRef.collection('pet_care_requests').doc(receiptId),
    pendingRef: db.collection(pendingGamesCollection).doc(receiptId)
  }
}

export async function renewGameLease(entry) {
  const db = getFirestore()
  const { pendingRef } = gameRefs(db, entry)
  await db.runTransaction(async tx => {
    const pending = await tx.get(pendingRef)
    if (pending.exists && !pending.get('queued')) {
      tx.update(pendingRef, { recoverAt: new Date(Date.now() + gameLeaseMs) })
    }
  })
}

export function saveGameProgress(entry, progress) {
  const db = getFirestore()
  const { pairRef, receiptRef } = gameRefs(db, entry)
  return db.runTransaction(async tx => {
    const [pair, snapshot] = await tx.getAll(pairRef, receiptRef)
    const receipt = snapshot.data()
    if (!receipt || !pair.get('partner1_id') || !pair.get('partner2_id')) throw new Error('Minigame receipt unavailable')
    if (receipt.completed || receipt.pendingResult) return receipt.coinsEarned ?? 0
    const wallet = readPetWallet(pair.get('pet_wallet'))
    const coins = additionalCoins(receipt, wallet, progress)
    const coinsEarned = (receipt.coinsEarned ?? 0) + coins
    if (coins) tx.update(pairRef, {
      pet_wallet: { ...wallet, coins: wallet.coins + coins }, pet_inventory_revision: FieldValue.increment(1)
    })
    tx.update(receiptRef, { coinsEarned, progress })
    return coinsEarned
  })
}

function additionalCoins(receipt, wallet, progress) {
  const due = Math.max(0, progress.coins - (receipt.coinsEarned ?? 0))
  const capacity = Number.MAX_SAFE_INTEGER - wallet.coins
  return Math.min(due, receipt.game === 'memory'
    ? Math.floor(capacity / progress.coinsPerUnit) * progress.coinsPerUnit : capacity)
}

export function queueGameResult(entry, result) {
  const db = getFirestore()
  const { receiptRef, pendingRef } = gameRefs(db, entry)
  return db.runTransaction(async tx => {
    const receipt = (await tx.get(receiptRef)).data()
    if (!receipt) throw new Error('Minigame receipt unavailable')
    if (receipt.completed || receipt.pendingResult) return
    tx.update(receiptRef, { pendingResult: result })
    tx.update(pendingRef, { queued: true, recoverAt: new Date() })
  })
}

export async function finishGameResult(entry, result) {
  await queueGameResult(entry, result)
  const saved = await settleGameResult(entry)
  if (!saved) throw new Error('Minigame result unavailable')
  return saved
}

export function settleGameResult(entry, viewerUid) {
  const db = getFirestore()
  const { pairRef, receiptRef, pendingRef } = gameRefs(db, entry)
  return db.runTransaction(async tx => {
    const [pair, snapshot, pending] = await tx.getAll(pairRef, receiptRef, pendingRef)
    const receipt = snapshot.data()
    if (viewerUid && receipt?.soloOwnerUid && receipt.soloOwnerUid !== viewerUid) return null
    if (pending.exists && pending.get('partnershipId') !== entry.partnershipId) return null
    if (!receipt || receipt.completed || !pair.get('partner1_id') || !pair.get('partner2_id')) {
      if (pending.exists) tx.delete(pendingRef)
      return receipt?.result ?? null
    }
    if (!pending.exists) return null
    if (!receipt.pendingResult && pending.get('recoverAt').toMillis() > Date.now()) return null

    const recovery = !receipt.pendingResult
    const { happiness = 0, diamonds: requestedDiamonds = 0, coinsPerUnit, coins: requestedCoins = 0, ...summary } =
      receipt.pendingResult ?? { ...receipt.progress, kind: 'abandoned', reason: 'server' }
    const wallet = readPetWallet(pair.get('pet_wallet'))
    const coins = requestedCoins ? additionalCoins(receipt, wallet, { coins: requestedCoins, coinsPerUnit }) : 0
    const diamonds = Math.min(requestedDiamonds, Number.MAX_SAFE_INTEGER - wallet.diamonds)
    const updates = {}
    if (coins || diamonds) {
      updates.pet_wallet = { coins: wallet.coins + coins, diamonds: wallet.diamonds + diamonds }
      updates.pet_inventory_revision = FieldValue.increment(1)
    }
    const energyRefunded = recovery && !receipt.progress
    if (energyRefunded) {
      const care = currentPetCare(pair.get('pet_care'), Date.now())
      refundEntryEnergy(care, receipt.entryEnergy)
      updates.pet_care = care
    } else if (happiness) {
      updates.pet_care = rewardPetHappiness(pair.get('pet_care'), happiness, receipt.profileId)
    }
    if (Object.keys(updates).length) tx.update(pairRef, updates)
    const result = {
      ...summary, ...(receipt.soloOwnerUid ? { mode: 'solo' } : {}),
      coins: (receipt.coinsEarned ?? 0) + coins, diamonds, energyRefunded
    }
    tx.update(receiptRef, { completed: true, result, pendingResult: null })
    tx.delete(pendingRef)
    return result
  })
}

export async function recoverDueGameResults() {
  const db = getFirestore()
  const due = await db.collection(pendingGamesCollection).where('recoverAt', '<=', new Date()).limit(25).get()
  const results = await Promise.allSettled(due.docs.map(doc => settleGameResult({
    partnershipId: doc.get('partnershipId'), receiptId: doc.id
  })))
  for (const result of results) {
    if (result.status === 'rejected') console.error('Could not recover minigame result:', result.reason)
  }
}

export async function readGameResult(entry, uid) {
  const saved = await settleGameResult(entry, uid)
  if (!saved) {
    const { receiptRef } = gameRefs(getFirestore(), entry)
    const receipt = (await receiptRef.get()).data()
    if (!receipt || (receipt.soloOwnerUid && receipt.soloOwnerUid !== uid) ||
        (receipt.completed && !receipt.result)) return { status: 'missing' }
    if (!receipt.result) return { status: 'pending' }
    return publicResult(receipt.result, uid)
  }
  return publicResult(saved, uid)
}

function publicResult({ scores, ...result }, uid) {
  return {
    status: 'finished',
    ...result,
    ownPairs: scores?.[uid] ?? 0,
    partnerPairs: Object.entries(scores ?? {}).find(([player]) => player !== uid)?.[1] ?? 0
  }
}
