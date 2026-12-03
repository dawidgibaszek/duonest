export const gameDifficultyRewards = {
  easy: { coins: 1, minDiamonds: 1, maxDiamonds: 5 },
  hard: { coins: 2, minDiamonds: 5, maxDiamonds: 10 }
} as const

export type GameDifficulty = keyof typeof gameDifficultyRewards
