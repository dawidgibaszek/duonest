<template>
  <ion-app :class="{ 'dn-app-offline': blockOffline }" :inert="blockOffline || undefined">
    <DuoRequiredUpdate
      v-if="checking || requiredUpdate"
      :checking="checking && !requiredUpdate"
      :url="requiredUpdate?.url"
    />
    <template v-else>
      <ion-router-outlet />
      <DuoConfirmModal />
      <template v-if="!onboardingActive">
        <DuoToast />
        <div v-if="savingChanges && !offline && !isLoggingOut" class="dn-saving" role="status" aria-label="Zapisywanie zmian" />
        <DuoGestureOverlay />
        <DuoPetWidgetRenderer v-if="native && foreground && !offline" />
      </template>
    </template>
  </ion-app>
  <DuoOfflineScreen v-if="blockOffline" :checking="checkingConnection" :can-open-shopping="shoppingAvailable"
    :restoring="isAuthLoading && router.currentRoute.value.path === '/'"
    @retry="checkConnection" @shopping="router.push('/tabs/shopping')" />
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useBackButton } from '@ionic/vue'
import { App } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { useAppUpdate } from '~/composables/useAppUpdate'
import { useAppConnection } from '~/composables/useAppConnection'
import { useDuoDiagnosticsUpload } from '~/composables/useDuoDiagnostics'
import { useConfirm } from '~/composables/useConfirm'
import { useDuoState } from '~/composables/useDuoState'
import { resetWriteFeedback, savingChanges } from '~/utils/writeFeedback'
import { watchDuoAvatars } from '~/composables/useDuoAvatars'
import { needsPairingOnboarding, useDuoPersonalization } from '~/composables/useDuoPersonalization'
import { stopPartnershipRealtime } from '~/composables/duo/useRealtimeSync'
import { usePushNotifications } from '~/composables/usePushNotifications'
import DuoToast from '~/components/DuoToast.vue'
import DuoGestureOverlay from '~/components/DuoGestureOverlay.vue'
import DuoConfirmModal from '~/components/DuoConfirmModal.vue'
import DuoRequiredUpdate from '~/components/DuoRequiredUpdate.vue'
import DuoOfflineScreen from '~/components/DuoOfflineScreen.vue'

const {
  authUser, currentUser, partnership, isAuthLoading, isLoggingOut, initFirebaseSync, subscribeToPartnershipRealtime,
  setNativeRealtimeActive, authRestoreFailed, retrySessionRestore, setShoppingConnection
} = useDuoState()
watchDuoAvatars()
watch([() => authUser.value?.id, () => currentUser.value.partnership_id, isLoggingOut], resetWriteFeedback, { flush: 'sync' })
const appRuntime = import.meta.dev || Capacitor.isNativePlatform()
const native = Capacitor.isNativePlatform()
const { confirmState, handleCancel } = useConfirm()
const { initPushNotifications, clearAppBadge } = usePushNotifications()
const { checking, requiredUpdate, checkForUpdate } = useAppUpdate()
const { offline, checkingConnection, checkConnection, setConnectionForeground } = useAppConnection()
const router = useRouter()
const { isFeatureEnabled } = useDuoPersonalization()
const shoppingAvailable = computed(() => appRuntime && !checking.value && !requiredUpdate.value &&
  !isAuthLoading.value && !isLoggingOut.value && Boolean(authUser.value?.id && partnership.value?.id &&
    currentUser.value.auth_user_id === authUser.value.id && currentUser.value.partnership_id === partnership.value.id) &&
  !needsPairingOnboarding.value && isFeatureEnabled('shopping'))
const blockOffline = computed(() => offline.value && !(shoppingAvailable.value && router.currentRoute.value.path === '/tabs/shopping'))
const onboardingActive = computed(() => needsPairingOnboarding.value || router.currentRoute.value.path === '/onboarding')
const foreground = ref(true)
watch([offline, shoppingAvailable, foreground, () => authUser.value?.id, () => partnership.value?.id],
  ([disconnected, ready, active]) => setShoppingConnection(disconnected, ready && active), { immediate: true })
useDuoDiagnosticsUpload(() => foreground.value && !offline.value && !checking.value &&
  !requiredUpdate.value && !onboardingActive.value && !isAuthLoading.value && !isLoggingOut.value && Boolean(authUser.value?.id))
let appStateListener: PluginListenerHandle | undefined
let disposed = false

if (Capacitor.getPlatform() === 'android') {
  // Dismiss custom Teleported overlays before Ionic modals (100) and router (0)
  useBackButton(105, (processNextHandler) => {
    if (confirmState.value.isOpen) {
      handleCancel()
      return
    }
    if (onboardingActive.value) return processNextHandler()
    if (typeof document !== 'undefined' && document.querySelector('.duo-sheet-overlay')) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      return
    }
    processNextHandler()
  })

  // Fallback after Ionic router history: go to main Nest tab or minimize app
  useBackButton(-1, () => {
    const path = router.currentRoute.value.path
    if (path.startsWith('/tabs/') && path !== '/tabs/nest') {
      void router.replace('/tabs/nest')
      return
    }
    void App.minimizeApp()
  })
}

watch(
  [isAuthLoading, () => authUser.value?.id, () => currentUser.value.id, () => currentUser.value.partnership_id, needsPairingOnboarding],
  ([loading, uid, profileId, partnershipId, onboarding]) => {
    if (!appRuntime || loading || !uid || !profileId) return
    if (onboarding) {
      stopPartnershipRealtime()
      if (confirmState.value.isOpen) handleCancel()
      return
    }
    if (partnershipId) subscribeToPartnershipRealtime(partnershipId)
  },
  { immediate: true }
)

const isIosNative = Capacitor.getPlatform() === 'ios'

watch(authRestoreFailed, failed => {
  if (!appRuntime || !failed) return
  const path = router.currentRoute.value.path
  if (!['/', '/verified', '/reset-password', '/auth/action', '/admin'].includes(path)) void router.replace('/')
})

watch([offline, foreground], ([disconnected, active], [wasDisconnected]) => {
  if (!appRuntime) return
  setNativeRealtimeActive(isIosNative ? (active && !disconnected) : !disconnected, active)
  if (wasDisconnected && !disconnected) {
    checkForUpdate()
    if (isAuthLoading.value && !authRestoreFailed.value) void retrySessionRestore()
    void initFirebaseSync()
  }
})

onMounted(() => {
  if (!appRuntime) return
  checkForUpdate()
  if (offline.value) setNativeRealtimeActive(false, foreground.value)
  if (Capacitor.isNativePlatform()) {
    void App.addListener('appStateChange', ({ isActive }) => {
      foreground.value = isActive
      setConnectionForeground(isActive)
      if (isActive && !offline.value) checkForUpdate()
    }).then(listener => {
      if (disposed) void listener.remove()
      else appStateListener = listener
    }).catch(error => { if (import.meta.dev) console.warn('Nie udało się obserwować stanu aplikacji', error) })
  }
  initPushNotifications()
  clearAppBadge()
})

onBeforeUnmount(() => {
  disposed = true
  void appStateListener?.remove()
})
</script>

<style>
.dn-saving {
  position: fixed;
  z-index: 1999999;
  inset: var(--ion-safe-area-top, env(safe-area-inset-top, 0px)) 0 auto;
  height: 3px;
  pointer-events: none;
  overflow: hidden;
  background: var(--dn-bg);
}
.dn-saving::after {
  content: '';
  display: block;
  height: 100%;
  width: 40%;
  border-radius: 2px;
  background: var(--dn-ink);
  animation: dn-saving-slide 1.25s ease-in-out infinite alternate;
}
@keyframes dn-saving-slide {
  to { transform: translateX(150%); }
}
@media (prefers-reduced-motion: reduce) {
  .dn-saving::after { animation: none; margin: auto; }
}

.dn-app-offline {
  visibility: hidden;
}

/* Safe area padding for notch and modern phones */
ion-header ion-toolbar:first-child {
  padding-top: max(env(safe-area-inset-top), 4px);
}
</style>
