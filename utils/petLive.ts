export type PetPoint = { x: number; y: number }

type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

// Map the pet and the room edges separately. Inside the contact area, distances
// are measured in character units. Beyond it, stretch only the remaining margin.
function petAxis(center: number, scale: number, sharedCenter: number, sharedScale: number) {
  const before = Math.min(.3, center * .9 / scale)
  const after = Math.min(.3, (1 - center) * .9 / scale)
  function project(origin: number, size: number, target: number, targetSize: number) {
    return (value: number) => {
      if (value < origin - before * size) {
        return value * (target - before * targetSize) / (origin - before * size)
      }
      if (value > origin + after * size) {
        return 1 - (1 - value) * (1 - target - after * targetSize) / (1 - origin - after * size)
      }
      return target + (value - origin) * targetSize / size
    }
  }
  return { send: project(center, scale, sharedCenter, sharedScale), receive: project(sharedCenter, sharedScale, center, scale) }
}

export function petLiveSpace(area: Bounds, body: Bounds, itemSize: number) {
  if (!area.width || !area.height || !body.width || !body.height) return
  const x = (body.left + body.width * .5 - area.left) / area.width
  const y = (body.top + body.height * .62 - area.top) / area.height
  if (x <= 0 || x >= 1 || y <= 0 || y >= 1) return
  // Keep the shared 0..1 coordinates close to the portrait layout.
  const horizontal = petAxis(x, body.width / area.width, .5, .9)
  const vertical = petAxis(y, body.height / area.height, .6, .68)
  const clamp = (value: number, length: number) => {
    const inset = Math.min(.5, itemSize / (2 * length))
    return Math.max(inset, Math.min(1 - inset, value))
  }
  return {
    send: (point: PetPoint) => ({ x: horizontal.send(point.x), y: vertical.send(point.y) }),
    receive: (point: PetPoint) => ({
      x: clamp(horizontal.receive(point.x), area.width),
      y: clamp(vertical.receive(point.y), area.height)
    })
  }
}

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
  release(): Promise<boolean> | undefined
}

export interface PetGesture extends Partial<PetPoint> {
  action: 'pet' | 'tickle' | 'aim' | 'stop' | 'hit'
  strength?: number
}
