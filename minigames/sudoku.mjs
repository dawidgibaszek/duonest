import { randomInt } from 'node:crypto'
import { CloseCode, ErrorCode, ServerError } from '@colyseus/core'
import { t } from '@colyseus/schema'
import { getFirestore } from 'firebase-admin/firestore'
import { gameDifficultyRewards, gameRewardForMode } from './difficulty.ts'
import { currentPetCare, requireEntryEnergy, retryGameTransaction } from './gameEntry.mjs'
import { finishGameResult, rollHappinessReward, saveGameProgress } from './gameResults.mjs'
import { GAME_PARTNER_LEFT_LOBBY } from './memoryRules.ts'
import { MinigameRoom, MinigameState } from './room.mjs'
import { sudokuBonusCellsPerPlayer, sudokuBonusCoins, sudokuColors } from './sudokuRules.ts'

const mistakePenaltySeconds = 5
const fastestRewardSeconds = 180
const slowestRewardSeconds = 1200
const puzzleFixtures = [
  '003050000000789000780123000030567800567000000091034000305070910670900045900305008',
  '003056000456780100009020456030067890500001004891030007345000000070902000002000078',
  '003050080056709020700023456234000890500001034801200000005070900608002005010300008'
]
const fixtureSolution = '123456789456789123789123456234567891567891234891234567345678912678912345912345678'

export function sudokuDiamondReward(seconds, difficulty = 'hard') {
  const { minDiamonds, maxDiamonds } = gameDifficultyRewards[difficulty]
  const elapsed = Math.max(fastestRewardSeconds, Math.min(slowestRewardSeconds, seconds))
  const progress = (elapsed - fastestRewardSeconds) / (slowestRewardSeconds - fastestRewardSeconds)
  return Math.round(maxDiamonds - progress * (maxDiamonds - minDiamonds))
}

function completedBlock(cells, index) {
  const first = Math.floor(index / 27) * 27 + Math.floor((index % 9) / 3) * 3
  for (let row = first; row < first + 27; row += 9) {
    if (!cells[row] || !cells[row + 1] || !cells[row + 2]) return false
  }
  return true
}

function emptyCellsByBox(cells) {
  const boxes = Array.from({ length: 9 }, () => [])
  for (let index = 0; index < cells.length; index++) {
    if (cells[index] === 0) {
      const box = Math.floor(index / 27) * 3 + Math.floor((index % 9) / 3)
      boxes[box].push(index)
    }
  }
  return boxes
}

export function createSudokuPuzzle(difficulty = 'hard') {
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
  const cells = transform(puzzle)
  const solution = transform(fixtureSolution)
  if (difficulty === 'easy') {
    const emptyByBox = emptyCellsByBox(cells)
    let remaining = cells.filter(cell => cell === 0).length
    // Fill the emptiest boxes first so every box still has a reward to earn.
    while (remaining > 27) {
      const emptiest = emptyByBox.reduce((largest, box) => box.length > largest.length ? box : largest)
      const [index] = emptiest.splice(randomInt(emptiest.length), 1)
      cells[index] = solution[index]
      remaining--
    }
  }
  return { cells, solution }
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
  diamondsReward: t.uint8().default(0),
  endedReason: t.string().default(''),
  playerColors: t.map('string'),
  bonusCells: t.map('string')
}, 'SudokuState')

export class SudokuRoom extends MinigameRoom {
  state = new SudokuState()
  #partnershipId
  #solution
  #turnOrder
  #startedAt
  #pausedAt
  #stopwatch
  #starting
  #completedBlocks = 0
  #earnedBonuses = 0
  #progress = Promise.resolve()

  static activeRooms = new Map()

  static onAuth = MinigameRoom.authenticatePartner

  async onCreate(options) {
    super.onCreate(options)
    this.registerRoom('A sudoku room already exists for this match')
    try {
      this.#partnershipId = await this.bindGamePartnership()
      const pair = await getFirestore().collection('partnerships').doc(this.#partnershipId).get()
      if (!pair.get('partner1_id') || !pair.get('partner2_id')) {
        throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
      }
      requireEntryEnergy(currentPetCare(pair.get('pet_care'), Date.now()))
    } catch (error) {
      this.releaseRoom()
      throw error
    }

    this.#prepareBoard(this.state.difficulty)
    this.configureGameLobby('sudoku', difficulty => this.#prepareBoard(difficulty))
    this.onMessage('color', (client, color) => {
      const { players, playerColors, phase, starting } = this.state
      if (phase !== 'waiting' || starting || this.#starting || !players.get(client.sessionId)?.connected ||
          !playerColors.has(client.sessionId) || !sudokuColors.includes(color) ||
          [...playerColors.values()].includes(color)) return
      playerColors.set(client.sessionId, color)
    })
    this.onMessage('select', (client, index) => {
      if (this.state.phase !== 'playing' || !this.state.players.get(client.sessionId)?.connected ||
          !Number.isInteger(index) || index < 0 || index >= this.state.cells.length) return
      this.state.selections.set(client.sessionId, index)
    })
    this.onMessage('place', (client, move) => this.#place(client, move))
  }

  onJoin(client, options) {
    super.onJoin(client, options)
    if (this.gameMode !== 'duo' || options?.sudokuBonuses !== true) return
    const assigned = new Set(this.state.playerColors.values())
    const color = sudokuColors.find(color => !assigned.has(color))
    this.state.playerColors.set(client.sessionId, color)
  }

  #prepareBoard(difficulty) {
    const { cells, solution } = createSudokuPuzzle(difficulty)
    this.#solution = solution
    this.state.cells = cells
    this.state.givens = cells.join('')
    this.state.remaining = cells.filter(cell => cell === 0).length
  }

  #prepareBonusCells() {
    const { seats, playerColors, cells, bonusCells } = this.state
    if (this.gameMode !== 'duo' || playerColors.size !== seats) return

    const availableBoxes = emptyCellsByBox(cells).filter(box => box.length)
    for (let bonus = 0; bonus < sudokuBonusCellsPerPlayer; bonus++) {
      for (const color of playerColors.values()) {
        const [box] = availableBoxes.splice(randomInt(availableBoxes.length), 1)
        bonusCells.set(String(box[randomInt(box.length)]), color)
      }
    }
  }

  get #entry() {
    return { game: 'sudoku', mode: this.gameMode, partnershipId: this.#partnershipId, receiptId: `sudoku_${this.roomId}` }
  }

  start() {
    const host = this.clients.getById(this.state.hostSession)
    if (!host || this.#starting || !this.canStart()) return
    const entry = { ...this.#entry, uid: host.auth.uid }
    this.#starting = this.startWithGameEntry(entry, () => this.startGame()).finally(() => {
      this.#starting = undefined
      if (!this.state.manualStart && this.canStart()) this.start()
    })
    return this.#starting
  }

  startGame() {
    this.#prepareBonusCells()
    this.#turnOrder = [...this.state.players.keys()]
    this.state.activeSession = this.#turnOrder[0]
    this.#startedAt = performance.now()
    void this.lock()
    super.start()
    this.#stopwatch = this.clock.setInterval(() => this.#updateTime(), 200)
  }

  #updateTime() {
    this.state.elapsedSeconds = Math.floor(((this.#pausedAt ?? performance.now()) - this.#startedAt) / 1000) + this.state.penaltySeconds
  }

  #place(client, move) {
    const state = this.state
    const { index, value, turn, requestId } = move ?? {}
    if (!Number.isInteger(index) || !Number.isInteger(turn)) return
    const response = { index, turn, requestId }
    if (state.phase !== 'playing' || !state.players.get(client.sessionId)?.connected ||
        state.players.size !== state.seats || [...state.players.values()].some(player => !player.connected) ||
        index < 0 || index >= state.cells.length ||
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
    const bonusColor = state.bonusCells.get(String(index))
    const earnedBonus = bonusColor !== undefined && state.playerColors.get(client.sessionId) === bonusColor
    if (earnedBonus) this.#earnedBonuses++
    if (state.remaining === 0) {
      this.#finish('finished')
    } else {
      state.activeSession = this.#turnOrder[state.turn % this.#turnOrder.length]
      if (earnedCoin || earnedBonus) this.#recordProgress()
    }
  }

  #roundProgress() {
    const mode = this.gameMode
    const coinsPerUnit = gameDifficultyRewards[this.state.difficulty].coins
    const coins = gameRewardForMode(this.#completedBlocks * coinsPerUnit, mode) + this.#earnedBonuses * sudokuBonusCoins
    return { mode, coinsPerUnit, coins,
      seconds: this.state.elapsedSeconds, penalty: this.state.penaltySeconds }
  }

  #recordProgress() {
    const progress = this.#roundProgress()
    this.#progress = this.#progress.then(async () => {
      this.state.coinsEarned = await retryGameTransaction(() => saveGameProgress(this.#entry, progress))
    }).catch(error => {
      console.error('Could not save Sudoku progress:', { roomId: this.roomId }, error)
    })
    return this.#progress
  }

  #finish(kind, reason = '') {
    this.#updateTime()
    this.state.activeSession = ''
    this.#stopwatch?.clear()
    const progress = this.#roundProgress()
    const summary = { ...progress, kind, reason,
      happiness: kind === 'finished' ? rollHappinessReward() : 0,
      diamonds: kind === 'finished' ? gameRewardForMode(sudokuDiamondReward(this.state.elapsedSeconds, this.state.difficulty), progress.mode) : 0 }
    this.settleRound(async () => {
      const saved = await finishGameResult(this.#entry, summary)
      await this.#progress
      this.state.coinsEarned = saved.coins
      this.state.diamondsReward = saved.diamonds
      this.state.endedReason = saved.reason
    }, () => {
      this.state.phase = this.state.endedReason ? 'abandoned' : 'finished'
      this.releaseRoom()
    })
  }

  onDrop(client, code) {
    if (this.state.phase === 'playing') this.#pausedAt ??= performance.now()
    super.onDrop(client, code)
  }

  async onReconnect(client) {
    await super.onReconnect(client)
    if (this.state.phase !== 'playing' || this.#pausedAt === undefined ||
        [...this.state.players.values()].some(player => !player.connected)) return
    this.#startedAt += performance.now() - this.#pausedAt
    this.#pausedAt = undefined
  }

  async onLeave(client, code) {
    const hasSeat = this.state.players.has(client.sessionId)
    this.state.selections.delete(client.sessionId)
    this.state.playerColors.delete(client.sessionId)
    const closeWaitingRoom = hasSeat && code === CloseCode.CONSENTED && this.state.phase === 'waiting'
    if (closeWaitingRoom) this.state.phase = 'abandoned'
    if (hasSeat && this.state.phase === 'playing') {
      this.#finish('abandoned', code === CloseCode.SERVER_SHUTDOWN ? 'server' : code === CloseCode.CONSENTED ? 'left' : 'connection')
    }
    const leaving = super.onLeave(client)
    if (this.state.phase === 'abandoned') this.releaseRoom()
    if (closeWaitingRoom && this.gameMode === 'duo') void this.disconnect(GAME_PARTNER_LEFT_LOBBY)
    await leaving
    await this.#starting
    await this.#progress
    await this.waitForSettlement()
  }

  async onDispose() {
    await this.#starting
    await this.#progress
    await this.waitForSettlement()
    this.releaseRoom()
  }
}
