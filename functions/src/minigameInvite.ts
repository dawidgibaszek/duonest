export const MINIGAME_LABELS = { memory: 'Pamięciówka', sudoku: 'Sudoku', petting: 'Głaskanka' } as const
export type MinigameName = keyof typeof MINIGAME_LABELS
export const MINIGAME_INVITE_MAX_AGE_MS = 2 * 60_000

export function isMinigameName(value: unknown): value is MinigameName {
  return typeof value === 'string' && Object.hasOwn(MINIGAME_LABELS, value)
}

export function isMinigameRoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,64}$/.test(value)
}

export function minigameInviteUrl(game: MinigameName, roomId: string) {
  return `/tabs/tasks?view=pet&game=${game}&room=${roomId}`
}

export function isMinigameInviteUrl(value: string) {
  return /^\/tabs\/tasks\?view=pet&game=(memory|sudoku|petting)&room=[\w-]{1,64}$/.test(value)
}

export function minigameInviteCollection(partnershipId: string) {
  return `partnerships/${partnershipId}/minigame_invites`
}
