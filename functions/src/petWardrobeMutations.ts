import type { Auth } from 'firebase-admin/auth'
import { FieldValue, type DocumentData, type DocumentSnapshot, type Firestore, type QuerySnapshot, type Transaction } from 'firebase-admin/firestore'
import { documentId, DuoDataError, requirePartnership, type PartnershipAccess } from './partnershipAccess'
import { petWardrobeBucket, removePetFurPalette, removePetWardrobeArt, storePetFurPalette, storePetWardrobeArt, type PetWardrobeBucket } from './petWardrobeAssets'
import { isLegacyPetFurTone } from './petFurLegacy'
import { readPetWardrobePairBatch, wardrobeAccountFilter } from './petWardrobeAccounts'
import { readPetInventory, type PetInventory } from './petFood'
import { isPetSpecies } from './petSpecies'
import { inspectPetWardrobeGif } from './petWardrobeGif'
import {
  comparePetWardrobeRarity, furPreviewPath, isPetFurPalettePath, isPetWardrobePurchasable, petWardrobePrice, readPetFurColors,
  PET_RARITIES, PET_WARDROBE_BASE_FUR_ID, PET_WARDROBE_CATALOG_COLLECTION as catalogCollection, PET_WARDROBE_LIMITS, PET_WARDROBE_OWNED_FIELD, PET_WARDROBE_SLOTS,
  type PetWardrobeArt, type PetWardrobeBulkGrantResult, type PetWardrobeGrantSnapshot,
  type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeRarity,
  type PetWardrobeSlot, type PetWardrobeSnapshot, type PetWardrobeStroke
} from './petWardrobe'

const legacyGrantsCollection = 'pet_wardrobe_grants'
const removalsCollection = 'pet_wardrobe_removals'
const catalogMetaPath = 'pet_wardrobe_meta/catalog'
const bulkPageSize = 150
const ownedField = PET_WARDROBE_OWNED_FIELD
const layoutFields = {
  pet_fur: 'pet_fur',
  pet_headwear: 'pet_headwear',
  pet_eyewear: 'pet_eyewear',
  pet_face: 'pet_face',
  pet_expression: 'pet_expression',
  pet_neckwear: 'pet_neckwear',
  clothes: 'pet_clothes',
  pet_left_shoe: 'pet_left_shoe',
  pet_right_shoe: 'pet_right_shoe',
  pet_left_held_item: 'pet_left_held_item',
  pet_right_held_item: 'pet_right_held_item'
} satisfies Record<PetWardrobeSlot, string>
const wardrobeSlots = Object.keys(PET_WARDROBE_SLOTS) as PetWardrobeSlot[]

const isSlot = (value: unknown): value is PetWardrobeSlot =>
  typeof value === 'string' && Object.hasOwn(PET_WARDROBE_SLOTS, value)
const isRarity = (value: unknown): value is PetWardrobeRarity =>
  typeof value === 'string' && Object.hasOwn(PET_RARITIES, value)
const isItemId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(value)
const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

function invalidItem(): never {
  throw new DuoDataError(400, 'Sprawdź nazwę, kategorię, rzadkość i rysunek przedmiotu.')
}

function readImage(value: unknown) {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > PET_WARDROBE_LIMITS.maxImageBase64Length ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) invalidItem()

  const png = Buffer.from(value, 'base64')
  if (png.length < 45 || png.toString('base64') !== value ||
    png.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
    png.subarray(-12).toString('hex') !== '0000000049454e44ae426082') invalidItem()

  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  if (!inRange(width, 1, PET_WARDROBE_LIMITS.maxImageSide) || !inRange(height, 1, PET_WARDROBE_LIMITS.maxImageSide)) invalidItem()
  return value
}

function readArt(value: unknown): PetWardrobeArt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidItem()
  const { x, y, width, flipX, strokes, image: uploadedImage, gif, gifSpeed } = value as Record<string, unknown>
  const image = readImage(uploadedImage)
  const limits = PET_WARDROBE_LIMITS
  if (gif !== undefined) {
    if (!image || typeof gif !== 'string' || gif.length > limits.maxGifBase64Length) invalidItem()
    const bytes = Buffer.from(gif, 'base64')
    if (bytes.toString('base64') !== gif || !inspectPetWardrobeGif(bytes)) {
      throw new DuoDataError(400, 'Sprawdź format, rozmiar i liczbę klatek GIF-a.')
    }
  }
  if (gifSpeed !== undefined && (!gif || !inRange(gifSpeed, limits.minGifSpeed, limits.maxGifSpeed))) invalidItem()
  if (!inRange(x, 0, 1) || !inRange(y, 0, 1) || !inRange(width, limits.minArtWidth, limits.maxArtWidth) ||
    (flipX !== undefined && typeof flipX !== 'boolean') ||
    !Array.isArray(strokes) || (!image && strokes.length === 0) || strokes.length > limits.maxStrokes) invalidItem()

  let pointsCount = 0
  const lines = strokes.map((entry): PetWardrobeStroke => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) invalidItem()
    const { color, width, points } = entry as Record<string, unknown>
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) ||
      !inRange(width, limits.minBrushWidth, limits.maxBrushWidth) || !Array.isArray(points) ||
      points.length < 2 || points.length % 2 !== 0 || points.length > limits.maxPointsPerStroke * 2 ||
      !points.every(value => inRange(value, 0, 1))) invalidItem()
    pointsCount += points.length / 2
    if (pointsCount > limits.maxPoints) invalidItem()
    return { color, width, points }
  })
  return {
    x, y, width, strokes: lines,
    ...(flipX === true ? { flipX } : {}), ...(image ? { image } : {}),
    ...(typeof gif === 'string' ? { gif, gifSpeed: typeof gifSpeed === 'number' ? gifSpeed : 1 } : {})
  }
}

function catalogItems(snapshot: QuerySnapshot): PetWardrobeItem[] {
  return snapshot.docs
    .filter(doc => doc.id !== PET_WARDROBE_BASE_FUR_ID)
    .map(doc => {
      const item = doc.data() as PetWardrobeItem
      return { ...item, id: doc.id, priceDiamonds: petWardrobePrice(item.priceDiamonds) }
    })
    .sort(comparePetWardrobeRarity)
}

function ownedItems(value: unknown) {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => isItemId(id) && id !== PET_WARDROBE_BASE_FUR_ID))]
    : []
}

function effectiveOutfit(access: PartnershipAccess, items: PetWardrobeItem[], owned: Set<string>): PetWardrobeOutfit {
  const outfit = Object.fromEntries(wardrobeSlots.map(slot => [slot, null])) as PetWardrobeOutfit
  for (const slot of wardrobeSlots) {
    const equipped = access.partnership[layoutFields[slot]]
    const item = items.find(row => row.id === equipped && row.slot === slot && row.active)
    if (item && owned.has(item.id)) outfit[slot] = item.id
  }
  return outfit
}

export async function readLegacyPairWardrobe(tx: Transaction, db: Firestore, pairId: string, pair: DocumentData): Promise<string[]> {
  const profileIds = [...new Set([pair.partner1_id, pair.partner2_id])]
    .filter((id): id is string => typeof id === 'string' && !!id)
  const owned = await Promise.all(profileIds.map(async profileId => {
    const profile = (await tx.get(db.collection('profiles').doc(documentId(profileId)))).data()
    const uid = profile?.auth_user_id
    if (typeof uid !== 'string' || !uid || profile.partnership_id !== pairId) return []
    const [member, grants] = await tx.getAll(
      db.collection('members').doc(documentId(uid)), db.collection(legacyGrantsCollection).doc(documentId(uid))
    )
    if (member.get('profile_id') !== profileId || member.get('partnership_id') !== pairId) return []
    return ownedItems(grants.get('ownedIds'))
  }))
  return [...new Set(owned.flat())]
}

type WardrobePair = Pick<PartnershipAccess, 'partnership' | 'partnershipId'>
type GrantTarget = string | { pairId: unknown }

function pairWardrobeIds(tx: Transaction, db: Firestore, access: WardrobePair, scope: unknown) {
  const stored = access.partnership[ownedField]
  return Array.isArray(stored) || scope === 'partnership'
    ? ownedItems(stored)
    : readLegacyPairWardrobe(tx, db, access.partnershipId, access.partnership)
}

export async function managePetWardrobe(
  tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, body: Record<string, unknown>
): Promise<PetWardrobeSnapshot | { outfit: PetWardrobeOutfit } | { ownedIds: string[]; inventory: PetInventory }> {
  if (access.partnershipId !== id) throw new DuoDataError(403, 'Brak dostępu do zwierzaka.')

  if (body.action === 'pet/buy-accessory') {
    // Older clients send one item directly. A cart is one transaction, including retries by either partner.
    const lines = body.items === undefined ? [body] : body.items
    if (!Array.isArray(lines) || !lines.length || lines.length > PET_WARDROBE_LIMITS.maxItems ||
      (body.items !== undefined && body.itemId !== undefined)) invalidItem()
    const prices = new Map<string, unknown>()
    for (const line of lines) {
      const itemId = line?.itemId
      if (!isItemId(itemId) || itemId === PET_WARDROBE_BASE_FUR_ID || prices.has(itemId)) invalidItem()
      prices.set(itemId, line.priceDiamonds)
    }
    const refs = [...prices.keys()].map(key => db.collection(catalogCollection).doc(key))
    const [meta, ...snapshots] = await tx.getAll(db.doc(catalogMetaPath), ...refs)
    const ownedIds = await pairWardrobeIds(tx, db, access, meta.get('grantScope'))
    const purchased = [...ownedIds]
    let total = 0
    for (const snapshot of snapshots) {
      const item = snapshot.data() as PetWardrobeItem | undefined
      if (!item || !isPetWardrobePurchasable(item)) throw new DuoDataError(409, 'Tego dodatku nie można teraz kupić.')
      if (ownedIds.includes(snapshot.id)) continue
      const price = petWardrobePrice(item.priceDiamonds)
      if (prices.get(snapshot.id) !== price) throw new DuoDataError(409, 'Cena dodatku się zmieniła. Sprawdź ją ponownie.')
      total += price
      purchased.push(snapshot.id)
    }
    const inventory = readPetInventory(access.partnership)
    if (purchased.length === ownedIds.length) return { ownedIds, inventory }
    const wallet = inventory.pet_wallet
    if (wallet.diamonds < total) throw new DuoDataError(409, lines.length === 1
      ? 'Za mało diamentów na ten dodatek.' : 'Za mało diamentów na cały koszyk.')
    inventory.pet_inventory_revision++
    wallet.diamonds -= total
    tx.update(db.collection('partnerships').doc(id), {
      [ownedField]: purchased,
      pet_wallet: wallet,
      pet_inventory_revision: inventory.pet_inventory_revision,
      pet_wardrobe_revision: FieldValue.increment(1)
    })
    return { ownedIds: purchased, inventory }
  }

  const [catalog, meta] = await Promise.all([tx.get(db.collection(catalogCollection)), tx.get(db.doc(catalogMetaPath))])
  const items = catalogItems(catalog)
  const ids = new Set(items.map(item => item.id))
  const pairItems = await pairWardrobeIds(tx, db, access, meta.get('grantScope'))
  const owned = new Set(pairItems.filter(id => ids.has(id)))
  const outfit = effectiveOutfit(access, items, owned)
  if (body.action === 'pet/wardrobe') return {
    items, ownedIds: [...owned], outfit, revision: access.partnership.pet_wardrobe_revision ?? 0,
    catalogRevision: meta.get('revision') ?? 0
  }

  const { slot, itemId } = body
  if (!isSlot(slot) || (itemId !== null && !isItemId(itemId))) throw new DuoDataError(400, 'Nieprawidłowy przedmiot.')
  if (typeof itemId === 'string' && (!owned.has(itemId) || !items.some(item => item.id === itemId && item.active && item.slot === slot))) {
    throw new DuoDataError(403, 'Ten przedmiot jest zablokowany lub niedostępny.')
  }
  if (access.partnership[layoutFields[slot]] !== itemId) {
    tx.update(db.collection('partnerships').doc(id), { [layoutFields[slot]]: itemId, pet_wardrobe_revision: FieldValue.increment(1) })
  }
  outfit[slot] = typeof itemId === 'string' ? itemId : null
  return { outfit }
}

export async function listPetWardrobe(db: Firestore) {
  const [catalog, pending] = await Promise.all([
    db.collection(catalogCollection).get(),
    db.collection(removalsCollection).where('pending', '==', true).get()
  ])
  return {
    items: catalogItems(catalog),
    pendingRemovals: pending.docs.map(doc => ({ id: doc.id, label: doc.get('label') as string }))
  }
}

export async function savePetWardrobeItem(db: Firestore, id: unknown, body: Record<string, unknown>, bucket?: PetWardrobeBucket) {
  if (!isItemId(id) || !body) invalidItem()
  if (id === PET_WARDROBE_BASE_FUR_ID) throw new DuoDataError(409, 'Domyślna sierść jest częścią wyglądu królika.')
  const label = typeof body.label === 'string' ? body.label.trim() : ''
  const { slot, rarity, active, shopVisible, shopPurchasable } = body
  if (!label || label.length > PET_WARDROBE_LIMITS.maxLabelLength || !isSlot(slot) || !isRarity(rarity) ||
    typeof active !== 'boolean') invalidItem()
  const price = petWardrobePrice(body.priceDiamonds)
  if (body.priceDiamonds !== undefined && body.priceDiamonds !== price) {
    throw new DuoDataError(400, 'Cena musi być liczbą całkowitą od 0 wzwyż.')
  }
  if ([shopVisible, shopPurchasable].some(flag => flag !== undefined && typeof flag !== 'boolean')) {
    throw new DuoDataError(400, 'Sprawdź ustawienia dostępności w sklepie.')
  }
  const requestedTone = body.furTone
  const furTone = isLegacyPetFurTone(requestedTone) ? requestedTone : undefined
  if (requestedTone != null && (slot !== 'pet_fur' || (requestedTone !== 'cream' && !furTone))) invalidItem()
  const toneProvided = Object.hasOwn(body, 'furTone')
  const colorsProvided = Object.hasOwn(body, 'furColors')
  const colors = readPetFurColors(body.furColors)
  if (colorsProvided && body.furColors !== null && (slot !== 'pet_fur' || !colors)) invalidItem()
  const drawing = body.art != null ? readArt(body.art) : undefined
  const variants = body.furArt
  if (variants !== undefined && (slot !== 'pet_fur' || !variants || typeof variants !== 'object' || Array.isArray(variants))) invalidItem()
  const updates: NonNullable<PetWardrobeItem['furArt']> = {}
  const removedVariants: ('cat' | 'dog')[] = []
  for (const [species, value] of Object.entries(variants ?? {})) {
    if (!isPetSpecies(species) || species === 'rabbit') invalidItem()
    if (value === null) removedVariants.push(species)
    else updates[species] = readArt(value)
  }
  const uploaded: PetWardrobeArt[] = []
  const upload = async (value: PetWardrobeArt) => {
    const stored = await storePetWardrobeArt(bucket ?? petWardrobeBucket(), id, value)
    uploaded.push(stored)
    return stored
  }
  const discard = async (assets: PetWardrobeArt[], palettePath?: string) => {
    await Promise.all(assets.map(value => removePetWardrobeArt(bucket ?? petWardrobeBucket(), id, value).catch(() => {})))
    if (palettePath) await removePetFurPalette(bucket ?? petWardrobeBucket(), id, palettePath).catch(() => {})
  }
  let art: PetWardrobeArt | undefined
  let uploadedPalette: string | undefined
  try {
    if (drawing) art = await upload(drawing)
    for (const species of ['cat', 'dog'] as const) {
      if (updates[species]) updates[species] = await upload(updates[species])
    }
    if (colors) uploadedPalette = await storePetFurPalette(bucket ?? petWardrobeBucket(), id, colors)
  } catch (error) {
    await discard(uploaded, uploadedPalette)
    throw error
  }
  const catalog = db.collection(catalogCollection)
  const { item, previousArt, previousPalette } = await db.runTransaction(async tx => {
    const [snapshot, [meta, removed]] = await Promise.all([
      tx.get(catalog), tx.getAll(db.doc(catalogMetaPath), db.collection(removalsCollection).doc(id))
    ])
    if (removed.exists) throw new DuoDataError(409, 'Ten przedmiot został usunięty.')
    const items = catalogItems(snapshot)
    const old = items.find(value => value.id === id)
    if (old && old.slot !== slot) throw new DuoDataError(409, 'Nie można zmienić kategorii zapisanego przedmiotu.')
    if (!old && items.length >= PET_WARDROBE_LIMITS.maxItems) {
      throw new DuoDataError(409, 'Katalog garderoby jest pełny.')
    }
    const nextArt = art ?? (toneProvided || body.art === null ? undefined : old?.art)
    const nextTone = toneProvided ? furTone : old?.furTone
    const oldPalette = isPetFurPalettePath(old?.furPalettePath, id) ? old.furPalettePath : undefined
    const furPalettePath = colorsProvided ? uploadedPalette : oldPalette
    const previewPath = slot === 'pet_fur' ? nextTone && furPreviewPath(nextTone) : old?.previewPath
    const furArt = { ...old?.furArt, ...updates }
    for (const species of removedVariants) delete furArt[species]
    if (!nextArt && !nextTone && !furPalettePath && !Object.keys(furArt).length) invalidItem()
    const visible = typeof shopVisible === 'boolean' ? shopVisible : old?.shopVisible
    const purchasable = typeof shopPurchasable === 'boolean' ? shopPurchasable : old?.shopPurchasable
    const item: PetWardrobeItem = {
      id, label, slot, rarity, active, builtIn: old?.builtIn ?? false,
      priceDiamonds: body.priceDiamonds === undefined ? old?.priceDiamonds ?? price : price,
      ...(visible !== undefined ? { shopVisible: visible } : {}),
      ...(purchasable !== undefined ? { shopPurchasable: purchasable } : {}),
      ...(previewPath ? { previewPath } : {}),
      ...(nextArt ? { art: nextArt } : {}),
      ...(Object.keys(furArt).length ? { furArt } : {}),
      ...(nextTone ? { furTone: nextTone } : {}),
      ...(furPalettePath ? { furPalettePath } : {})
    }
    tx.set(catalog.doc(id), item)
    tx.set(meta.ref, { revision: FieldValue.increment(1) }, { merge: true })
    const previousArt = Object.values(old?.furArt ?? {}).filter(value => !Object.values(furArt).includes(value))
    if (old?.art && nextArt !== old.art) previousArt.push(old.art)
    return { item, previousArt, previousPalette: oldPalette !== furPalettePath ? oldPalette : undefined }
  }).catch(async error => {
    // A transport failure can leave the new files referenced by a successful commit.
    if (error instanceof DuoDataError) await discard(uploaded, uploadedPalette)
    throw error
  })
  await discard(previousArt, previousPalette)
  return { item }
}

export async function deletePetWardrobeItem(db: Firestore, id: unknown, bucket?: PetWardrobeBucket) {
  if (!isItemId(id)) invalidItem()
  const catalog = db.collection(catalogCollection).doc(id)
  const removal = db.collection(removalsCollection).doc(id)
  const meta = db.doc(catalogMetaPath)
  const pending = await db.runTransaction(async tx => {
    const [stored, deleted] = await tx.getAll(catalog, removal)
    if (deleted.exists) return deleted.get('pending')
      ? {
          slot: deleted.get('slot') as PetWardrobeSlot,
          art: deleted.get('art') as PetWardrobeArt | undefined,
          furArt: deleted.get('furArt') as PetWardrobeItem['furArt'],
          furPalettePath: deleted.get('furPalettePath') as string | undefined
        }
      : null
    const item = stored.data() as PetWardrobeItem | undefined
    if (!item) throw new DuoDataError(404, 'Nie znaleziono przedmiotu.')

    // Mark the ID before cleanup so a concurrent grant, equip or save cannot revive it.
    const art = item.art?.drawingPath || item.art?.imagePath ? item.art : undefined
    const { furArt, furPalettePath } = item
    tx.set(removal, {
      slot: item.slot, label: item.label, pending: true,
      ...(art ? { art } : {}),
      ...(furArt ? { furArt } : {}),
      ...(furPalettePath ? { furPalettePath } : {})
    })
    tx.delete(catalog)
    tx.set(meta, {
      revision: FieldValue.increment(1),
      ...(item.builtIn ? { removedBuiltIns: FieldValue.arrayUnion(id) } : {})
    }, { merge: true })
    return { slot: item.slot, art, furArt, furPalettePath }
  })
  if (!pending) return

  const field = layoutFields[pending.slot]
  const pairs = db.collection('partnerships')
  const cleanups = [
    [db.collection(legacyGrantsCollection).where('ownedIds', 'array-contains', id), { ownedIds: FieldValue.arrayRemove(id) }],
    [pairs.where(ownedField, 'array-contains', id), { [ownedField]: FieldValue.arrayRemove(id), pet_wardrobe_revision: FieldValue.increment(1) }],
    [pairs.where(field, '==', id), { [field]: null, pet_wardrobe_revision: FieldValue.increment(1) }]
  ] as const
  for (const [query, update] of cleanups) {
    while (true) {
      const count = await db.runTransaction(async tx => {
        const batch = await tx.get(query.limit(200))
        for (const doc of batch.docs) {
          tx.update(doc.ref, update)
        }
        return batch.size
      })
      if (count === 0) break
    }
  }
  if (pending.art) await removePetWardrobeArt(bucket ?? petWardrobeBucket(), id, pending.art)
  for (const variant of Object.values(pending.furArt ?? {})) await removePetWardrobeArt(bucket ?? petWardrobeBucket(), id, variant)
  if (pending.furPalettePath) await removePetFurPalette(bucket ?? petWardrobeBucket(), id, pending.furPalettePath)
  await removal.update({ pending: false, art: FieldValue.delete(), furArt: FieldValue.delete(), furPalettePath: FieldValue.delete() })
}

async function recipientPartnership(tx: Transaction, db: Firestore, uid: string) {
  try {
    return await requirePartnership(tx, db, uid)
  } catch (error) {
    if (error instanceof DuoDataError && error.status === 403) return null
    throw error
  }
}

async function resolveGrantPair(tx: Transaction, db: Firestore, target: GrantTarget): Promise<WardrobePair | null> {
  if (typeof target === 'string') return recipientPartnership(tx, db, target)
  const partnershipId = documentId(target.pairId)
  const partnership = (await tx.get(db.collection('partnerships').doc(partnershipId))).data()
  if (!partnership) throw new DuoDataError(404, 'Gniazdko jest niedostępne.')
  return { partnershipId, partnership }
}

function pairGrantSnapshot(access: WardrobePair, ownedIds: string[]): PetWardrobeGrantSnapshot {
  const name = access.partnership.nest_name
  return { ownedIds, partnership: { id: access.partnershipId, name: typeof name === 'string' ? name : null } }
}

export function readPetWardrobeGrants(db: Firestore, target: GrantTarget): Promise<PetWardrobeGrantSnapshot> {
  return db.runTransaction(async tx => {
    const access = await resolveGrantPair(tx, db, target)
    if (!access) return { ownedIds: [], partnership: null }
    const scope = (await tx.get(db.doc(catalogMetaPath))).get('grantScope')
    return pairGrantSnapshot(access, await pairWardrobeIds(tx, db, access, scope))
  }, { readOnly: true })
}

function availableGrantItem(stored: DocumentSnapshot, removed: DocumentSnapshot, itemId: string, granting: boolean) {
  const item = stored.data() as PetWardrobeItem | undefined
  if (itemId === PET_WARDROBE_BASE_FUR_ID || removed.exists || !item || (granting && !item.active)) {
    throw new DuoDataError(404, 'Przedmiot jest niedostępny.')
  }
  return item
}

export async function changeAllPetWardrobeGrants(
  db: Firestore, auth: Pick<Auth, 'getUsers'>, body: Record<string, unknown> | undefined
): Promise<PetWardrobeBulkGrantResult> {
  const { itemId, action, cursor, filters } = body ?? {}
  const filtered = action === 'grant' || filters != null
  if (!isItemId(itemId) || (action !== 'grant' && action !== 'revoke') ||
    (cursor != null && !filtered)) {
    throw new DuoDataError(400, 'Wybierz przedmiot i prawidłową operację.')
  }

  const itemRef = db.collection(catalogCollection).doc(itemId)
  const removalRef = db.collection(removalsCollection).doc(itemId)
  const meta = db.doc(catalogMetaPath)
  const pairs = db.collection('partnerships')
  const matches = wardrobeAccountFilter(filters)
  const page = filtered
    ? await readPetWardrobePairBatch(db, auth, matches, cursor == null ? null : documentId(cursor))
    : null

  return db.runTransaction(async tx => {
    const [stored, removed, catalog] = await tx.getAll(itemRef, removalRef, meta)
    const item = availableGrantItem(stored, removed, itemId, action === 'grant')
    if (catalog.get('grantScope') !== 'partnership') throw new DuoDataError(503, 'Trwa przenoszenie przedmiotów do Gniazdek.')
    if (page) {
      const batch = page.pairs.length
        ? (await tx.getAll(...page.pairs.map(pair => pairs.doc(pair.id)))).filter(doc => doc.exists)
        : []
      const granting = action === 'grant'
      const field = layoutFields[item.slot]
      let changed = 0
      for (const doc of batch) {
        const owns = ownedItems(doc.get(ownedField)).includes(itemId)
        const equipped = !granting && doc.get(field) === itemId
        if (granting === owns && !equipped) continue
        tx.update(doc.ref, {
          [ownedField]: granting ? FieldValue.arrayUnion(itemId) : FieldValue.arrayRemove(itemId),
          pet_wardrobe_revision: FieldValue.increment(1),
          ...(equipped ? { [field]: null } : {})
        })
        changed++
      }
      const nextCursor = page.nextCursor
      return { changed, alreadyOwned: granting ? batch.length - changed : 0, nextCursor, done: nextCursor === null }
    }

    const grants = await tx.get(pairs.where(ownedField, 'array-contains', itemId).limit(bulkPageSize))
    const field = layoutFields[item.slot]
    // Remove any outfit left over from before ownership moved onto the pair.
    const outfits = grants.size < bulkPageSize
      ? await tx.get(pairs.where(field, '==', itemId).limit(bulkPageSize))
      : null
    const owners = new Set(grants.docs.map(doc => doc.id))
    for (const doc of grants.docs) {
      tx.update(doc.ref, {
        [ownedField]: FieldValue.arrayRemove(itemId), pet_wardrobe_revision: FieldValue.increment(1),
        ...(doc.get(field) === itemId ? { [field]: null } : {})
      })
    }
    for (const doc of outfits?.docs ?? []) {
      if (!owners.has(doc.id)) tx.update(doc.ref, { [field]: null, pet_wardrobe_revision: FieldValue.increment(1) })
    }
    return { changed: grants.size, alreadyOwned: 0, nextCursor: null, done: !!outfits && outfits.size < bulkPageSize }
  })
}

export function changePetWardrobeGrant(
  db: Firestore, target: GrantTarget, itemId: unknown, action: unknown, expectedPartnershipId?: unknown
): Promise<PetWardrobeGrantSnapshot> {
  if (!isItemId(itemId) || (action !== 'grant' && action !== 'revoke')) {
    throw new DuoDataError(400, 'Wybierz przedmiot i prawidłową operację.')
  }
  const expected = expectedPartnershipId === undefined ? null : documentId(expectedPartnershipId)
  return db.runTransaction(async tx => {
    const access = await resolveGrantPair(tx, db, target)
    if (!access || (expected && access.partnershipId !== expected)) {
      throw new DuoDataError(409, 'Konto musi należeć do wybranego Gniazdka.')
    }
    const [stored, removed, meta] = await tx.getAll(
      db.collection(catalogCollection).doc(itemId), db.collection(removalsCollection).doc(itemId), db.doc(catalogMetaPath)
    )
    const item = availableGrantItem(stored, removed, itemId, action === 'grant')
    const owned = new Set(await pairWardrobeIds(tx, db, access, meta.get('grantScope')))
    const granting = action === 'grant'
    const field = layoutFields[item.slot]
    const clear = !granting && access.partnership[field] === itemId
    if (granting === owned.has(itemId) && !clear) return pairGrantSnapshot(access, [...owned])
    if (granting) owned.add(itemId)
    else owned.delete(itemId)
    const ownedIds = [...owned]
    tx.update(db.collection('partnerships').doc(access.partnershipId), {
      [ownedField]: ownedIds, pet_wardrobe_revision: FieldValue.increment(1), ...(clear ? { [field]: null } : {})
    })
    return pairGrantSnapshot(access, ownedIds)
  })
}
