export const PETTING_HOLES = 9
export const PETTING_START_SECONDS = 15
export const PETTING_PET_SECONDS = 0.5
export const PETTING_POOP_SECONDS = 5
export const PETTING_BOMB_LIMIT = 3
export const PETTING_HITS_PER_COIN = 15
export const PETTING_HITS_PER_DIAMOND = 50

export function pettingRewards(hits: number, finished: boolean) {
  const coins = Math.floor(hits / PETTING_HITS_PER_COIN)
  const diamonds = finished ? Math.floor(hits / PETTING_HITS_PER_DIAMOND) : 0
  return { coins, diamonds }
}

export type PettingTargetKind = 'pet' | 'poop' | 'bomb'

export function pettingWaveIntervalMs(strokes: number) {
  return 450 + 550 / (1 + strokes / 30)
}
