import { randomInt } from 'node:crypto'
import { ErrorCode, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getFirestore } from 'firebase-admin/firestore'
import { DuoDataError, requirePartnership } from '../functions/src/partnershipAccess.ts'
import { readPetWallet } from '../functions/src/petWallet.ts'
import { rewardPetHappiness, rollHappinessReward } from './gameResults.mjs'
import { MinigameRoom, MinigameState } from './room.mjs'
import {
  PETTING_BOMB_LIMIT, PETTING_HOLES, PETTING_PET_SECONDS, PETTING_POOP_SECONDS, PETTING_START_SECONDS,
  pettingRewards, pettingWaveIntervalMs
} from './pettingRules.ts'

const activeRooms = new Map()
const Target = schema({ id: t.uint32(), hole: t.uint8(), kind: t.string() }, 'PettingTarget')
const PettingState = MinigameState.extend({
  targets: t.array(Target),
  secondsLeft: t.uint32().default(PETTING_START_SECONDS),
  score: t.uint32().default(0),
  bombs: t.uint8().default(0),
  personalBest: t.uint32().default(0),
  lastHitId: t.uint32().default(0),
  lastHitHole: t.uint8().default(0),
  lastHitKind: t.string().default(''),
  reason: t.string().default(''),
  stroked: t.uint32().default(0),
  coinsEarned: t.uint32().default(0),
  diamondsEarned: t.uint32().default(0)
}, 'PettingState')

function scoreRef(db, partnershipId) {
  return db.collection('partnerships').doc(partnershipId).collection('minigame_scores').doc('petting')
}

function scoreValue(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : 0
}

async function pairedAccess(tx, db, uid) {
  const access = await requirePartnership(tx, db, uid)
  if (!access.partnership.partner1_id || !access.partnership.partner2_id) {
    throw new DuoDataError(403, 'Wymagane jest aktywne Gniazdko.')
  }
  return access
}

export function readPettingScores(uid, matchKey) {
  const db = getFirestore()
  return db.runTransaction(async tx => {
    const { partnership, partnershipId } = await pairedAccess(tx, db, uid)
    if (partnershipId !== matchKey) throw new DuoDataError(403, 'Brak dostępu do Gniazdka.')
    const scores = (await tx.get(scoreRef(db, partnershipId))).get('scores') ?? {}
    return {
      [partnership.partner1_id]: scoreValue(scores[partnership.partner1_id]),
      [partnership.partner2_id]: scoreValue(scores[partnership.partner2_id])
    }
  }, { readOnly: true })
}

export class PettingRoom extends MinigameRoom {
  state = new PettingState()
  #owner
  #starting
  #matchKey
  #timer
  #deadline = 0
  #startedAt = 0
  #nextWave = 0
  #nextTarget = 0
  #previousHoles = []
  #pausedAt

  static async onAuth(token, options) {
    if (options?.mode !== 'solo') return false
    const user = await super.onAuth(token, options)
    if (!user) return false
    const db = getFirestore()
    try {
      const { partnershipId, profileId } = await db.runTransaction(tx => pairedAccess(tx, db, user.uid), { readOnly: true })
      return { ...user, partnershipId, profileId }
    } catch (error) {
      if (error instanceof DuoDataError) return false
      throw error
    }
  }

  onCreate(options) {
    if (options.mode !== 'solo') throw new ServerError(ErrorCode.AUTH_FAILED, 'Solo mode is required')
    if (activeRooms.has(options.matchKey)) throw new ServerError(409, 'This player already has a petting room')
    this.#matchKey = options.matchKey
    activeRooms.set(this.#matchKey, this)
    super.onCreate(options)
    this.onMessage('petting-hit', (client, id) => this.#hit(client, id))
  }

  onJoin(client, options) {
    super.onJoin(client, options)
    this.#owner = client.auth
  }

  start() {
    if (!this.#owner || this.#starting || !this.canStart()) return
    const { uid, partnershipId } = this.#owner
    const entry = { uid, partnershipId, receiptId: `petting-entry-${this.roomId}` }
    this.state.starting = true
    this.#starting = this.startWithGameEntry(entry, () => this.#startRound(), code => {
      this.state.phase = 'abandoned'
      this.#release()
      void this.disconnect(code)
    }).finally(() => {
      this.#starting = undefined
      this.state.starting = false
      if (this.canStart()) this.start()
    })
    return this.#starting
  }

  #startRound() {
    const now = performance.now()
    this.#startedAt = now
    this.#deadline = now + PETTING_START_SECONDS * 1000
    void this.lock()
    super.start()
    this.#spawn(now)
    this.#timer = this.clock.setInterval(() => {
      if (this.#pausedAt !== undefined || !this.#updateTime()) return
      const tick = performance.now()
      if (tick >= this.#nextWave) this.#spawn(tick)
    }, 75)
  }

  #spawn(now) {
    const strokes = this.state.stroked
    const interval = pettingWaveIntervalMs(strokes)
    const kinds = ['pet', 'pet']
    const hazard = randomInt(10)
    if (hazard < 4) kinds.push('poop')
    else if (hazard < 8) kinds.push('bomb')
    if (strokes >= 20 && randomInt(100) < Math.min(90, 25 + strokes / 2)) {
      kinds.push(randomInt(2) === 0 ? 'poop' : 'bomb')
    }
    const openHoles = Array.from({ length: PETTING_HOLES }, (_, hole) => hole)
      .filter(hole => !this.#previousHoles.includes(hole))
    this.#previousHoles = []
    this.state.targets = kinds.map(kind => {
      const [hole] = openHoles.splice(randomInt(openHoles.length), 1)
      this.#previousHoles.push(hole)
      return new Target({ id: ++this.#nextTarget, hole, kind })
    })
    this.#nextWave = now + interval
  }

  #updateTime(now = performance.now()) {
    if (this.state.phase !== 'playing') return false
    const remaining = this.#deadline - now
    const elapsed = Math.floor((Math.min(now, this.#deadline) - this.#startedAt) / 1000)
    this.state.score = Math.max(this.state.score, elapsed)
    this.state.secondsLeft = Math.max(0, Math.ceil(remaining / 1000))
    if (remaining > 0) return true
    this.#finish('time')
    return false
  }

  #hit(client, id) {
    if (this.state.phase !== 'playing' || this.#pausedAt !== undefined ||
        client.auth?.uid !== this.#owner.uid || !this.state.players.get(client.sessionId)?.connected ||
        !Number.isInteger(id)) return
    const now = performance.now()
    if (!this.#updateTime(now)) return
    const index = this.state.targets.findIndex(entry => entry.id === id)
    if (index < 0) return
    const { kind, hole } = this.state.targets.splice(index, 1)[0]
    this.state.lastHitId = id
    this.state.lastHitHole = hole
    this.state.lastHitKind = kind
    if (kind === 'pet') {
      this.state.stroked++
      this.#deadline += PETTING_PET_SECONDS * 1000
    } else if (kind === 'poop') {
      this.#deadline -= PETTING_POOP_SECONDS * 1000
    } else if (++this.state.bombs >= PETTING_BOMB_LIMIT) {
      this.#finish('bombs')
      return
    }
    this.#updateTime(now)
  }

  #finish(reason) {
    this.#timer?.clear()
    this.state.targets.clear()
    this.state.reason = reason
    if (reason === 'bombs') this.state.secondsLeft = 0
    const score = this.state.score
    const finished = reason !== 'left'
    const rewards = pettingRewards(this.state.stroked, finished)
    const happiness = finished ? rollHappinessReward() : 0
    const { uid, profileId, partnershipId } = this.#owner
    this.settleRound(async () => {
      const db = getFirestore()
      try {
        const result = await db.runTransaction(async tx => {
          const access = await pairedAccess(tx, db, uid)
          if (access.partnershipId !== partnershipId || access.profileId !== profileId) {
            throw new DuoDataError(403, 'Brak dostępu do Gniazdka.')
          }
          const ref = scoreRef(db, partnershipId)
          const pair = ref.parent.parent
          const receipt = pair.collection('pet_care_requests').doc(`petting-${this.roomId}`)
          const saved = await tx.get(receipt)
          if (saved.exists) return saved.get('result')
          const scores = (await tx.get(ref)).get('scores') ?? {}
          const previous = scoreValue(scores[profileId])
          if (score > previous) tx.set(ref, { scores: { ...scores, [profileId]: score } })
          const wallet = readPetWallet(access.partnership.pet_wallet)
          const coins = Math.min(rewards.coins, Number.MAX_SAFE_INTEGER - wallet.coins)
          const diamonds = Math.min(rewards.diamonds, Number.MAX_SAFE_INTEGER - wallet.diamonds)
          const updates = {}
          if (coins || diamonds) updates.pet_wallet = { coins: wallet.coins + coins, diamonds: wallet.diamonds + diamonds }
          if (happiness) updates.pet_care = rewardPetHappiness(access.partnership.pet_care, happiness, profileId)
          if (Object.keys(updates).length) tx.update(pair, updates)
          const result = { personalBest: Math.max(previous, score), coins, diamonds }
          tx.create(receipt, { completed: true, profileId, result, expires_at: new Date(Date.now() + 7 * 86400_000) })
          return result
        })
        this.state.personalBest = result.personalBest
        this.state.coinsEarned = result.coins
        this.state.diamondsEarned = result.diamonds
      } catch (error) {
        if (!(error instanceof DuoDataError)) throw error
        this.state.reason = 'access'
      }
    }, () => {
      this.state.phase = 'finished'
      this.#release()
    })
  }

  onDrop(client, code) {
    super.onDrop(client, code)
    if (this.state.phase === 'playing' && this.state.players.get(client.sessionId)?.connected === false) {
      this.#pausedAt ??= performance.now()
    }
  }

  async onReconnect(client) {
    const db = getFirestore()
    const access = await db.runTransaction(tx => pairedAccess(tx, db, client.auth.uid), { readOnly: true })
    if (access.partnershipId !== this.#owner.partnershipId || access.profileId !== this.#owner.profileId) {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
    }
    await super.onReconnect(client)
    if (this.#pausedAt !== undefined) {
      const pausedFor = performance.now() - this.#pausedAt
      this.#deadline += pausedFor
      this.#startedAt += pausedFor
      this.#nextWave += pausedFor
      this.#pausedAt = undefined
    }
  }

  async onLeave(client) {
    if (this.state.phase === 'playing' && this.state.players.has(client.sessionId) &&
        this.#updateTime(this.#pausedAt ?? performance.now())) this.#finish('left')
    await super.onLeave(client)
    await this.#starting
    await this.waitForSettlement()
  }

  onDispose() {
    this.#timer?.clear()
    this.#release()
  }

  #release() {
    if (activeRooms.get(this.#matchKey) === this) activeRooms.delete(this.#matchKey)
  }
}
