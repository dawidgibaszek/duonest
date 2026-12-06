import { GAME_SOLO_REWARD_DIVISOR, type GameMode } from './difficulty'

export const PETTING_HOLES = 9
export const PETTING_START_SECONDS = 10
export const PETTING_RULES_VERSION = 2
export const PETTING_BOMB_LIMIT = 3
export const PETTING_HIDE_MS = 200
export const PETTING_HITS_PER_COIN = 15
export const PETTING_HITS_PER_DIAMOND = 50

export function pettingRewardTargets(mode: GameMode) {
  const multiplier = mode === 'solo' ? GAME_SOLO_REWARD_DIVISOR : 1
  return { coins: PETTING_HITS_PER_COIN * multiplier, diamonds: PETTING_HITS_PER_DIAMOND * multiplier }
}

export function pettingRewards(hits: number, finished: boolean, mode: GameMode = 'duo') {
  const targets = pettingRewardTargets(mode)
  const coins = Math.floor(hits / targets.coins)
  const diamonds = finished ? Math.floor(hits / targets.diamonds) : 0
  return { coins, diamonds }
}

export type PettingTargetKind = 'pet' | 'poop' | 'bomb'
export type PettingColor = 'mint' | 'lilac'

export function pettingPlayerColor(session: string, hostSession: string): PettingColor {
  return session === hostSession ? 'mint' : 'lilac'
}

export function pettingTimeEffects(rulesVersion: number) {
  return rulesVersion >= PETTING_RULES_VERSION ? { pet: 1, poop: 3, penalty: 0.5 } : { pet: 0.5, poop: 5, penalty: 0 }
}

export function pettingTargetDurationMs(strokes: number) {
  return 450 + 550 / (1 + strokes / 30)
}
