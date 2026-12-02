import { randomInt } from 'node:crypto'
import { CloseCode, ErrorCode, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getFirestore } from 'firebase-admin/firestore'
import { requirePartnership } from '../functions/src/partnershipAccess.ts'
import { calculatePetCare, createPetCareState, markPetInteraction, PET_LIMITS } from '../functions/src/petCare.ts'
import { resolvePetSpecies } from '../functions/src/petSpecies.ts'
import { readPetWallet } from '../functions/src/petWallet.ts'
import { isPetFurTone, PET_WARDROBE_CATALOG_COLLECTION, PET_WARDROBE_SLOTS } from '../functions/src/petWardrobe.ts'
import { MinigameRoom, MinigameState } from './room.mjs'
import { MEMORY_FALLBACK_CLOTHES } from './memoryWardrobe.ts'
import { MEMORY_COINS_PER_PAIR, MEMORY_ENTRY_ENERGY, MEMORY_INSUFFICIENT_ENERGY } from './memoryRules.ts'

const pairsPerRound = 8
const roundSeconds = 120
const mismatchDelayMs = 900
const hidden = -1
const activeRooms = new Map()
const receiptTtlMs = 7 * 24 * 60 * 60_000

function currentPetCare(stored, now) {
  const initial = createPetCareState(now)
  return calculatePetCare({ ...initial, ...stored, stats: { ...initial.stats, ...stored?.stats } }, now)
}

const MemoryCard = schema({
  portrait: t.int8().default(hidden),
  matched: t.boolean().default(false),
  matchNumber: t.uint8().default(0)
}, 'MemoryCard')

const MemoryOutfit = schema({ accessoryIds: t.array('string'), furId: t.string().default('') }, 'MemoryOutfit')

const MemoryState = MinigameState.extend({
  species: t.string(),
  furId: t.string().default(''),
  outfits: t.array(MemoryOutfit),
  cards: t.array(MemoryCard),
  secondsLeft: t.uint8().default(roundSeconds),
  matchedPairs: t.uint8().default(0),
  coinsEarned: t.uint8().default(0),
  diamondsEarned: t.uint8().default(0),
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
  const furByTone = new Map()
  for (const item of catalog) {
    if (item.get('slot') !== 'pet_fur') continue
    const tone = item.get('furTone')
    if (isPetFurTone(tone) && !furByTone.has(tone)) furByTone.set(tone, item.id)
  }
  const furIds = ['', ...furByTone.values()]
  // Keep the accessory combinations distinct for clients that still render one coat per round.
  let coats = []
  return [...selected].map(index => {
    const outfit = new MemoryOutfit()
    if (!coats.length) coats = shuffle([...furIds])
    outfit.furId = coats.pop()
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
  #starting
  #charged = false
  #progress = Promise.resolve()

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
    if (currentPetCare(pair.get('pet_care'), Date.now()).stats.energy < MEMORY_ENTRY_ENERGY) {
      throw new ServerError(MEMORY_INSUFFICIENT_ENERGY, 'Not enough pet energy')
    }

    this.state.species = resolvePetSpecies(pair.get('pet_care')?.species)
    const fur = catalog.docs.find(item => item.id === pair.get('pet_fur') && item.get('slot') === 'pet_fur')
    this.state.furId = fur?.id ?? ''
    this.state.outfits.push(...outfits)
    this.#deck = shuffle(Array.from({ length: outfits.length * 2 }, (_, index) => index >> 1))
    this.state.cards.push(...this.#deck.map(() => new MemoryCard()))
  }

  #canStart() {
    return this.state.phase === 'waiting' && this.state.players.size === this.state.seats &&
      [...this.state.players.values()].every(player => player.ready && player.connected)
  }

  async #chargeEntry(uid) {
    const db = getFirestore()
    const pairRef = db.collection('partnerships').doc(this.#partnershipId)
    const receiptRef = pairRef.collection('pet_care_requests').doc(`memory_${this.roomId}`)
    return db.runTransaction(async tx => {
      const access = await requirePartnership(tx, db, uid)
      if (access.partnershipId !== this.#partnershipId || !access.partnership.partner1_id || !access.partnership.partner2_id) {
        throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
      }
      if ((await tx.get(receiptRef)).exists) return true
      if (!this.#canStart()) return false
      const now = Date.now()
      const state = currentPetCare(access.partnership.pet_care, now)
      if (state.stats.energy < MEMORY_ENTRY_ENERGY) {
        throw new ServerError(MEMORY_INSUFFICIENT_ENERGY, 'Not enough pet energy')
      }
      state.stats.energy -= MEMORY_ENTRY_ENERGY
      state.revision++
      tx.update(pairRef, { pet_care: state })
      tx.create(receiptRef, { profileId: access.profileId, expires_at: new Date(now + receiptTtlMs) })
      return true
    })
  }

  async #saveProgress({ pairs = 0, happiness, diamonds = 0, refund = false }) {
    const db = getFirestore()
    const pairRef = db.collection('partnerships').doc(this.#partnershipId)
    const receiptRef = pairRef.collection('pet_care_requests').doc(`memory_${this.roomId}`)
    const earned = await db.runTransaction(async tx => {
      const [pair, snapshot] = await tx.getAll(pairRef, receiptRef)
      const receipt = snapshot.data()
      const earned = { coinsEarned: receipt?.coinsEarned ?? 0, diamondsEarned: receipt?.diamondsEarned ?? 0 }
      if (!receipt || receipt.completed || !pair.get('partner1_id') || !pair.get('partner2_id')) return earned

      const wallet = readPetWallet(pair.get('pet_wallet'))
      const availablePairs = Math.floor((Number.MAX_SAFE_INTEGER - wallet.coins) / MEMORY_COINS_PER_PAIR)
      const coinsDue = Math.max(0, pairs * MEMORY_COINS_PER_PAIR - earned.coinsEarned)
      const coins = Math.min(coinsDue, availablePairs * MEMORY_COINS_PER_PAIR)
      const gems = Math.min(diamonds, Number.MAX_SAFE_INTEGER - wallet.diamonds)
      earned.coinsEarned += coins
      earned.diamondsEarned += gems
      const updates = {}
      if (coins || gems) {
        updates.pet_wallet = { coins: wallet.coins + coins, diamonds: wallet.diamonds + gems }
      }

      const completed = refund || happiness !== undefined
      if (completed) {
        const state = currentPetCare(pair.get('pet_care'), Date.now())
        if (refund) {
          state.stats.energy = Math.min(PET_LIMITS.full, state.stats.energy + MEMORY_ENTRY_ENERGY)
          state.revision++
        } else {
          state.stats.happiness = Math.min(PET_LIMITS.full, state.stats.happiness + happiness)
          markPetInteraction(state, 'play', receipt.profileId)
        }
        updates.pet_care = state
      }
      if (coins || gems || completed) tx.update(pairRef, updates)
      if (coins || gems || completed) tx.update(receiptRef, { ...earned, completed })
      return earned
    })
    Object.assign(this.state, earned)
  }

  #recordProgress(progress) {
    this.#progress = this.#progress.then(() => this.#saveProgress(progress)).catch(error => {
      console.error('Could not save Memory progress:', error)
    })
    return this.#progress
  }

  start() {
    if (this.#starting || !this.#canStart()) return
    this.#starting = this.#startWhenReady(this.clients[0].auth.uid).finally(() => {
      this.#starting = undefined
      if (this.#canStart()) this.start()
    })
  }

  async #startWhenReady(uid) {
    try {
      if (!await this.#chargeEntry(uid)) return
      if (!this.#canStart()) {
        await this.#saveProgress({ refund: true })
        this.#closeWaitingRoom(CloseCode.CONSENTED)
        return
      }
      this.#charged = true
      this.startRound()
    } catch (error) {
      const insufficient = error.code === MEMORY_INSUFFICIENT_ENERGY
      if (!insufficient) console.error('Could not start Memory:', error)
      this.#closeWaitingRoom(insufficient ? MEMORY_INSUFFICIENT_ENERGY : CloseCode.WITH_ERROR)
    }
  }

  #closeWaitingRoom(code) {
    if (this.state.phase !== 'waiting') return
    this.state.phase = 'abandoned'
    this.#releaseRoom()
    void this.disconnect(code)
  }

  startRound() {
    this.#turnOrder = [...this.state.players.keys()]
    for (const session of this.#turnOrder) this.state.scores.set(session, 0)
    this.state.activeSession = this.#turnOrder[0] ?? ''
    this.#deadline = performance.now() + roundSeconds * 1000
    void this.lock()
    super.start()
    this.#countdown = this.clock.setInterval(() => this.#updateTime(), 200)
  }

  async onLeave(client, code) {
    const playing = this.state.phase === 'playing'
    const closeRoom = code === CloseCode.CONSENTED &&
      (this.state.phase === 'waiting' || this.state.phase === 'playing')
    if (closeRoom) this.state.phase = 'abandoned'
    await super.onLeave(client)
    if (this.state.phase === 'abandoned') {
      this.#stop()
      this.#hideUnmatched()
      this.#releaseRoom()
      if (playing && this.state.matchedPairs) this.#recordProgress({ pairs: this.state.matchedPairs })
    }
    // Disposal waits for active leave handlers to finish.
    if (closeRoom) void this.disconnect()
    await this.#starting
    await this.#progress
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
      first.matchNumber = card.matchNumber = ++this.state.matchedPairs
      this.state.scores.set(client.sessionId, this.state.scores.get(client.sessionId) + 1)
      this.#advanceTurn()
      if (this.state.matchedPairs === this.state.outfits.length) this.#finish('solved')
      else this.#recordProgress({ pairs: this.state.matchedPairs })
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
    if (this.#charged) {
      this.state.phase = 'finishing'
      this.#progress = this.#recordProgress({
        pairs: this.state.matchedPairs,
        happiness: randomInt(5, 21),
        diamonds: result === 'solved' ? randomInt(1, 6) : 0
      }).then(() => this.#showResult())
    } else {
      this.#showResult()
    }
  }

  #showResult() {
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
