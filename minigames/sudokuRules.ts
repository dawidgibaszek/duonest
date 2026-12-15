export const sudokuColors = ['rose', 'sky', 'mint', 'honey', 'lilac'] as const
export type SudokuColor = typeof sudokuColors[number]

export const sudokuBonusCellsPerPlayer = 3
export const sudokuBonusCoins = 1

export function sudokuDigitHints(cells: readonly number[], selected?: number) {
  const digit = selected === undefined ? 0 : cells[selected]
  const counts = Array<number>(10).fill(0)
  for (const value of cells) {
    if (value) counts[value] = (counts[value] ?? 0) + 1
  }
  return {
    counts,
    isMatch(index: number) {
      return index !== selected && !!digit && cells[index] === digit
    },
    isShaded(index: number) {
      return selected !== undefined && index !== selected &&
        (Math.floor(index / 9) === Math.floor(selected / 9) || index % 9 === selected % 9)
    }
  }
}
