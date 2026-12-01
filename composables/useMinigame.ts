import type { Room } from '@colyseus/sdk'
import { getDuoFirebase } from '~/utils/firebaseInstance'

type Mode = 'solo' | 'duo'
export type MinigamePlayer = { connected: boolean; ready: boolean }
export type MinigameState = {
  phase: 'waiting' | 'playing' | 'finishing' | 'finished' | 'abandoned'
  seats: number
  players: Record<string, MinigamePlayer>
}

export function useMinigame<State extends MinigameState>(
  roomName: string, onRoomClosed?: (code: number, consented: boolean) => boolean
) {
  type Snapshot = { toJSON(): State }
  const endpoint = useRuntimeConfig().public.minigameServerUrl
  const nuxt = useNuxtApp()
  const { authUser, partnership } = useDuoState()
  const room = shallowRef<Room<unknown, Snapshot>>()
  const state = shallowRef<State>()
  const joining = ref(false)
  const reconnecting = ref(false)
  const error = ref('')
  let attempt = 0
  let disposed = false

  async function join(mode: Mode, roomId?: string) {
    if (disposed || !endpoint || joining.value || room.value) return
    const currentAttempt = ++attempt
    joining.value = true
    error.value = ''

    try {
      const { auth } = await nuxt.runWithContext(getDuoFirebase)
      const user = auth.currentUser
      const matchKey = mode === 'duo' ? partnership.value?.id : user?.uid
      if (!user || !matchKey) throw new Error('Missing game session')

      const [{ Client, CloseCode }, token] = await Promise.all([import('@colyseus/sdk'), user.getIdToken()])
      if (attempt !== currentAttempt) return
      const client = new Client(endpoint)
      client.auth.token = token
      const options = { mode, matchKey }
      const joined = roomId
        ? await client.joinById<Snapshot>(roomId, options)
        : await client.joinOrCreate<Snapshot>(roomName, options)
      if (attempt !== currentAttempt) {
        await joined.leave()
        return
      }

      room.value = joined
      joined.reconnection.minUptime = 0
      joined.onStateChange((snapshot: Snapshot) => { if (room.value === joined) state.value = snapshot.toJSON() })
      const initialState = joined.state?.toJSON()
      if (initialState?.seats) state.value = initialState
      joined.onDrop(() => { if (room.value === joined) reconnecting.value = true })
      joined.onReconnect(() => { if (room.value === joined) reconnecting.value = false })
      joined.onLeave(code => {
        if (room.value !== joined) return
        reset()
        if (onRoomClosed?.(code, code === CloseCode.CONSENTED)) return
        error.value = 'Połączenie z pokojem zostało zakończone.'
      })
    } catch (cause) {
      if (attempt === currentAttempt) {
        error.value = 'Nie udało się dołączyć do pokoju. Spróbuj ponownie.'
        if (typeof cause === 'object' && cause && 'code' in cause && typeof cause.code === 'number') return cause.code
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
    room.value = undefined
    state.value = undefined
    joining.value = false
    reconnecting.value = false
  }

  async function leave() {
    const current = room.value
    reset()
    error.value = ''
    if (current) await current.leave().catch(() => {})
  }

  watch([() => authUser.value?.id, () => partnership.value?.id], leave, { flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    void leave()
  })

  const self = computed(() => {
    const sessionId = room.value?.sessionId
    return sessionId ? state.value?.players[sessionId] as State['players'][string] | undefined : undefined
  })
  const connectedPlayers = computed(() => Object.values(state.value?.players ?? {}).filter(player => player.connected).length)
  return { endpoint, partnership, room, state, joining, reconnecting, error, self, connectedPlayers, join, send, leave }
}
