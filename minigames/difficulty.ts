export const gameDifficultyRewards = {
  easy: { coins: 1, minDiamonds: 1, maxDiamonds: 5 },
  hard: { coins: 2, minDiamonds: 5, maxDiamonds: 10 }
} as const

export type GameDifficulty = keyof typeof gameDifficultyRewards
export type GameMode = 'solo' | 'duo'
export const GAME_SOLO_REWARD_DIVISOR = 2

export function gameRewardForMode(amount: number, mode: GameMode) {
  return mode === 'solo' ? Math.floor(amount / GAME_SOLO_REWARD_DIVISOR) : amount
}
