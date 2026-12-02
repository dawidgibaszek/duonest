import { randomInt } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { CloseCode, ErrorCode, ServerError } from '@colyseus/core'
import { t } from '@colyseus/schema'
import { getFirestore, GrpcStatus } from 'firebase-admin/firestore'
import { readPetWallet } from '../functions/src/petWallet.ts'
import { chargeGameEntry, currentPetCare, refundEntryEnergy, requireEntryEnergy } from './gameEntry.mjs'
import { MEMORY_INSUFFICIENT_ENERGY } from './memoryRules.ts'
import { getDuoLobby, MinigameRoom, MinigameState } from './room.mjs'

const activeRooms = new Map()
const mistakePenaltySeconds = 5
const diamondMilestones = [
  [180, 49],
  [240, 30],
  [270, 25],
  [480, 20],
  [600, 5],
  [1200, 1]
]
const retryableTransactionErrors = new Set([
  GrpcStatus.ABORTED,
  GrpcStatus.DEADLINE_EXCEEDED,
  GrpcStatus.INTERNAL,
  GrpcStatus.RESOURCE_EXHAUSTED,
  GrpcStatus.UNAVAILABLE,
  GrpcStatus.UNKNOWN,
  409 // Firestore can report an aborted transaction as HTTP Conflict.
])

async function retrySudokuTransaction(write) {
  try {
    return await write()
  } catch (error) {
    // The SDK already retries. A fresh transaction can recover an ambiguous commit using the same receipt.
    if (!retryableTransactionErrors.has(error?.code)) throw error
    await delay(750)
    return write()
  }
}
const puzzleFixtures = [
  '003050000000789000780123000030567800567000000091034000305070910670900045900305008',
  '003056000456780100009020456030067890500001004891030007345000000070902000002000078',
  '003050080056709020700023456234000890500001034801200000005070900608002005010300008'
]
const fixtureSolution = '123456789456789123789123456234567891567891234891234567345678912678912345912345678'

export function sudokuDiamondReward(seconds) {
  if (seconds < diamondMilestones[0][0]) return 50
  for (let index = 1; index < diamondMilestones.length; index++) {
    const [endSeconds, endReward] = diamondMilestones[index]
    if (seconds > endSeconds) continue
    const [startSeconds, startReward] = diamondMilestones[index - 1]
    const progress = (seconds - startSeconds) / (endSeconds - startSeconds)
    return Math.ceil(startReward + (endReward - startReward) * progress)
  }
  return diamondMilestones.at(-1)[1]
}

function completedBlock(cells, index) {
  const first = Math.floor(index / 27) * 27 + Math.floor((index % 9) / 3) * 3
  for (let row = first; row < first + 27; row += 9) {
    if (!cells[row] || !cells[row + 1] || !cells[row + 2]) return false
  }
  return true
}

export function createSudokuPuzzle() {
  const puzzle = puzzleFixtures[randomInt(puzzleFixtures.length)]
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  for (let digit = 9; digit > 1; digit--) {
    const other = randomInt(1, digit + 1)
    const previous = digits[digit]
    digits[digit] = digits[other]
    digits[other] = previous
  }
  // Relabeling digits and transposing preserve each fixture's unique solution.
  const transpose = randomInt(2) === 1
  const transform = board => Array.from({ length: 81 }, (_, index) => {
    const source = transpose ? (index % 9) * 9 + Math.floor(index / 9) : index
    return digits[board[source]]
  })
  return { cells: transform(puzzle), solution: transform(fixtureSolution) }
}

const SudokuState = MinigameState.extend({
  cells: t.array('uint8'),
  selections: t.map('uint8'),
  givens: t.string(),
  remaining: t.uint8(),
  activeSession: t.string().default(''),
  turn: t.uint16().default(0),
  lastIndex: t.int8().default(-1),
  elapsedSeconds: t.uint32().default(0),
  penaltySeconds: t.uint32().default(0),
  coinsEarned: t.uint8().default(0),
  diamondsReward: t.uint8().default(0)
}, 'SudokuState')

export class SudokuRoom extends MinigameRoom {
  state = new SudokuState()
  #matchKey
  #solution
  #turnOrder
  #startedAt
  #stopwatch
  #starting
  #completedBlocks = 0
  #progress = Promise.resolve()

  static lobby(matchKey, viewer) {
    return getDuoLobby(activeRooms.get(matchKey), viewer)
  }

  static onAuth(token, options) {
    return options?.mode === 'duo' ? super.onAuth(token, options) : false
  }

  async onCreate(options) {
    if (options.mode !== 'duo') throw new ServerError(ErrorCode.AUTH_FAILED, 'Duo mode is required')
    if (activeRooms.has(options.matchKey)) throw new ServerError(409, 'This pair already has a sudoku room')
    this.#matchKey = options.matchKey
    activeRooms.set(this.#matchKey, this)
    super.onCreate(options)
    try {
      const pair = await getFirestore().collection('partnerships').doc(this.#matchKey).get()
      if (!pair.get('partner1_id') || !pair.get('partner2_id')) {
        throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
      }
      requireEntryEnergy(currentPetCare(pair.get('pet_care'), Date.now()))
    } catch (error) {
      this.#releaseRoom()
      throw error
    }

    const { cells, solution } = createSudokuPuzzle()
    this.#solution = solution
    this.state.cells.push(...cells)
    this.state.givens = cells.join('')
    this.state.remaining = cells.filter(cell => cell === 0).length
    this.onMessage('select', (client, index) => {
      if (this.state.phase !== 'playing' || !this.state.players.get(client.sessionId)?.connected ||
          !Number.isInteger(index) || index < 0 || index >= this.state.cells.length) return
      this.state.selections.set(client.sessionId, index)
    })
    this.onMessage('place', (client, move) => this.#place(client, move))
  }

  #canStart() {
    return this.state.phase === 'waiting' && this.state.players.size === this.state.seats &&
      [...this.state.players.values()].every(player => player.ready && player.connected)
  }

  get #receiptId() {
    return `sudoku_${this.roomId}`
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
      const charged = await retrySudokuTransaction(() => chargeGameEntry({
        uid, partnershipId: this.#matchKey, receiptId: this.#receiptId, canStart: () => this.#canStart()
      }))
      if (!charged) return
      if (!this.#canStart()) {
        await this.#recordProgress({ completed: true, refund: true })
        this.#closeWaitingRoom(CloseCode.CONSENTED)
        return
      }
      this.startGame()
    } catch (error) {
      const insufficient = error?.code === MEMORY_INSUFFICIENT_ENERGY
      if (!insufficient) console.error('Could not start Sudoku:', error)
      if (!insufficient) {
        await this.#recordProgress({ completed: true, refund: true })
      }
      this.#closeWaitingRoom(insufficient ? MEMORY_INSUFFICIENT_ENERGY : CloseCode.WITH_ERROR)
    }
  }

  #closeWaitingRoom(code) {
    if (this.state.phase !== 'waiting') return
    this.state.phase = 'abandoned'
    this.#releaseRoom()
    void this.disconnect(code)
  }

  startGame() {
    this.#turnOrder = [...this.state.players.keys()]
    this.state.activeSession = this.#turnOrder[0]
    this.#startedAt = performance.now()
    void this.lock()
    super.start()
    this.#stopwatch = this.clock.setInterval(() => this.#updateTime(), 200)
  }

  #updateTime() {
    this.state.elapsedSeconds = Math.floor((performance.now() - this.#startedAt) / 1000) + this.state.penaltySeconds
  }

  #place(client, move) {
    const state = this.state
    const { index, value, turn, requestId } = move ?? {}
    if (!Number.isInteger(index) || !Number.isInteger(turn)) return
    const response = { index, turn, requestId }
    if (state.phase !== 'playing' || client.sessionId !== state.activeSession ||
        state.players.size !== state.seats || [...state.players.values()].some(player => !player.connected) ||
        turn !== state.turn || index < 0 || index >= state.cells.length ||
        state.cells[index] !== 0 || !Number.isInteger(value) || value < 1 || value > 9) {
      if (Number.isSafeInteger(requestId)) client.send('place-rejected', response)
      return
    }

    if (value !== this.#solution[index]) {
      state.penaltySeconds += mistakePenaltySeconds
      this.#updateTime()
      client.send('invalid-move', Number.isSafeInteger(requestId) ? response : { index, turn })
      return
    }

    state.cells[index] = value
    state.lastIndex = index
    state.turn++
    state.remaining--
    // Blocks can only become full once, on a move that fills their last empty cell.
    const earnedCoin = completedBlock(state.cells, index)
    if (earnedCoin) this.#completedBlocks++
    if (state.remaining === 0) {
      this.#finish('finished')
    } else {
      state.activeSession = this.#turnOrder[state.turn % this.#turnOrder.length]
      if (earnedCoin) this.#recordProgress()
    }
  }

  async #saveProgress(blocks, diamondsReward, completed, refund) {
    const db = getFirestore()
    const pairRef = db.collection('partnerships').doc(this.#matchKey)
    const receiptRef = pairRef.collection('pet_care_requests').doc(this.#receiptId)
    const earned = await db.runTransaction(async tx => {
      const [pair, snapshot] = await tx.getAll(pairRef, receiptRef)
      const receipt = snapshot.data()
      const paid = { coinsEarned: receipt?.coinsEarned ?? 0, diamondsReward: receipt?.diamondsReward ?? 0 }
      if (!receipt || receipt.completed || !pair.get('partner1_id') || !pair.get('partner2_id')) return paid

      const wallet = readPetWallet(pair.get('pet_wallet'))
      const coins = Math.min(Math.max(0, blocks - (receipt.blocks ?? 0)), Number.MAX_SAFE_INTEGER - wallet.coins)
      const diamonds = Math.min(diamondsReward, Number.MAX_SAFE_INTEGER - wallet.diamonds)
      const updates = {}
      if (coins || diamonds) updates.pet_wallet = { coins: wallet.coins + coins, diamonds: wallet.diamonds + diamonds }
      if (refund) {
        const state = currentPetCare(pair.get('pet_care'), Date.now())
        refundEntryEnergy(state)
        updates.pet_care = state
      }
      if (coins || diamonds || refund) tx.update(pairRef, updates)
      paid.coinsEarned += coins
      paid.diamondsReward += diamonds
      tx.update(receiptRef, { ...paid, blocks: Math.max(blocks, receipt.blocks ?? 0), completed })
      return paid
    })
    Object.assign(this.state, earned)
  }

  #recordProgress({ diamondsReward = 0, completed = false, refund = false } = {}) {
    const blocks = this.#completedBlocks
    this.#progress = this.#progress.then(() => {
      const save = () => this.#saveProgress(blocks, diamondsReward, completed, refund)
      return completed ? retrySudokuTransaction(save) : save()
    }).catch(error => {
      console.error('Could not save Sudoku progress:', { roomId: this.roomId, completed, blocks, refund }, error)
    })
    return this.#progress
  }

  #finish(phase) {
    this.#updateTime()
    this.state.phase = 'finishing'
    this.state.activeSession = ''
    this.#stopwatch?.clear()
    if (this.#completedBlocks) {
      const diamondsReward = phase === 'finished' ? sudokuDiamondReward(this.state.elapsedSeconds) : 0
      this.#recordProgress({ diamondsReward, completed: true })
    }
    this.#progress = this.#progress.then(() => {
      this.state.phase = phase
      this.#releaseRoom()
    })
  }

  onDrop(client) {
    if (this.state.phase === 'waiting' || this.state.phase === 'playing') super.onDrop(client)
  }

  async onLeave(client, code) {
    const hasSeat = this.state.players.has(client.sessionId)
    this.state.selections.delete(client.sessionId)
    const closeWaitingRoom = hasSeat && code === CloseCode.CONSENTED && this.state.phase === 'waiting'
    if (closeWaitingRoom) this.state.phase = 'abandoned'
    if (hasSeat && this.state.phase === 'playing') this.#finish('abandoned')
    const leaving = super.onLeave(client)
    if (this.state.phase === 'abandoned') this.#releaseRoom()
    if (closeWaitingRoom) void this.disconnect()
    await leaving
    await this.#starting
    await this.#progress
  }

  async onDispose() {
    await this.#starting
    await this.#progress
    this.#releaseRoom()
  }

  #releaseRoom() {
    if (activeRooms.get(this.#matchKey) === this) activeRooms.delete(this.#matchKey)
  }
}
