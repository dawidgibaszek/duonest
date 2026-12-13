import type { RefresherCustomEvent } from '@ionic/vue'

export function ionRefresh(refresh: () => Promise<unknown>) {
  return async (event: RefresherCustomEvent) => {
    try {
      await refresh()
    } finally {
      event.detail.complete()
    }
  }
}
