export type PetPoint = { x: number; y: number }
export type PetLiveRoom = 'dining-room' | 'bathroom' | 'game-room' | 'bedroom'
export type PetLiveSlot = 'food' | 'bath' | 'ball'
export type PetLivePhase = 'ready' | 'held' | 'flight' | 'serving' | 'served' | 'idle'
export type PetFoodAnimation = 'feed' | 'drink'

export interface PetItemFrame extends PetPoint {
  owner: string
  lease: string
  ts: number
  phase: PetLivePhase
  item?: string
  rotation?: number
  action?: PetFoodAnimation
}

export interface PetLiveItem {
  readonly remote: PetItemFrame | null
  claim(item: string | undefined, point: PetPoint): Promise<boolean>
  move(phase: 'held' | 'flight', point: PetPoint, rotation?: number): void
  release(): void
}

export interface PetGesture extends Partial<PetPoint> {
  action: 'pet' | 'tickle' | 'aim' | 'stop' | 'hit'
  strength?: number
}
