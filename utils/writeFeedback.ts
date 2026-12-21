import { ref } from 'vue'

// Fast saves finish without flashing an indicator. Firestore promises may
// outlive the session, so only count operations in the current generation.
export const savingChanges = ref(false)
let outstanding = 0
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function resetWriteFeedback() {
  generation++
  outstanding = 0
  clearTimeout(timer)
  savingChanges.value = false
}

export async function trackWrite<T>(request: Promise<T>): Promise<T> {
  const session = generation
  if (++outstanding === 1) timer = setTimeout(() => { savingChanges.value = true }, 400)
  try {
    return await request
  } finally {
    if (session === generation && --outstanding === 0) resetWriteFeedback()
  }
}
