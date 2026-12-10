import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { onBeforeUnmount, onMounted, readonly, ref, watch } from 'vue'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'

interface DuoDiagnosticsPlugin {
  getState(): Promise<{ enabled: boolean }>
  setEnabled(options: { enabled: boolean }): Promise<void>
  getReports(): Promise<{ reports: { id: string }[] }>
  acknowledge(options: { ids: string[] }): Promise<void>
  addListener(event: 'reportsAvailable', handler: () => void): Promise<PluginListenerHandle>
  markReady?(): Promise<void>
}

const metricKit = registerPlugin<DuoDiagnosticsPlugin>('DuoMetricKit')
const androidDiagnostics = registerPlugin<DuoDiagnosticsPlugin>('DuoAndroidDiagnostics')
const enabled = ref(false)
const changingConsent = ref(false)
let consentRevision = 0

export function useDuoDiagnostics() {
  const isAndroid = Capacitor.getPlatform() === 'android'
  const platform = isAndroid ? 'android' : 'ios'
  const plugin = isAndroid ? androidDiagnostics : metricKit
  const available = Capacitor.isNativePlatform() &&
    Capacitor.isPluginAvailable(isAndroid ? 'DuoAndroidDiagnostics' : 'DuoMetricKit')

  async function setEnabled(value: boolean) {
    if (!available || changingConsent.value) return
    changingConsent.value = true
    consentRevision++
    try {
      await plugin.setEnabled({ enabled: value })
      enabled.value = value
    } finally {
      changingConsent.value = false
    }
  }

  return { available, platform, enabled: readonly(enabled), setEnabled, plugin }
}

export function useDuoDiagnosticsUpload(canUpload: () => boolean) {
  const { available, platform, plugin } = useDuoDiagnostics()
  if (!available) return

  let uploading = false
  let uploadRequested = false
  let disposed = false
  let listener: PluginListenerHandle | undefined

  async function upload() {
    const revision = consentRevision
    const canSend = () => !disposed && enabled.value && !changingConsent.value && revision === consentRevision && canUpload()
    if (!canSend()) return
    if (uploading) {
      uploadRequested = true
      return
    }
    uploading = true
    try {
      // Each batch holds at most eight reports, with up to 24 kept on the device.
      for (let batch = 0; batch < 3 && canSend(); batch++) {
        const { reports } = await plugin.getReports()
        if (!reports.length || !canSend()) break
        await getFirebaseBridge().callApi('/api/diagnostics/' + platform, { reports })
        await plugin.acknowledge({ ids: reports.map(report => report.id) })
      }
    } catch {
      // Leave the queue intact and retry after the next foreground or network change.
    } finally {
      uploading = false
      if (uploadRequested) {
        uploadRequested = false
        void upload()
      }
    }
  }

  watch([enabled, changingConsent, canUpload], () => { void upload() })

  onMounted(async () => {
    const revision = consentRevision
    try {
      if (platform === 'android') await plugin.markReady?.()
      const state = await plugin.getState()
      if (!disposed && revision === consentRevision) enabled.value = state.enabled
      if (platform === 'ios') {
        const handle = await plugin.addListener('reportsAvailable', () => { void upload() })
        if (disposed) void handle.remove()
        else listener = handle
      }
      void upload()
    } catch {
      // Diagnostics never block the app if the native bridge is unavailable.
    }
  })

  onBeforeUnmount(() => {
    disposed = true
    void listener?.remove()
  })
}
