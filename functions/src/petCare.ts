import { DEFAULT_PET_SPECIES, type PetSpecies } from './petSpecies'

const HOUR_MS = 3_600_000

export const PET_LIMITS = {
  full: 100,
  healthMin: 5,
  critical: 10,
  sick: 50,
  neglected: 20,
  needsCare: 40,
  recovery: 50,
  happy: 80
} as const

const decayPerHour = PET_LIMITS.full / 24

export const PET_NEEDS = {
  hunger: { decay: decayPerHour, mood: 'Głodny' },
  hydration: { decay: decayPerHour, mood: 'Spragniony' },
  hygiene: { decay: decayPerHour, mood: 'Brudny' },
  happiness: { decay: decayPerHour, mood: 'Smutny' },
  energy: { decay: decayPerHour, mood: 'Zmęczony' }
} as const

export const PET_ACTIONS = {
  feed: { need: 'hunger', points: 75 },
  hydrate: { need: 'hydration', points: 75 },
  clean: { need: 'hygiene', points: 100 },
  play: { need: 'happiness', points: 65 },
  tickle: { need: 'happiness', points: 0.1 }
} as const

export const PET_TICKLE = { maxStrokes: 10, intervalMs: 2000 } as const

type PetNeed = keyof typeof PET_NEEDS
export type PetActionType = keyof typeof PET_ACTIONS | 'rest' | 'wake' | 'food'
export type PetStats = Record<PetNeed | 'health', number>

export interface PetCareState {
  stats: PetStats
  sleeping?: boolean
  species?: PetSpecies
  lastCleanAt?: number
  cleanedDirt?: number[]
  tickleBudgetAt?: number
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

export interface PetBathProgress {
  cycle: number
  spots: number[]
}

const needs = Object.keys(PET_NEEDS) as PetNeed[]
const healthNeeds = needs.filter(need => need !== 'energy')
const recoveryNeeds = healthNeeds.filter(need => need !== 'happiness')
const healthRange = PET_LIMITS.full - PET_LIMITS.healthMin
const healthLossPerNeedPerHour = healthRange / healthNeeds.length
const healthRecoveryPerHour = healthRange * 60 / 15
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
  // Needs only fall between actions. Recovery lasts until the first physical need reaches 50.
  const recoveryHours = recoveryNeeds.reduce((duration, need) => {
    const value = Math.min(PET_LIMITS.full, stats[need])
    return Math.min(duration, Math.max(0, (value - PET_LIMITS.recovery) / PET_NEEDS[need].decay))
  }, hours)
  let neglectedHours = 0

  for (const need of healthNeeds) {
    const { decay } = PET_NEEDS[need]
    const value = Math.min(PET_LIMITS.full, Math.max(0, stats[need]))
    neglectedHours += Math.max(0, hours - Math.max(recoveryHours, (value - PET_LIMITS.neglected) / decay))
    stats[need] = Math.max(0, value - hours * decay)
  }
  const startingEnergy = Math.min(PET_LIMITS.full, Math.max(0, stats.energy))
  const energyRate = state.sleeping ? sleepEnergyPerHour : -PET_NEEDS.energy.decay
  stats.energy = Math.min(PET_LIMITS.full, Math.max(0, startingEnergy + hours * energyRate))

  const startingHealth = Math.min(PET_LIMITS.full, Math.max(PET_LIMITS.healthMin, stats.health))
  const recoveredHealth = Math.min(PET_LIMITS.full, startingHealth + recoveryHours * healthRecoveryPerHour)
  stats.health = Math.max(PET_LIMITS.healthMin, recoveredHealth - neglectedHours * healthLossPerNeedPerHour)
  return { ...state, stats, lastCalculatedAt: time }
}

export function applyPetCare(state: PetCareState, action: Exclude<PetActionType, 'food'>, actor: string, now: number,
  bath?: { points: number; spots: readonly number[] }, tickleStrokes = 0): PetCareResult {
  const current = calculatePetCare(state, now)
  let gained = 0
  if (action === 'rest' || action === 'wake') {
    const sleeping = action === 'rest'
    if (Boolean(current.sleeping) === sleeping) return { state: current, serverNow: now, gained }
    current.sleeping = sleeping
  } else {
    const { need, points } = PET_ACTIONS[action]
    let increase = action === 'clean' && bath ? bath.points : points
    if (action === 'tickle') {
      if (current.sleeping || current.stats.happiness >= PET_LIMITS.full) return { state: current, serverNow: now, gained }
      const time = current.lastCalculatedAt
      const { maxStrokes, intervalMs } = PET_TICKLE
      const budgetAt = Math.max(current.tickleBudgetAt ?? -Infinity, time - maxStrokes * intervalMs)
      const available = Math.max(0, Math.floor((time - budgetAt) / intervalMs))
      const strokes = Math.min(tickleStrokes, available)
      if (strokes <= 0) return { state: current, serverNow: now, gained }
      current.tickleBudgetAt = budgetAt + strokes * intervalMs
      increase = points * strokes
    }
    const value = Math.min(PET_LIMITS.full, current.stats[need] + increase)
    gained = value - current.stats[need]
    if (gained <= 0) return { state: current, serverNow: now, gained }
    current.stats[need] = value
    if (action === 'clean') {
      if (value >= PET_LIMITS.full - 1e-8) {
        current.stats.hygiene = PET_LIMITS.full
        current.lastCleanAt = current.lastCalculatedAt
        delete current.cleanedDirt
      } else if (bath) {
        current.cleanedDirt = [...(current.cleanedDirt ?? []).filter(id => !bath.spots.includes(id)), ...bath.spots]
      }
    }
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

// Values are the mood blend points in the Briar Care Rive state machine.
export const PET_STATUSES = {
  calm: { label: 'Spokojny', mood: 0 },
  sleeping: { label: 'Śpi', mood: 20 },
  happiness: { label: PET_NEEDS.happiness.mood, mood: 40 },
  hunger: { label: PET_NEEDS.hunger.mood, mood: 60 },
  sick: { label: 'Chory', mood: 80 },
  hydration: { label: PET_NEEDS.hydration.mood, mood: 120 },
  hygiene: { label: PET_NEEDS.hygiene.mood, mood: 140 },
  energy: { label: PET_NEEDS.energy.mood, mood: 160 },
  critical: { label: 'Stan krytyczny', mood: 180 },
  recovering: { label: 'Regeneruje się', mood: 200 },
  weakened: { label: 'Osłabiony', mood: 220 },
  happy: { label: 'Szczęśliwy', mood: 240 },
  needsCare: { label: 'Potrzebuje opieki', mood: 260 }
} as const

export function getPetStatus(stats: PetStats, sleeping = false) {
  if (sleeping) return PET_STATUSES.sleeping
  if (stats.health <= PET_LIMITS.critical) return PET_STATUSES.critical
  if (stats.health <= PET_LIMITS.sick) return PET_STATUSES.sick
  const lowest = needs.reduce((first, need) => stats[need] < stats[first] ? need : first)
  if (stats[lowest] <= PET_LIMITS.neglected) return PET_STATUSES[lowest]
  if (stats.health < PET_LIMITS.full) {
    return recoveryNeeds.every(need => stats[need] > PET_LIMITS.recovery) ? PET_STATUSES.recovering : PET_STATUSES.weakened
  }
  if (stats[lowest] >= PET_LIMITS.happy) return PET_STATUSES.happy
  if (stats[lowest] <= PET_LIMITS.needsCare) return PET_STATUSES.needsCare
  return PET_STATUSES.calm
}

export function getPetMood(stats: PetStats): string {
  return getPetStatus(stats).label
}
