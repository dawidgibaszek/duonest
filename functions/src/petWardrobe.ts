import { DEFAULT_PET_SPECIES, PET_SPECIES, type PetSpecies } from './petSpecies'

export const PET_RARITIES = {
  ordinary: { label: 'Zwykły' },
  rare: { label: 'Rzadki' },
  epic: { label: 'Epicki' },
  legendary: { label: 'Legendarny' },
  mythic: { label: 'Mityczny' },
  divine: { label: 'Boski' },
  beta: { label: '.beta' }
} as const

export const PET_WARDROBE_SLOTS = {
  pet_fur: 'Sierść',
  pet_headwear: 'Głowa',
  pet_eyewear: 'Oczy',
  pet_face: 'Twarz',
  pet_expression: 'Mina',
  pet_neckwear: 'Szyja',
  clothes: 'Ubranie',
  pet_left_shoe: 'Lewy but',
  pet_right_shoe: 'Prawy but',
  pet_left_held_item: 'Przedmiot w lewej łapce',
  pet_right_held_item: 'Przedmiot w prawej łapce'
} as const

export const PET_WARDROBE_RIG_PATH = PET_SPECIES[DEFAULT_PET_SPECIES].rigPath
export const PET_WARDROBE_CATALOG_COLLECTION = 'pet_wardrobe_catalog'
export const PET_WARDROBE_OWNED_FIELD = 'pet_wardrobe_owned_ids'
export const PET_WARDROBE_BASE_FUR_ID = 'cream'
export const PET_WARDROBE_DEFAULT_PRICE = 1

export const PET_WARDROBE_LIMITS = {
  maxItems: 128,
  maxLabelLength: 60,
  maxStrokes: 256,
  maxPointsPerStroke: 1024,
  maxPoints: 8000,
  maxImageSourceBytes: 10 * 1024 * 1024,
  maxImageBase64Length: 96 * 1024,
  maxImageSide: 384,
  maxGifBase64Length: 512 * 1024,
  maxGifSide: 256,
  maxGifFrames: 90,
  maxGifPixels: 3 * 1024 * 1024,
  minGifSpeed: 0.5,
  maxGifSpeed: 2,
  maxRequestBytes: (224 + 512) * 1024 * Object.keys(PET_SPECIES).length,
  minBrushWidth: 0.003,
  maxBrushWidth: 0.15,
  minArtWidth: 0.03,
  maxArtWidth: 1
} as const

export type PetWardrobeRarity = keyof typeof PET_RARITIES
const rarityOrder = Object.keys(PET_RARITIES)

export function comparePetWardrobeRarity(a: Pick<PetWardrobeItem, 'rarity'>, b: Pick<PetWardrobeItem, 'rarity'>) {
  return Math.max(0, rarityOrder.indexOf(a.rarity)) - Math.max(0, rarityOrder.indexOf(b.rarity))
}

export type PetWardrobeSlot = keyof typeof PET_WARDROBE_SLOTS
export type PetWardrobeFurTone = string
export function isPetFurTone(value: unknown): value is PetWardrobeFurTone {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(value) && value !== PET_WARDROBE_BASE_FUR_ID
}

export function furPreviewPath(tone: PetWardrobeFurTone) {
  return `pet-wardrobe/previews/${tone}-v1.png`
}

export type PetFurColors = [string, string, string, string]

export function readPetFurColors(value: unknown): PetFurColors | undefined {
  if (!Array.isArray(value) || value.length !== 4) return
  const colors: unknown[] = Array.from(value)
  if (!colors.every((color): color is string => typeof color === 'string' && /^#[\da-f]{6}$/i.test(color))) return
  return colors.map(color => color.toUpperCase()) as PetFurColors
}

export function isPetFurPalettePath(value: unknown, itemId: string): value is string {
  const prefix = `pet-wardrobe/items/${itemId}/`
  return typeof value === 'string' && value.startsWith(prefix) && /^[a-f0-9-]{36}\/palette\.json$/.test(value.slice(prefix.length))
}

export interface PetWardrobeStroke {
  color: string
  width: number
  points: number[]
}

export interface PetWardrobeArt {
  flipX?: boolean
  // Refitted catalog garments keep the compact placement for pre-v6 clients.
  torsoPlacement?: { x: number; y: number; width: number }
  strokes: PetWardrobeStroke[]
  image?: string
  gif?: string
  gifPath?: string
  gifSpeed?: number
  drawingPath?: string
  imagePath?: string
  x: number
  y: number
  width: number
}

export interface PetWardrobeItem {
  id: string
  label: string
  slot: PetWardrobeSlot
  rarity: PetWardrobeRarity
  active: boolean
  builtIn: boolean
  priceDiamonds?: number
  shopVisible?: boolean
  shopPurchasable?: boolean
  previewPath?: string
  furTone?: PetWardrobeFurTone
  furPalettePath?: string
  furArt?: Partial<Record<Exclude<PetSpecies, 'rabbit'>, PetWardrobeArt>>
  art?: PetWardrobeArt
}

export function wardrobeArtForSpecies(item: PetWardrobeItem, species: PetSpecies) {
  return item.slot === 'pet_fur' && species !== 'rabbit' ? item.furArt?.[species] : item.art
}

export function hasPetWardrobeArt(art?: PetWardrobeArt) {
  return !!(art?.strokes?.length || art?.drawingPath || art?.image || art?.imagePath)
}

export function fitsPetSpecies(item: PetWardrobeItem, species: PetSpecies) {
  return item.slot !== 'pet_fur' || isPetFurTone(item.furTone) || isPetFurPalettePath(item.furPalettePath, item.id) ||
    hasPetWardrobeArt(wardrobeArtForSpecies(item, species))
}

export function petWardrobePrice(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : PET_WARDROBE_DEFAULT_PRICE
}

export function isPetWardrobeVisibleInShop(item: PetWardrobeItem): boolean {
  if (item.active !== true || !(item.shopVisible ?? (item.rarity !== 'beta')) ||
      typeof item.label !== 'string' || !item.label.trim() || !Object.hasOwn(PET_WARDROBE_SLOTS, item.slot)) return false

  return (typeof item.previewPath === 'string' && !!item.previewPath.trim()) || hasPetWardrobeArt(item.art) ||
    (item.slot === 'pet_fur' && (isPetFurTone(item.furTone) || isPetFurPalettePath(item.furPalettePath, item.id) ||
      Object.values(item.furArt ?? {}).some(hasPetWardrobeArt)))
}

export function isPetWardrobePurchasable(item: PetWardrobeItem): boolean {
  return isPetWardrobeVisibleInShop(item) && (item.shopPurchasable ?? (item.rarity !== 'beta'))
}

export type PetWardrobeOutfit = Record<PetWardrobeSlot, string | null>

export interface PetWardrobeSnapshot {
  catalogRevision?: number
  items: PetWardrobeItem[]
  ownedIds: string[]
  outfit: PetWardrobeOutfit
  revision?: number
}

export interface PetWardrobeAccount {
  uid: string
  email: string | null
  displayName: string | null
  disabled: boolean
  emailVerified: boolean
}

export interface PetWardrobeAccountPage {
  users: PetWardrobeAccount[]
  nextCursor: string | null
}

export interface PetWardrobePairMember {
  name: string | null
  email: string | null
}

export interface PetWardrobePair {
  id: string
  name: string | null
  members: [PetWardrobePairMember, PetWardrobePairMember]
}

export interface PetWardrobePairPage {
  pairs: PetWardrobePair[]
  nextCursor: string | null
}

export const PET_WARDROBE_ACCOUNT_STATUSES = {
  all: 'Wszystkie konta',
  active: 'Aktywne',
  disabled: 'Wyłączone',
  verified: 'Zweryfikowany e-mail',
  unverified: 'Niezweryfikowany e-mail'
} as const

export interface PetWardrobeAccountFilters {
  q: string
  status: keyof typeof PET_WARDROBE_ACCOUNT_STATUSES
}

export type PetWardrobeGrantAction = 'grant' | 'revoke'

export interface PetWardrobeGrantSnapshot {
  ownedIds: string[]
  partnership: { id: string; name: string | null } | null
}

export interface PetWardrobeBulkGrantResult {
  changed: number
  alreadyOwned: number
  nextCursor: string | null
  done: boolean
}

const builtIn = (id: string, label: string, slot: PetWardrobeSlot, furTone?: PetWardrobeFurTone): PetWardrobeItem => ({
  id, label, slot, rarity: 'beta', active: true, builtIn: true,
  previewPath: `pet-wardrobe/previews/${id}-v1.png`,
  ...(furTone ? { furTone } : {})
})

export const PET_WARDROBE_BUILT_INS: readonly PetWardrobeItem[] = [
  builtIn('white', 'Biała sierść', 'pet_fur', 'white'),
  builtIn('beret', 'Beret', 'pet_headwear'),
  builtIn('plum_snapback', 'Czapka z daszkiem', 'pet_headwear'),
  builtIn('smoke_shades', 'Okulary przeciwsłoneczne', 'pet_eyewear'),
  builtIn('gold_chain', 'Złoty łańcuszek', 'pet_neckwear')
]
