import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { documentId, DuoDataError, type PartnershipAccess } from './partnershipAccess'
import { applyPetCare, calculatePetCare, createPetCareState, markPetInteraction, PET_ACTIONS, type PetActionType, type PetCareState } from './petCare'
import { PET_FOOD_STAT_KEYS, petFoodStatValue, type PetFoodItem } from './petFood'
import { readPetFridge } from './petFoodCatalog'
import { isPetSpecies, resolvePetSpecies } from './petSpecies'

const RECEIPT_TTL_MS = 7 * 24 * 60 * 60_000

export async function managePetCare(
  tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, body: Record<string, unknown>
) {
  if (access.partnershipId !== id) throw new DuoDataError(403, 'Brak dostępu do zwierzaka.')

  const ref = db.collection('partnerships').doc(id)
  const stored = access.partnership.pet_care as PetCareState | null | undefined
  const species = resolvePetSpecies(stored?.species)
  if (body.action === 'pet/fridge') return readPetFridge(db, tx, species)

  if (body.action === 'pet/update') {
    const { name, species: selection } = body
    if (name === undefined && selection === undefined) throw new DuoDataError(400, 'Wybierz dane do zapisania.')
    if (name !== undefined && name !== null && (typeof name !== 'string' || !name.trim() || name.trim().length > 40)) {
      throw new DuoDataError(400, 'Imię zwierzaka może mieć do 40 znaków.')
    }
    if (selection !== undefined && !isPetSpecies(selection)) {
      throw new DuoDataError(400, 'Ten gatunek zwierzaka jest niedostępny.')
    }
    const now = Date.now()
    const state = stored ?? createPetCareState(now)
    const updates: Record<string, unknown> = {}
    if (name !== undefined) {
      const nextName = typeof name === 'string' ? name.trim() : null
      if (nextName !== (access.partnership.pet_name ?? null)) updates.pet_name = nextName
    }
    if (isPetSpecies(selection) && state.species !== selection) {
      state.species = selection
      state.revision = (state.revision ?? 0) + 1
      updates.pet_care = state
    } else if (!stored) {
      updates.pet_care = state
    }
    if (Object.keys(updates).length) tx.update(ref, updates)
    return { state: calculatePetCare(state, now), serverNow: now }
  }

  if (body.action === 'pet/read') {
    const now = Date.now()
    const state = stored ? calculatePetCare(stored, now) : createPetCareState(now)
    if (!stored) tx.update(ref, { pet_care: state })
    return { state, serverNow: now }
  }

  const { kind, requestId } = body
  if (typeof kind !== 'string' || (kind !== 'food' && kind !== 'rest' && kind !== 'wake' && !Object.hasOwn(PET_ACTIONS, kind)) ||
      typeof requestId !== 'string' || !/^pet_[a-f0-9]{32}$/.test(requestId)) {
    throw new DuoDataError(400, 'Nieprawidłowa akcja opieki.')
  }

  const foodId = kind === 'food' ? documentId(body.foodId) : null
  const receiptRef = ref.collection('pet_care_requests').doc(`${access.profileId}_${requestId}`)
  const receipt = (await tx.get(receiptRef)).data()
  const now = Date.now()
  const initial = stored ?? createPetCareState(now)
  if (receipt) {
    if (receipt.kind !== kind || (receipt.foodId ?? null) !== foodId) {
      throw new DuoDataError(409, 'To żądanie dotyczy innej akcji opieki.')
    }
    return { state: calculatePetCare(initial, now), serverNow: now, gained: receipt.gained as number }
  }

  if (foodId) {
    if (initial.sleeping) throw new DuoDataError(409, 'Zwierzak teraz śpi.')
    const item = (await tx.get(db.collection('pet_food').doc(foodId))).data() as PetFoodItem | undefined
    const effects = item?.effects[species]
    if (!effects) throw new DuoDataError(409, 'Ten produkt jest już niedostępny dla zwierzaka.')
    const state = calculatePetCare(initial, now)
    for (const stat of PET_FOOD_STAT_KEYS) {
      state.stats[stat] = petFoodStatValue(stat, state.stats[stat], effects[stat] ?? 0)
    }
    markPetInteraction(state, 'food', access.profileId)
    tx.update(ref, { pet_care: state })
    tx.create(receiptRef, { kind, foodId, gained: 0, expires_at: new Date(now + RECEIPT_TTL_MS) })
    return { state, serverNow: now, gained: 0 }
  }
  const result = applyPetCare(initial, kind as Exclude<PetActionType, 'food'>, access.profileId, now)
  if (result.state.revision !== initial.revision || !stored) tx.update(ref, { pet_care: result.state })
  tx.create(receiptRef, { kind, gained: result.gained, expires_at: new Date(now + RECEIPT_TTL_MS) })
  return result
}
