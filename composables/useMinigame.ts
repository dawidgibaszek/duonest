import type { Room } from '@colyseus/sdk'
import type { GameDifficulty, GameMode } from '~/minigames/difficulty'
import { GAME_PARTNER_LEFT_LOBBY, MEMORY_INSUFFICIENT_ENERGY } from '~/minigames/memoryRules'
import { PETTING_RULES_VERSION } from '~/minigames/pettingRules'
import { loadFromStorage, saveToStorage } from '~/composables/duo/utils'
import { getDuoFirebase } from '~/utils/firebaseInstance'

export type MinigameMode = GameMode
export type MinigamePlayer = { connected: boolean; ready: boolean }
export type MinigameSettlement = 'pending' | 'retrying' | 'failed'
export type MinigameResult = {
  status: 'finished'
  mode?: MinigameMode
  kind: 'finished' | 'abandoned'
  reason?: 'connection' | 'left' | 'server' | ''
  gameResult?: 'solved' | 'timeout' | ''
  coins: number
  diamonds: number
  ownPairs: number
  partnerPairs: number
  seconds?: number
  penalty?: number
  energyRefunded: boolean
}
export type MinigameState = {
  difficulty?: GameDifficulty
  boardVersion?: number
  hostSession?: string
  manualStart?: boolean
  starting?: boolean
  endedReason?: MinigameResult['reason']
  settlement?: MinigameSettlement | ''
  phase: 'waiting' | 'playing' | 'finishing' | 'finished' | 'abandoned'
  seats: number
  players: Record<string, MinigamePlayer>
}

function minigameResultKey(game: string, uid?: string, pair?: string) {
  return uid && pair ? `duonest:minigame:${game}:${uid}:${pair}` : undefined
}

export function rememberedMinigameRoom(game: string, uid?: string, pair?: string) {
  const key = minigameResultKey(game, uid, pair)
  const saved = key && loadFromStorage<unknown>(key, null)
  return typeof saved === 'string' && saved ? saved : undefined
}

export function useMinigame<State extends MinigameState>(
  roomName: string,
  invitation: Readonly<{ inviteRoomId?: string; inviteOnly?: boolean }>,
  options: {
    initialMode?: MinigameMode
    onInsufficientEnergy: () => void
    onRoomClosed?: (consented: boolean) => boolean
  }
) {
  type Snapshot = { toJSON(): State }
  const endpoint = useRuntimeConfig().public.minigameServerUrl
  const nuxt = useNuxtApp()
  const { authUser, partnership } = useDuoState()
  const room = shallowRef<Room<unknown, Snapshot>>()
  const state = shallowRef<State>()
  const selectedMode = ref<MinigameMode>(options.initialMode ?? 'duo')
  const mode = computed(() => state.value ? (state.value.seats === 1 ? 'solo' : 'duo') : selectedMode.value)
  const joining = ref(false)
  const reconnecting = ref(false)
  const roundStarted = ref(false)
  const error = ref('')
  const partnerLeftLobby = ref(false)
  const inviteActive = ref(Boolean(invitation.inviteOnly))
  let invitedRoomId = invitation.inviteRoomId
  const recoveringResult = ref(false)
  const recoveredResult = shallowRef<MinigameResult>()
  const resultKey = computed(() => minigameResultKey(roomName, authUser.value?.id, partnership.value?.id))
  let attempt = 0
  let disposed = false
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined
  let resultRoomId: string | undefined

  function rememberResult(roomId: string) {
    if (resultRoomId === roomId) return
    resultRoomId = roomId
    if (resultKey.value) saveToStorage(resultKey.value, roomId)
  }

  function acknowledgeResult() {
    resultRoomId = undefined
    if (resultKey.value) saveToStorage(resultKey.value, null)
  }

  async function recoverResult(roomId: string, generation: number, triesIfMissing = 0): Promise<boolean> {
    const matchKey = partnership.value?.id
    if (!matchKey || generation !== attempt) return false
    rememberResult(roomId)
    recoveringResult.value = true
    error.value = ''
    try {
      const { auth } = await nuxt.runWithContext(getDuoFirebase)
      const token = await auth.currentUser?.getIdToken()
      if (!token || generation !== attempt) return false
      const base = endpoint.replace(/^ws(s?):/, 'http$1:').replace(/\/$/, '')
      const response = await fetch(`${base}/${roomName}/result/${encodeURIComponent(matchKey)}/${encodeURIComponent(roomId)}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000), cache: 'no-store'
      })
      if (generation !== attempt) return false
      if (!response.ok) throw new Error('Result unavailable')
      const result = await response.json() as MinigameResult | { status: 'pending' | 'missing' }
      if (generation !== attempt) return false
      if (result.status === 'finished') {
        recoveredResult.value = result
      } else if (result.status === 'pending' || triesIfMissing > 0) {
        recoveryTimer = setTimeout(() => {
          recoveryTimer = undefined
          void recoverResult(roomId, generation, Math.max(0, triesIfMissing - 1)).then(found => {
            if (!found && generation === attempt) error.value = 'Pokój został zamknięty. Spróbuj dołączyć ponownie.'
          })
        }, 2500)
        return true
      } else {
        acknowledgeResult()
        return false
      }
      return true
    } catch {
      if (generation === attempt) error.value = 'Nie udało się odczytać wyniku. Spróbuj ponownie.'
      return true
    } finally {
      if (generation === attempt && !recoveryTimer) recoveringResult.value = false
    }
  }

  function recoverPreviousResult() {
    const previousRoom = resultRoomId ?? rememberedMinigameRoom(roomName, authUser.value?.id, partnership.value?.id)
    if (previousRoom) return recoverResult(previousRoom, attempt)
  }

  async function join(mode = selectedMode.value) {
    selectedMode.value = mode
    if (disposed || !endpoint || joining.value || recoveringResult.value || room.value) return
    const roomId = mode === 'duo' ? invitedRoomId : undefined
    const inviteOnly = inviteActive.value
    const currentAttempt = ++attempt
    joining.value = true
    error.value = ''
    partnerLeftLobby.value = false

    try {
      const { auth } = await nuxt.runWithContext(getDuoFirebase)
      const user = auth.currentUser
      const matchKey = mode === 'duo' ? partnership.value?.id : user?.uid
      if (!user || !matchKey || (inviteOnly && !roomId)) throw new Error('Missing game session')

      const previousRoom = resultRoomId ?? rememberedMinigameRoom(roomName, authUser.value?.id, partnership.value?.id)
      if (!inviteOnly && previousRoom && await recoverResult(previousRoom, currentAttempt)) return
      if (attempt !== currentAttempt) return
      const [{ Client, CloseCode, ErrorCode }, token] = await Promise.all([import('@colyseus/sdk'), user.getIdToken()])
      if (attempt !== currentAttempt) return
      const client = new Client(endpoint)
      client.auth.token = token
      const joinOptions = { mode, matchKey, manualStart: true,
        ...(roomName === 'sudoku' && mode === 'duo' ? { sudokuBonuses: true } : {}),
        ...(roomName === 'petting' ? {
          pettingLobby: true, pettingRulesVersion: PETTING_RULES_VERSION, pettingInteractiveHiding: true, pettingPickups: true
        } : {}),
        ...(inviteOnly ? { inviteGame: roomName } : {}) }
      const joinCurrent = () => client.joinOrCreate<Snapshot>(roomName, joinOptions)
      const joined = roomId
        ? await client.joinById<Snapshot>(roomId, joinOptions).catch(error => {
          if (inviteOnly || attempt !== currentAttempt ||
              (error?.code !== ErrorCode.MATCHMAKE_INVALID_ROOM_ID && error?.code !== ErrorCode.MATCHMAKE_EXPIRED)) throw error
          return joinCurrent()
        })
        : await joinCurrent()
      if (attempt !== currentAttempt) {
        await joined.leave()
        return
      }

      room.value = joined
      joined.reconnection.minUptime = 0
      function acceptSnapshot(snapshot: State) {
        if (snapshot.phase === 'playing') roundStarted.value = true
        if (snapshot.endedReason !== undefined &&
            (snapshot.starting || snapshot.phase === 'playing' || snapshot.phase === 'finishing')) rememberResult(joined.roomId)
        state.value = snapshot
      }
      joined.onStateChange((snapshot: Snapshot) => { if (room.value === joined) acceptSnapshot(snapshot.toJSON()) })
      const initialState = joined.state?.toJSON()
      if (initialState?.seats) acceptSnapshot(initialState)
      joined.onDrop(() => { if (room.value === joined) reconnecting.value = true })
      joined.onReconnect(() => { if (room.value === joined) reconnecting.value = false })
      joined.onLeave(code => {
        if (room.value !== joined) return
        const tracked = resultRoomId === joined.roomId
        reset()
        if (code === GAME_PARTNER_LEFT_LOBBY) {
          if (tracked) acknowledgeResult()
          invitedRoomId = undefined
          inviteActive.value = false
          partnerLeftLobby.value = true
          error.value = ''
          return
        }
        if (code === MEMORY_INSUFFICIENT_ENERGY) {
          if (tracked) acknowledgeResult()
          options.onInsufficientEnergy()
          return
        }
        if (tracked) {
          const generation = attempt
          void recoverResult(joined.roomId, generation, 2).then(found => {
            if (!found && generation === attempt) error.value = 'Połączenie z pokojem zostało zakończone.'
          })
          return
        }
        if (options.onRoomClosed?.(code === CloseCode.CONSENTED)) return
        error.value = 'Połączenie z pokojem zostało zakończone.'
      })
    } catch (cause) {
      if (attempt === currentAttempt) {
        error.value = inviteOnly ? 'Nie udało się dołączyć z zaproszenia. Poczekalnia może być już zamknięta.'
          : 'Nie udało się dołączyć do pokoju. Spróbuj ponownie.'
        if (typeof cause === 'object' && cause && 'code' in cause && cause.code === MEMORY_INSUFFICIENT_ENERGY) {
          options.onInsufficientEnergy()
        }
      }
    } finally {
      if (attempt === currentAttempt) joining.value = false
    }
  }

  function send(message: string, payload?: unknown) {
    const current = room.value
    if (current?.connection.isOpen && !reconnecting.value) current.send(message, payload)
  }

  function reset() {
    attempt++
    clearTimeout(recoveryTimer)
    recoveryTimer = undefined
    recoveringResult.value = false
    recoveredResult.value = undefined
    partnerLeftLobby.value = false
    room.value = undefined
    state.value = undefined
    joining.value = false
    reconnecting.value = false
    roundStarted.value = false
  }

  async function leave() {
    const current = room.value
    reset()
    error.value = ''
    if (current) await current.leave().catch(() => {})
  }

  watch(resultKey, () => {
    resultRoomId = undefined
    void leave()
  }, { flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    void leave()
  })

  const self = computed(() => {
    const sessionId = room.value?.sessionId
    return sessionId ? state.value?.players[sessionId] as State['players'][string] | undefined : undefined
  })
  const partnerId = computed(() => Object.keys(state.value?.players ?? {}).find(id => id !== room.value?.sessionId))
  const partner = computed(() => partnerId.value ? state.value?.players[partnerId.value] : undefined)
  const connectedPlayers = computed(() => Object.values(state.value?.players ?? {}).filter(player => player.connected).length)
  const isHost = computed(() => !!room.value && state.value?.hostSession === room.value.sessionId)
  const lobbyReady = computed(() => {
    const game = state.value
    const players = Object.values(game?.players ?? {})
    return game?.phase === 'waiting' && players.length === game.seats && players.every(player => player.ready && player.connected)
  })
  const canChangeDifficulty = computed(() => {
    const game = state.value
    if (game?.phase !== 'waiting' || game.starting || !self.value?.connected || reconnecting.value) return false
    return game.manualStart ? isHost.value : Object.keys(game.players).length === 1
  })
  const canStartGame = computed(() => !!state.value?.manualStart && canChangeDifficulty.value && lobbyReady.value)
  function startGame() {
    if (canStartGame.value) send('start-game', state.value?.boardVersion)
  }
  return {
    endpoint, partnership, room, state, selectedMode, mode, joining, reconnecting, roundStarted, error,
    self, partner, partnerId, connectedPlayers, isHost, lobbyReady,
    canChangeDifficulty, canStartGame, startGame, join, send, leave,
    recoveringResult, recoveredResult, recoverPreviousResult, acknowledgeResult, partnerLeftLobby, inviteActive
  }
}

export function interruptedGameDetail(reason?: MinigameResult['reason'], energyRefunded = false, mode: MinigameMode = 'duo') {
  if (energyRefunded) return 'Gra została przerwana. Energia zwierzaka została zwrócona.'
  if (reason === 'server') return 'Serwer przerwał rundę.'
  if (reason === 'connection') return 'Nie udało się przywrócić połączenia w trakcie rundy.'
  return mode === 'solo' ? 'Runda została przerwana.' : 'Druga osoba opuściła pokój.'
}
