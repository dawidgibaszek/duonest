import { DEFAULT_PET_SPECIES, type PetSpecies } from './petSpecies'

const HOUR_MS = 3_600_000

export const PET_NEEDS = {
  hunger: { decay: 17.5, mood: 'Głodny' },
  hydration: { decay: 18, mood: 'Spragniony' },
  hygiene: { decay: 16.75, mood: 'Brudny' },
  happiness: { decay: 17, mood: 'Smutny' },
  energy: { decay: 0, mood: 'Zmęczony' }
} as const

export const PET_ACTIONS = {
  feed: { need: 'hunger', points: 75 },
  hydrate: { need: 'hydration', points: 75 },
  clean: { need: 'hygiene', points: 100 },
  play: { need: 'happiness', points: 65 }
} as const

export const PET_LIMITS = {
  full: 100,
  healthMin: 1,
  critical: 10,
  sick: 50,
  neglected: 20,
  needsCare: 40,
  recovery: 60,
  happy: 80,
  healthRecovery: 4
} as const

type PetNeed = keyof typeof PET_NEEDS
export type PetActionType = keyof typeof PET_ACTIONS | 'rest' | 'wake' | 'food'
export type PetStats = Record<PetNeed | 'health', number>

export interface PetCareState {
  stats: PetStats
  sleeping?: boolean
  species?: PetSpecies
  lastCleanAt?: number
  revision: number
  lastCalculatedAt: number
  lastInteractionAt: number | null
  lastInteractionBy: string | null
  lastInteractionType: PetActionType | null
}

export interface PetCareView {
  state: PetCareState
  serverNow: number
}

export interface PetSettingsUpdate {
  name?: string | null
  species?: PetSpecies
}

export interface PetCareResult extends PetCareView {
  gained: number
}

const needs = Object.keys(PET_NEEDS) as PetNeed[]
const sleepEnergyPerHour = PET_LIMITS.full / 6

export function createPetCareState(now: number, species: PetSpecies = DEFAULT_PET_SPECIES): PetCareState {
  return {
    stats: Object.fromEntries([...needs, 'health'].map(key => [key, PET_LIMITS.full])) as PetStats,
    species,
    sleeping: false,
    revision: 0,
    lastCalculatedAt: now,
    lastInteractionAt: null,
    lastInteractionBy: null,
    lastInteractionType: null
  }
}

export function calculatePetCare(state: PetCareState, now: number): PetCareState {
  const time = Math.max(state.lastCalculatedAt, now)
  const hours = (time - state.lastCalculatedAt) / HOUR_MS
  const stats = { ...state.stats }
  let recoveryStartsAfter = 0
  let recoveryEndsAfter = hours

  for (const need of needs) {
    const { decay } = PET_NEEDS[need]
    const value = Math.min(PET_LIMITS.full, Math.max(0, stats[need]))
    if (need === 'energy' && state.sleeping) {
      stats.energy = Math.min(PET_LIMITS.full, value + hours * sleepEnergyPerHour)
      recoveryStartsAfter = Math.max(0, (PET_LIMITS.recovery - value) / sleepEnergyPerHour)
      continue
    }
    if (value < PET_LIMITS.recovery) recoveryEndsAfter = 0
    else if (decay > 0) recoveryEndsAfter = Math.min(recoveryEndsAfter, (value - PET_LIMITS.recovery) / decay)
    stats[need] = Math.max(0, value - hours * decay)
  }

  const recoveryHours = Math.max(0, recoveryEndsAfter - recoveryStartsAfter)
  const startingHealth = Math.min(PET_LIMITS.full, Math.max(PET_LIMITS.healthMin, stats.health))
  stats.health = Math.min(PET_LIMITS.full, startingHealth + recoveryHours * PET_LIMITS.healthRecovery)
  return { ...state, stats, lastCalculatedAt: time }
}

export function applyPetCare(state: PetCareState, action: Exclude<PetActionType, 'food'>, actor: string, now: number): PetCareResult {
  const current = calculatePetCare(state, now)
  let gained = 0
  if (action === 'rest' || action === 'wake') {
    const sleeping = action === 'rest'
    if (Boolean(current.sleeping) === sleeping) return { state: current, serverNow: now, gained }
    current.sleeping = sleeping
  } else {
    const { need, points } = PET_ACTIONS[action]
    const value = Math.min(PET_LIMITS.full, current.stats[need] + points)
    gained = value - current.stats[need]
    if (gained <= 0) return { state: current, serverNow: now, gained }
    current.stats[need] = value
    if (action === 'clean') current.lastCleanAt = current.lastCalculatedAt
  }
  markPetInteraction(current, action, actor)
  return { state: current, serverNow: now, gained }
}

export function markPetInteraction(current: PetCareState, action: PetActionType, actor: string) {
  current.revision = (current.revision ?? 0) + 1
  current.lastInteractionAt = current.lastCalculatedAt
  current.lastInteractionBy = actor
  current.lastInteractionType = action
}

export function getPetMood(stats: PetStats): string {
  if (stats.health <= PET_LIMITS.critical) return 'Stan krytyczny'
  if (stats.health <= PET_LIMITS.sick) return 'Chory'
  const lowest = needs.reduce((first, need) => stats[need] < stats[first] ? need : first)
  if (stats[lowest] <= PET_LIMITS.neglected) return PET_NEEDS[lowest].mood
  if (stats.health < PET_LIMITS.full) return stats[lowest] >= PET_LIMITS.recovery ? 'Regeneruje się' : 'Osłabiony'
  if (stats[lowest] >= PET_LIMITS.happy) return 'Szczęśliwy'
  if (stats[lowest] <= PET_LIMITS.needsCare) return 'Potrzebuje opieki'
  return 'Spokojny'
}
