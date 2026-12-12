import { randomInt } from 'node:crypto'
import { CloseCode, ErrorCode, ServerError } from '@colyseus/core'
import { schema, t } from '@colyseus/schema'
import { getFirestore } from 'firebase-admin/firestore'
import { DuoDataError, requirePartnership } from '../functions/src/partnershipAccess.ts'
import { readPetWallet } from '../functions/src/petWallet.ts'
import { rewardPetHappiness, rollHappinessReward } from './gameResults.mjs'
import { GAME_PARTNER_LEFT_LOBBY } from './memoryRules.ts'
import { gameRoomKey, getDuoLobby, MinigameRoom, MinigameState } from './room.mjs'
import {
  PETTING_BOMB_LIMIT, PETTING_HIDE_MS, PETTING_HOLES, PETTING_RULES_VERSION, PETTING_START_SECONDS,
  PETTING_MAX_SECONDS, PETTING_PICKUP_MS, pettingPlayerColor, createPettingPickupSchedule,
  pettingAnimationScale, pettingTargetDurationMs, pettingTimeEffects
} from './pettingRules.ts'

const activeRooms = new Map()
const TICK_MS = 50
const HOLE_REUSE_DELAY_MS = 220
const HIT_ANIMATION_MS = 450
const Target = schema({
  id: t.uint32(), hole: t.uint8(), kind: t.string(), color: t.string().default(''),
  hiding: t.boolean().default(false)
}, 'PettingTarget')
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
  diamondsEarned: t.uint32().default(0),
  rulesVersion: t.uint8().default(1),
  petPenalties: t.uint32().default(0),
  lastPenaltyHole: t.uint8().default(0),
  pickups: t.boolean().default(false)
}, 'PettingState')

function scoreRef(db, partnershipId) {
  return db.collection('partnerships').doc(partnershipId).collection('minigame_scores').doc('petting')
}

function scoreField(rulesVersion) {
  return rulesVersion === PETTING_RULES_VERSION ? 'strokeScores' : 'scores'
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

export function readPettingScores(uid, matchKey, rulesVersion) {
  const db = getFirestore()
  return db.runTransaction(async tx => {
    const { partnership, partnershipId } = await pairedAccess(tx, db, uid)
    if (partnershipId !== matchKey) throw new DuoDataError(403, 'Brak dostępu do Gniazdka.')
    const scores = (await tx.get(scoreRef(db, partnershipId))).get(scoreField(rulesVersion)) ?? {}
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
  #roomKey
  #timer
  #deadline = 0
  #startedAt = 0
  #nextSpawn = 0
  #nextTarget = 0
  #holes = Array.from({ length: PETTING_HOLES }, () => ({ expiresAt: 0, availableAt: 0 }))
  #pausedAt
  #modernPlayers = new Set()
  #hidingPlayers = new Set()
  #pickupPlayers = new Set()
  #schedulePickup
  #nextPickup
  #hazardStreak = 0
  #nextColor
  #interactiveHiding = false
  #timeEffects

  static lobby(matchKey, viewer) {
    return getDuoLobby(activeRooms.get(gameRoomKey('duo', matchKey)), viewer)
  }

  static async onAuth(token, options) {
    const user = await super.onAuth(token, options)
    if (!user) return false
    const db = getFirestore()
    try {
      const { partnershipId, profileId } = await db.runTransaction(tx => pairedAccess(tx, db, user.uid), { readOnly: true })
      if (user.mode === 'duo' && partnershipId !== user.matchKey) return false
      return { ...user, partnershipId, profileId }
    } catch (error) {
      if (error instanceof DuoDataError) return false
      throw error
    }
  }

  onCreate(options) {
    const key = gameRoomKey(options.mode, options.matchKey)
    if (activeRooms.has(key)) throw new ServerError(409, 'This petting lobby already exists')
    super.onCreate(options)
    this.#roomKey = key
    activeRooms.set(key, this)
    this.configureGameLobby('petting')
    this.onMessage('petting-hit', (client, id) => this.#hit(client, id))
  }

  onJoin(client, options) {
    // Older solo clients send ready as their start action.
    const manualStart = options?.manualStart === true && (this.gameMode === 'duo' || options.pettingLobby === true)
    super.onJoin(client, { ...options, manualStart })
    if (options?.pettingRulesVersion === PETTING_RULES_VERSION) this.#modernPlayers.add(client.sessionId)
    if (options?.pettingInteractiveHiding === true) this.#hidingPlayers.add(client.sessionId)
    if (options?.pettingPickups === true) this.#pickupPlayers.add(client.sessionId)
    this.#updateRulesVersion()
  }

  #updateRulesVersion() {
    this.state.pickups = this.state.players.size > 0 && this.#pickupPlayers.size === this.state.players.size
    this.state.rulesVersion = this.state.players.size > 0 && this.#modernPlayers.size === this.state.players.size
      ? PETTING_RULES_VERSION : 1
  }

  start() {
    const host = this.clients.getById(this.state.hostSession)
    if (!host || this.#starting || !this.canStart()) return
    const owner = host.auth
    const { uid, partnershipId } = owner
    const entry = { uid, partnershipId, receiptId: `petting-entry-${this.roomId}` }
    this.state.starting = true
    this.#starting = this.startWithGameEntry(entry, () => {
      this.#owner = owner
      this.#startRound()
    }, code => {
      this.state.phase = 'abandoned'
      this.#release()
      void this.disconnect(code)
    }).finally(() => {
      this.#starting = undefined
      this.state.starting = false
      if (!this.state.manualStart && this.canStart()) this.start()
    })
    return this.#starting
  }

  #startRound() {
    const now = performance.now()
    this.#startedAt = now
    this.#deadline = now + PETTING_START_SECONDS * 1000
    this.#timeEffects = pettingTimeEffects(this.state.rulesVersion)
    this.#interactiveHiding = this.#hidingPlayers.size === this.state.players.size
    if (this.state.pickups) {
      this.#schedulePickup = createPettingPickupSchedule(this.gameMode, randomInt)
      this.#nextPickup = this.#schedulePickup(0)
    }
    void this.lock()
    super.start()
    this.#nextSpawn = now
    this.#spawn(now)
    this.#timer = this.clock.setInterval(() => {
      const tick = performance.now()
      if (this.#pausedAt !== undefined || !this.#updateTime(tick)) return
      if (this.#expireTargets(tick) && !this.#updateTime(tick)) return
      if (this.#nextPickup && tick - this.#startedAt >= this.#nextPickup.atMs) {
        this.#spawn(tick, this.#nextPickup.kind)
        return
      }
      while (tick >= this.#nextSpawn) {
        if (!this.#spawn(tick)) break
      }
    }, TICK_MS)
  }

  #spawn(now, pickup) {
    const strokes = this.state.stroked
    const duration = pettingTargetDurationMs(strokes)
    const openHoles = this.#holes.flatMap(({ availableAt }, hole) => availableAt <= now ? [hole] : [])
    if (openHoles.length === 0) return false

    const hole = openHoles[randomInt(openHoles.length)]
    const totalWeight = 2.45 + 1.25 * strokes / (strokes + 15)
    // Carry fractional ticks forward without replaying a backlog after a stall.
    const scheduled = pickup ? now : Math.max(this.#nextSpawn, now - TICK_MS)
    this.#nextSpawn = scheduled + duration / totalWeight * randomInt(90, 111) / 100
    let kind = pickup
    if (pickup) {
      this.#nextPickup = this.#schedulePickup(now - this.#startedAt)
    } else {
      const isPet = this.#nextTarget < 2 || this.#hazardStreak >= 2 || randomInt(1000) < 2000 / totalWeight
      this.#hazardStreak = isPet ? 0 : this.#hazardStreak + 1
      kind = isPet ? 'pet' : (randomInt(2) === 0 ? 'poop' : 'bomb')
    }
    const colored = kind === 'pet' && this.gameMode === 'duo' && this.state.rulesVersion === PETTING_RULES_VERSION
    let color = ''
    if (colored) {
      color = this.#nextColor ?? (randomInt(2) ? 'mint' : 'lilac')
      this.#nextColor = this.#nextColor ? undefined : (color === 'mint' ? 'lilac' : 'mint')
    }
    const visibleMs = pickup ? PETTING_PICKUP_MS : duration * randomInt(90, 111) / 100
    this.#holes[hole] = { expiresAt: now + visibleMs, availableAt: Infinity }
    this.state.targets.push(new Target({ id: ++this.#nextTarget, hole, kind, color }))
    return true
  }

  #removeTarget(index, now) {
    const [target] = this.state.targets.splice(index, 1)
    const timing = this.#holes[target.hole]
    const delay = now < timing.expiresAt ? HIT_ANIMATION_MS : HOLE_REUSE_DELAY_MS
    timing.availableAt = now + delay * pettingAnimationScale(this.state.stroked)
    return target
  }

  #expireTargets(now) {
    let penalized = false
    for (let index = this.state.targets.length - 1; index >= 0; index--) {
      const target = this.state.targets[index]
      const timing = this.#holes[target.hole]
      if (now < timing.expiresAt) continue
      if (this.#interactiveHiding && target.kind === 'pet' && !target.hiding) {
        target.hiding = true
        timing.expiresAt = now + PETTING_HIDE_MS * pettingAnimationScale(this.state.stroked)
        continue
      }
      const { kind, hole } = this.#removeTarget(index, now)
      if (kind === 'pet' && this.#timeEffects.penalty) {
        this.#applyPetPenalty(hole)
        penalized = true
      }
    }
    return penalized
  }

  #applyPetPenalty(hole) {
    this.#deadline -= this.#timeEffects.penalty * 1000
    this.state.petPenalties++
    this.state.lastPenaltyHole = hole
  }

  #updateTime(now = performance.now()) {
    if (this.state.phase !== 'playing') return false
    const remaining = this.#deadline - now
    if (this.state.rulesVersion !== PETTING_RULES_VERSION) {
      const elapsed = Math.floor((Math.min(now, this.#deadline) - this.#startedAt) / 1000)
      this.state.score = Math.max(this.state.score, elapsed)
    }
    this.state.secondsLeft = Math.max(0, Math.ceil(remaining / 1000))
    if (remaining > 0) return true
    this.#finish('time')
    return false
  }

  #hit(client, id) {
    if (this.state.phase !== 'playing' || this.#pausedAt !== undefined ||
        !this.state.players.get(client.sessionId)?.connected ||
        !Number.isInteger(id)) return
    const now = performance.now()
    if (!this.#updateTime(now)) return
    if (this.#interactiveHiding && this.#expireTargets(now) && !this.#updateTime(now)) return
    const index = this.state.targets.findIndex(entry => entry.id === id)
    if (index < 0 || now >= this.#holes[this.state.targets[index].hole].expiresAt) return
    const { kind, hole, color } = this.#removeTarget(index, now)
    if (color && color !== pettingPlayerColor(client.sessionId, this.state.hostSession)) {
      this.#applyPetPenalty(hole)
      this.#updateTime(now)
      return
    }
    this.state.lastHitId = id
    this.state.lastHitHole = hole
    this.state.lastHitKind = kind
    if (kind === 'pet') {
      this.state.stroked++
      if (this.state.rulesVersion === PETTING_RULES_VERSION) this.state.score = this.state.stroked
      this.#deadline += this.#timeEffects.pet * 1000
      if (this.state.pickups) this.#deadline = Math.min(this.#deadline, now + PETTING_MAX_SECONDS * 1000)
    } else if (kind === 'coin') {
      this.state.coinsEarned++
    } else if (kind === 'diamond') {
      this.state.diamondsEarned++
    } else if (kind === 'poop') {
      this.#deadline -= this.#timeEffects.poop * 1000
    } else if (kind === 'bomb' && ++this.state.bombs >= PETTING_BOMB_LIMIT) {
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
    const mode = this.gameMode
    const { coinsEarned, diamondsEarned } = this.state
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
          const pair = db.collection('partnerships').doc(partnershipId)
          const receipt = pair.collection('pet_care_requests').doc(`petting-${this.roomId}`)
          const saved = await tx.get(receipt)
          if (saved.exists) return saved.get('result')
          let personalBest = 0
          if (mode === 'solo') {
            const ref = scoreRef(db, partnershipId)
            const field = scoreField(this.state.rulesVersion)
            const scores = (await tx.get(ref)).get(field) ?? {}
            const previous = scoreValue(scores[profileId])
            personalBest = Math.max(previous, score)
            if (score > previous) tx.set(ref, { [field]: { [profileId]: score } }, { merge: true })
          }
          const wallet = readPetWallet(access.partnership.pet_wallet)
          const coins = Math.min(coinsEarned, Number.MAX_SAFE_INTEGER - wallet.coins)
          const diamonds = Math.min(diamondsEarned, Number.MAX_SAFE_INTEGER - wallet.diamonds)
          const updates = {}
          if (coins || diamonds) updates.pet_wallet = { coins: wallet.coins + coins, diamonds: wallet.diamonds + diamonds }
          if (happiness) updates.pet_care = rewardPetHappiness(access.partnership.pet_care, happiness, profileId)
          if (Object.keys(updates).length) tx.update(pair, updates)
          const result = { personalBest, coins, diamonds }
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
    const { uid, partnershipId, profileId } = client.auth
    const db = getFirestore()
    const access = await db.runTransaction(tx => pairedAccess(tx, db, uid), { readOnly: true })
    if (access.partnershipId !== partnershipId || access.profileId !== profileId) {
      throw new ServerError(ErrorCode.AUTH_FAILED, 'Partnership unavailable')
    }
    await super.onReconnect(client)
    if (this.#pausedAt !== undefined && [...this.state.players.values()].every(player => player.connected)) {
      const pausedFor = performance.now() - this.#pausedAt
      this.#deadline += pausedFor
      this.#startedAt += pausedFor
      this.#nextSpawn += pausedFor
      for (const hole of this.#holes) {
        hole.expiresAt += pausedFor
        hole.availableAt += pausedFor
      }
      this.#pausedAt = undefined
    }
  }

  async onLeave(client, code) {
    const hasSeat = this.state.players.has(client.sessionId)
    const closeWaitingRoom = hasSeat && this.gameMode === 'duo' && code === CloseCode.CONSENTED && this.state.phase === 'waiting'
    if (closeWaitingRoom) this.state.phase = 'abandoned'
    if (hasSeat && this.state.phase === 'playing' &&
        this.#updateTime(this.#pausedAt ?? performance.now())) this.#finish('left')
    const leaving = super.onLeave(client)
    this.#modernPlayers.delete(client.sessionId)
    this.#hidingPlayers.delete(client.sessionId)
    this.#pickupPlayers.delete(client.sessionId)
    if (this.state.phase === 'waiting') this.#updateRulesVersion()
    if (closeWaitingRoom) {
      this.#release()
      void this.disconnect(GAME_PARTNER_LEFT_LOBBY)
    }
    await leaving
    await this.#starting
    await this.waitForSettlement()
  }

  onDispose() {
    this.#timer?.clear()
    this.#release()
  }

  #release() {
    if (activeRooms.get(this.#roomKey) === this) activeRooms.delete(this.#roomKey)
  }
}
