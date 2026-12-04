import { GAME_SOLO_REWARD_DIVISOR, type GameMode } from './difficulty'

export const PETTING_HOLES = 9
export const PETTING_START_SECONDS = 15
export const PETTING_PET_SECONDS = 0.5
export const PETTING_POOP_SECONDS = 5
export const PETTING_BOMB_LIMIT = 3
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

export function pettingWaveIntervalMs(strokes: number) {
  return 450 + 550 / (1 + strokes / 30)
}
