import { ErrorCode, Room, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { requirePartnership } from '../functions/src/partnershipAccess.ts'

export const MinigamePlayer = schema({
  ready: t.boolean().default(false),
  connected: t.boolean().default(true)
}, 'MinigamePlayer')

export const MinigameState = schema({
  players: t.map(MinigamePlayer),
  phase: t.string().default('waiting'),
  seats: t.uint8()
}, 'MinigameState')

export function getDuoLobby(room, viewer) {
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
  #matchKey
  #mode

  static async onAuth(token, options) {
    if (!token || !['solo', 'duo'].includes(options?.mode)) return false

    let user
    try {
      user = await getAuth().verifyIdToken(token, true)
    } catch {
      return false
    }

    if (user.firebase.sign_in_provider === 'password' && !user.email_verified) return false
    let matchKey = user.uid
    if (options.mode === 'duo') {
      const db = getFirestore()
      try {
        const access = await db.runTransaction(tx => requirePartnership(tx, db, user.uid), { readOnly: true })
        if (!access.partnership.partner1_id || !access.partnership.partner2_id) return false
        matchKey = access.partnershipId
      } catch {
        return false
      }
    }
    if (options.matchKey !== matchKey) return false
    return { uid: user.uid, matchKey, mode: options.mode }
  }

  onCreate({ mode, matchKey }) {
    this.#mode = mode
    this.#matchKey = matchKey
    this.maxClients = this.state.seats = mode === 'duo' ? 2 : 1

    this.onMessage('ready', client => {
      const player = this.state.players.get(client.sessionId)
      if (!player || this.state.phase !== 'waiting') return
      player.ready = true
      this.#startIfReady()
    })
  }

  onJoin(client) {
    const user = client.auth
    if (user?.matchKey !== this.#matchKey || user?.mode !== this.#mode || !user?.uid ||
        this.#sessions.has(user.uid) || this.state.phase !== 'waiting') {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Seat unavailable')
    }

    this.#sessions.set(user.uid, client.sessionId)
    this.state.players.set(client.sessionId, this.createPlayer())
  }

  createPlayer() {
    return new MinigamePlayer()
  }

  start() {
    this.state.phase = 'playing'
  }

  onDrop(client) {
    const player = this.state.players.get(client.sessionId)
    if (!player) return
    player.connected = false
    this.allowReconnection(client, 30)
  }

  onReconnect(client) {
    this.state.players.get(client.sessionId).connected = true
    this.#startIfReady()
  }

  async onLeave(client) {
    if (!this.state.players.delete(client.sessionId)) return
    this.#sessions.delete(client.auth.uid)
    if (this.state.phase === 'playing') {
      this.state.phase = 'abandoned'
      await this.lock()
    } else if (this.state.phase === 'waiting') {
      this.state.players.forEach(player => { player.ready = false })
    }
  }

  #startIfReady() {
    if (this.state.phase !== 'waiting' || this.state.players.size !== this.state.seats) return
    if ([...this.state.players.values()].every(player => player.ready && player.connected)) {
      this.start()
    }
  }
}
