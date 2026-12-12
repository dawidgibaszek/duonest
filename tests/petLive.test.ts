import assert from 'node:assert/strict'
import { test } from 'node:test'
import { petLiveSpace } from '../utils/petLive'

const portrait = {
  area: { left: 0, top: 253, width: 390, height: 509 },
  pet: { left: 41, top: 339, width: 355, height: 355 },
  size: 70
}
const landscape = {
  area: { left: 0, top: 118, width: 844, height: 190 },
  pet: { left: 317, top: 128, width: 210, height: 210 },
  size: 55
}

function position({ area, pet }: typeof portrait, x: number, y: number) {
  return {
    x: (pet.left + x * pet.width - area.left) / area.width,
    y: (pet.top + y * pet.height - area.top) / area.height
  }
}

test('partners see the same point on the pet across orientations', () => {
  for (const [from, to] of [[portrait, landscape], [landscape, portrait]] as const) {
    const sender = petLiveSpace(from.area, from.pet, from.size)!
    const receiver = petLiveSpace(to.area, to.pet, to.size)!
    for (const [x, y] of [[.5, .62], [.31, .52], [.68, .47], [.49, .54]] as const) {
      const expected = position(to, x, y)
      const actual = receiver.receive(sender.send(position(from, x, y)))
      assert.ok(Math.abs(actual.x - expected.x) < 1e-6)
      assert.ok(Math.abs(actual.y - expected.y) < 1e-6)
    }
  }
})

test('shared paths are continuous and ordered, with remote items inside the usable area', () => {
  for (const { area, pet, size } of [portrait, landscape]) {
    const space = petLiveSpace(area, pet, size)!
    let previous = { x: -1, y: -1 }
    for (let i = 0; i <= 100; i++) {
      const point = { x: i / 100, y: i / 100 }
      const sent = space.send(point)
      const received = space.receive(sent)
      assert.ok(sent.x > previous.x && sent.y > previous.y)
      for (const axis of ['x', 'y'] as const) {
        const edge = size / (2 * (axis === 'x' ? area.width : area.height))
        assert.ok(sent[axis] >= 0 && sent[axis] <= 1)
        assert.ok(Math.abs(received[axis] - Math.max(edge, Math.min(1 - edge, point[axis]))) < 1e-6)
      }
      previous = sent
    }
  }
})

test('hidden rooms do not publish invalid coordinates', () => {
  assert.equal(petLiveSpace({ ...portrait.area, height: 0 }, portrait.pet, 50), undefined)
  assert.equal(petLiveSpace(landscape.area, { ...landscape.pet, width: 0 }, 50), undefined)
})
