import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { documentId, DuoDataError } from './partnershipAccess'
import {
  PET_FOOD_MAX_IMAGE_LENGTH, PET_FOOD_MAX_ITEMS, PET_FOOD_STAT_KEYS, petFoodPrice,
  type PetFoodEffects, type PetFoodItem, type PetFridge
} from './petFood'
import { isPetSpecies, type PetSpecies } from './petSpecies'

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new DuoDataError(400, 'Nieprawidłowe dane produktu.')
  }
  return value as Record<string, unknown>
}

export function validatePetFood(id: string, input: unknown): PetFoodItem {
  const body = record(input)
  const label = typeof body.label === 'string' ? body.label.trim() : ''
  if (!label || label.length > 64) throw new DuoDataError(400, 'Podaj nazwę produktu o długości do 64 znaków.')
  const priceCoins = petFoodPrice(body.priceCoins)
  if (body.priceCoins !== undefined && body.priceCoins !== priceCoins) {
    throw new DuoDataError(400, 'Cena musi być liczbą całkowitą od 0 wzwyż.')
  }
  const image = body.image
  if (image !== null) {
    if (typeof image !== 'string' || image.length > PET_FOOD_MAX_IMAGE_LENGTH ||
        !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) {
      throw new DuoDataError(400, 'Grafika produktu musi być małym obrazem WebP.')
    }
    const bytes = Buffer.from(image.slice('data:image/webp;base64,'.length), 'base64')
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
      throw new DuoDataError(400, 'Nie udało się rozpoznać grafiki WebP.')
    }
  }
  const effects: PetFoodItem['effects'] = {}
  for (const [species, raw] of Object.entries(record(body.effects))) {
    if (!isPetSpecies(species)) throw new DuoDataError(400, 'Ten gatunek zwierzaka jest niedostępny.')
    const values = record(raw)
    if (Object.keys(values).some(key => !PET_FOOD_STAT_KEYS.some(stat => stat === key))) {
      throw new DuoDataError(400, 'Nieznana statystyka zwierzaka.')
    }
    const deltas: PetFoodEffects = {}
    for (const stat of PET_FOOD_STAT_KEYS) {
      if (!Object.hasOwn(values, stat)) continue
      const delta = values[stat]
      if (typeof delta !== 'number' || !Number.isInteger(delta) || delta < -100 || delta > 100) {
        throw new DuoDataError(400, 'Efekt musi być liczbą całkowitą od −100 do +100.')
      }
      if (delta) deltas[stat] = delta
    }
    if (Object.keys(deltas).length) effects[species] = deltas
  }
  if (!Object.keys(effects).length) throw new DuoDataError(400, 'Ustaw przynajmniej jeden efekt produktu.')
  return { id, label, image: typeof image === 'string' ? image : null, priceCoins, effects }
}

export async function listPetFood(db: Firestore, tx?: Transaction) {
  const query = db.collection('pet_food').orderBy('label').limit(PET_FOOD_MAX_ITEMS)
  const snapshot = tx ? await tx.get(query) : await query.get()
  return snapshot.docs.map(doc => {
    const item = doc.data() as PetFoodItem
    return { ...item, priceCoins: petFoodPrice(item.priceCoins) }
  })
}

export async function readPetFridge(db: Firestore, tx: Transaction, species: PetSpecies): Promise<PetFridge> {
  const items = await listPetFood(db, tx)
  return { species, items: items.map(({ effects, ...item }) => ({ ...item, effects: effects[species] ?? {} })) }
}

export async function savePetFood(db: Firestore, id: string, body: unknown) {
  const input = record(body)
  const item = validatePetFood(documentId(id), input)
  return db.runTransaction(async tx => {
    const collection = db.collection('pet_food')
    const ref = collection.doc(item.id)
    const current = await tx.get(ref)
    if (!current.exists && (await tx.get(collection.limit(PET_FOOD_MAX_ITEMS))).size >= PET_FOOD_MAX_ITEMS) {
      throw new DuoDataError(409, 'Katalog jedzenia jest pełny.')
    }
    // Keep effects previously saved for species that are no longer in the app catalog.
    const unavailable = Object.entries(current.get('effects') ?? {}).filter(([species]) => !isPetSpecies(species))
    const saved = { ...item, priceCoins: input.priceCoins === undefined ? petFoodPrice(current.get('priceCoins')) : item.priceCoins }
    tx.set(ref, { ...saved, effects: { ...Object.fromEntries(unavailable), ...item.effects } })
    return saved
  })
}

export async function deletePetFood(db: Firestore, id: string) {
  await db.collection('pet_food').doc(documentId(id)).delete()
}
