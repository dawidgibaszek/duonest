import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { Client, CloseCode } from '@colyseus/sdk'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { calculatePetCare, createPetCareState } from '../../functions/src/petCare.ts'
import { PET_WARDROBE_SLOTS } from '../../functions/src/petWardrobe.ts'
import { MEMORY_INSUFFICIENT_ENERGY } from '../memoryRules.ts'
import { MemoryRoom } from '../memory.mjs'

async function until(predicate) {
  for (let retries = 0; retries < 120; retries++) {
    if (await predicate()) return
    await sleep(50)
  }
  assert.fail('Timed out waiting for the server or state patch')
}

test('Firebase-authenticated template and memory rooms', { timeout: 55_000 }, async t => {
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || 'demo-duonest'
  assert.match(projectId, /^demo-/)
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    })
    assert.equal(response.status, 200)
    return { uid, token: (await response.json()).idToken }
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
  const joinedRooms = []
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, GOOGLE_CLOUD_PROJECT: projectId, PORT: String(port) },
    stdio: 'inherit'
  })
  t.after(async () => {
    await Promise.all(joinedRooms.map(room => room.leave().catch(() => {})))
    if (server.exitCode !== null || server.signalCode !== null) return
    const exited = once(server, 'exit')
    server.kill()
    await exited
  })
  await until(() => fetch(endpoint).then(() => true, () => false))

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

  const wardrobe = db.batch()
  const catalog = db.collection('pet_wardrobe_catalog')
  const slots = Object.keys(PET_WARDROBE_SLOTS).filter(slot => slot !== 'pet_fur')
  for (const slot of slots) {
    const count = slot === 'pet_headwear' ? 10 : 1
    for (let index = 0; index < count; index++) {
      const ref = catalog.doc(`memory-${suffix}-${slot}-${index}`)
      testAccessories.push(ref)
      wardrobe.set(ref, { slot, active: true, art: { x: .3 + index * .01, y: .2, width: .3 } })
    }
  }
  const inactive = catalog.doc(`inactive-${suffix}`)
  wardrobe.set(inactive, { slot: 'pet_headwear', active: false, art: { x: .3, y: .2, width: .3 } })
  const fur = `fur-${suffix}`
  const furRef = catalog.doc(fur)
  wardrobe.set(furRef, { slot: 'pet_fur', active: true, furTone: 'white' })
  const pairRef = db.collection('partnerships').doc(pair)
  const initialCare = createPetCareState(Date.now())
  const initialWallet = { coins: 25, diamonds: 7 }
  initialCare.stats.energy = 9
  initialCare.stats.happiness = 50
  wardrobe.update(pairRef, { pet_fur: fur, pet_care: initialCare, pet_wallet: initialWallet })
  await wardrobe.commit()
  testAccessories.push(inactive, furRef)

  await assert.rejects(client(first).joinOrCreate('memory', solo))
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
  assert.equal((await pairRef.get()).get('pet_care.stats.energy'), 9)
  assert.deepEqual(await lobby(second), { state: 'idle' })
  await pairRef.update({ 'pet_care.stats.energy': 10 })
  const soloLobby = await join(first, 'memory', duo)
  await soloLobby.leave()
  assert.deepEqual(await lobby(first), { state: 'idle' })
  const beforeRound = (await pairRef.get()).get('pet_care')
  assert.equal(beforeRound.stats.energy, 10)
  assert.equal(beforeRound.revision, initialCare.revision)
  const memoryA = await join(first, 'memory', duo)
  await until(() => memoryA.state.cards?.length === 16)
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
  memoryA.send('ready')
  await until(() => memoryA.state.players.get(memoryA.sessionId)?.ready)
  assert.equal(memoryA.state.phase, 'waiting')

  const memoryB = await client(second).joinById(memoryA.roomId, duo)
  joinedRooms.push(memoryB)
  assert.equal(memoryA.roomId, memoryB.roomId)
  await until(() => memoryB.state.outfits?.length === 8)
  assert.deepEqual(memoryB.state.outfits.toJSON(), memoryA.state.outfits.toJSON())
  assert.deepEqual((await pairRef.get()).get('pet_care'), beforeRound)
  memoryB.send('flip', { index: 0, turn: 0 })
  memoryB.send('ready')
  await until(() => memoryA.state.phase === 'playing' && memoryB.state.phase === 'playing')
  const charged = (await pairRef.get()).get('pet_care')
  assert.equal(charged.stats.energy, 0)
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
  assert(diamonds >= 1 && diamonds <= 5)
  assert.equal(memoryB.state.diamondsEarned, diamonds)
  const winningWallet = { coins: initialWallet.coins + 16, diamonds: initialWallet.diamonds + diamonds }
  assert.deepEqual((await pairRef.get()).get('pet_wallet'), winningWallet)
  assert.deepEqual(memoryA.state.scores.toJSON(), scores)
  assert.deepEqual(memoryB.state.scores.toJSON(), scores)
  await until(async () => (await pairRef.get()).get('pet_care.revision') === charged.revision + 1)
  const rewarded = (await pairRef.get()).get('pet_care')
  const happinessGain = rewarded.stats.happiness - calculatePetCare(charged, rewarded.lastCalculatedAt).stats.happiness
  assert(happinessGain >= 5 - 1e-8 && happinessGain <= 20 + 1e-8)
  assert.equal(rewarded.stats.energy, 0)
  memoryA.send('ready')
  memoryB.send('ready')
  await sleep(120)
  assert.equal(memoryA.state.phase, 'finished')
  assert.equal((await pairRef.get()).get('pet_care.revision'), rewarded.revision)
  assert.deepEqual((await pairRef.get()).get('pet_wallet'), winningWallet)
  assert.deepEqual(await lobby(second), { state: 'idle' })
  await Promise.all([memoryA.leave(), memoryB.leave()])

  await catalog.doc(`memory-${suffix}-clothes-0`).delete()
  const otherClothes = await catalog.where('slot', '==', 'clothes').get()
  const usesFallback = otherClothes.docs.every(item => !item.get('active') || !item.get('art'))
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
    if (usesFallback) {
      assert(remaining.state.outfits.every(outfit => outfit.accessoryIds.filter(id => id.startsWith('memory:clothes:')).length === 1))
    }
    let remainingCloseCode
    remaining.onLeave(code => { remainingCloseCode = code })
    departing.reconnection.enabled = false
    await departing.leave(consented)
    if (consented) {
      await until(() => remainingCloseCode === CloseCode.CONSENTED)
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
  assert.equal((await pairRef.get()).get('pet_care.stats.energy'), 10)

  const [unfundedA, unfundedB] = await Promise.all([
    join(first, 'memory', duo), join(second, 'memory', duo)
  ])
  await until(() => unfundedA.state.players?.size === 2)
  await pairRef.update({ 'pet_care.stats.energy': 9 })
  const closeCodes = []
  for (const room of [unfundedA, unfundedB]) {
    room.onLeave(code => closeCodes.push(code))
    room.send('ready')
  }
  await until(() => closeCodes.length === 2)
  assert.deepEqual(closeCodes, [MEMORY_INSUFFICIENT_ENERGY, MEMORY_INSUFFICIENT_ENERGY])
  assert.equal((await pairRef.get()).get('pet_care.stats.energy'), 9)
  assert.deepEqual(await lobby(first), { state: 'idle' })
})

test('memory finishes at the 120 second deadline', t => {
  const room = new MemoryRoom()
  const now = performance.now()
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
