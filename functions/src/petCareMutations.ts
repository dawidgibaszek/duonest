import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { documentId, DuoDataError, type PartnershipAccess } from './partnershipAccess'
import { applyPetCare, calculatePetCare, createPetCareState, markPetInteraction, PET_ACTIONS, PET_LIMITS, PET_TICKLE, type PetActionType, type PetBathProgress, type PetCareState } from './petCare'
import { PET_DIRT_SPOT_COUNT, petDirtiness, petDirtSpots, visibleDirtCount } from './petDirt'
import { PET_FOOD_MAX_PURCHASE, PET_FOOD_STAT_KEYS, petFoodPrice, petFoodQuantity, petFoodStatValue, readPetInventory, type PetFoodItem } from './petFood'
import { readPetFridge } from './petFoodCatalog'
import { isPetSpecies, resolvePetSpecies } from './petSpecies'
import { readPetWallet } from './petWallet'

const RECEIPT_TTL_MS = 7 * 24 * 60 * 60_000

function readBath(value: unknown): PetBathProgress {
  const { cycle, spots } = (value ?? {}) as Partial<PetBathProgress>
  if (typeof cycle !== 'number' || !Number.isSafeInteger(cycle) || cycle < 0 ||
      !Array.isArray(spots) || !spots.length || spots.length > PET_DIRT_SPOT_COUNT ||
      new Set(spots).size !== spots.length ||
      spots.some(id => !Number.isInteger(id) || id < 0 || id >= PET_DIRT_SPOT_COUNT)) {
    throw new DuoDataError(400, 'Nieprawidłowy postęp mycia.')
  }
  return { cycle, spots: [...spots].sort((a, b) => a - b) }
}

export async function managePetCare(
  tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, body: Record<string, unknown>
) {
  if (access.partnershipId !== id) throw new DuoDataError(403, 'Brak dostępu do zwierzaka.')

  const ref = db.collection('partnerships').doc(id)
  const stored = access.partnership.pet_care as PetCareState | null | undefined
  const species = resolvePetSpecies(stored?.species)
  const inventory = readPetInventory(access.partnership)
  if (body.action === 'pet/fridge') return { ...await readPetFridge(db, tx, species), inventory }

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
    const speciesChanged = isPetSpecies(selection) && state.species !== selection
    if (speciesChanged) state.species = selection
    if (speciesChanged || 'pet_name' in updates) {
      state.revision = (state.revision ?? 0) + 1
      updates.pet_care = state
    } else if (!stored) {
      updates.pet_care = state
    }
    if (Object.keys(updates).length) tx.update(ref, updates)
    return { state: calculatePetCare(state, now), serverNow: now,
      pet_name: 'pet_name' in updates ? updates.pet_name : access.partnership.pet_name ?? null }
  }

  if (body.action === 'pet/read') {
    const now = Date.now()
    const state = stored ? calculatePetCare(stored, now) : createPetCareState(now)
    const updates: Record<string, unknown> = {}
    if (!stored) updates.pet_care = state
    if (!access.partnership.pet_wallet) updates.pet_wallet = readPetWallet()
    if (Object.keys(updates).length) tx.update(ref, updates)
    return { state, serverNow: now, inventory }
  }

  const { action, requestId } = body
  const buyingFood = action === 'pet/buy-food'
  const takingFood = action === 'pet/take-food'
  const fridgeAction = buyingFood || takingFood
  const kind = buyingFood ? 'buy-food' : takingFood ? 'take-food' : body.kind
  if (typeof kind !== 'string' || (!fridgeAction && kind !== 'food' && kind !== 'rest' && kind !== 'wake' && !Object.hasOwn(PET_ACTIONS, kind)) ||
      typeof requestId !== 'string' || !/^pet_[a-f0-9]{32}$/.test(requestId)) {
    throw new DuoDataError(400, 'Nieprawidłowa akcja opieki.')
  }

  const purchaseQuantity = buyingFood && body.quantity !== undefined ? body.quantity : 1
  if (typeof purchaseQuantity !== 'number' || !Number.isSafeInteger(purchaseQuantity) ||
      purchaseQuantity < 1 || purchaseQuantity > PET_FOOD_MAX_PURCHASE) {
    throw new DuoDataError(400, `Możesz kupić od 1 do ${PET_FOOD_MAX_PURCHASE} sztuk jedzenia naraz.`)
  }
  const foodId = fridgeAction || kind === 'food' ? documentId(body.foodId) : null
  const bath = kind === 'clean' && body.bath !== undefined ? readBath(body.bath) : undefined
  const bathKey = bath ? JSON.stringify(bath) : null
  const strokes = kind === 'tickle' ? body.strokes : 0
  if (typeof strokes !== 'number' || (kind === 'tickle' &&
      (!Number.isInteger(strokes) || strokes < 1 || strokes > PET_TICKLE.maxStrokes))) {
    throw new DuoDataError(400, 'Nieprawidłowy postęp gilgotania.')
  }
  const receiptRef = ref.collection('pet_care_requests').doc(`${access.profileId}_${requestId}`)
  const receipt = (await tx.get(receiptRef)).data()
  const now = Date.now()
  const initial = stored ?? createPetCareState(now)
  const stock = inventory.pet_food_stock
  const quantity = foodId ? petFoodQuantity(stock, foodId) : 0
  if (receipt) {
    if (receipt.kind !== kind || (receipt.foodId ?? null) !== foodId || (receipt.bathKey ?? null) !== bathKey ||
        (receipt.strokes ?? 0) !== strokes ||
        (buyingFood && (receipt.priceCoins !== body.priceCoins || (receipt.quantity ?? 1) !== purchaseQuantity))) {
      throw new DuoDataError(409, 'To żądanie dotyczy innej akcji opieki.')
    }
    if (takingFood && !quantity) {
      throw new DuoDataError(409, 'Ta porcja została już wykorzystana. Wybierz jedzenie ponownie.')
    }
    // A replay reports the current balance, never the original purchase delta.
    if (fridgeAction) return { inventory }
    return { state: calculatePetCare(initial, now), serverNow: now, gained: receipt.gained as number,
      ...(foodId && { inventory }) }
  }

  if (foodId) {
    if (!buyingFood && initial.sleeping) throw new DuoDataError(409, 'Zwierzak teraz śpi.')
    const item = (await tx.get(db.collection('pet_food').doc(foodId))).data() as PetFoodItem | undefined
    const effects = item?.effects?.[species]
    if (!item || !effects || !Object.keys(effects).length) {
      throw new DuoDataError(409, 'Ten produkt jest już niedostępny dla zwierzaka.')
    }
    const expires_at = new Date(now + RECEIPT_TTL_MS)
    if (buyingFood) {
      const price = petFoodPrice(item.priceCoins)
      if (body.priceCoins !== price) throw new DuoDataError(409, 'Cena się zmieniła. Otwórz lodówkę ponownie.')
      const totalPrice = price * purchaseQuantity
      const nextQuantity = quantity + purchaseQuantity
      const wallet = inventory.pet_wallet
      if (!Number.isSafeInteger(totalPrice) || wallet.coins < totalPrice) {
        throw new DuoDataError(409, 'Za mało monet na ten produkt.')
      }
      if (!Number.isSafeInteger(nextQuantity)) throw new DuoDataError(409, 'Zapasy tego produktu są pełne.')
      inventory.pet_inventory_revision++
      inventory.pet_wallet.coins -= totalPrice
      inventory.pet_food_stock = { ...stock, [foodId]: nextQuantity }
      tx.update(ref, { ...inventory })
      tx.create(receiptRef, { kind, foodId, priceCoins: price, quantity: purchaseQuantity, expires_at })
      return { inventory }
    }
    if (!quantity) throw new DuoDataError(409, 'Brakuje tej porcji. Wybierz jedzenie z lodówki.')
    if (takingFood) {
      tx.create(receiptRef, { kind, foodId, expires_at })
      return { inventory }
    }
    const remaining = { ...stock }
    if (quantity > 1) remaining[foodId] = quantity - 1
    else delete remaining[foodId]
    const state = calculatePetCare(initial, now)
    for (const stat of PET_FOOD_STAT_KEYS) {
      state.stats[stat] = petFoodStatValue(stat, state.stats[stat], effects[stat] ?? 0)
    }
    markPetInteraction(state, 'food', access.profileId)
    inventory.pet_food_stock = remaining
    inventory.pet_inventory_revision++
    tx.update(ref, { pet_care: state, pet_food_stock: remaining, pet_inventory_revision: inventory.pet_inventory_revision })
    tx.create(receiptRef, { kind, foodId, gained: 0, expires_at })
    return { state, serverNow: now, gained: 0, inventory }
  }
  let state = initial
  let progress: { points: number; spots: number[] } | undefined
  if (bath) {
    state = calculatePetCare(initial, now)
    const cycle = state.lastCleanAt ?? 0
    const count = visibleDirtCount(petDirtiness(state.stats.hygiene))
    const visible = petDirtSpots(`${id}:${cycle}`, state.cleanedDirt).slice(0, count)
    const spots = bath.cycle === cycle ? visible.filter(spot => bath.spots.includes(spot.id)).map(spot => spot.id) : []
    const points = count ? (PET_LIMITS.full - state.stats.hygiene) * spots.length / count : 0
    progress = { points, spots }
  }
  const result = applyPetCare(state, kind as Exclude<PetActionType, 'food'>, access.profileId, now, progress, strokes)
  if (result.state.revision !== initial.revision || !stored) tx.update(ref, { pet_care: result.state })
  tx.create(receiptRef, { kind, ...(bathKey ? { bathKey } : {}), ...(strokes ? { strokes } : {}), gained: result.gained, expires_at: new Date(now + RECEIPT_TTL_MS) })
  return result
}
