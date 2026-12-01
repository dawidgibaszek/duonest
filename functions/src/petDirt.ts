import { PET_LIMITS } from './petCare'

export interface PetDirtPatch { localX: number; localY: number; opacity: number }

const bodyZones = [
  [-79, -5, -85, -46], [5, 79, -85, -46],
  [-97, -38, -23, 14], [38, 97, -23, 14],
  [-47, -6, -41, -20], [6, 47, -41, -20]
]

export const PET_DIRT_SPOT_COUNT = bodyZones.length

export function petDirtSpots(cycle: string, cleaned: readonly number[] = []) {
  let seed = 0
  for (const character of cycle) seed = Math.imul(seed, 31) + character.charCodeAt(0)
  const random = () => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return (seed >>> 0) / 2 ** 32
  }
  return bodyZones.map(([left, right, top, bottom], id) => {
    const localX = left + random() * (right - left)
    const localY = top + random() * (bottom - top)
    return { id, localX, localY, order: random(),
      x: (256 + localX) / 512, y: ((id < 4 ? 312 : 420) + localY) / 512 }
  }).sort((a, b) => cleaned.indexOf(a.id) - cleaned.indexOf(b.id) || a.order - b.order)
}

export function petDirtiness(hygiene: number) {
  return (PET_LIMITS.full - Math.round(hygiene)) / PET_LIMITS.full
}

export function visibleDirtCount(dirtiness: number) {
  return Math.ceil(dirtiness * PET_DIRT_SPOT_COUNT)
}

export function petDirtPatches(spots: ReturnType<typeof petDirtSpots>, dirtiness: number, progress = (_id: number) => 0) {
  const patches: PetDirtPatch[] = []
  const visible = visibleDirtCount(dirtiness)
  spots.forEach(({ id, localX, localY }, index) => {
    patches[id] = { localX, localY, opacity: index < visible ? (.36 + .52 * dirtiness) * (1 - progress(id)) : 0 }
  })
  return patches
}
