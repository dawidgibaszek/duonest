import { computed, inject, onMounted, onUnmounted, provide, ref, shallowRef, watch, type InjectionKey } from 'vue'
import { useRouter } from 'vue-router'
import { authUser, partnership, currentUser } from './duo/state'
import { loadFromStorage, saveToStorage } from './duo/utils'
import { getFirebaseBridge } from './useFirebaseBridge'

export type CalendarVisibility = 'private' | 'busy' | 'details'
export type CalendarSource = {
  id: string; name: string; visibility: CalendarVisibility
  lastSuccess: number; failed: boolean; count: number
}
type Lesson = {
  id: string; mine: boolean; start: string; end: string
  dates?: { from: string; until: string }
  title: string; location: string; sourceId: string | null
}
type Snapshot = { sources: CalendarSource[]; events: Lesson[] }
type Request = { action: 'open' | 'list' | 'connect' | 'change' | 'refresh' | 'disconnect'
  id?: string; url?: string; name?: string; visibility?: CalendarVisibility }

const CACHE = 'duonest_calendar_sources'
const key: InjectionKey<ReturnType<typeof provideCalendarSources>> = Symbol('calendarSources')

export function provideCalendarSources() {
  const sources = shallowRef<CalendarSource[]>([])
  const lessons = shallowRef<Lesson[]>([])
  const pending = ref(false)
  const error = ref('')
  const offline = ref(false)
  const ready = ref(false)
  const router = useRouter()
  const active = computed(() => router.currentRoute.value.path.replace(/\/$/, '') === '/tabs/calendar')
  const scope = computed(() => {
    const uid = authUser.value?.id
    const pid = partnership.value?.id
    return uid && pid && currentUser.value.partnership_id === pid ? uid + ':' + pid : ''
  })
  let request = 0
  let lastRead = 0

  function clear() {
    request++
    lastRead = 0
    sources.value = []
    lessons.value = []
    pending.value = false
    offline.value = false
    ready.value = false
    error.value = ''
  }

  async function send(body: Request) {
    const owner = scope.value
    if (!owner || pending.value) return false
    const serial = ++request
    pending.value = true
    error.value = ''
    try {
      const result = await getFirebaseBridge().callApi<Snapshot>('/api/calendar/sources',
        { ...body, partnershipId: partnership.value!.id }, 25_000)
      if (serial !== request || owner !== scope.value) return false
      if (!Array.isArray(result?.sources) || !Array.isArray(result.events)) throw new Error()
      sources.value = result.sources
      lessons.value = result.events
      lastRead = Date.now()
      offline.value = false
      // Only the owner's projection is cached. Never persist a link or partner schedule.
      saveToStorage(CACHE, result.sources.length ? {
        owner, sources: result.sources, events: result.events.filter(item => item.mine)
      } : null)
      return true
    } catch (reason) {
      if (serial !== request || owner !== scope.value) return false
      const { status, userMessage } = reason as { status?: number; userMessage?: string }
      const reading = body.action === 'open' || body.action === 'list'
      if (status === 401 || (reading && (status === 403 || status === 409))) {
        sources.value = []
        lessons.value = []
        saveToStorage(CACHE, null)
      }
      if (reading) {
        offline.value = true
        lessons.value = lessons.value.filter(item => item.mine)
      }
      error.value = userMessage || (status === 429 ? 'Spróbuj ponownie za minutę.' :
        'Nie udało się połączyć z planem zajęć. Sprawdź połączenie i spróbuj ponownie.')
      return false
    } finally {
      if (serial === request) {
        ready.value = true
        pending.value = false
      }
    }
  }

  function resume() {
    if (!document.hidden && active.value && (offline.value || Date.now() - lastRead > 15_000)) void send({ action: 'open' })
  }
  let timer: ReturnType<typeof setInterval>
  onMounted(() => {
    watch(scope, (owner, previous) => {
      clear()
      if (previous && previous !== owner) saveToStorage(CACHE, null)
      if (!owner) return
      const cache = loadFromStorage<(Snapshot & { owner: string }) | null>(CACHE, null)
      if (cache?.owner === owner && Array.isArray(cache.sources) && Array.isArray(cache.events)) {
        sources.value = cache.sources
        lessons.value = cache.events
      }
      resume()
    }, { immediate: true, flush: 'sync' })
    watch(active, visible => {
      if (visible) resume()
      else lastRead = 0
    })
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    timer = setInterval(() => {
      if (active.value && !document.hidden && Date.now() - lastRead >= 120_000) {
        // The server checks its per-source cooldown and lease before fetching.
        // Keep a visible tab fresh even when the scheduler is unavailable.
        void send({ action: sources.value.length ? 'open' : 'list' })
      }
    }, 60_000)
  })
  onUnmounted(() => {
    clear()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('online', resume)
  })

  const manager = {
    sources, lessons, error, pending, offline, ready,
    connect: (url: string, name: string, visibility: CalendarVisibility) => send({ action: 'connect', url, name, visibility }),
    change: (id: string, name: string, visibility: CalendarVisibility) => send({ action: 'change', id, name, visibility }),
    refresh: (id: string) => send({ action: 'refresh', id }),
    disconnect: (id: string) => send({ action: 'disconnect', id }),
    reload: () => send({ action: 'open' })
  }
  provide(key, manager)
  return manager
}

export function useCalendarSources() {
  const sources = inject(key)
  if (!sources) throw new Error('Brak kontekstu terminarza.')
  return sources
}
