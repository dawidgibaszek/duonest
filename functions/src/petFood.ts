import { PET_LIMITS, type PetStats } from './petCare'
import type { PetSpecies, PetSpeciesOption } from './petSpecies'

export const PET_FOOD_STATS = {
  hunger: 'Najedzenie', hydration: 'Nawodnienie', health: 'Zdrowie',
  happiness: 'Szczęście', energy: 'Energia', hygiene: 'Higiena'
} satisfies Record<keyof PetStats, string>

export const PET_FOOD_STAT_KEYS = Object.keys(PET_FOOD_STATS) as (keyof PetStats)[]
export const PET_FOOD_MAX_IMAGE_LENGTH = 48 * 1024
export const PET_FOOD_MAX_ITEMS = 50
export const PET_FOOD_MAX_PURCHASE = 99
export const PET_FOOD_DEFAULT_PRICE = 1

export type PetFoodEffects = Partial<PetStats>
export type PetFoodStock = Record<string, number>
export interface PetFoodItem {
  id: string
  label: string
  image: string | null
  priceCoins: number
  effects: Partial<Record<PetSpecies, PetFoodEffects>>
}
export interface PetFridge {
  items: (Omit<PetFoodItem, 'effects'> & { effects: PetFoodEffects })[]
  species: PetSpecies
}

export interface PetFoodCatalog {
  items: PetFoodItem[]
  species: PetSpeciesOption[]
}

export function petFoodPrice(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : PET_FOOD_DEFAULT_PRICE
}

export function petFoodQuantity(stock: PetFoodStock | undefined, id: string): number {
  const quantity = stock && Object.hasOwn(stock, id) ? stock[id] : 0
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0
}

export function petFoodStatValue(stat: keyof PetStats, value: number, delta: number) {
  return Math.max(stat === 'health' ? PET_LIMITS.healthMin : 0, Math.min(PET_LIMITS.full, value + delta))
}
