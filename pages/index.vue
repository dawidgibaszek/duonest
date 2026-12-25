<template>
  <ion-page class="splash-screen-page">
    <DuoDownload v-if="showDownload" />
    <DuoBoot v-else :class="{ 'dn-boot-recovering': showRetry }">
      <div v-if="showRetry" class="dn-boot-retry">
        <p role="status">{{ navigationFailed ? 'Nie udało się otworzyć aplikacji.' : 'Nie udało się przywrócić sesji.' }}</p>
        <div class="dn-boot-retry-actions">
          <button type="button" @click="retry">
            {{ navigationFailed ? 'Wczytaj ponownie' : 'Spróbuj ponownie' }}
          </button>
          <button v-if="authRestoreFailed" class="dn-local-button-colors" type="button" @click="signOutUser">
            Wyloguj się
          </button>
        </div>
      </div>
    </DuoBoot>
  </ion-page>
</template>

<script setup lang="ts">
import DuoBoot from '~/components/DuoBoot.vue'
import { Capacitor } from '@capacitor/core'
import { computed, onMounted, ref, watch, watchEffect } from 'vue'
import { needsPairingOnboarding, useDuoPersonalization } from '~/composables/useDuoPersonalization'
import { resolvePetSpecies } from '~/functions/src/petSpecies'
import { isMinigameInviteUrl } from '~/functions/src/minigameInvite'
import { usePetRive } from '~/utils/petRive'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'
import { withDeadline } from '~/utils/asyncDeadline'

const showDownload = !import.meta.dev && !Capacitor.isNativePlatform()
const petRive = showDownload ? undefined : usePetRive()
const { isAuthenticated, needsEmailVerification, isPaired, partnership, isAuthLoading, authRestoreFailed, isLoggingOut,
  initializeClientState, retrySessionRestore, signOutUser } = useDuoState()
const { isFeatureEnabled } = useDuoPersonalization()
const router = useRouter()
const started = ref(false)
const navigationFailed = ref(false)
const showRetry = computed(() => !isLoggingOut.value && (authRestoreFailed.value || navigationFailed.value))
const active = computed(() => started.value && router.currentRoute.value.path === '/')

onMounted(() => {
  if (showDownload) return
  started.value = true
  initializeClientState()
})

function retry() {
  if (navigationFailed.value) window.location.reload()
  else void retrySessionRestore()
}

watchEffect(() => {
  if (!import.meta.client || showDownload || !isAuthenticated.value || needsEmailVerification.value ||
      !isPaired.value || isLoggingOut.value || needsPairingOnboarding.value || !isFeatureEnabled('pet')) return
  const species = resolvePetSpecies(partnership.value?.pet_care?.species)
  void petRive?.preloadPetRig(species)
})

watch([active, isAuthLoading, isLoggingOut], ([visible, loading, loggingOut], _, onCleanup) => {
  navigationFailed.value = false
  if (!visible || loading || loggingOut) return
  let current = true
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    current = false
    clearTimeout(retryTimer)
  })
  const next = !isAuthenticated.value ? '/welcome'
    : needsEmailVerification.value ? '/verify-email'
      : !isPaired.value ? '/pairing'
        : needsPairingOnboarding.value ? '/onboarding' : '/tabs/nest'
  const { gameInvite, mobilePreview } = router.currentRoute.value.query
  let destination = next
  if (next === '/tabs/nest') {
    if (isMobileUiPreview && mobilePreview === 'onboarding') destination = '/onboarding'
    else if (typeof gameInvite === 'string' && isMinigameInviteUrl(gameInvite)) destination = gameInvite
  }
  // Only time navigation once the session has settled. A slow restore is still recoverable.
  async function openDestination(attempt: number) {
    if (!current || !active.value) return
    try {
      await withDeadline(20000, () => router.replace(destination))
    } catch {
      // A failed route import leaves the splash screen mounted.
    }
    if (!current || !active.value) return
    if (attempt < 2) retryTimer = setTimeout(() => void openDestination(attempt + 1), 1000 * (attempt + 1))
    else navigationFailed.value = true
  }
  void openDestination(0)
}, { flush: 'post' })
</script>
