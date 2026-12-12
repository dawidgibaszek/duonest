import type { GameMode } from './difficulty'

export const PETTING_HOLES = 9
export const PETTING_START_SECONDS = 10
export const PETTING_MAX_SECONDS = 20
export const PETTING_RULES_VERSION = 2
export const PETTING_BOMB_LIMIT = 3
export const PETTING_HIDE_MS = 200
export const PETTING_PICKUP_MS = 1400
export type PettingPickup = 'coin' | 'diamond'
export type PettingTargetKind = 'pet' | 'poop' | 'bomb' | PettingPickup
export type PettingColor = 'mint' | 'lilac'

type RandomInt = (min: number, max: number) => number

// A round keeps drawing from the same schedule, regardless of hits or misses.
export function createPettingPickupSchedule(mode: GameMode, randomInt: RandomInt) {
  const solo = mode === 'solo'
  let untilDiamond = solo ? randomInt(3, 5) : randomInt(2, 4)
  let first = true
  return (elapsedMs: number): { atMs: number; kind: PettingPickup } => {
    const delay = first ? randomInt(1800, 2401) : solo ? randomInt(4000, 6001) : randomInt(3000, 4501)
    first = false
    const diamond = --untilDiamond === 0
    if (diamond) untilDiamond = randomInt(4, 7)
    return { atMs: elapsedMs + delay, kind: diamond ? 'diamond' : 'coin' }
  }
}

export function pettingPlayerColor(session: string, hostSession: string): PettingColor {
  return session === hostSession ? 'mint' : 'lilac'
}

export function pettingTimeEffects(rulesVersion: number) {
  return rulesVersion >= PETTING_RULES_VERSION ? { pet: 1, poop: 3, penalty: 1 } : { pet: 0.5, poop: 5, penalty: 0 }
}

export function pettingTempo(strokes: number) {
  // Keep the opening curve, then continue at its slope of roughly +0.1 per ten hits.
  const opening = Math.min(strokes, 30)
  const openingMs = 450 + 550 / (1 + opening / 9)
  return 1000 / openingMs + (strokes - opening) / 100
}

export function pettingTargetDurationMs(strokes: number) {
  return 1000 / pettingTempo(strokes)
}

export function pettingAnimationScale(strokes: number) {
  return Math.min(1, 2 / pettingTempo(strokes))
}
