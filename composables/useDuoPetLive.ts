import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { onValue, ref as databaseRef, runTransaction, serverTimestamp, set, type DatabaseReference } from 'firebase/database'
import { computed, onMounted, onScopeDispose, ref, shallowReactive, shallowRef, watch, type Ref } from 'vue'
import { authUser, currentUser, isLoggingOut, partnership } from '~/composables/duo/state'
import { newDocumentId } from '~/composables/duo/utils'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import type { PetFoodAnimation, PetGesture, PetItemFrame, PetLiveItem, PetLivePhase, PetLiveRoom, PetLiveSlot, PetPoint } from '~/utils/petLive'

const frameInterval = 85
const gestureLifetime = 1500
const slots = ['food', 'bath', 'ball'] as const
type FrameUpdate = PetPoint & { phase: PetLivePhase; rotation?: number }
type Lease = {
  target: DatabaseReference
  owner: string
  id: string
  item?: string
  frame: FrameUpdate
  acquired: boolean
  sending: boolean
  sentAt: number
  timer?: ReturnType<typeof setTimeout>
}
type GestureFrame = PetGesture & { ts: number }
type PetRoomState = { items?: Partial<Record<PetLiveSlot, PetItemFrame>>; gestures?: Record<string, GestureFrame> }

const unit = (value: number) => Math.min(1, Math.max(0, value))
const pointFrame = (point: PetPoint) => ({ x: unit(point.x), y: unit(point.y) })

export function useDuoPetLive(room: Readonly<Ref<PetLiveRoom>>, enabled: Readonly<Ref<boolean>>) {
  const foreground = ref(false)
  let removeAppListener: (() => void) | undefined
  let disposed = false
  const onVisibility = () => { foreground.value = !document.hidden }
  onMounted(() => {
    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    if (Capacitor.isNativePlatform()) {
      void App.addListener('appStateChange', ({ isActive }) => { foreground.value = isActive }).then(handle => {
        if (disposed) void handle.remove()
        else removeAppListener = () => { void handle.remove() }
      }).catch(() => {})
    }
  })
  onScopeDispose(() => {
    disposed = true
    if (import.meta.client) document.removeEventListener('visibilitychange', onVisibility)
    removeAppListener?.()
  })

  const owner = computed(() => currentUser.value.id)
  const path = computed(() => {
    const pid = partnership.value?.id
    const uid = authUser.value?.id
    return enabled.value && foreground.value && !isLoggingOut.value && uid && owner.value &&
      currentUser.value.auth_user_id === uid && pid && currentUser.value.partnership_id === pid &&
      partnership.value && [partnership.value.partner1_id, partnership.value.partner2_id].includes(owner.value)
      ? `live/pet/${pid}/${room.value}` : null
  })
  const snapshot = shallowRef<PetRoomState>()
  const leases = shallowReactive<Partial<Record<PetLiveSlot, Lease>>>({})
  const connected = ref(false)
  const loaded = ref(false)
  const available = computed(() => !!path.value && connected.value && loaded.value)
  const clock = ref(0)
  let offset = 0
  const serverNow = () => Date.now() + offset

  function itemFrame(slot: PetLiveSlot) {
    if (!available.value) return null
    const frame = snapshot.value?.items?.[slot]
    if (!frame || frame.phase === 'idle') return null
    const ttl = frame.phase === 'ready' ? 60_000 : frame.phase === 'serving' ? 30_000 : frame.phase === 'served' ? gestureLifetime : 8000
    return frame.ts + ttl > clock.value ? frame : null
  }

  function data(lease: Lease, phase = lease.frame.phase, action?: PetFoodAnimation) {
    return {
      ...lease.frame, phase, owner: lease.owner, lease: lease.id, ts: serverTimestamp(),
      ...(lease.item ? { item: lease.item } : {}), ...(action ? { action } : {})
    }
  }

  function commit(lease: Lease, phase = lease.frame.phase, action?: PetFoodAnimation, fromServing = false) {
    const update = data(lease, phase, action)
    return runTransaction(lease.target, current => {
      if (current?.lease !== lease.id || current.owner !== lease.owner ||
          (current.phase === 'serving') !== fromServing) return
      return update
    }, { applyLocally: false }).then(result => result.committed).catch(() => false)
  }

  function release(slot: PetLiveSlot) {
    const lease = leases[slot]
    if (!lease || lease.frame.phase === 'serving') return
    delete leases[slot]
    clearTimeout(lease.timer)
    if (lease.acquired && connected.value) void commit(lease, 'idle')
  }

  function flush(slot: PetLiveSlot, lease: Lease) {
    clearTimeout(lease.timer)
    lease.timer = undefined
    if (!available.value || leases[slot] !== lease || !lease.acquired || lease.sending ||
        (lease.frame.phase !== 'held' && lease.frame.phase !== 'flight')) return
    lease.sending = true
    lease.sentAt = performance.now()
    const sent = lease.frame
    void commit(lease).then(saved => {
      lease.sending = false
      if (leases[slot] !== lease) return
      if (!saved && lease.frame.phase !== 'serving') delete leases[slot]
      else if (lease.frame !== sent) schedule(slot, lease)
    })
  }

  function schedule(slot: PetLiveSlot, lease: Lease) {
    if (lease.timer !== undefined || lease.sending) return
    const wait = frameInterval - (performance.now() - lease.sentAt)
    if (wait <= 0) flush(slot, lease)
    else lease.timer = setTimeout(() => flush(slot, lease), wait)
  }

  async function acquire(slot: PetLiveSlot, item: string | undefined, point: PetPoint, phase: 'ready' | 'held') {
    const scope = path.value
    if (!available.value || !scope) return phase === 'held' && !itemFrame(slot)
    const db = getFirebaseBridge().rtdb
    const previous = leases[slot]
    if (previous?.frame.phase === 'serving') return false
    clearTimeout(previous?.timer)
    const lease: Lease = {
      target: databaseRef(db, `${scope}/items/${slot}`), owner: owner.value, id: newDocumentId(''),
      item, frame: { ...pointFrame(point), phase }, acquired: false, sending: false, sentAt: -Infinity
    }
    leases[slot] = lease
    const saved = await runTransaction(lease.target, current => {
      const age = serverNow() - (current?.ts ?? 0)
      if (current?.phase === 'serving' && age < 30_000) return
      if (slot === 'food') {
        const fresh = current && age < (current.phase === 'ready' ? 60_000 : 8000)
        const foodAvailable = fresh && (current.phase === 'held' || current.phase === 'ready')
        if (phase === 'held' ? !foodAvailable || item !== current.item : foodAvailable) return
      }
      const frame = data(lease, phase)
      if (phase === 'held' && current && age < 8000 && (current.phase === 'held' || current.phase === 'flight')) {
        return { ...frame, x: current.x, y: current.y }
      }
      return frame
    }, { applyLocally: false }).then(result => result.committed).catch(() => false)
    if (leases[slot] !== lease || path.value !== scope) {
      if (saved && connected.value) void commit(lease, 'idle')
      return false
    }
    if (!saved) {
      delete leases[slot]
      return false
    }
    lease.acquired = true
    schedule(slot, lease)
    return true
  }

  function controls(slot: PetLiveSlot): PetLiveItem {
    return {
      get remote() {
        const frame = itemFrame(slot)
        return frame && frame.lease !== leases[slot]?.id ? frame : null
      },
      claim: (item, point) => acquire(slot, item, point, 'held'),
      move(phase, point, rotation) {
        const lease = leases[slot]
        if (!lease || (lease.frame.phase !== 'held' && lease.frame.phase !== 'flight')) return
        lease.frame = { phase, ...pointFrame(point), ...(rotation === undefined ? {} : { rotation: Math.max(-100000, Math.min(100000, rotation)) }) }
        schedule(slot, lease)
      },
      release: () => release(slot)
    }
  }

  async function serve(item: string, action: PetFoodAnimation, consume: () => Promise<boolean>) {
    const lease = leases.food
    if (!lease) return !available.value && !itemFrame('food') ? consume() : false
    if (!available.value || !lease.acquired || lease.item !== item || lease.frame.phase !== 'held') return false
    clearTimeout(lease.timer)
    lease.frame = { ...lease.frame, phase: 'serving' }
    if (!await commit(lease, 'serving')) {
      if (leases.food === lease) delete leases.food
      return false
    }
    let served = false
    try {
      served = await consume()
      return served
    } finally {
      await commit(lease, served ? 'served' : 'idle', served ? action : undefined, true)
      if (leases.food === lease) delete leases.food
    }
  }

  watch([path, owner], ([scope], _, onCleanup) => {
    loaded.value = connected.value = false
    snapshot.value = undefined
    if (!scope) return
    const { rtdb } = getFirebaseBridge()
    if (!rtdb) return
    const stopClock = onValue(databaseRef(rtdb, '.info/serverTimeOffset'), value => {
      offset = Number(value.val()) || 0
      clock.value = serverNow()
    })
    const stopConnection = onValue(databaseRef(rtdb, '.info/connected'), value => {
      connected.value = value.val() === true
    })
    const stopRoom = onValue(databaseRef(rtdb, scope), value => {
      clock.value = serverNow()
      snapshot.value = value.val() ?? undefined
      loaded.value = true
      for (const slot of slots) {
        const lease = leases[slot]
        const frame = snapshot.value?.items?.[slot]
        if (lease?.acquired && frame && frame.lease !== lease.id) {
          clearTimeout(lease.timer)
          delete leases[slot]
        }
      }
    }, () => { loaded.value = false })
    const tick = setInterval(() => {
      clock.value = serverNow()
      for (const slot of slots) {
        const lease = leases[slot]
        if (lease?.frame.phase === 'held' && performance.now() - lease.sentAt > 2500) schedule(slot, lease)
      }
    }, 750)
    onCleanup(() => {
      for (const slot of slots) {
        release(slot)
        delete leases[slot]
      }
      clearInterval(tick)
      stopClock()
      stopConnection()
      stopRoom()
    })
  }, { immediate: true })

  let lastAimAt = -Infinity
  function gesture(event: PetGesture) {
    if (!available.value) return
    const time = performance.now()
    if (event.action === 'aim' && time - lastAimAt < frameInterval) return
    lastAimAt = time
    const { x, y, strength, action } = event
    const clampAim = (value: number) => Math.max(-2, Math.min(2, value))
    void set(databaseRef(getFirebaseBridge().rtdb, `${path.value}/gestures/${owner.value}`), {
      action, ts: serverTimestamp(), ...(x === undefined ? {} : { x: clampAim(x) }),
      ...(y === undefined ? {} : { y: clampAim(y) }), ...(strength === undefined ? {} : { strength: unit(strength) })
    }).catch(() => {})
  }

  const remoteGesture = computed<GestureFrame | null>(previous => {
    if (!available.value) return null
    const entry = Object.entries(snapshot.value?.gestures ?? {}).find(([profile]) => profile !== owner.value)
    const gesture = entry?.[1]
    if (!gesture || gesture.ts + gestureLifetime <= clock.value) return null
    // A room snapshot also changes on unrelated updates, such as a moving ball.
    if (previous && previous.ts === gesture.ts && previous.action === gesture.action &&
        previous.x === gesture.x && previous.y === gesture.y && previous.strength === gesture.strength) return previous
    return gesture
  })

  return {
    available, itemFrame, gesture, remoteGesture, serve,
    food: controls('food'), bath: controls('bath'), ball: controls('ball'),
    offerFood: (item: string) => acquire('food', item, { x: .46, y: .89 }, 'ready')
  }
}
