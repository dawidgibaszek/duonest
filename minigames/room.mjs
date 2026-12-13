import { CloseCode, ErrorCode, Room, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { requirePartnership } from '../functions/src/partnershipAccess.ts'
import { minigameInviteCollection } from '../functions/src/minigameInvite.ts'
import { cancelGameEntry, chargeGameEntry, gameLeaseMs, retryGameTransaction } from './gameEntry.mjs'
import { renewGameLease } from './gameResults.mjs'
import { MEMORY_INSUFFICIENT_ENERGY } from './memoryRules.ts'

async function activeDuoMatchKey(uid) {
  const db = getFirestore()
  const { partnership, partnershipId } = await db.runTransaction(tx => requirePartnership(tx, db, uid), { readOnly: true })
  return partnership.partner1_id && partnership.partner2_id ? partnershipId : undefined
}

export const MinigamePlayer = schema({
  ready: t.boolean().default(false),
  connected: t.boolean().default(true)
}, 'MinigamePlayer')

export const MinigameState = schema({
  players: t.map(MinigamePlayer),
  phase: t.string().default('waiting'),
  seats: t.uint8(),
  difficulty: t.string().default('hard'),
  boardVersion: t.uint32().default(0),
  hostSession: t.string().default(''),
  manualStart: t.boolean().default(false),
  starting: t.boolean().default(false),
  settlement: t.string().default('')
}, 'MinigameState')

function gameRoomKey(mode, matchKey) {
  return `${mode}:${matchKey}`
}

function getDuoLobby(room, viewer) {
  if (!room || room.state.phase === 'finished' || room.state.phase === 'abandoned') return { state: 'idle' }
  const [host] = room.clients
  if (room.state.phase === 'waiting' && !room.locked && room.state.players.size === 1 &&
      host?.auth?.uid && host.auth.uid !== viewer && room.state.players.get(host.sessionId)?.connected) {
    return { state: 'join', roomId: room.roomId }
  }
  return { state: 'busy' }
}

export class MinigameRoom extends Room {
  state = new MinigameState()
  maxMessagesPerSecond = 20
  #sessions = new Map()
  #manualStartClients = new Set()
  #game
  #invitation
  #matchKey
  #mode
  #partnershipId
  #settlement
  #lease

  static onAuth(token, options) {
    return MinigameRoom.authenticatePlayer(token, options)
  }

  static authenticatePartner(token, options) {
    return MinigameRoom.authenticatePlayer(token, options, true)
  }

  static async authenticatePlayer(token, options, requiresPartnership = false) {
    if (!token || !['solo', 'duo'].includes(options?.mode)) return false

    let user
    try {
      user = await getAuth().verifyIdToken(token, true)
    } catch {
      return false
    }

    const passwordSignIn = user.firebase.sign_in_provider === 'password'
    if (passwordSignIn && !user.email_verified) return false
    let partnershipId
    if (options.mode === 'duo' || requiresPartnership) {
      try {
        partnershipId = await activeDuoMatchKey(user.uid)
        if (!partnershipId) return false
      } catch {
        return false
      }
    }
    const matchKey = options.mode === 'duo' ? partnershipId : user.uid
    if (options.matchKey !== matchKey) return false
    return { uid: user.uid, matchKey, mode: options.mode, partnershipId, authenticatedAt: user.auth_time * 1000, passwordSignIn }
  }

  onCreate({ mode, matchKey }) {
    if (mode !== 'duo' && mode !== 'solo') throw new ServerError(ErrorCode.AUTH_FAILED, 'Game mode unavailable')
    this.#mode = mode
    this.#matchKey = matchKey
    this.maxClients = this.state.seats = mode === 'duo' ? 2 : 1

    this.onMessage('ready', (client, boardVersion) => {
      const player = this.state.players.get(client.sessionId)
      const { phase, manualStart, boardVersion: currentVersion } = this.state
      const legacyReady = boardVersion === undefined && !manualStart && currentVersion === 0
      if (!player?.connected || phase !== 'waiting' || (!legacyReady && boardVersion !== currentVersion)) return
      player.ready = true
      this.#startIfReady()
    })
    this.onMessage('retry-settlement', client => {
      if (this.state.settlement === 'failed' && this.state.players.get(client.sessionId)?.connected) {
        return this.#runSettlement()
      }
    })
  }

  get gameMode() {
    return this.#mode
  }

  async bindGamePartnership() {
    // Colyseus authenticates the match key before creation but does not pass auth data to onCreate.
    const partnershipId = this.#mode === 'duo' ? this.#matchKey : await activeDuoMatchKey(this.#matchKey).catch(() => undefined)
    if (!partnershipId) throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
    this.#partnershipId = partnershipId
    return partnershipId
  }

  configureGameLobby(game, prepareBoard) {
    this.#game = game
    if (prepareBoard) {
      this.onMessage('difficulty', (client, difficulty) => {
        if ((difficulty !== 'easy' && difficulty !== 'hard') || difficulty === this.state.difficulty) return

        this.updateLobbyBoard(client, () => {
          prepareBoard(difficulty)
          this.state.difficulty = difficulty
        })
      })
    }
    this.onMessage('start-game', async (client, boardVersion) => {
      if (!this.state.manualStart || !this.#canEditLobby(client) ||
          boardVersion !== this.state.boardVersion || !this.canStart()) return

      this.state.starting = true
      try {
        await this.start()
      } finally {
        this.state.starting = false
      }
    })
  }

  updateLobbyBoard(client, prepare) {
    const { players, manualStart } = this.state
    if (!this.#canEditLobby(client) || (!manualStart && players.size !== 1)) return
    prepare()
    this.invalidateBoard()
  }

  invalidateBoard() {
    this.state.boardVersion++
    this.state.players.forEach(player => { player.ready = false })
  }

  #canEditLobby(client) {
    return this.state.phase === 'waiting' && !this.state.starting && !this.state.refreshingBoard &&
      client.sessionId === this.state.hostSession && this.state.players.get(client.sessionId)?.connected
  }

  onJoin(client, options) {
    const user = client.auth
    if (user?.matchKey !== this.#matchKey || user?.mode !== this.#mode || !user?.uid ||
        (this.#partnershipId && user.partnershipId !== this.#partnershipId) ||
        this.#sessions.has(user.uid) || this.state.phase !== 'waiting') {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Seat unavailable')
    }
    if (options?.inviteGame !== undefined && (options.inviteGame !== this.#game || this.#mode !== 'duo' ||
        this.state.players.size !== 1 || !this.state.players.get(this.state.hostSession)?.connected)) {
      throw new ServerError(ErrorCode.MATCHMAKE_EXPIRED, 'Invitation unavailable')
    }

    this.#sessions.set(user.uid, client.sessionId)
    this.state.players.set(client.sessionId, this.createPlayer())
    if (this.#game) {
      if (options?.manualStart === true) this.#manualStartClients.add(client.sessionId)
      if (!this.state.hostSession) this.#updateHost()
      if (this.#mode === 'duo') {
        if (this.state.players.size === 1 && !this.#invitation) this.#publishInvitation(client)
        else if (this.state.players.size === this.state.seats) this.#withdrawInvitation()
      }
    }
  }

  #publishInvitation(client) {
    const db = getFirestore()
    const ref = db.collection(minigameInviteCollection(this.#matchKey)).doc(this.#game)
    const published = { ref, write: undefined }
    this.#invitation = published
    published.write = db.runTransaction(async tx => {
      const { partnership, partnershipId, profileId } = await requirePartnership(tx, db, client.auth.uid)
      await tx.get(ref)
      const recipient = partnership.partner1_id === profileId ? partnership.partner2_id : partnership.partner1_id
      if (partnershipId !== this.#matchKey || !recipient || this.state.phase !== 'waiting' ||
          this.state.players.size !== 1 || !this.state.players.get(client.sessionId)?.connected) return false
      tx.set(ref, { roomId: this.roomId, hostId: profileId, recipientId: recipient, createdAt: Date.now() })
      return true
    }).catch(error => {
      console.error('Could not publish minigame invitation:', error)
      return false
    })
  }

  #withdrawInvitation() {
    const invitation = this.#invitation
    if (!invitation?.write) return
    const { ref, write } = invitation
    invitation.write = undefined
    void write.then(async published => {
      if (!published) return
      await ref.firestore.runTransaction(async tx => {
        if ((await tx.get(ref)).get('roomId') === this.roomId) tx.delete(ref)
      })
    }).catch(error => console.error('Could not withdraw minigame invitation:', error))
  }

  createPlayer() {
    return new MinigamePlayer()
  }

  start() {
    this.state.phase = 'playing'
  }

  // Each game owns its own map so the same pair can play different games.
  static lobby(matchKey, viewer) {
    return getDuoLobby(this.activeRooms.get(gameRoomKey('duo', matchKey)), viewer)
  }

  registerRoom(conflictMessage) {
    const rooms = this.constructor.activeRooms
    const key = gameRoomKey(this.#mode, this.#matchKey)
    if (rooms.has(key)) throw new ServerError(409, conflictMessage)
    rooms.set(key, this)
  }

  releaseRoom() {
    const rooms = this.constructor.activeRooms
    const key = gameRoomKey(this.#mode, this.#matchKey)
    if (rooms.get(key) === this) rooms.delete(key)
  }

  #closeWaitingRoom(code) {
    this.state.phase = 'abandoned'
    this.releaseRoom()
    void this.disconnect(code)
  }

  async startWithGameEntry(entry, startRound) {
    let closeCode = CloseCode.CONSENTED
    let retried = false
    try {
      const charged = await retryGameTransaction(() => chargeGameEntry({
        ...entry, canStart: () => this.canStart()
      }), { onRetry: () => { retried = true } })
      if (!charged && !retried) return
      if (charged && this.canStart()) {
        if (entry.game) this.#lease = this.clock.setInterval(() => {
          void renewGameLease(entry).catch(error => console.error('Could not renew minigame lease:', error))
        }, gameLeaseMs / 3)
        startRound()
        return
      }
    } catch (error) {
      if (error?.code === MEMORY_INSUFFICIENT_ENERGY) {
        if (!retried) {
          this.#closeWaitingRoom(MEMORY_INSUFFICIENT_ENERGY)
          return
        }
        closeCode = MEMORY_INSUFFICIENT_ENERGY
      } else {
        console.error('Could not start minigame:', { roomId: this.roomId }, error)
        closeCode = CloseCode.WITH_ERROR
      }
    }
    await this.settleRound(() => cancelGameEntry(entry), () => this.#closeWaitingRoom(closeCode))
  }

  onDrop(client, code) {
    const player = this.state.players.get(client.sessionId)
    if (!player || (code >= 4000 && code !== CloseCode.MAY_TRY_RECONNECT)) return
    player.connected = false
    void this.allowReconnection(client, 30).catch(() => {})
  }

  async onReconnect(client) {
    const { uid, authenticatedAt, passwordSignIn } = client.auth ?? {}
    const player = this.state.players.get(client.sessionId)
    if (!player || !uid || this.#sessions.get(uid) !== client.sessionId) {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Seat unavailable')
    }
    const expectedPartnership = this.#partnershipId ?? (this.#mode === 'duo' ? this.#matchKey : undefined)
    const [user, partnershipId] = await Promise.all([
      getAuth().getUser(uid),
      expectedPartnership ? activeDuoMatchKey(uid).catch(() => undefined) : undefined
    ])
    if (user.disabled || (passwordSignIn && !user.emailVerified) ||
        Date.parse(user.tokensValidAfterTime ?? '') > authenticatedAt || partnershipId !== expectedPartnership ||
        this.state.players.get(client.sessionId) !== player) {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Seat unavailable')
    }
    player.connected = true
    this.#startIfReady()
  }

  settleRound(write, complete) {
    if (this.#settlement) return this.#settlement.task
    this.state.phase = 'finishing'
    this.#settlement = { write, complete }
    return this.#runSettlement()
  }

  #runSettlement() {
    const settlement = this.#settlement
    if (!settlement || settlement.task) return settlement?.task
    this.state.settlement = 'pending'
    settlement.task = retryGameTransaction(settlement.write, {
      attempts: 6,
      onRetry: () => { this.state.settlement = 'retrying' }
    }).then(() => {
      this.#lease?.clear()
      this.state.settlement = ''
      this.#settlement = undefined
      settlement.complete()
    }, error => {
      this.state.settlement = 'failed'
      console.error('Could not settle minigame round:', { roomId: this.roomId }, error)
    }).finally(() => { settlement.task = undefined })
    return settlement.task
  }

  waitForSettlement() {
    return this.#settlement?.task
  }

  async onLeave(client) {
    if (!this.state.players.delete(client.sessionId)) return
    this.#withdrawInvitation()
    this.#sessions.delete(client.auth.uid)
    this.#manualStartClients.delete(client.sessionId)
    if (this.state.phase === 'playing') {
      this.state.phase = 'abandoned'
      await this.lock()
    } else if (this.state.phase === 'waiting') {
      if (this.state.hostSession === client.sessionId) this.#updateHost()
      this.state.players.forEach(player => { player.ready = false })
    }
  }

  #updateHost() {
    const [sessionId = ''] = this.state.players.keys()
    this.state.hostSession = sessionId
    this.state.manualStart = this.#manualStartClients.has(sessionId)
  }

  canStart() {
    return this.state.phase === 'waiting' && this.state.players.size === this.state.seats &&
      [...this.state.players.values()].every(player => player.ready && player.connected)
  }

  #startIfReady() {
    if (!this.state.manualStart && this.canStart()) this.start()
  }
}
