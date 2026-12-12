<template>
  <ion-page class="splash-screen-page">
    <DuoDownload v-if="showDownload" />
    <DuoBoot v-else :class="{ 'dn-boot-recovering': showRetry }">
      <div v-if="showRetry" class="dn-boot-retry">
        <p role="status">{{ message }}</p>
        <div class="dn-boot-retry-actions dn-local-button-colors">
          <button type="button" :disabled="isLoggingOut || (retrying && !slow)" @click="retry">
            {{ slow ? 'Wczytaj ponownie' : retrying ? 'Ponawiamy…' : 'Spróbuj ponownie' }}
          </button>
          <button v-if="authRestoreFailed" type="button" :disabled="isLoggingOut" @click="signOutUser">
            {{ isLoggingOut ? 'Wylogowywanie…' : 'Zaloguj się ponownie' }}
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

const showDownload = !import.meta.dev && !Capacitor.isNativePlatform()
const petRive = showDownload ? undefined : usePetRive()
const { isAuthenticated, needsEmailVerification, isPaired, partnership, isAuthLoading, authRestoreFailed, isLoggingOut,
  initializeClientState, retrySessionRestore, signOutUser } = useDuoState()
const { isFeatureEnabled } = useDuoPersonalization()
const router = useRouter()
const started = ref(false)
const attempt = ref(0)
const navigationFailed = ref(false)
const slow = ref(false)
const retrying = ref(false)
const showRetry = computed(() => authRestoreFailed.value || navigationFailed.value || slow.value)
const active = computed(() => started.value && router.currentRoute.value.path === '/')
const message = computed(() => {
  if (navigationFailed.value) return 'Nie udało się otworzyć aplikacji.'
  if (authRestoreFailed.value) return 'Nie udało się wczytać danych. Ponawiamy połączenie.'
  return 'Wczytywanie trwa dłużej niż zwykle.'
})

onMounted(() => {
  if (showDownload) return
  started.value = true
  initializeClientState()
})

watch(active, (visible, _, onCleanup) => {
  slow.value = false
  if (!visible) return
  const timer = setTimeout(() => { slow.value = true }, 18000)
  onCleanup(() => clearTimeout(timer))
})

async function retry() {
  if (slow.value) {
    window.location.reload()
    return
  }
  if (!isAuthLoading.value) {
    attempt.value++
    return
  }
  retrying.value = true
  try {
    await retrySessionRestore()
  } finally {
    retrying.value = false
  }
}

watchEffect(() => {
  if (!import.meta.client || showDownload || !isAuthenticated.value || needsEmailVerification.value ||
      !isPaired.value || isLoggingOut.value || needsPairingOnboarding.value || !isFeatureEnabled('pet')) return
  const species = resolvePetSpecies(partnership.value?.pet_care?.species)
  void petRive?.preloadPetRig(species)
})

watch([active, isAuthLoading, isLoggingOut, attempt], async ([visible, loading, loggingOut], _, onCleanup) => {
  navigationFailed.value = false
  if (!visible || loading || loggingOut) return
  let current = true
  onCleanup(() => { current = false })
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
  try {
    await router.replace(destination)
  } catch {
    // A failed route import leaves the splash screen mounted.
  }
  if (current && active.value) navigationFailed.value = true
}, { flush: 'post' })
</script>
