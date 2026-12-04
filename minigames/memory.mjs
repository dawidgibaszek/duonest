import { randomInt } from 'node:crypto'
import { CloseCode, ErrorCode, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getFirestore } from 'firebase-admin/firestore'
import { resolvePetSpecies } from '../functions/src/petSpecies.ts'
import { hasPetWardrobeArt, isPetFurPalettePath, isPetFurTone, PET_WARDROBE_BASE_FUR_ID, PET_WARDROBE_CATALOG_COLLECTION, PET_WARDROBE_SLOTS } from '../functions/src/petWardrobe.ts'
import { gameDifficultyRewards, gameRewardForMode } from './difficulty.ts'
import { currentPetCare, requireEntryEnergy, retryGameTransaction } from './gameEntry.mjs'
import { finishGameResult, rollHappinessReward, saveGameProgress } from './gameResults.mjs'
import { DEFAULT_MEMORY_CARD_COUNT, GAME_PARTNER_LEFT_LOBBY, MEMORY_CARD_COUNTS, memoryDiamondRange } from './memoryRules.ts'
import { gameRoomKey, getDuoLobby, MinigameRoom, MinigameState } from './room.mjs'

const roundSeconds = 120
const mismatchDelayMs = 900
const hidden = -1
const activeRooms = new Map()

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
  result: t.string().default(''),
  cardCount: t.uint8().default(DEFAULT_MEMORY_CARD_COUNT),
  refreshingBoard: t.boolean().default(false),
  endedReason: t.string().default(''),
  boardUnavailable: t.boolean().default(false)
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
    if (!hasPetWardrobeArt(art)) continue
    const { x, y, width } = art.torsoPlacement ?? art
    const key = JSON.stringify([x, y, width, Boolean(art.flipX),
      art.imagePath ?? art.image, art.drawingPath ?? art.strokes])
    if (!appearances.has(key)) appearances.set(key, item.id)
  }
  return [...appearances.values()]
}

function drawOutfits(catalog, pairCount) {
  const slots = Object.keys(PET_WARDROBE_SLOTS).filter(slot => slot !== 'pet_fur')
  const pools = slots.map(slot => uniqueAccessories(catalog, slot))
  const accessoryCombinations = pools.reduce((total, items) => total * Math.max(1, items.length), 1)
  const distinctCoats = new Map()
  for (const item of catalog) {
    if (item.get('slot') !== 'pet_fur') continue
    const path = item.get('furPalettePath')
    const tone = item.get('furTone')
    const palette = isPetFurPalettePath(path, item.id) ? path : isPetFurTone(tone) ? tone : undefined
    if (palette && !distinctCoats.has(palette)) distinctCoats.set(palette, item.id)
  }
  const furIds = ['', ...distinctCoats.values()]
  const needsCoatVariety = accessoryCombinations < pairCount
  const combinations = needsCoatVariety ? accessoryCombinations * furIds.length : accessoryCombinations
  if (combinations < pairCount) return []
  const selected = new Set()
  // Sample combination indices without replacement, even when every combination is used.
  for (let index = combinations - pairCount; index < combinations; index++) {
    const candidate = randomInt(index + 1)
    selected.add(selected.has(candidate) ? index : candidate)
  }
  let coats = []
  return [...selected].map(index => {
    const outfit = new MemoryOutfit()
    if (needsCoatVariety) {
      outfit.furId = furIds[Math.floor(index / accessoryCombinations)]
      index %= accessoryCombinations
    } else {
      if (!coats.length) coats = shuffle([...furIds])
      outfit.furId = coats.pop()
    }
    for (const items of pools) {
      if (!items.length) continue
      outfit.accessoryIds.push(items[index % items.length])
      index = Math.floor(index / items.length)
    }
    return outfit
  })
}

function drawSingleAccessories(catalog, pairCount) {
  const appearances = new Map()
  for (const item of catalog) {
    const slot = item.get('slot')
    if (slot === 'pet_fur' || !Object.hasOwn(PET_WARDROBE_SLOTS, slot)) continue
    const art = item.get('art')
    if (!hasPetWardrobeArt(art)) continue
    const key = JSON.stringify([art.imagePath ?? art.image, art.drawingPath ?? art.strokes])
    if (!appearances.has(key)) appearances.set(key, item.id)
  }
  if (appearances.size < pairCount) return []
  const ids = shuffle([...appearances.values()]).slice(0, pairCount)
  return ids.map(id => {
    const outfit = new MemoryOutfit()
    outfit.accessoryIds.push(id)
    return outfit
  })
}

export class MemoryRoom extends MinigameRoom {
  state = new MemoryState()
  #deck = []
  #first
  #deadline = 0
  #pausedAt
  #countdown
  #reveal
  #hidePair
  #partnershipId
  #roomKey
  #turnOrder = []
  #playerUids = new Map()
  #starting
  #charged = false
  #progress = Promise.resolve()
  #board
  #nextRefreshAt = 0

  static lobby(matchKey, viewer) {
    return getDuoLobby(activeRooms.get(gameRoomKey('duo', matchKey)), viewer)
  }

  static onAuth(token, options) {
    return MinigameRoom.authenticatePlayer(token, options, true)
  }

  async onCreate(options) {
    super.onCreate(options)
    this.#roomKey = gameRoomKey(options.mode, options.matchKey)
    if (activeRooms.has(this.#roomKey)) throw new ServerError(409, 'A memory room already exists for this match')
    activeRooms.set(this.#roomKey, this)

    try {
      this.#partnershipId = await this.bindGamePartnership()
      this.#board = await this.#loadBoard(true)
      this.#board(this.state.difficulty)
    } catch (error) {
      this.#releaseRoom()
      throw error
    }
    this.configureGameLobby('memory', difficulty => this.#board(difficulty))
    this.onMessage('card-count', (client, cardCount) => {
      if (this.state.refreshingBoard || !this.state.manualStart ||
          !MEMORY_CARD_COUNTS.includes(cardCount) || cardCount === this.state.cardCount) return
      this.updateLobbyBoard(client, () => this.#board(this.state.difficulty, cardCount))
    })
    this.onMessage('refresh-board', (client, version) => this.#refreshBoard(client, version))
    this.onMessage('flip', (client, move) => this.#flip(client, move))
  }

  async #loadBoard(checkEnergy = false) {
    const db = getFirestore()
    const [pair, catalog] = await Promise.all([
      db.collection('partnerships').doc(this.#partnershipId).get(),
      db.collection(PET_WARDROBE_CATALOG_COLLECTION).where('active', '==', true).get()
    ])
    if (!pair.exists) {
      throw new ServerError(ErrorCode.APPLICATION_ERROR, 'Wardrobe unavailable')
    }
    if (checkEnergy) requireEntryEnergy(currentPetCare(pair.get('pet_care'), Date.now()))

    const species = resolvePetSpecies(pair.get('pet_care')?.species)
    const items = catalog.docs.filter(item => item.id !== PET_WARDROBE_BASE_FUR_ID)
    const fur = items.find(item => item.id === pair.get('pet_fur') && item.get('slot') === 'pet_fur')
    return (difficulty, cardCount = this.state.cardCount) => {
      const pairCount = cardCount / 2
      const outfits = difficulty === 'easy' ? drawSingleAccessories(items, pairCount) : drawOutfits(items, pairCount)
      this.state.species = species
      this.state.furId = difficulty === 'hard' ? (fur?.id ?? '') : ''
      this.state.cardCount = cardCount
      this.state.boardUnavailable = outfits.length !== pairCount
      this.#setDeck(outfits)
    }
  }

  async #refreshBoard(client, version) {
    const valid = () => this.state.phase === 'waiting' && !this.#starting && !this.state.starting &&
      version === this.state.boardVersion && this.state.players.get(client.sessionId)?.connected
    if (!valid() || this.state.refreshingBoard || Date.now() < this.#nextRefreshAt) return
    if (!this.state.manualStart && this.state.players.size > 1) return
    this.state.refreshingBoard = true
    this.#nextRefreshAt = Date.now() + 2000
    try {
      const board = await this.#loadBoard()
      if (!valid()) return
      this.#board = board
      board(this.state.difficulty)
      this.invalidateBoard()
    } catch (error) {
      console.error('Could not refresh Memory board:', error)
      if (valid()) client.send('refresh-board-failed')
    } finally {
      this.state.refreshingBoard = false
      if (!this.state.manualStart && this.canStart()) this.start()
    }
  }

  canStart() {
    return !this.state.refreshingBoard && !this.state.boardUnavailable && super.canStart()
  }

  #setDeck(outfits) {
    this.state.outfits = outfits
    this.#deck = shuffle(Array.from({ length: outfits.length * 2 }, (_, index) => index >> 1))
    this.state.cards = this.#deck.map(() => new MemoryCard())
  }

  get #entry() {
    return { game: 'memory', mode: this.gameMode, partnershipId: this.#partnershipId, receiptId: `memory_${this.roomId}` }
  }

  #roundProgress() {
    const mode = this.gameMode
    const pairReward = gameDifficultyRewards[this.state.difficulty].coins
    const coinsPerUnit = mode === 'solo' ? 1 : pairReward
    const coins = gameRewardForMode(this.state.matchedPairs * pairReward, mode)
    const scores = Object.fromEntries([...this.#playerUids].map(([session, uid]) => [uid, this.state.scores.get(session) ?? 0]))
    return { mode, coinsPerUnit, coins, scores }
  }

  #recordProgress() {
    const progress = this.#roundProgress()
    this.#progress = this.#progress.then(async () => {
      this.state.coinsEarned = await retryGameTransaction(() => saveGameProgress(this.#entry, progress))
    }).catch(error => {
      console.error('Could not save Memory progress:', error)
    })
    return this.#progress
  }

  start() {
    const host = this.clients.getById(this.state.hostSession)
    if (!host || this.#starting || !this.canStart()) return
    const entry = { ...this.#entry, uid: host.auth.uid }
    this.#starting = this.startWithGameEntry(entry, () => {
      this.#charged = true
      this.startRound()
    }, code => this.#closeWaitingRoom(code)).finally(() => {
      this.#starting = undefined
      if (!this.state.manualStart && this.canStart()) this.start()
    })
    return this.#starting
  }

  #closeWaitingRoom(code) {
    this.state.phase = 'abandoned'
    this.#releaseRoom()
    void this.disconnect(code)
  }

  startRound() {
    this.#turnOrder = [...this.state.players.keys()]
    this.#playerUids = new Map([...this.clients].map(client => [client.sessionId, client.auth.uid]))
    for (const session of this.#turnOrder) this.state.scores.set(session, 0)
    this.state.activeSession = this.#turnOrder[0] ?? ''
    this.#deadline = performance.now() + roundSeconds * 1000
    void this.lock()
    super.start()
    this.#countdown = this.clock.setInterval(() => this.#updateTime(), 200)
  }

  async onLeave(client, code) {
    const hasSeat = this.state.players.has(client.sessionId)
    const closeWaitingRoom = hasSeat && code === CloseCode.CONSENTED && this.state.phase === 'waiting'
    if (closeWaitingRoom) this.state.phase = 'abandoned'
    if (hasSeat && this.state.phase === 'playing') {
      this.#finish('', code === CloseCode.SERVER_SHUTDOWN ? 'server' : code === CloseCode.CONSENTED ? 'left' : 'connection')
    }
    await super.onLeave(client)
    if (this.state.phase === 'abandoned') this.#releaseRoom()
    // Disposal waits for active leave handlers to finish.
    if (closeWaitingRoom && this.gameMode === 'duo') void this.disconnect(GAME_PARTNER_LEFT_LOBBY)
    await this.#starting
    await this.#progress
    await this.waitForSettlement()
  }

  onDrop(client, code) {
    if (this.state.phase === 'playing' && this.#pausedAt === undefined) {
      if (this.#updateTime()) {
        this.#pausedAt = performance.now()
        this.#reveal?.clear()
      }
    }
    super.onDrop(client, code)
  }

  async onReconnect(client) {
    await super.onReconnect(client)
    if (this.state.phase !== 'playing' || this.#pausedAt === undefined ||
        [...this.state.players.values()].some(player => !player.connected)) return
    this.#deadline += performance.now() - this.#pausedAt
    this.#pausedAt = undefined
    if (this.#hidePair) this.#reveal = this.clock.setTimeout(this.#hidePair, mismatchDelayMs)
  }

  async onDispose() {
    await this.waitForSettlement()
    this.#releaseRoom()
  }

  #releaseRoom() {
    if (activeRooms.get(this.#roomKey) === this) activeRooms.delete(this.#roomKey)
  }

  #updateTime() {
    const remaining = this.#deadline - (this.#pausedAt ?? performance.now())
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
      else this.#recordProgress()
      return
    }

    this.state.revealing = true
    this.#hidePair = () => {
      this.#hidePair = undefined
      first.portrait = card.portrait = hidden
      this.#advanceTurn()
    }
    this.#reveal = this.clock.setTimeout(this.#hidePair, mismatchDelayMs)
  }

  #advanceTurn() {
    this.#first = undefined
    this.state.revealing = false
    this.state.turn++
    this.state.activeSession = this.#turnOrder[this.state.turn % this.#turnOrder.length]
  }

  #finish(result, reason = '') {
    this.#stop()
    this.#hideUnmatched()
    this.state.result = result
    if (this.#charged) {
      const { minDiamonds, maxDiamonds } = memoryDiamondRange(this.state.difficulty, this.state.cards.length)
      const progress = this.#roundProgress()
      const summary = {
        ...progress, kind: reason ? 'abandoned' : 'finished', gameResult: result, reason,
        happiness: reason ? 0 : gameRewardForMode(rollHappinessReward(), progress.mode),
        diamonds: result === 'solved' ? gameRewardForMode(randomInt(minDiamonds, maxDiamonds + 1), progress.mode) : 0
      }
      this.settleRound(async () => {
        const saved = await finishGameResult(this.#entry, summary)
        await this.#progress
        this.state.coinsEarned = saved.coins
        this.state.diamondsEarned = saved.diamonds
        this.state.result = saved.gameResult ?? ''
        this.state.endedReason = saved.reason
      }, () => this.#showResult(this.state.endedReason ? 'abandoned' : 'finished'))
    } else {
      this.#showResult(reason ? 'abandoned' : 'finished')
    }
  }

  #showResult(phase) {
    this.state.phase = phase
    this.#releaseRoom()
  }

  #hideUnmatched() {
    this.state.cards.forEach(card => { if (!card.matched) card.portrait = hidden })
  }

  #stop() {
    this.#countdown?.clear()
    this.#reveal?.clear()
    this.#hidePair = undefined
    this.state.revealing = false
  }
}
