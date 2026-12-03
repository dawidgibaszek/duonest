import { gameDifficultyRewards, type GameDifficulty } from './difficulty.ts'

export const MEMORY_ENTRY_ENERGY = 5
export const MEMORY_INSUFFICIENT_ENERGY = 4460
export const GAME_PARTNER_LEFT_LOBBY = 4461
export const MEMORY_CARD_COUNTS = [8, 12, 16] as const
export const DEFAULT_MEMORY_CARD_COUNT = 16

export function memoryDiamondRange(difficulty: GameDifficulty, cardCount: number) {
  const { minDiamonds, maxDiamonds } = gameDifficultyRewards[difficulty]
  const fraction = cardCount / DEFAULT_MEMORY_CARD_COUNT
  return {
    minDiamonds: Math.max(1, Math.floor(minDiamonds * fraction)),
    maxDiamonds: Math.max(1, Math.floor(maxDiamonds * fraction))
  }
}
