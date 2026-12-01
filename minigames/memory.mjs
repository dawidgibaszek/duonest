import { randomInt } from 'node:crypto'
import { ErrorCode, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getFirestore } from 'firebase-admin/firestore'
import { resolvePetSpecies } from '../functions/src/petSpecies.ts'
import { PET_WARDROBE_CATALOG_COLLECTION, PET_WARDROBE_SLOTS } from '../functions/src/petWardrobe.ts'
import { MinigameRoom, MinigameState } from './room.mjs'
import { MEMORY_FALLBACK_CLOTHES } from './memoryWardrobe.ts'

const pairsPerRound = 8
const roundSeconds = 120
const mismatchDelayMs = 900
const hidden = -1
const activeRooms = new Map()

const MemoryCard = schema({
  portrait: t.int8().default(hidden),
  matched: t.boolean().default(false)
}, 'MemoryCard')

const MemoryOutfit = schema({ accessoryIds: t.array('string') }, 'MemoryOutfit')

const MemoryState = MinigameState.extend({
  species: t.string(),
  furId: t.string().default(''),
  outfits: t.array(MemoryOutfit),
  cards: t.array(MemoryCard),
  secondsLeft: t.uint8().default(roundSeconds),
  matchedPairs: t.uint8().default(0),
  scores: t.map('uint8'),
  activeSession: t.string().default(''),
  turn: t.uint16().default(0),
  revealing: t.boolean().default(false),
  result: t.string().default('')
}, 'MemoryState')

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index--) {
    const other = randomInt(index + 1)
    const item = items[index]
    items[index] = items[other]
    items[other] = item
  }
  return items
}

function uniqueAccessories(catalog, slot) {
  const appearances = new Map()
  for (const item of catalog) {
    if (item.get('slot') !== slot) continue
    const art = item.get('art')
    if (!art) continue
    const { x, y, width } = art.torsoPlacement ?? art
    const key = JSON.stringify([x, y, width, Boolean(art.flipX),
      art.imagePath ?? art.image, art.drawingPath ?? art.strokes])
    if (!appearances.has(key)) appearances.set(key, item.id)
  }
  return [...appearances.values()]
}

function drawOutfits(catalog) {
  const slots = Object.keys(PET_WARDROBE_SLOTS)
    .filter(slot => slot !== 'pet_fur')
    .map(slot => {
      const items = uniqueAccessories(catalog, slot)
      return slot === 'clothes' && !items.length ? MEMORY_FALLBACK_CLOTHES.map(item => item.id) : items
    })
    .filter(items => items.length)
  if (!slots.length) return []

  const combinations = slots.reduce((total, items) => total * items.length, 1)
  const count = Math.min(pairsPerRound, combinations)
  const selected = new Set()
  // Sample combination indices without replacement, even when every combination is used.
  for (let index = combinations - count; index < combinations; index++) {
    const candidate = randomInt(index + 1)
    selected.add(selected.has(candidate) ? index : candidate)
  }
  return [...selected].map(index => {
    const outfit = new MemoryOutfit()
    for (const items of slots) {
      outfit.accessoryIds.push(items[index % items.length])
      index = Math.floor(index / items.length)
    }
    return outfit
  })
}

export class MemoryRoom extends MinigameRoom {
  state = new MemoryState()
  #deck = []
  #first
  #deadline = 0
  #countdown
  #reveal
  #partnershipId
  #turnOrder = []

  static lobby(matchKey, viewer) {
    const room = activeRooms.get(matchKey)
    if (!room || room.state.phase === 'finished' || room.state.phase === 'abandoned') return { state: 'idle' }
    const [host] = room.clients
    if (room.state.phase === 'waiting' && !room.locked && room.state.players.size === 1 &&
        host?.auth?.uid && host.auth.uid !== viewer && room.state.players.get(host.sessionId)?.connected) {
      return { state: 'join', roomId: room.roomId }
    }
    return { state: 'busy' }
  }

  static onAuth(token, options) {
    return options?.mode === 'duo' ? super.onAuth(token, options) : false
  }

  async onCreate(options) {
    if (options.mode !== 'duo') throw new ServerError(ErrorCode.AUTH_FAILED, 'Duo mode is required')
    this.#partnershipId = options.matchKey
    if (activeRooms.has(this.#partnershipId)) throw new ServerError(409, 'This pair already has a memory room')
    activeRooms.set(this.#partnershipId, this)

    super.onCreate(options)
    try {
      await this.#prepareBoard()
    } catch (error) {
      this.#releaseRoom()
      throw error
    }
    this.onMessage('flip', (client, move) => this.#flip(client, move))
  }

  async #prepareBoard() {
    const db = getFirestore()
    const [pair, catalog] = await Promise.all([
      db.collection('partnerships').doc(this.#partnershipId).get(),
      db.collection(PET_WARDROBE_CATALOG_COLLECTION).where('active', '==', true).get()
    ])
    const outfits = drawOutfits(catalog.docs)
    if (!pair.exists || !outfits.length) {
      throw new ServerError(ErrorCode.APPLICATION_ERROR, 'Wardrobe unavailable')
    }

    this.state.species = resolvePetSpecies(pair.get('pet_care')?.species)
    const fur = catalog.docs.find(item => item.id === pair.get('pet_fur') && item.get('slot') === 'pet_fur')
    this.state.furId = fur?.id ?? ''
    this.state.outfits.push(...outfits)
    this.#deck = shuffle(Array.from({ length: outfits.length * 2 }, (_, index) => index >> 1))
    this.state.cards.push(...this.#deck.map(() => new MemoryCard()))
  }

  start() {
    this.#turnOrder = [...this.state.players.keys()]
    for (const session of this.#turnOrder) this.state.scores.set(session, 0)
    this.state.activeSession = this.#turnOrder[0] ?? ''
    this.#deadline = performance.now() + roundSeconds * 1000
    void this.lock()
    super.start()
    this.#countdown = this.clock.setInterval(() => this.#updateTime(), 200)
  }

  async onLeave(client) {
    await super.onLeave(client)
    if (this.state.phase === 'abandoned') {
      this.#stop()
      this.#hideUnmatched()
      this.#releaseRoom()
    }
  }

  onDrop(client) {
    // A disconnected player keeps their seat in the lobby only.
    if (this.state.phase === 'waiting') super.onDrop(client)
  }

  onDispose() {
    this.#releaseRoom()
  }

  #releaseRoom() {
    if (activeRooms.get(this.#partnershipId) === this) activeRooms.delete(this.#partnershipId)
  }

  #updateTime() {
    const remaining = this.#deadline - performance.now()
    this.state.secondsLeft = Math.max(0, Math.ceil(remaining / 1000))
    if (remaining > 0) return true
    this.#finish('timeout')
    return false
  }

  #flip(client, move) {
    if (this.state.phase !== 'playing' || this.state.revealing ||
        client.sessionId !== this.state.activeSession ||
        [...this.state.players.values()].some(player => !player.connected) ||
        move?.turn !== this.state.turn || !Number.isInteger(move?.index) ||
        move.index < 0 || move.index >= this.#deck.length || !this.#updateTime()) return

    const index = move.index
    const card = this.state.cards[index]
    if (card.matched || card.portrait !== hidden) return
    card.portrait = this.#deck[index]
    if (this.#first === undefined) {
      this.#first = index
      return
    }

    const first = this.state.cards[this.#first]
    if (first.portrait === card.portrait) {
      first.matched = card.matched = true
      this.state.scores.set(client.sessionId, this.state.scores.get(client.sessionId) + 1)
      this.#advanceTurn()
      if (++this.state.matchedPairs === this.state.outfits.length) this.#finish('solved')
      return
    }

    this.state.revealing = true
    this.#reveal = this.clock.setTimeout(() => {
      first.portrait = card.portrait = hidden
      this.#advanceTurn()
    }, mismatchDelayMs)
  }

  #advanceTurn() {
    this.#first = undefined
    this.state.revealing = false
    this.state.turn++
    this.state.activeSession = this.#turnOrder[this.state.turn % this.#turnOrder.length]
  }

  #finish(result) {
    this.#stop()
    this.#hideUnmatched()
    this.state.result = result
    this.state.phase = 'finished'
    this.#releaseRoom()
  }

  #hideUnmatched() {
    this.state.cards.forEach(card => { if (!card.matched) card.portrait = hidden })
  }

  #stop() {
    this.#countdown?.clear()
    this.#reveal?.clear()
    this.state.revealing = false
  }
}
