const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createPetCareState, calculatePetCare, applyPetCare, getPetMood, getPetStatus } = require('../lib/petCare')
const { petFoodStatValue } = require('../lib/petFood')

const hour = 3_600_000
const rounded = stats => Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, Math.round(value)]))
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)

test('tickling rewards stroke count within a shared budget and skips sleeping pets', () => {
  const pet = createPetCareState(100_000)
  pet.stats.happiness = 60
  const touched = applyPetCare(pet, 'tickle', 'first', 100_000, undefined, 3)
  closeTo(touched.gained, 0.3)
  assert.equal(touched.state.lastInteractionType, 'tickle')
  const longer = applyPetCare(touched.state, 'tickle', 'second', 100_000, undefined, 10)
  closeTo(longer.gained, 0.7)
  assert.equal(applyPetCare(longer.state, 'tickle', 'first', 100_000, undefined, 1).gained, 0)
  closeTo(applyPetCare(longer.state, 'tickle', 'second', 104_000, undefined, 10).gained, 0.2)
  const asleep = applyPetCare(longer.state, 'rest', 'first', 104_000).state
  assert.equal(applyPetCare(asleep, 'tickle', 'second', 104_000, undefined, 2).gained, 0)
})

test('new pets start full and decay by real elapsed time, including across days', () => {
  const fresh = createPetCareState(0)
  assert.deepEqual(fresh.stats, { hunger: 100, hydration: 100, hygiene: 100, happiness: 100, energy: 100, health: 100 })
  const expected = [
    [6, { hunger: 75, hydration: 75, hygiene: 75, happiness: 75, energy: 75, health: 100 }],
    [12, { hunger: 50, hydration: 50, hygiene: 50, happiness: 50, energy: 50, health: 100 }],
    [24, { hunger: 0, hydration: 0, hygiene: 0, happiness: 0, energy: 0, health: 5 }],
    [48, { hunger: 0, hydration: 0, hygiene: 0, happiness: 0, energy: 0, health: 5 }]
  ]
  for (const [hours, stats] of expected) assert.deepEqual(rounded(calculatePetCare(fresh, hours * hour).stats), stats)
  assert.equal(fresh.stats.hunger, 100)
  const quarterHour = calculatePetCare(fresh, hour / 4)
  closeTo(quarterHour.stats.happiness, 100 - 100 / 96)
  const direct = calculatePetCare(fresh, 18 * hour)
  const split = calculatePetCare(quarterHour, 18 * hour)
  for (const key of Object.keys(direct.stats)) closeTo(split.stats[key], direct.stats[key])
  assert.deepEqual(calculatePetCare(quarterHour, 0), quarterHour)
})

test('health loss scales with the four non-energy needs under 20 and stops at 5', () => {
  const state = createPetCareState(0)
  state.stats.energy = 0
  assert.equal(calculatePetCare(state, hour).stats.health, 100)
  for (const [need, afterOneHour] of [
    ['hunger', 76.25], ['hydration', 52.5], ['hygiene', 28.75], ['happiness', 5]
  ]) {
    state.stats[need] = 19
    closeTo(calculatePetCare(state, hour / 2).stats.health, (100 + afterOneHour) / 2)
    closeTo(calculatePetCare(state, hour).stats.health, afterOneHour)
  }
  assert.ok(calculatePetCare(state, hour - 1).stats.health > 5)
  assert.equal(calculatePetCare(state, 48 * hour).stats.health, 5)
  assert.equal(petFoodStatValue('health', 12, -20), 5)
})

test('health only changes during the parts of an elapsed interval that meet the thresholds', () => {
  const state = createPetCareState(0)
  Object.assign(state.stats, { hydration: 25, health: 100 })
  const atTwenty = calculatePetCare(state, 1.2 * hour)
  closeTo(atTwenty.stats.hydration, 20)
  assert.equal(atTwenty.stats.health, 100)
  closeTo(calculatePetCare(state, 2.2 * hour).stats.health, 76.25)
  closeTo(calculatePetCare(atTwenty, 2.2 * hour).stats.health, 76.25)

  Object.assign(state.stats, { hunger: 65, hydration: 100, health: 90 })
  const healed = calculatePetCare(state, hour / 2)
  assert.equal(healed.stats.health, 100)
  const direct = calculatePetCare(state, 12 * hour)
  closeTo(direct.stats.health, 71.5)
  closeTo(calculatePetCare(healed, 12 * hour).stats.health, direct.stats.health)

  Object.assign(state.stats, { hunger: 50.5, health: 40, energy: 0 })
  closeTo(calculatePetCare(state, hour).stats.health, 85.6)
  state.stats.hunger = 50
  assert.equal(calculatePetCare(state, hour).stats.health, 40)
})

test('happiness is excluded from recovery and counts towards neglect once recovery ends', () => {
  const state = createPetCareState(0)
  Object.assign(state.stats, { health: 5, happiness: 0, energy: 0 })
  closeTo(calculatePetCare(state, hour / 8).stats.health, 52.5)
  assert.equal(calculatePetCare(state, hour / 4).stats.health, 100)
  assert.equal(getPetMood({ ...state.stats, health: 75, energy: 100, happiness: 30 }), 'Regeneruje się')

  state.stats.hydration = 50 + 100 / 192
  const atThreshold = calculatePetCare(state, hour / 8)
  closeTo(atThreshold.stats.hydration, 50)
  const expected = 52.5 - 23.75 * 0.875
  closeTo(calculatePetCare(state, hour).stats.health, expected)
  closeTo(calculatePetCare(atThreshold, hour).stats.health, expected)
})

test('restoring needs allows gradual recovery from critical health', () => {
  const state = createPetCareState(0)
  Object.assign(state.stats, { health: 1, energy: 0 })
  assert.equal(calculatePetCare(state, 0).stats.health, 5)
  closeTo(calculatePetCare(state, hour / 8).stats.health, 52.5)
  assert.equal(calculatePetCare(state, hour / 4).stats.health, 100)
  const neglected = calculatePetCare(state, 90 * hour)
  const asleep = applyPetCare(neglected, 'rest', 'member', 90 * hour).state
  let caredFor = calculatePetCare(asleep, 96 * hour)
  for (const action of ['feed', 'feed', 'hydrate', 'hydrate', 'clean', 'play', 'play']) {
    caredFor = applyPetCare(caredFor, action, 'member', 96 * hour).state
  }
  assert.equal(caredFor.stats.health, 5)
  assert.equal(calculatePetCare(caredFor, 96.25 * hour).stats.health, 100)
})

test('each action restores its own need, caps at 100 and records only successful care', () => {
  const actions = [
    ['feed', 'hunger', 75], ['hydrate', 'hydration', 75],
    ['play', 'happiness', 65]
  ]
  for (const [action, need, points] of actions) {
    const state = createPetCareState(0)
    state.stats[need] = 0
    const first = applyPetCare(state, action, 'member-a', 0)
    assert.deepEqual(first.state.stats, { ...state.stats, [need]: points })
    assert.equal(first.gained, points)
    assert.equal(first.state.lastInteractionType, action)
    assert.equal(first.state.lastInteractionAt, 0)
    const second = applyPetCare(first.state, action, 'member-b', 0)
    assert.equal(second.gained, 100 - points)
    assert.equal(second.state.stats[need], 100)
    assert.equal(second.state.revision, 2)
    assert.equal(second.state.lastInteractionBy, 'member-b')
    const third = applyPetCare(second.state, action, 'member-a', 0)
    assert.equal(third.gained, 0)
    assert.deepEqual(third.state, second.state)
  }
})

test('a finished bath cleans the pet and starts a new shared dirt cycle', () => {
  const state = createPetCareState(0)
  state.stats.hygiene = 15
  const washedAt = 2 * hour
  const washed = applyPetCare(state, 'clean', 'member-a', washedAt).state
  assert.equal(washed.stats.hygiene, 100)
  assert.equal(washed.lastCleanAt, washedAt)
  assert.equal(washed.lastInteractionType, 'clean')
  assert.deepEqual(applyPetCare(washed, 'clean', 'member-b', washedAt).state, washed)
  const fed = applyPetCare(washed, 'feed', 'member-b', washedAt + hour).state
  closeTo(fed.stats.hygiene, 100 - 100 / 24)
  assert.equal(fed.lastCleanAt, washedAt)
})

test('sleep works at full energy and restores 100 energy over six hours without waking the pet', () => {
  const full = createPetCareState(0)
  delete full.sleeping
  const rested = applyPetCare(full, 'rest', 'member-a', 0)
  assert.equal(rested.gained, 0)
  assert.equal(rested.state.revision, 1)
  assert.equal(rested.state.sleeping, true)
  assert.equal(calculatePetCare(rested.state, hour).stats.energy, 100)

  full.stats.energy = 0
  const asleep = applyPetCare(full, 'rest', 'member-a', 0).state
  assert.equal(asleep.stats.energy, 0)
  const halfway = applyPetCare(asleep, 'rest', 'member-b', 3 * hour).state
  assert.equal(halfway.stats.energy, 50)
  assert.equal(halfway.revision, 1)
  assert.equal(halfway.lastInteractionBy, 'member-a')
  const morning = calculatePetCare(asleep, 6 * hour)
  assert.equal(morning.stats.energy, 100)
  assert.equal(calculatePetCare(halfway, 6 * hour).stats.energy, 100)
  closeTo(calculatePetCare(halfway, 6 * hour).stats.health, morning.stats.health)
  assert.equal(calculatePetCare(asleep, 7 * hour).sleeping, true)

  const awake = applyPetCare(asleep, 'wake', 'member-b', 3 * hour).state
  assert.equal(awake.stats.energy, 50)
  assert.equal(awake.sleeping, false)
  assert.equal(awake.revision, 2)
  closeTo(calculatePetCare(awake, 4 * hour).stats.energy, 50 - 100 / 24)
})

test('moods obey health priority and resolve equal critical needs deterministically', () => {
  const full = createPetCareState(0).stats
  const cases = [
    [{ health: 10, energy: 0 }, 'Stan krytyczny'],
    [{ health: 50, hydration: 5 }, 'Chory'],
    [{ hunger: 15, hydration: 15 }, 'Głodny'],
    [{ hunger: 19, hydration: 15, hygiene: 15 }, 'Spragniony'],
    [{ hygiene: 20 }, 'Brudny'], [{ happiness: 20 }, 'Smutny'], [{ energy: 20 }, 'Zmęczony'],
    [{ health: 75, energy: 35 }, 'Regeneruje się'],
    [{ health: 75, hydration: 50 }, 'Osłabiony'],
    [{ energy: 80 }, 'Szczęśliwy'], [{ energy: 40 }, 'Potrzebuje opieki'], [{ energy: 79 }, 'Spokojny']
  ]
  const animations = new Set()
  for (const [changes, expected] of cases) {
    const stats = { ...full, ...changes }
    assert.equal(getPetMood(stats), expected)
    animations.add(getPetStatus(stats).mood)
  }
  const sleep = getPetStatus({ ...full, health: 1 }, true)
  assert.equal(sleep.label, 'Śpi')
  animations.add(sleep.mood)
  assert.equal(animations.size, cases.length + 1)
})
