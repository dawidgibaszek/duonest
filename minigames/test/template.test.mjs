import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { Client } from '@colyseus/sdk'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { calculatePetCare, createPetCareState } from '../../functions/src/petCare.ts'
import { isPetWardrobePurchasable, isPetWardrobeVisibleInShop, PET_WARDROBE_SLOTS } from '../../functions/src/petWardrobe.ts'
import { GAME_PARTNER_LEFT_LOBBY, MEMORY_ENTRY_ENERGY, MEMORY_INSUFFICIENT_ENERGY, memoryDiamondRange } from '../memoryRules.ts'
import { cancelGameEntry, chargeGameEntry, pendingGamesCollection, retryGameTransaction } from '../gameEntry.mjs'
import { queueGameResult, readGameResult, recoverDueGameResults, rewardPetHappiness, rollHappinessReward, saveGameProgress } from '../gameResults.mjs'
import { MemoryRoom } from '../memory.mjs'
import {
  PETTING_HOLES, PETTING_MAX_SECONDS, PETTING_RULES_VERSION, PETTING_START_SECONDS, createPettingPickupSchedule,
  pettingAnimationScale, pettingTargetDurationMs, pettingTempo, pettingTimeEffects
} from '../pettingRules.ts'
import { MinigameRoom } from '../room.mjs'
import { createSudokuPuzzle, sudokuDiamondReward, SudokuRoom } from '../sudoku.mjs'
import { sudokuDigitHints } from '../sudokuRules.ts'

async function until(predicate, timeoutMs = 6000) {
  const deadline = performance.now() + timeoutMs
  while (performance.now() < deadline) {
    if (await predicate()) return
    await sleep(50)
  }
  assert.fail('Timed out waiting for the server or state patch')
}

async function hitPettingTarget(room, findTarget) {
  await until(async () => {
    const target = room.state.targets.find(findTarget)
    if (!target) return false
    const { id } = target
    room.send('petting-hit', id)
    await until(() => !room.state.targets.some(entry => entry.id === id))
    return room.state.lastHitId === id
  }, 12_000)
}

function assertPettingClock(room, started) {
  const { secondsLeft, stroked, petPenalties } = room.state
  const budget = PETTING_START_SECONDS + stroked - petPenalties
  const expected = Math.ceil(budget - (performance.now() - started) / 1000)
  // The client observes the start and timer patches between server ticks.
  assert.ok(Math.abs(secondsLeft - expected) <= 1, `Expected ${expected}s on the clock, got ${secondsLeft}s`)
}

function assertEntryEnergy(before, after) {
  const expected = calculatePetCare(before, after.lastCalculatedAt).stats.energy - MEMORY_ENTRY_ENERGY
  assert.ok(Math.abs(after.stats.energy - expected) < 1e-8)
}

function assertHappinessReward(before, after) {
  const withoutReward = calculatePetCare(before, after.lastCalculatedAt)
  const gain = after.stats.happiness - withoutReward.stats.happiness
  assert.ok(gain >= 20 - 1e-8 && gain <= 40 + 1e-8, `Unexpected happiness gain: ${gain}`)
  assert.equal(after.stats.energy, withoutReward.stats.energy)
  assert.equal(after.lastInteractionType, 'play')
  assert.equal(after.revision, before.revision + 1)
}

function solveSudoku(board) {
  const index = board.indexOf(0)
  if (index < 0) return true
  const row = Math.floor(index / 9)
  const col = index % 9
  const used = new Set(board.filter((_, other) => {
    const otherRow = Math.floor(other / 9)
    const otherCol = other % 9
    return row === otherRow || col === otherCol ||
      (Math.floor(row / 3) === Math.floor(otherRow / 3) && Math.floor(col / 3) === Math.floor(otherCol / 3))
  }))
  for (let digit = 1; digit <= 9; digit++) {
    if (used.has(digit)) continue
    board[index] = digit
    if (solveSudoku(board)) return true
  }
  board[index] = 0
  return false
}

async function solveMemory(players) {
  const [room] = players
  async function revealPair(left, right) {
    const current = players.find(player => player.sessionId === room.state.activeSession)
    const turn = room.state.turn
    current.send('flip', { index: left, turn })
    await until(() => room.state.cards[left].portrait >= 0)
    current.send('flip', { index: right, turn })
    await until(() => room.state.cards[right].portrait >= 0)
    const faces = [room.state.cards[left].portrait, room.state.cards[right].portrait]
    await until(() => players.every(player => player.state.turn > turn))
    return faces
  }

  const cardPositions = Array.from({ length: room.state.cards.length / 2 }, () => [])
  for (let index = 0; index < room.state.cards.length; index += 2) {
    const [left, right] = await revealPair(index, index + 1)
    cardPositions[left].push(index)
    cardPositions[right].push(index + 1)
  }
  for (const [left, right] of cardPositions) {
    if (!room.state.cards[left].matched) await revealPair(left, right)
  }
}

test('Petting keeps spawning coins and diamonds throughout long Solo and Duo rounds', () => {
  for (const [mode, firstDiamondSlots, minGap, maxGap] of [
    ['solo', [3, 4], 4000, 6000],
    ['duo', [2, 3], 3000, 4500]
  ]) {
    for (const [randomInt, firstPickup, firstDiamondSlot, gap, diamondGap] of [
      [min => min, 1800, firstDiamondSlots[0], minGap, 4],
      [(_, max) => max - 1, 2400, firstDiamondSlots[1], maxGap, 6]
    ]) {
      const next = createPettingPickupSchedule(mode, randomInt)
      let elapsed = 0
      for (let slot = 1; slot <= 1000; slot++) {
        const pickup = next(elapsed)
        assert.equal(pickup.atMs - elapsed, slot === 1 ? firstPickup : gap)
        assert.equal(pickup.kind, (slot - firstDiamondSlot) % diamondGap === 0 ? 'diamond' : 'coin')
        elapsed = pickup.atMs
      }
    }
  }
})

test('Petting keeps accelerating beyond double speed in long rounds', () => {
  let previous = pettingTargetDurationMs(0)
  assert.equal(previous, 1000)
  assert.ok(pettingTargetDurationMs(5) < 810)
  assert.equal(pettingTargetDurationMs(9), 725)
  assert.equal(pettingAnimationScale(30), 1)
  assert.ok(pettingTempo(60) > 2)
  assert.ok(pettingTempo(200) > 3)
  assert.ok(pettingTempo(1000) > 10)
  assert.ok(pettingAnimationScale(200) < pettingAnimationScale(60))
  for (const strokes of [1, 5, 15, 29, 30, 31, 60, 100, 200, 300, 1800, 3600, 1000000, 0xffffffff]) {
    const interval = pettingTargetDurationMs(strokes)
    assert.ok(interval < previous && interval > 0)
    assert.ok(Math.abs(interval * pettingTempo(strokes) - 1000) < 1e-9)
    previous = interval
  }
})

test('Minigame happiness rewards never raise happiness above 100%', () => {
  const care = createPetCareState(Date.now())
  care.stats.happiness = 95
  const reward = rollHappinessReward()
  assert.ok(Number.isInteger(reward) && reward >= 20 && reward <= 40)
  assert.equal(rewardPetHappiness(care, reward, 'player').stats.happiness, 100)
})

test('Petting time effects preserve the advertised values for each rules version', () => {
  assert.deepEqual(pettingTimeEffects(PETTING_RULES_VERSION), { pet: 1, poop: 3, penalty: 1 })
  assert.deepEqual(pettingTimeEffects(1), { pet: 0.5, poop: 5, penalty: 0 })
})

test('Firebase-authenticated template, sudoku, memory and petting rooms', { timeout: 180_000 }, async t => {
  const projectId = `demo-duo-games-${Date.now().toString(36)}-${process.pid}`
  for (const host of [process.env.FIREBASE_AUTH_EMULATOR_HOST, process.env.FIRESTORE_EMULATOR_HOST]) {
    assert.match(host ?? '', /^(127\.0\.0\.1|localhost):\d+$/)
  }

  const admin = initializeApp({ projectId })
  const testAccessories = []
  t.after(async () => {
    try { await Promise.all(testAccessories.map(ref => ref.delete())) }
    finally { await deleteApp(admin) }
  })
  const auth = getAuth(admin)
  const db = getFirestore(admin)
  const suffix = Date.now()
  const password = 'Emulator-only-123'
  async function account(name, emailVerified = true) {
    const email = `${name}-${suffix}@example.test`
    const { uid } = await auth.createUser({ email, password, emailVerified })
    const host = process.env.FIREBASE_AUTH_EMULATOR_HOST
    const response = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ email, password, returnSecureToken: true, targetProjectId: projectId })
    })
    const body = await response.json()
    assert.equal(response.status, 200, body.error?.message)
    return { uid, token: body.idToken }
  }
  const [first, second, outsider, otherPartner, unverified] =
    await Promise.all(['first', 'second', 'outsider', 'other'].map(name => account(name)).concat(account('unverified', false)))
  const pair = `pair-${suffix}`
  const otherPair = `other-${suffix}`
  const batch = db.batch()
  for (const [partnershipId, a, b] of [[pair, first, second], [otherPair, outsider, otherPartner]]) {
    batch.set(db.collection('partnerships').doc(partnershipId), { partner1_id: a.uid, partner2_id: b.uid })
    for (const { uid } of [a, b]) {
      batch.set(db.collection('members').doc(uid), { profile_id: uid, partnership_id: partnershipId })
      batch.set(db.collection('profiles').doc(uid), { auth_user_id: uid, partnership_id: partnershipId })
    }
  }
  await batch.commit()

  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise(resolve => probe.close(resolve))
  const endpoint = `http://127.0.0.1:${port}`
  async function resultFor(game, roomId, account, matchKey = pair, status = 200) {
    const response = await fetch(`${endpoint}/${game}/result/${matchKey}/${roomId}`, {
      headers: { Authorization: `Bearer ${account.token}` }
    })
    assert.equal(response.status, status)
    if (response.ok) return response.json()
  }
  async function lobbyFor(game, account) {
    const response = await fetch(`${endpoint}/${game}/lobby/${pair}`, {
      headers: { Authorization: `Bearer ${account.token}` }
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const joinedRooms = []
  let server
  async function stopServer() {
    if (server.exitCode !== null || server.signalCode !== null) return
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  async function startServer() {
    server = spawn(process.execPath, ['--import', 'tsx', 'server.mjs'], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, GOOGLE_CLOUD_PROJECT: projectId, PORT: String(port) },
      stdio: 'inherit'
    })
    await until(() => {
      assert.equal(server.exitCode, null, 'Minigame server stopped before listening')
      return fetch(endpoint, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)
    }, 40_000)
  }
  t.after(async () => {
    await Promise.all(joinedRooms.map(room => room.leave().catch(() => {})))
    await stopServer()
  })
  await startServer()

  function client(account) {
    const connection = new Client(endpoint)
    if (account) connection.auth.token = account.token
    return connection
  }

  async function join(account, game, options) {
    const room = await client(account).joinOrCreate(game, options)
    joinedRooms.push(room)
    return room
  }

  const solo = { mode: 'solo', matchKey: first.uid }
  const duo = { mode: 'duo', matchKey: pair }
  const manualSolo = { ...solo, manualStart: true }
  const manualDuo = { ...duo, manualStart: true }
  await assert.rejects(client().joinOrCreate('template', solo))
  await assert.rejects(client(unverified).joinOrCreate('template', { ...solo, matchKey: unverified.uid }))
  await assert.rejects(client(outsider).joinOrCreate('template', duo))
  await assert.rejects(client(second).joinOrCreate('template', solo))

  const single = await join(first, 'template', solo)
  await until(() => single.state.seats === 1)
  single.send('ready')
  await until(() => single.state.phase === 'playing')
  single.send('confirm')
  await until(() => single.state.phase === 'finished')
  await single.leave()

  const a = await join(first, 'template', duo)
  await until(() => a.state.seats === 2)
  await assert.rejects(client(first).joinOrCreate('template', duo))
  await assert.rejects(client(outsider).joinById(a.roomId, { ...duo, matchKey: otherPair }))
  a.send('ready')
  await until(() => a.state.players.get(a.sessionId).ready)
  assert.equal(a.state.phase, 'waiting')

  const b = await join(second, 'template', duo)
  assert.equal(a.roomId, b.roomId)
  b.send('confirm')
  b.send('ready')
  await until(() => a.state.phase === 'playing' && b.state.phase === 'playing')
  assert.equal(a.state.players.get(b.sessionId).confirmed, false)

  b.reconnection.minUptime = 0
  b.reconnection.delay = 250
  const reconnected = new Promise(resolve => b.onReconnect.once(resolve))
  void b.leave(false)
  await until(() => a.state.players.get(b.sessionId)?.connected === false)
  await reconnected
  await until(() => a.state.players.get(b.sessionId)?.connected === true)

  a.send('confirm')
  await until(() => b.state.players.get(a.sessionId)?.confirmed)
  assert.equal(b.state.phase, 'playing')
  b.send('confirm')
  await until(() => a.state.phase === 'finished' && b.state.phase === 'finished')
  await Promise.all([a.leave(), b.leave()])

  const [newA, newB] = await Promise.all([
    join(first, 'template', duo),
    join(second, 'template', duo)
  ])
  assert.equal(newA.roomId, newB.roomId)
  newA.send('ready')
  newB.send('ready')
  await until(() => newA.state.phase === 'playing')
  await newB.leave()
  await until(() => newA.state.phase === 'abandoned')
  await newA.leave()

  const pairRef = db.collection('partnerships').doc(pair)
  const modernPetting = { pettingRulesVersion: PETTING_RULES_VERSION, pettingInteractiveHiding: true, pettingPickups: true }
  await t.test('Petting scores strokes, rejects expired pickups and saves a separate personal record', async () => {
    const care = createPetCareState(Date.now())
    care.stats.happiness = 50
    await pairRef.update({ pet_care: care, pet_wallet: { coins: 0, diamonds: 0 } })
    const ref = pairRef.collection('minigame_scores').doc('petting')
    const scores = { [first.uid]: 90, [second.uid]: 55 }
    await ref.set({ scores, strokeScores: { [second.uid]: 7 } })
    const secondSolo = { mode: 'solo', matchKey: second.uid }
    await assert.rejects(client(first).joinOrCreate('petting', secondSolo))
    await assert.rejects(client(unverified).joinOrCreate('petting', { ...solo, matchKey: unverified.uid }))
    const [room, otherRoom] = await Promise.all([
      join(first, 'petting', { ...solo, ...modernPetting }), join(second, 'petting', secondSolo)
    ])
    assert.notEqual(room.roomId, otherRoom.roomId)
    await until(() => room.state.players?.size === 1 && otherRoom.state.players?.size === 1)
    assert.equal(room.state.seats, 1)
    assert.equal(room.state.phase, 'waiting')
    assert.equal(room.state.rulesVersion, PETTING_RULES_VERSION)
    assert.equal(otherRoom.state.rulesVersion, 1)
    assert.equal(room.state.pickups, true)
    assert.equal(otherRoom.state.pickups, false)
    await otherRoom.leave()

    let firstCoinId
    let firstCoinExpired = false
    room.onStateChange(state => {
      firstCoinId ??= state.targets.find(target => target.kind === 'coin')?.id
      firstCoinExpired ||= firstCoinId !== undefined && !state.targets.some(target => target.id === firstCoinId)
    })
    room.send('ready', 0)
    await until(() => room.state.phase === 'playing' && room.state.targets?.length > 0)
    assert.equal(room.state.secondsLeft, 10)
    const started = performance.now()
    const charged = (await pairRef.get()).get('pet_care')
    assert.equal(room.state.score, 0)
    assert.equal(room.state.petPenalties, 0)
    assertPettingClock(room, started)
    let previousIds = new Set(room.state.targets.map(entry => entry.id))
    let spawnedAlongside = false
    let expiredId
    let remainingTargets = new Map(room.state.targets.map(({ id, kind, hiding }) => [id, { kind, hiding }]))
    let observedMisses = 0
    await until(() => {
      const { targets } = room.state
      assert.equal(new Set(targets.map(entry => entry.hole)).size, targets.length)
      assert.ok(targets.every(entry => entry.hole >= 0 && entry.hole < PETTING_HOLES && !entry.color))
      const currentIds = new Set(targets.map(entry => entry.id))
      for (const [id, target] of remainingTargets) {
        if (!currentIds.has(id) && target.kind === 'pet') {
          assert.ok(target.hiding)
          observedMisses++
        }
      }
      assert.equal(room.state.petPenalties, observedMisses)
      remainingTargets = new Map(targets.map(({ id, kind, hiding }) => [id, { kind, hiding }]))
      if ([...previousIds].some(id => currentIds.has(id))) {
        spawnedAlongside ||= [...currentIds].some(id => !previousIds.has(id))
        expiredId ??= [...previousIds].find(id => !currentIds.has(id))
      }
      previousIds = currentIds
      return spawnedAlongside && expiredId !== undefined && observedMisses >= 4
    })
    assert.equal(room.state.score, 0)
    assertPettingClock(room, started)

    room.send('petting-hit', -1)
    room.send('petting-hit', expiredId)
    const strike = kind => hitPettingTarget(room, entry => entry.kind === kind)
    await hitPettingTarget(room, entry => entry.kind === 'pet' && entry.hiding)
    assert.equal(room.state.stroked, 1)
    assert.equal(room.state.score, 1)
    let maxTime = 0
    for (let i = 1; i < 50; i++) {
      await strike('pet')
      maxTime = Math.max(maxTime, room.state.secondsLeft)
    }
    assert.equal(maxTime, PETTING_MAX_SECONDS)
    assert.ok(firstCoinExpired)
    room.send('petting-hit', firstCoinId)
    room.send('petting-hit', firstCoinId)
    assert.equal(room.state.coinsEarned, 0)
    assert.equal(room.state.diamondsEarned, 0)
    assert.equal(room.state.score, 50)
    // Keep the clock alive even if the random sequence is short on hazards.
    const waitForHazard = async kind => {
      await until(async () => {
        if (room.state.targets.some(target => target.kind === kind)) return true
        const pet = room.state.targets.find(target => target.kind === 'pet')
        if (pet) {
          room.send('petting-hit', pet.id)
          await until(() => !room.state.targets.some(target => target.id === pet.id))
        }
        return false
      }, 12_000)
    }
    await waitForHazard('poop')
    const beforePoop = room.state.secondsLeft
    await strike('poop')
    assert.equal(room.state.score, room.state.stroked)
    assert.ok(room.state.secondsLeft <= beforePoop - 3)
    for (let count = 1; count <= 3; count++) {
      await waitForHazard('bomb')
      await strike('bomb')
      assert.equal(room.state.bombs, count)
      assert.equal(room.state.score, room.state.stroked)
    }
    await until(() => room.state.phase === 'finished')
    assert.equal(room.state.reason, 'bombs')
    assert.equal(room.state.secondsLeft, 0)
    assert.equal(room.state.targets.length, 0)
    const score = room.state.score
    assert.ok(score >= 50)
    assert.equal(room.state.personalBest, score)
    assert.equal(room.state.coinsEarned, 0)
    assert.equal(room.state.diamondsEarned, 0)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 0, diamonds: 0 })
    assertHappinessReward(charged, (await pairRef.get()).get('pet_care'))
    const strokeScores = { [first.uid]: score, [second.uid]: 7 }
    assert.deepEqual((await ref.get()).data(), { scores, strokeScores })
    for (const [query, expected] of [['', scores], [`?rulesVersion=${PETTING_RULES_VERSION}`, strokeScores]]) {
      for (const account of [first, second, outsider]) {
        const response = await fetch(`${endpoint}/petting/scores/${pair}${query}`, {
          headers: { Authorization: `Bearer ${account.token}` }
        })
        if (account === outsider) assert.equal(response.status, 401)
        else assert.deepEqual(await response.json(), expected)
      }
    }
    await room.leave()
  })

  await t.test('Petting duo charges wrong colors and grants a shared pickup once across both clients', async () => {
    const care = createPetCareState(Date.now())
    await pairRef.update({ pet_care: care, pet_wallet: { coins: 0, diamonds: 0 } })
    const scoreRef = pairRef.collection('minigame_scores').doc('petting')
    const previousScores = (await scoreRef.get()).data()
    const invite = pairRef.collection('minigame_invites').doc('petting')
    const options = { ...manualDuo, pettingLobby: true, ...modernPetting }

    const single = await join(first, 'petting', { ...manualSolo, pettingLobby: true })
    await until(() => single.state.players?.size === 1)
    assert.equal(single.state.seats, 1)
    assert.deepEqual(await lobbyFor('petting', second), { state: 'idle' })
    assert.equal((await invite.get()).exists, false)
    single.send('ready', 0)
    await until(() => single.state.players.get(single.sessionId).ready)
    assert.equal(single.state.phase, 'waiting')
    await single.leave()

    const host = await join(first, 'petting', options)
    await until(() => host.state.players?.size === 1)
    assert.equal(host.state.seats, 2)
    assert.equal(host.state.hostSession, host.sessionId)
    await until(async () => (await invite.get()).get('roomId') === host.roomId)
    assert.deepEqual(await lobbyFor('petting', second), { state: 'join', roomId: host.roomId })
    host.send('ready', 0)
    host.send('start-game', 0)
    await until(() => host.state.players.get(host.sessionId).ready)
    assert.equal(host.state.phase, 'waiting')

    const guest = await client(second).joinById(host.roomId, { ...options, inviteGame: 'petting' })
    joinedRooms.push(guest)
    await until(() => host.state.players.size === 2 && guest.state.players?.size === 2)
    assert.equal(guest.state.seats, 2)
    assert.equal(host.state.rulesVersion, PETTING_RULES_VERSION)
    assert.equal(guest.state.rulesVersion, PETTING_RULES_VERSION)
    assert.equal(host.state.pickups, true)
    assert.equal(guest.state.pickups, true)
    assert.equal(guest.state.hostSession, host.sessionId)
    await until(async () => !(await invite.get()).exists)
    await assert.rejects(client(outsider).joinById(host.roomId, options))

    guest.send('ready', 0)
    guest.send('start-game', 0)
    await until(() => host.state.players.get(guest.sessionId).ready)
    await sleep(120)
    assert.equal(host.state.phase, 'waiting')
    assert.equal((await pairRef.get()).get('pet_care.revision'), care.revision)
    host.send('start-game', 0)
    await until(() => host.state.phase === 'playing' && guest.state.phase === 'playing')
    assert.equal(host.state.secondsLeft, 10)
    assert.equal(guest.state.secondsLeft, 10)
    const started = performance.now()
    const firstPet = host.state.targets.find(target => target.kind === 'pet')
    assert.ok(['mint', 'lilac'].includes(firstPet.color))
    const firstId = firstPet.id
    const firstHole = firstPet.hole
    const [owner, other] = firstPet.color === 'mint' ? [host, guest] : [guest, host]
    other.send('petting-hit', firstId)
    await until(() => [host, guest].every(room => !room.state.targets.some(target => target.id === firstId)), 450)
    for (const room of [host, guest]) {
      assert.equal(room.state.stroked, 0)
      assert.equal(room.state.lastHitId, 0)
      assert.equal(room.state.score, 0)
      assert.equal(room.state.petPenalties, 1)
      assert.equal(room.state.lastPenaltyHole, firstHole)
      assert.equal(room.state.secondsLeft, PETTING_START_SECONDS - 1)
      assertPettingClock(room, started)
    }
    owner.send('petting-hit', firstId)
    const charged = (await pairRef.get()).get('pet_care')
    assertEntryEnergy(care, charged)
    await until(() => host.state.petPenalties >= 2 && host.state.petPenalties === guest.state.petPenalties)
    assert.equal(host.state.score, 0)
    assert.equal(guest.state.score, 0)
    assertPettingClock(host, started)

    await until(() => host.state.targets.some(target => target.kind === 'coin'))
    const coin = host.state.targets.find(target => target.kind === 'coin')
    const coinId = coin.id
    assert.equal(coin.color, '')
    for (const player of [guest, host, guest, host]) player.send('petting-hit', coinId)
    await until(() => [host, guest].every(player => player.state.lastHitId === coinId && player.state.coinsEarned === 1))
    for (const player of [host, guest]) {
      assert.equal(player.state.lastHitKind, 'coin')
      assert.equal(player.state.stroked, 0)
      assert.equal(player.state.score, 0)
      assert.equal(player.state.diamondsEarned, 0)
      assert.ok(!player.state.targets.some(target => target.id === coinId))
      assertPettingClock(player, started)
    }

    for (let hits = 1; hits <= 15; hits++) {
      const [hitter, observer, color] = hits % 2 === 0 ? [guest, host, 'lilac'] : [host, guest, 'mint']
      await hitPettingTarget(hitter, target => target.kind === 'pet' && target.color === color)
      hitter.send('petting-hit', hitter.state.lastHitId)
      await until(() => observer.state.stroked === hits)
      assert.equal(hitter.state.stroked, hits)
      assert.equal(observer.state.lastHitId, hitter.state.lastHitId)
      assert.equal(hitter.state.score, hits)
      assert.equal(observer.state.score, hits)
      assertPettingClock(observer, started)
    }
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 0, diamonds: 0 })

    await guest.leave()
    await until(() => host.state.phase === 'finished')
    assert.equal(host.state.score, 15)
    assert.equal(host.state.coinsEarned, 1)
    assert.equal(host.state.diamondsEarned, 0)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 1, diamonds: 0 })
    assert.deepEqual((await scoreRef.get()).data(), previousScores)
    assert.equal((await pairRef.get()).get('pet_care.revision'), charged.revision)
    await host.leave()
  })

  await t.test('Petting duo with an older client keeps the original uncolored hits and time bonuses', async () => {
    await pairRef.update({ pet_care: createPetCareState(Date.now()) })
    const options = { ...manualDuo, pettingLobby: true }
    const host = await join(first, 'petting', { ...options, ...modernPetting })
    const guest = await join(second, 'petting', options)
    await until(() => [host, guest].every(room => room.state.players?.size === 2))
    assert.equal(host.state.rulesVersion, 1)
    assert.equal(guest.state.rulesVersion, 1)
    assert.equal(host.state.pickups, false)
    assert.equal(guest.state.pickups, false)
    host.send('ready', 0)
    guest.send('ready', 0)
    await until(() => [...host.state.players.values()].every(player => player.ready))
    host.send('start-game', 0)
    await until(() => host.state.phase === 'playing')
    await until(() => host.state.score >= 1)
    assert.equal(host.state.stroked, 0)
    assert.equal(host.state.petPenalties, 0)
    for (const player of [host, guest]) {
      await hitPettingTarget(player, target => target.kind === 'pet' && !target.color)
    }
    assert.equal(guest.state.stroked, 2)
    assert.equal(guest.state.score + guest.state.secondsLeft, PETTING_START_SECONDS + 1)
    await guest.leave()
    await until(() => host.state.phase === 'finished')
    await host.leave()
  })

  await t.test('Only one simultaneous Petting start can spend the last shared energy', async () => {
    const care = createPetCareState(Date.now())
    care.stats.energy = MEMORY_ENTRY_ENERGY + 1
    care.stats.happiness = 50
    await pairRef.update({ pet_care: care })
    const rooms = await Promise.all([
      join(first, 'petting', solo),
      join(second, 'petting', { mode: 'solo', matchKey: second.uid })
    ])
    await until(() => rooms.every(room => room.state.players?.size === 1))
    const rejected = new Map()
    const started = new Set()
    for (const room of rooms) {
      room.onLeave(code => rejected.set(room, code))
      room.onStateChange(state => { if (state.phase === 'playing') started.add(room) })
      room.send('ready', 0)
      room.send('ready', 0)
    }
    await until(() => rejected.size === 1 && started.size === 1, 25_000)
    assert.deepEqual([...rejected.values()], [MEMORY_INSUFFICIENT_ENERGY])
    const charged = (await pairRef.get()).get('pet_care')
    assert.ok(charged.stats.energy > 0 && charged.stats.energy <= 1)
    const [active] = started
    assert.ok(!rejected.has(active))
    await active.leave()
    const result = pairRef.collection('pet_care_requests').doc(`petting-${active.roomId}`)
    await until(async () => (await result.get()).exists)
    assert.deepEqual((await pairRef.get()).get('pet_care'), charged)
  })

  await t.test('Both games publish invitations and join only the invited lobby', async () => {
    await pairRef.update({ pet_care: createPetCareState(Date.now()) })
    for (const game of ['memory', 'sudoku']) {
      const invite = pairRef.collection('minigame_invites').doc(game)
      const host = await join(first, game, manualDuo)
      await until(async () => (await invite.get()).get('roomId') === host.roomId)
      const published = (await invite.get()).data()
      assert.equal(published.hostId, first.uid)
      assert.equal(published.recipientId, second.uid)
      assert.equal(typeof published.createdAt, 'number')
      await assert.rejects(client(outsider).joinById(host.roomId, { ...manualDuo, inviteGame: game }))
      await assert.rejects(client(second).joinById(host.roomId, {
        ...manualDuo, inviteGame: game === 'memory' ? 'sudoku' : 'memory'
      }))
      const guest = await client(second).joinById(host.roomId, { ...manualDuo, inviteGame: game })
      joinedRooms.push(guest)
      await until(async () => !(await invite.get()).exists)
      await Promise.all([host.leave(), guest.leave()])
      await assert.rejects(client(second).joinById(host.roomId, { ...manualDuo, inviteGame: game }))

      const next = await join(first, game, manualDuo)
      await until(async () => (await invite.get()).get('roomId') === next.roomId)
      await next.leave()
      await until(async () => !(await invite.get()).exists)
    }
  })

  await t.test('Sudoku accepts concurrent moves and rewards each completed block once', async () => {
    const care = createPetCareState(Date.now())
    care.stats.energy = MEMORY_ENTRY_ENERGY - 1
    care.stats.happiness = 50
    await pairRef.update({ pet_care: care, pet_wallet: { coins: 25, diamonds: 7 } })
    const sudokuLobby = async (account, status = 200) => {
      const response = await fetch(`${endpoint}/sudoku/lobby/${pair}`, {
        headers: { Authorization: `Bearer ${account.token}` }
      })
      assert.equal(response.status, status)
      if (response.ok) return response.json()
    }

    await sudokuLobby(outsider, 401)
    assert.deepEqual(await sudokuLobby(first), { state: 'idle' })
    await assert.rejects(client(first).joinOrCreate('sudoku', solo), { code: MEMORY_INSUFFICIENT_ENERGY })
    await assert.rejects(client(first).joinOrCreate('sudoku', duo), { code: MEMORY_INSUFFICIENT_ENERGY })
    assert.deepEqual(await sudokuLobby(first), { state: 'idle' })
    await pairRef.update({ 'pet_care.stats.energy': 20 })
    const host = await join(first, 'sudoku', { ...duo, sudokuBonuses: true })
    await assert.rejects(client(first).joinOrCreate('sudoku', duo))
    const invitation = await sudokuLobby(second)
    assert.deepEqual(invitation, { state: 'join', roomId: host.roomId })
    await assert.rejects(client(outsider).joinById(invitation.roomId, duo))
    const guest = await client(second).joinById(invitation.roomId, duo)
    joinedRooms.push(guest)
    assert.deepEqual(await sudokuLobby(first), { state: 'busy' })
    const beforeStart = (await pairRef.get()).get('pet_care')
    assert.equal(beforeStart.stats.energy, 20)
    host.send('ready')
    guest.send('ready')
    await until(() => host.state.phase === 'playing' && guest.state.phase === 'playing')
    assert.equal(host.state.bonusCells.size, 0)
    assert.equal(guest.state.bonusCells.size, 0)
    assert(host.state.elapsedSeconds <= 1)
    assert.equal(host.state.penaltySeconds, 0)
    const charged = (await pairRef.get()).get('pet_care')
    assertEntryEnergy(beforeStart, charged)

    const board = [...host.state.cells]
    const solution = [...board]
    assert.match(host.state.givens, /^\d{81}$/)
    assert.equal(host.state.givens, board.join(''))
    assert(solveSudoku(solution))
    const blanks = board.flatMap((digit, index) => digit ? [] : [index])
    const [firstIndex, secondIndex, conflictIndex, mistakeIndex] = blanks
    const players = [host, guest]
    const openingPlayer = players.find(room => room.sessionId === host.state.activeSession)
    const waitingPlayer = players.find(room => room !== openingPlayer)
    assert.deepEqual(host.state.toJSON().selections, {})
    openingPlayer.send('select', 0)
    waitingPlayer.send('select', 80)
    await until(() => host.state.selections.get(waitingPlayer.sessionId) === 80 &&
      guest.state.selections.get(openingPlayer.sessionId) === 0)
    waitingPlayer.send('select', 0)
    await until(() => players.every(player => player.state.selections.get(waitingPlayer.sessionId) === 0))
    for (const index of [-1, 81, 3.5, '7']) openingPlayer.send('select', index)

    const initialTurn = host.state.turn
    openingPlayer.send('place', { index: firstIndex, value: solution[firstIndex], turn: initialTurn, requestId: 1 })
    waitingPlayer.send('place', { index: secondIndex, value: solution[secondIndex], turn: initialTurn, requestId: 2 })
    await until(() => host.state.turn === initialTurn + 2 && guest.state.turn === initialTurn + 2)
    assert.equal(host.state.cells[firstIndex], solution[firstIndex])
    assert.equal(host.state.cells[secondIndex], solution[secondIndex])

    const hostConflict = new Promise(resolve => openingPlayer.onMessage('place-rejected', resolve))
    const guestConflict = new Promise(resolve => waitingPlayer.onMessage('place-rejected', resolve))
    openingPlayer.send('place', { index: conflictIndex, value: solution[conflictIndex], turn: initialTurn, requestId: 3 })
    waitingPlayer.send('place', { index: conflictIndex, value: solution[conflictIndex], turn: initialTurn, requestId: 4 })
    const rejectedConflict = await Promise.race([hostConflict, guestConflict, sleep(3000)])
    assert([3, 4].includes(rejectedConflict?.requestId))
    await until(() => host.state.turn === initialTurn + 3 && guest.state.turn === initialTurn + 3)
    assert.equal(host.state.cells[conflictIndex], solution[conflictIndex])

    const invalidMove = new Promise(resolve => waitingPlayer.onMessage('invalid-move', resolve))
    const wrongDigit = solution[mistakeIndex] % 9 + 1
    waitingPlayer.send('place', { index: mistakeIndex, value: wrongDigit, turn: initialTurn, requestId: 5 })
    assert.deepEqual(await Promise.race([invalidMove, sleep(3000)]), { index: mistakeIndex, turn: initialTurn, requestId: 5 })
    assert.equal(host.state.turn, initialTurn + 3)
    await until(() => players.every(player => player.state.penaltySeconds === 5 && player.state.elapsedSeconds >= 5))
    openingPlayer.send('place', { index: mistakeIndex, value: wrongDigit, turn: initialTurn })
    await until(() => players.every(player => player.state.penaltySeconds === 10 && player.state.elapsedSeconds >= 10))
    assert.equal(host.state.cells[mistakeIndex], 0)

    guest.reconnection.minUptime = 0
    guest.reconnection.delay = 1350
    const resumed = new Promise(resolve => guest.onReconnect.once(resolve))
    void guest.leave(false)
    await until(() => host.state.players.get(guest.sessionId)?.connected === false)
    const frozenTime = host.state.elapsedSeconds
    await sleep(1050)
    assert.equal(host.state.elapsedSeconds, frozenTime)
    await resumed
    await until(() => host.state.players.get(guest.sessionId)?.connected === true)
    assert.equal(host.state.turn, initialTurn + 3)
    assert.equal(host.state.penaltySeconds, 10)
    assert(players.every(player => player.state.selections.get(openingPlayer.sessionId) === 0))
    guest.send('select', 7)
    await until(() => host.state.selections.get(guest.sessionId) === 7)
    assert.equal(host.state.turn, initialTurn + 3)

    const filledTogether = new Set([firstIndex, secondIndex, conflictIndex])
    let moveCount = initialTurn + 3
    for (const [offset, index] of blanks.filter(index => !filledTogether.has(index)).entries()) {
      const player = offset % 2 === 0 ? openingPlayer : waitingPlayer
      const requestId = 100 + offset
      player.send('place', { index, value: solution[index], turn: initialTurn, requestId })
      moveCount++
      await until(() => host.state.turn === moveCount && guest.state.turn === moveCount)
      assert.equal(host.state.cells[index], solution[index])
    }
    await until(() => host.state.phase === 'finished' && guest.state.phase === 'finished')
    assert.equal(host.state.remaining, 0)
    assert.equal(host.state.coinsEarned, 18)
    const diamonds = host.state.diamondsReward
    assert.equal(diamonds, sudokuDiamondReward(host.state.elapsedSeconds))
    assert.equal(diamonds, 10)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 43, diamonds: 7 + diamonds })
    assert.ok((await pairRef.get()).get('pet_inventory_revision') > 0)
    const rewarded = (await pairRef.get()).get('pet_care')
    assertHappinessReward(charged, rewarded)
    assert.deepEqual(await sudokuLobby(first), { state: 'idle' })
    await Promise.all([host.leave(), guest.leave()])
    const result = await resultFor('sudoku', host.roomId, first)
    assert.equal(result.kind, 'finished')
    assert.equal(result.coins, 18)
    assert.equal(result.diamonds, diamonds)
    assert.equal(result.penalty, 10)
    assert.deepEqual((await pairRef.get()).get('pet_care'), rewarded)

    await pairRef.update({ 'pet_care.stats.energy': MEMORY_ENTRY_ENERGY + 1 })
    const [nextHost, nextGuest] = await Promise.all([join(first, 'sudoku', duo), join(second, 'sudoku', duo)])
    await until(() => nextHost.state.players?.size === 2)
    await pairRef.update({ 'pet_care.stats.energy': MEMORY_ENTRY_ENERGY - 1 })
    const closeCodes = []
    for (const player of [nextHost, nextGuest]) {
      player.onLeave(code => closeCodes.push(code))
      player.send('ready')
    }
    await until(() => closeCodes.length === 2)
    assert.deepEqual(closeCodes, [MEMORY_INSUFFICIENT_ENERGY, MEMORY_INSUFFICIENT_ENERGY])
    assert.equal((await pairRef.get()).get('pet_care.stats.energy'), MEMORY_ENTRY_ENERGY - 1)
  })

  await t.test('Easy Sudoku shares colors and rewards matching moves alongside blocks', async () => {
    await pairRef.update({ 'pet_care.stats.energy': 20, pet_wallet: { coins: 0, diamonds: 0 } })
    const bonusDuo = { ...manualDuo, sudokuBonuses: true }
    const host = await join(first, 'sudoku', bonusDuo)
    await until(() => host.state.givens?.length === 81 && host.state.playerColors?.size === 1)
    assert.equal(host.state.playerColors.get(host.sessionId), 'rose')
    assert.equal(host.state.bonusCells.size, 0)
    const guest = await join(second, 'sudoku', bonusDuo)
    await until(() => [host, guest].every(room => room.state.playerColors?.size === 2))
    assert.equal(host.state.playerColors.get(guest.sessionId), 'sky')
    assert.deepEqual(guest.state.toJSON().playerColors, host.state.toJSON().playerColors)
    host.send('color', 'honey')
    guest.send('color', 'honey')
    host.send('ready', 0)
    guest.send('ready', 0)
    await until(() => [...host.state.players.values()].every(player => player.ready))
    assert.equal([...host.state.playerColors.values()].filter(color => color === 'honey').length, 1)
    assert.equal(new Set(host.state.playerColors.values()).size, 2)
    host.send('color', 'mint')
    guest.send('color', 'lilac')
    await until(() => [host, guest].every(room => room.state.playerColors.get(host.sessionId) === 'mint' &&
      room.state.playerColors.get(guest.sessionId) === 'lilac'))
    guest.send('color', 'mint')
    guest.send('color', { color: 'rose' })
    host.send('color', 'unknown')
    guest.send('start-game', 0)
    guest.send('difficulty', 'easy')
    await sleep(120)
    assert.equal(host.state.phase, 'waiting')
    assert.equal(host.state.difficulty, 'hard')
    assert.equal((await pairRef.get()).get('pet_care.stats.energy'), 20)
    host.send('difficulty', 'easy')
    host.send('ready', 0)
    await until(() => host.state.boardVersion === 1 && guest.state.boardVersion === 1)
    assert.equal(host.state.remaining, 27)
    assert([...host.state.players.values()].every(player => !player.ready))
    assert.equal(guest.state.givens, host.state.givens)
    const colors = { [host.sessionId]: 'mint', [guest.sessionId]: 'lilac' }
    assert.deepEqual(host.state.toJSON().playerColors, colors)
    assert.equal(host.state.bonusCells.size, 0)
    host.send('ready', 1)
    guest.send('ready', 1)
    await until(() => [...host.state.players.values()].every(player => player.ready))
    host.send('start-game', 0)
    await sleep(120)
    assert.equal(host.state.phase, 'waiting')
    host.send('start-game', 1)
    await until(() => host.state.phase === 'playing' && guest.state.phase === 'playing')
    assert.equal(host.state.difficulty, 'easy')
    const board = [...host.state.cells]
    const solution = [...board]
    assert(solveSudoku(solution))
    const bonusCells = host.state.toJSON().bonusCells
    assert.deepEqual(guest.state.toJSON().bonusCells, bonusCells)
    const indicesFor = color => Object.keys(bonusCells).filter(index => bonusCells[index] === color).map(Number)
    const hostIndices = indicesFor('mint')
    const guestIndices = indicesFor('lilac')
    assert.equal(Object.keys(bonusCells).length, 6)
    assert.equal(hostIndices.length, 3)
    assert.equal(guestIndices.length, 3)
    assert(Object.keys(bonusCells).every(index => board[index] === 0))
    const [ownBonus] = hostIndices
    const [partnerBonus, guestBonus, lastBonus] = guestIndices

    host.send('color', 'rose')
    host.send('place', { index: ownBonus, value: solution[ownBonus] % 9 + 1, turn: 0 })
    await until(() => guest.state.penaltySeconds === 5)
    assert.equal(host.state.coinsEarned, 0)
    assert.equal(host.state.cells[ownBonus], 0)
    assert.deepEqual(host.state.toJSON().playerColors, colors)

    async function place(player, index) {
      const turn = host.state.turn
      player.send('place', { index, value: solution[index], turn })
      await until(() => host.state.turn === turn + 1 && guest.state.turn === turn + 1)
    }
    await place(host, ownBonus)
    await until(() => host.state.coinsEarned === 1 && guest.state.coinsEarned === 1)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 1, diamonds: 0 })
    const duplicate = new Promise(resolve => guest.onMessage('place-rejected', resolve))
    guest.send('place', { index: ownBonus, value: solution[ownBonus], turn: 1, requestId: 1 })
    assert.deepEqual(await Promise.race([duplicate, sleep(3000)]), { index: ownBonus, turn: 1, requestId: 1 })
    await place(host, partnerBonus)

    guest.reconnection.minUptime = 0
    guest.reconnection.delay = 500
    const resumed = new Promise(resolve => guest.onReconnect.once(resolve))
    void guest.leave(false)
    await resumed
    await until(() => host.state.players.get(guest.sessionId)?.connected &&
      guest.state.players.get(guest.sessionId)?.connected)
    assert.deepEqual(guest.state.toJSON().playerColors, colors)
    assert.deepEqual(guest.state.toJSON().bonusCells, bonusCells)

    for (const index of board.keys()) {
      if (board[index] || [ownBonus, partnerBonus, lastBonus].includes(index)) continue
      await place(index === guestBonus ? guest : host, index)
    }
    await place(guest, lastBonus)
    await until(() => host.state.phase === 'finished')
    assert.equal(host.state.coinsEarned, 14)
    assert.equal(host.state.diamondsReward, 5)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 14, diamonds: 5 })
    const result = await resultFor('sudoku', host.roomId, second)
    assert.equal(result.coins, 14)
    await Promise.all([host.leave(), guest.leave()])
  })

  const catalog = db.collection('pet_wardrobe_catalog')
  await t.test('Memory waits for enough catalog graphics before it can start a board', async test => {
    const revision = '00000000-0000-4000-8000-000000000001'
    const artwork = index => ({
      slot: 'pet_headwear', active: true,
      art: { x: .3, y: .2, width: .3, drawingPath: `pet-wardrobe/items/memory_sparse_${index}/${revision}/drawing.json` }
    })
    const heads = Array.from({ length: 4 }, (_, index) => catalog.doc(`memory_sparse_${index}`))
    const fur = catalog.doc('memory_sparse_fur')
    const care = createPetCareState(Date.now())
    care.stats.energy = 30
    await pairRef.update({ pet_care: care })
    await Promise.all([
      ...heads.slice(0, 3).map((ref, index) => ref.set(artwork(index))),
      fur.set({ slot: 'pet_fur', active: true, furPalettePath: `pet-wardrobe/items/${fur.id}/${revision}/palette.json` })
    ])
    test.after(async () => { await Promise.all([...heads, fur].map(ref => ref.delete())) })

    const room = await join(first, 'memory', manualSolo)
    test.after(() => room.leave())
    await until(() => room.state.boardUnavailable)
    assert.equal(room.state.cards.length, 0)
    room.send('card-count', 8)
    await until(() => room.state.boardVersion === 1)
    assert.equal(room.state.boardUnavailable, false)
    assert.equal(room.state.cards.length, 8)
    assert(room.state.outfits.some(outfit => outfit.furId === fur.id))
    assert.equal(new Set(room.state.outfits.map(outfit => JSON.stringify([outfit.furId, [...outfit.accessoryIds]]))).size, 4)

    room.send('difficulty', 'easy')
    await until(() => room.state.boardVersion === 2)
    assert.equal(room.state.boardUnavailable, true)
    assert.equal(room.state.cards.length, 0)
    room.send('ready', 2)
    await until(() => room.state.players.get(room.sessionId)?.ready)
    room.send('start-game', 2)
    await sleep(120)
    assert.equal(room.state.phase, 'waiting')
    assert.equal((await pairRef.get()).get('pet_care.stats.energy'), 30)

    await heads[3].set(artwork(3))
    room.send('refresh-board', 2)
    await until(() => room.state.boardVersion === 3)
    assert.equal(room.state.boardUnavailable, false)
    assert.equal(room.state.cards.length, 8)
    assert.deepEqual(new Set([...room.state.outfits].flatMap(outfit => [...outfit.accessoryIds])), new Set(heads.map(ref => ref.id)))
  })

  const wardrobe = db.batch()
  const slots = Object.keys(PET_WARDROBE_SLOTS).filter(slot => slot !== 'pet_fur')
  for (const slot of slots) {
    const count = slot === 'pet_headwear' ? 10 : 1
    for (let index = 0; index < count; index++) {
      const ref = catalog.doc(`memory-${suffix}-${slot}-${index}`)
      testAccessories.push(ref)
      wardrobe.set(ref, {
        slot, active: true, art: { x: .3 + index * .01, y: .2, width: .3,
          strokes: [{ color: '#000000', width: .1, points: [.4, .2, .5 + index * .025, .7] }] }
      })
    }
  }
  const inactive = catalog.doc(`inactive-${suffix}`)
  wardrobe.set(inactive, { slot: 'pet_headwear', active: false, art: { x: .3, y: .2, width: .3 } })
  const fur = `fur-${suffix}`
  const furRef = catalog.doc(fur)
  wardrobe.set(furRef, { slot: 'pet_fur', active: true, furTone: 'white' })
  const initialCare = createPetCareState(Date.now())
  const initialWallet = { coins: 25, diamonds: 7 }
  initialCare.stats.energy = MEMORY_ENTRY_ENERGY - 1
  initialCare.stats.happiness = 50
  wardrobe.update(pairRef, { pet_fur: fur, pet_care: initialCare, pet_wallet: initialWallet })
  await wardrobe.commit()
  testAccessories.push(inactive, furRef)

  await assert.rejects(client(first).joinOrCreate('memory', solo), { code: MEMORY_INSUFFICIENT_ENERGY })
  await assert.rejects(client(outsider).joinOrCreate('memory', duo))
  const lobby = async (account, status = 200) => {
    const response = await fetch(`${endpoint}/memory/lobby/${pair}`, {
      headers: { Authorization: `Bearer ${account.token}` }
    })
    assert.equal(response.status, status)
    if (response.ok) return response.json()
  }
  await lobby(outsider, 401)
  assert.deepEqual(await lobby(second), { state: 'idle' })
  await assert.rejects(client(first).joinOrCreate('memory', duo), { code: MEMORY_INSUFFICIENT_ENERGY })
  const insufficientCare = (await pairRef.get()).get('pet_care')
  assert.equal(insufficientCare.stats.energy, calculatePetCare(initialCare, insufficientCare.lastCalculatedAt).stats.energy)
  assert.deepEqual(await lobby(second), { state: 'idle' })
  await pairRef.update({ 'pet_care.stats.energy': MEMORY_ENTRY_ENERGY + 1 })
  const soloLobby = await join(first, 'memory', duo)
  await soloLobby.leave()
  assert.deepEqual(await lobby(first), { state: 'idle' })
  const beforeRound = (await pairRef.get()).get('pet_care')
  assert.equal(beforeRound.stats.energy, MEMORY_ENTRY_ENERGY + 1)
  assert.equal(beforeRound.revision, initialCare.revision)
  const memoryA = await join(first, 'memory', duo)
  await until(() => memoryA.state.cards?.length === 16)
  memoryA.send('difficulty', 'easy')
  await until(() => memoryA.state.boardVersion === 1)
  assert.equal(memoryA.state.difficulty, 'easy')
  assert.equal(memoryA.state.furId, '')
  assert(memoryA.state.outfits.every(outfit => outfit.accessoryIds.length === 1 && !outfit.furId))
  assert.equal(new Set([...memoryA.state.outfits].flatMap(outfit => [...outfit.accessoryIds])).size, 8)
  memoryA.send('difficulty', 'hard')
  await until(() => memoryA.state.boardVersion === 2)
  assert.equal(memoryA.state.species, 'rabbit')
  assert.equal(memoryA.state.furId, fur)
  assert.equal(memoryA.state.secondsLeft, 120)
  const outfits = [...memoryA.state.outfits].map(outfit => [...outfit.accessoryIds])
  assert.equal(outfits.length, 8)
  assert.equal(new Set(outfits.map(outfit => JSON.stringify(outfit))).size, 8)
  const coats = new Set([...memoryA.state.outfits].map(outfit => outfit.furId))
  assert(coats.has(''))
  assert(coats.size > 1)
  const chosenCoats = await db.getAll(...[...coats].filter(Boolean).map(id => catalog.doc(id)))
  assert(chosenCoats.every(item => item.get('slot') === 'pet_fur' && item.get('active')))
  assert.equal(new Set(chosenCoats.map(item => item.get('furTone'))).size, chosenCoats.length)
  const chosen = [...new Set(outfits.flat())]
  const chosenAccessories = await db.getAll(...chosen.map(id => catalog.doc(id)))
  assert(chosenAccessories.every(item => item.get('active') && item.get('slot') !== 'pet_fur' && item.get('art')))
  const slotsById = new Map(chosenAccessories.map(item => [item.id, item.get('slot')]))
  for (const outfit of outfits) {
    assert.deepEqual(outfit.map(id => slotsById.get(id)), slots)
  }
  assert.deepEqual(await lobby(second), { state: 'join', roomId: memoryA.roomId })
  assert.deepEqual(await lobby(first), { state: 'busy' })
  await assert.rejects(client(second).create('memory', duo))
  assert(memoryA.state.cards.every(card => card.portrait === -1))
  memoryA.send('ready', memoryA.state.boardVersion)
  await until(() => memoryA.state.players.get(memoryA.sessionId)?.ready)
  assert.equal(memoryA.state.phase, 'waiting')

  const memoryB = await client(second).joinById(memoryA.roomId, duo)
  joinedRooms.push(memoryB)
  assert.equal(memoryA.roomId, memoryB.roomId)
  await until(() => memoryB.state.outfits?.length === 8)
  assert.deepEqual(memoryB.state.outfits.toJSON(), memoryA.state.outfits.toJSON())
  assert.deepEqual((await pairRef.get()).get('pet_care'), beforeRound)
  memoryB.send('flip', { index: 0, turn: 0 })
  memoryB.send('ready', memoryB.state.boardVersion)
  await until(() => memoryA.state.phase === 'playing' && memoryB.state.phase === 'playing')
  const charged = (await pairRef.get()).get('pet_care')
  assertEntryEnergy(beforeRound, charged)
  assert.equal(charged.revision, initialCare.revision + 1)
  assert.deepEqual(await lobby(second), { state: 'busy' })
  assert.equal(memoryA.state.cards[0].portrait, -1)
  const flip = (from, index, turn = from.state.turn) => from.send('flip', { index, turn })
  const activePlayer = () => memoryA.state.activeSession === memoryA.sessionId ? memoryA : memoryB
  async function checkCoinAward() {
    const pairs = memoryA.state.matchedPairs
    const coins = pairs * 2
    await until(() => memoryA.state.coinsEarned === coins && memoryB.state.coinsEarned === coins)
    const rewardedCards = room => Array.from(room.state.cards, (card, index) => card.matchNumber === pairs ? index : -1)
      .filter(index => index >= 0)
    assert.equal(rewardedCards(memoryA).length, 2)
    assert.deepEqual(rewardedCards(memoryA), rewardedCards(memoryB))
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), {
      coins: initialWallet.coins + coins, diamonds: initialWallet.diamonds + (pairs === 8 ? memoryA.state.diamondsEarned : 0)
    })
  }
  const scores = { [memoryA.sessionId]: 0, [memoryB.sessionId]: 0 }
  assert.equal(activePlayer(), memoryA)
  flip(memoryB, 1)
  await sleep(120)
  assert.equal(memoryA.state.cards[1].portrait, -1)
  const observed = new Map()
  for (let index = 0; index < 16; index += 2) {
    const turn = memoryA.state.turn
    const active = activePlayer()
    const other = active === memoryA ? memoryB : memoryA
    flip(active, index, turn)
    await until(() => memoryB.state.cards[index].portrait >= 0)
    observed.set(index, memoryB.state.cards[index].portrait)
    assert.equal(activePlayer(), active)
    if (index === 0) {
      flip(other, index + 1, turn)
      await sleep(120)
      assert.equal(memoryA.state.cards[index + 1].portrait, -1)
    }
    flip(active, index + 1, turn)
    await until(() => memoryA.state.cards[index + 1].portrait >= 0)
    observed.set(index + 1, memoryA.state.cards[index + 1].portrait)
    if (observed.get(index) !== observed.get(index + 1)) {
      assert.equal(memoryA.state.revealing, true)
      await until(() => memoryA.state.turn > turn && memoryB.state.turn > turn)
      assert.equal(memoryB.state.cards[index].portrait, -1)
      assert.equal(memoryB.state.cards[index + 1].portrait, -1)
    } else {
      await until(() => memoryA.state.turn > turn && memoryB.state.turn > turn)
      assert.equal(memoryA.state.cards[index].matched, true)
      scores[active.sessionId]++
      await checkCoinAward()
    }
    assert.equal(activePlayer(), other)
  }
  let testedStaleMove = false
  for (let portrait = 0; portrait < 8; portrait++) {
    const pair = [...observed].filter(([, value]) => value === portrait).map(([index]) => index)
    assert.equal(pair.length, 2)
    const [left, right] = pair
    if (memoryA.state.cards[left].matched) continue
    const turn = memoryA.state.turn
    const active = activePlayer()
    if (!testedStaleMove) {
      flip(active, right, turn - 1)
      testedStaleMove = true
    }
    flip(active, left, turn)
    await until(() => memoryB.state.cards[left].portrait === portrait)
    assert.equal(memoryB.state.cards[right].portrait, -1)
    flip(active, right, turn)
    await until(() => memoryA.state.cards[right].matched && memoryB.state.turn > turn)
    scores[active.sessionId]++
    await checkCoinAward()
  }
  await until(() => memoryA.state.phase === 'finished' && memoryB.state.phase === 'finished')
  assert.equal(memoryA.state.matchedPairs, 8)
  assert.equal(memoryA.state.result, 'solved')
  assert.equal(memoryB.state.phase, 'finished')
  assert.equal(memoryA.state.coinsEarned, 16)
  assert.equal(memoryB.state.coinsEarned, 16)
  const diamonds = memoryA.state.diamondsEarned
  assert(diamonds >= 5 && diamonds <= 10)
  assert.equal(memoryB.state.diamondsEarned, diamonds)
  const winningWallet = { coins: initialWallet.coins + 16, diamonds: initialWallet.diamonds + diamonds }
  assert.deepEqual((await pairRef.get()).get('pet_wallet'), winningWallet)
  assert.deepEqual(memoryA.state.scores.toJSON(), scores)
  assert.deepEqual(memoryB.state.scores.toJSON(), scores)
  await until(async () => (await pairRef.get()).get('pet_care.revision') === charged.revision + 1)
  const rewarded = (await pairRef.get()).get('pet_care')
  assertHappinessReward(charged, rewarded)
  memoryA.send('ready')
  memoryB.send('ready')
  await sleep(120)
  assert.equal(memoryA.state.phase, 'finished')
  assert.equal((await pairRef.get()).get('pet_care.revision'), rewarded.revision)
  assert.deepEqual((await pairRef.get()).get('pet_wallet'), winningWallet)
  assert.deepEqual(await lobby(second), { state: 'idle' })
  await Promise.all([memoryA.leave(), memoryB.leave()])

  await catalog.doc(`memory-${suffix}-clothes-0`).delete()
  const activeAccessoryIds = new Set((await catalog.where('active', '==', true).get()).docs.map(doc => doc.id))
  await pairRef.update({ 'pet_care.stats.energy': 30 })
  for (const { playing, consented } of [
    { playing: false, consented: true },
    { playing: true, consented: true },
    { playing: true, consented: false }
  ]) {
    const [remaining, departing] = await Promise.all([
      join(first, 'memory', duo), join(second, 'memory', duo)
    ])
    await until(() => remaining.state.phase === 'waiting' && remaining.state.players.size === 2)
    if (playing) {
      remaining.send('ready')
      departing.send('ready')
      await until(() => remaining.state.phase === 'playing')
    }
    const beforeExit = (await pairRef.get()).get('pet_care')
    assert(remaining.state.outfits.every(outfit => outfit.accessoryIds.every(id => activeAccessoryIds.has(id))))
    let remainingCloseCode
    remaining.onLeave(code => { remainingCloseCode = code })
    if (!consented) {
      departing.reconnection.minUptime = 0
      departing.reconnection.delay = 1350
      const resumed = new Promise(resolve => departing.onReconnect.once(resolve))
      void departing.leave(false)
      await until(() => !remaining.state.players.get(departing.sessionId)?.connected)
      const frozenTime = remaining.state.secondsLeft
      await sleep(1050)
      assert.equal(remaining.state.phase, 'playing')
      assert.equal(remaining.state.secondsLeft, frozenTime)
      await resumed
      await until(() => remaining.state.players.get(departing.sessionId)?.connected)
    }
    await departing.leave()
    if (!playing && consented) {
      await until(() => remainingCloseCode === GAME_PARTNER_LEFT_LOBBY)
      assert.equal(remaining.connection.isOpen, false)
      await assert.rejects(client(first).joinById(remaining.roomId, duo))
    } else {
      await until(() => remaining.state.phase === 'abandoned')
      assert.equal(remaining.state.scores.size, 2)
      await remaining.leave()
    }
    assert.deepEqual(await lobby(first), { state: 'idle' })
    assert.deepEqual((await pairRef.get()).get('pet_care'), beforeExit)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), winningWallet)
  }
  const energyAfterTwoRounds = (await pairRef.get()).get('pet_care.stats.energy')
  const expectedEnergy = 30 - 2 * MEMORY_ENTRY_ENERGY
  assert(energyAfterTwoRounds > expectedEnergy - 0.1 && energyAfterTwoRounds <= expectedEnergy)

  await pairRef.update({ 'pet_care.stats.energy': MEMORY_ENTRY_ENERGY + 1 })
  const [unfundedA, unfundedB] = await Promise.all([
    join(first, 'memory', duo), join(second, 'memory', duo)
  ])
  await until(() => unfundedA.state.players?.size === 2)
  await pairRef.update({ 'pet_care.stats.energy': MEMORY_ENTRY_ENERGY - 1 })
  const closeCodes = []
  for (const room of [unfundedA, unfundedB]) {
    room.onLeave(code => closeCodes.push(code))
    room.send('ready')
  }
  await until(() => closeCodes.length === 2)
  assert.deepEqual(closeCodes, [MEMORY_INSUFFICIENT_ENERGY, MEMORY_INSUFFICIENT_ENERGY])
  assert.equal((await pairRef.get()).get('pet_care.stats.energy'), MEMORY_ENTRY_ENERGY - 1)
  assert.deepEqual(await lobby(first), { state: 'idle' })

  await t.test('Memory shares the selected card count and rewards a smaller easy board', async () => {
    await pairRef.update({ 'pet_care.stats.energy': 20, pet_wallet: { coins: 0, diamonds: 0 } })
    const host = await join(first, 'memory', manualDuo)
    await until(() => host.state.cards?.length === 16)
    const guest = await join(second, 'memory', manualDuo)
    await until(() => host.state.players.size === 2 && guest.state.hostSession === host.sessionId)
    host.send('ready', 0)
    guest.send('ready', 0)
    await until(() => [...host.state.players.values()].every(player => player.ready))
    assert.equal(host.state.phase, 'waiting')
    const removed = [...host.state.outfits[0].accessoryIds].find(id => id.startsWith(`memory-${suffix}-`))
    assert.ok(removed)
    await catalog.doc(removed).delete()
    guest.send('refresh-board', 0)
    await until(() => host.state.boardVersion === 1 && guest.state.boardVersion === 1)
    assert(host.state.outfits.every(outfit => !outfit.accessoryIds.includes(removed)))
    assert([...host.state.players.values()].every(player => !player.ready))
    guest.send('card-count', 8)
    host.send('card-count', 10)
    host.send('card-count', 12)
    await until(() => host.state.boardVersion === 2 && guest.state.boardVersion === 2)
    assert([...host.state.players.values()].every(player => !player.ready))
    for (const room of [host, guest]) {
      assert.equal(room.state.cardCount, 12)
      assert.equal(room.state.cards.length, 12)
    }

    host.send('difficulty', 'easy')
    await until(() => host.state.boardVersion === 3 && guest.state.boardVersion === 3)
    assert.equal(host.state.cards.length, 12)
    assert.equal(host.state.difficulty, 'easy')
    host.send('card-count', 8)
    await until(() => host.state.boardVersion === 4 && guest.state.boardVersion === 4)
    for (const room of [host, guest]) {
      assert.equal(room.state.cardCount, 8)
      assert.equal(room.state.cards.length, 8)
      assert(room.state.outfits.every(outfit => outfit.accessoryIds.length === 1))
    }
    assert.deepEqual(guest.state.outfits.toJSON(), host.state.outfits.toJSON())
    host.send('ready', 4)
    guest.send('ready')
    guest.send('ready', 3)
    await until(() => host.state.players.get(host.sessionId).ready)
    assert.equal(host.state.players.get(guest.sessionId).ready, false)
    guest.send('ready', 4)
    await until(() => [...host.state.players.values()].every(player => player.ready))
    assert.equal(host.state.phase, 'waiting')
    host.send('start-game', 4)
    await until(() => host.state.phase === 'playing')
    host.send('card-count', 16)

    await solveMemory([host, guest])
    await until(() => host.state.phase === 'finished')
    assert.equal(host.state.boardVersion, 4)
    assert.equal(host.state.cards.length, 8)
    assert.equal(host.state.coinsEarned, 4)
    assert(host.state.diamondsEarned >= 1 && host.state.diamondsEarned <= 2)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 4, diamonds: host.state.diamondsEarned })
    await Promise.all([host.leave(), guest.leave()])
    const result = await resultFor('memory', host.roomId, second)
    assert.equal(result.gameResult, 'solved')
    assert.equal(result.coins, 4)
    assert.equal(result.ownPairs, host.state.scores.get(guest.sessionId))
    await resultFor('memory', host.roomId, outsider, pair, 401)
  })

  for (const game of ['memory', 'sudoku']) {
    await t.test(`${game} solo uses one private seat and pays reduced rewards`, async () => {
      const care = createPetCareState(Date.now())
      care.stats.happiness = 50
      await pairRef.update({ pet_care: care, pet_wallet: { coins: 0, diamonds: 0 } })
      const room = await join(first, game, game === 'sudoku' ? { ...manualSolo, sudokuBonuses: true } : manualSolo)
      await until(() => room.state.players?.size === 1)
      assert.equal(room.state.seats, 1)
      assert.equal(room.state.hostSession, room.sessionId)
      assert.deepEqual(await lobbyFor(game, second), { state: 'idle' })
      assert.equal((await pairRef.collection('minigame_invites').doc(game).get()).exists, false)
      await assert.rejects(client(second).joinById(room.roomId, manualDuo))
      await assert.rejects(client(second).joinById(room.roomId, { ...manualSolo, matchKey: second.uid }))

      room.send('difficulty', 'easy')
      await until(() => room.state.boardVersion === 1)
      if (game === 'memory') {
        room.send('card-count', 8)
        await until(() => room.state.cards.length === 8)
      }
      const version = room.state.boardVersion
      await assert.rejects(client(first).joinById(room.roomId, manualSolo))
      room.send('ready', version)
      await until(() => room.state.players.get(room.sessionId).ready)
      assert.equal(room.state.phase, 'waiting')
      room.send('start-game', version)
      await until(() => room.state.phase === 'playing')
      const charged = (await pairRef.get()).get('pet_care')
      assertEntryEnergy(care, charged)

      if (game === 'memory') {
        await solveMemory([room])
      } else {
        assert.equal(room.state.playerColors.size, 0)
        assert.equal(room.state.bonusCells.size, 0)
        const solution = [...room.state.cells]
        assert(solveSudoku(solution))
        for (const index of [...room.state.cells].flatMap((value, index) => value ? [] : [index])) {
          const turn = room.state.turn
          room.send('place', { index, value: solution[index], turn })
          await until(() => room.state.turn === turn + 1)
        }
      }
      await until(() => room.state.phase === 'finished')
      const coins = game === 'memory' ? 2 : 4
      const diamonds = game === 'memory' ? room.state.diamondsEarned : room.state.diamondsReward
      if (game === 'memory') assert.ok(diamonds >= 0 && diamonds <= 1)
      else assert.equal(diamonds, 2)
      assert.equal(room.state.coinsEarned, coins)
      assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins, diamonds })
      assertHappinessReward(charged, (await pairRef.get()).get('pet_care'))
      const result = await resultFor(game, room.roomId, first)
      assert.equal(result.mode, 'solo')
      assert.equal(result.kind, 'finished')
      assert.equal(result.coins, coins)
      assert.equal(result.diamonds, diamonds)
      assert.deepEqual(await resultFor(game, room.roomId, second), { status: 'missing' })
      await room.leave()
    })
  }

  await t.test('Both games recover queued results and earned coins after a server restart', async () => {
    const care = createPetCareState(Date.now())
    care.stats.energy = 60
    await pairRef.update({ pet_care: care, pet_wallet: { coins: 0, diamonds: 0 } })
    await stopServer()
    for (const game of ['memory', 'sudoku']) {
      const entry = { game, uid: first.uid, partnershipId: pair, receiptId: `${game}_queued-test`, canStart: () => true }
      assert.equal(await chargeGameEntry(entry), true)
      const queue = db.collection(pendingGamesCollection).doc(entry.receiptId)
      assert.deepEqual(await readGameResult({ ...entry, partnershipId: otherPair }, outsider.uid), { status: 'missing' })
      assert.equal((await queue.get()).exists, true)
      await queueGameResult(entry, { kind: 'finished', coins: 2, coinsPerUnit: 1, diamonds: 3 })

      const active = { ...entry, receiptId: `${game}_active-test` }
      assert.equal(await chargeGameEntry(active), true)
      assert.equal(await saveGameProgress(active, { coins: 2, coinsPerUnit: 2 }), 2)
      await db.collection(pendingGamesCollection).doc(active.receiptId).update({ recoverAt: new Date(0) })
    }

    await startServer()
    for (const game of ['memory', 'sudoku']) {
      const queue = db.collection(pendingGamesCollection).doc(`${game}_queued-test`)
      const [result, duplicate] = await Promise.all([
        resultFor(game, 'queued-test', first), resultFor(game, 'queued-test', second)
      ])
      assert.equal(result.status, 'finished')
      assert.deepEqual(duplicate, result)
      assert.equal(result.coins, 2)
      assert.equal(result.diamonds, 3)
      assert.equal((await queue.get()).exists, false)

      const interrupted = await resultFor(game, 'active-test', first)
      assert.equal(interrupted.kind, 'abandoned')
      assert.equal(interrupted.reason, 'server')
      assert.equal(interrupted.coins, 2)
      assert.equal(interrupted.energyRefunded, false)
    }
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 8, diamonds: 6 })

    const entry = { game: 'memory', uid: first.uid, partnershipId: pair, receiptId: 'memory_expired-test', canStart: () => true }
    const before = (await pairRef.get()).get('pet_care')
    assert.equal(await chargeGameEntry(entry), true)
    await db.collection(pendingGamesCollection).doc(entry.receiptId).update({ recoverAt: new Date(0) })
    await Promise.all([recoverDueGameResults(), recoverDueGameResults()])
    const result = await resultFor('memory', 'expired-test', first)
    assert.equal(result.kind, 'abandoned')
    assert.equal(result.energyRefunded, true)
    const after = (await pairRef.get()).get('pet_care')
    assert.ok(Math.abs(after.stats.energy - before.stats.energy) < 0.1)
    assert.equal(after.revision, before.revision + 2)
  })

  await t.test('Cancelling an entry refunds once and prevents a later charge', async () => {
    const care = createPetCareState(Date.now())
    care.stats.energy = 20
    await pairRef.update({ pet_care: care })
    const entry = { uid: first.uid, partnershipId: pair, receiptId: 'test_entry_refund', canStart: () => true }
    assert.equal(await chargeGameEntry(entry), true)
    const charged = (await pairRef.get()).get('pet_care')
    assertEntryEnergy(care, charged)
    await Promise.all([cancelGameEntry(entry), cancelGameEntry(entry)])
    const refunded = (await pairRef.get()).get('pet_care')
    assert.ok(refunded.stats.energy > 19.9 && refunded.stats.energy <= 20)
    assert.equal(refunded.revision, charged.revision + 1)
    assert.equal(await chargeGameEntry(entry), false)

    const cancelled = { ...entry, receiptId: 'test_entry_cancelled' }
    await cancelGameEntry(cancelled)
    assert.equal(await chargeGameEntry(cancelled), false)
    assert.deepEqual((await pairRef.get()).get('pet_care'), refunded)

    const legacy = { ...entry, receiptId: 'legacy_entry_refund' }
    const batch = db.batch()
    batch.update(pairRef, { 'pet_care.stats.energy': refunded.stats.energy - 10 })
    batch.create(pairRef.collection('pet_care_requests').doc(legacy.receiptId), { profileId: first.uid })
    await batch.commit()
    await cancelGameEntry(legacy)
    const legacyRefund = (await pairRef.get()).get('pet_care.stats.energy')
    assert.ok(legacyRefund > refunded.stats.energy - 0.1 && legacyRefund <= refunded.stats.energy)
  })

  await t.test('Reconnection checks active partnership membership again', async () => {
    const host = await join(first, 'template', duo)
    const guest = await join(second, 'template', duo)
    await until(() => host.state.players.size === 2)
    host.send('ready')
    guest.send('ready')
    await until(() => host.state.phase === 'playing')

    await db.collection('members').doc(second.uid).update({ partnership_id: null })
    guest.reconnection.minUptime = 0
    guest.reconnection.delay = 250
    void guest.leave(false)
    await until(() => host.state.phase === 'abandoned')
    assert.equal(host.state.players.has(guest.sessionId), false)
    await host.leave()
  })
})

test('Final settlement waits for persistence and retries the same write', async t => {
  const room = new MinigameRoom()
  const handlers = new Map()
  t.mock.method(room, 'onMessage', (name, handler) => { handlers.set(name, handler) })
  t.mock.method(console, 'error', () => {})
  room.onCreate({ mode: 'solo', matchKey: 'player' })
  const player = { sessionId: 'player' }
  room.state.players.set(player.sessionId, room.createPlayer())
  let canWrite = false
  let finalized = 0
  const write = t.mock.fn(async () => {
    if (!canWrite) throw new Error('Ledger unavailable')
  })
  await room.settleRound(write, () => { finalized++; room.state.phase = 'finished' })
  assert.equal(room.state.phase, 'finishing')
  assert.equal(room.state.settlement, 'failed')
  assert.equal(finalized, 0)

  canWrite = true
  const retry = handlers.get('retry-settlement')
  await Promise.all([retry(player), retry(player)])
  assert.equal(room.state.phase, 'finished')
  assert.equal(room.state.settlement, '')
  assert.equal(write.mock.callCount(), 2)
  assert.equal(finalized, 1)

  let attempts = 0
  const result = await retryGameTransaction(() => {
    if (++attempts === 1) throw Object.assign(new Error('Deadline exceeded'), { code: 4 })
    return 'confirmed'
  }, { wait: async () => {} })
  assert.equal(result, 'confirmed')
  assert.equal(attempts, 2)
})

test('unfinished catalog records cannot become paid shop offers', () => {
  const fixture = { active: true, slot: 'pet_headwear', art: { x: .3, y: .2, width: .3 } }
  assert.equal(isPetWardrobeVisibleInShop(fixture), false)
  assert.equal(isPetWardrobePurchasable({ ...fixture, label: 'Pusta czapka' }), false)
  const realItem = { ...fixture, label: 'Czapka', rarity: 'ordinary', previewPath: 'pet-wardrobe/previews/hat.png' }
  assert.equal(isPetWardrobePurchasable(realItem), true)
  assert.equal(isPetWardrobePurchasable({ ...realItem, rarity: 'beta' }), false)
})

test('memory finishes at the 120 second deadline', t => {
  const room = new MemoryRoom()
  const now = Math.floor(performance.now())
  const clock = t.mock.method(performance, 'now', () => now)
  const timer = t.mock.method(room.clock, 'setInterval', () => ({ clear() {} }))
  t.mock.method(room, 'lock', async () => {})
  room.startRound()
  const tick = timer.mock.calls[0].arguments[0]
  clock.mock.mockImplementation(() => now + 119_999)
  tick()
  assert.equal(room.state.phase, 'playing')
  assert.equal(room.state.secondsLeft, 1)
  clock.mock.mockImplementation(() => now + 120_000)
  tick()
  assert.equal(room.state.secondsLeft, 0)
  assert.equal(room.state.result, 'timeout')
  assert.equal(room.state.phase, 'finished')
  assert.equal(room.state.diamondsEarned, 0)
})

test('sudoku keeps counting past twenty minutes', t => {
  const room = new SudokuRoom()
  const now = Math.floor(performance.now())
  const clock = t.mock.method(performance, 'now', () => now)
  const clear = t.mock.fn()
  const timer = t.mock.method(room.clock, 'setInterval', () => ({ clear }))
  t.mock.method(room, 'lock', async () => {})
  room.state.players.set('first', room.createPlayer())
  room.state.players.set('second', room.createPlayer())
  room.startGame()
  assert.equal(room.state.elapsedSeconds, 0)

  const tick = timer.mock.calls[0].arguments[0]
  clock.mock.mockImplementation(() => now + 180_000)
  tick()
  assert.equal(room.state.phase, 'playing')
  assert.equal(room.state.elapsedSeconds, 180)

  clock.mock.mockImplementation(() => now + 1_200_000)
  tick()
  assert.equal(room.state.phase, 'playing')
  assert.equal(room.state.elapsedSeconds, 1200)
  assert.equal(room.state.diamondsReward, 0)
  assert.equal(clear.mock.callCount(), 0)
})

test('Memory diamond ranges scale with the number of cards', () => {
  for (const [cards, easy, hard] of [[8, [1, 2], [2, 5]], [12, [1, 3], [3, 7]], [16, [1, 5], [5, 10]]]) {
    assert.deepEqual(Object.values(memoryDiamondRange('easy', cards)), easy)
    assert.deepEqual(Object.values(memoryDiamondRange('hard', cards)), hard)
  }
})

test('Sudoku highlights matching digits but shades only the selected row and column', () => {
  const cells = Array(81).fill(0)
  cells[10] = cells[43] = 5
  const indices = [...cells.keys()]
  const hints = sudokuDigitHints(cells, 10)
  assert.deepEqual(indices.filter(hints.isMatch), [43])
  assert.deepEqual(indices.filter(hints.isShaded), [1, 9, 11, 12, 13, 14, 15, 16, 17, 19, 28, 37, 46, 55, 64, 73])
  const empty = sudokuDigitHints(cells, 0)
  assert.equal(indices.some(empty.isMatch), false)
  assert.equal(indices.filter(empty.isShaded).length, 16)
  assert.equal(indices.some(sudokuDigitHints(cells).isShaded), false)
})

test('Sudoku counts a digit through its last placement', () => {
  const cells = Array(81).fill(0)
  for (const index of [3, 10, 25, 29, 42, 49, 59, 71]) cells[index] = 4
  const hints = sudokuDigitHints(cells)
  assert.equal(hints.counts[4], 8)
  cells[72] = 4
  assert.equal(sudokuDigitHints(cells).counts[4], 9)
})

test('Sudoku difficulty controls the number of blanks and scales diamond rewards', () => {
  for (const [difficulty, blanks, min, max] of [['easy', 27, 1, 5], ['hard', 45, 5, 10]]) {
    const { cells, solution } = createSudokuPuzzle(difficulty)
    assert.equal(cells.filter(cell => !cell).length, blanks)
    assert(solveSudoku(cells))
    assert.deepEqual(cells, solution)
    assert.equal(sudokuDiamondReward(0, difficulty), max)
    assert.equal(sudokuDiamondReward(3600, difficulty), min)
    for (let seconds = 1; seconds <= 1200; seconds++) {
      assert(sudokuDiamondReward(seconds, difficulty) <= sudokuDiamondReward(seconds - 1, difficulty))
    }
  }
})
