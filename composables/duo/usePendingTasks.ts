import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { nextTaskOccurrence, isTaskPending } from '~/functions/src/taskSchedule'
import { tasksList } from './state'

export function usePendingTasks() {
  const now = ref(Date.now())
  const updateClock = () => { now.value = Date.now() }
  const next = computed(() => {
    let nearest = Infinity
    for (const task of tasksList.value) {
      const occurrence = nextTaskOccurrence(task)
      if (occurrence !== undefined && occurrence > now.value) nearest = Math.min(nearest, occurrence)
    }
    return nearest
  })

  onMounted(() => {
    updateClock()
    watch([next, now], ([occurrence], _, onCleanup) => {
      if (!Number.isFinite(occurrence)) return
      const timer = setTimeout(updateClock, Math.min(2_147_483_647, Math.max(0, occurrence - Date.now())))
      onCleanup(() => clearTimeout(timer))
    }, { immediate: true })
    document.addEventListener('visibilitychange', updateClock)
  })
  onUnmounted(() => document.removeEventListener('visibilitychange', updateClock))

  return computed(() => tasksList.value.filter(task => isTaskPending(task, now.value)))
}
