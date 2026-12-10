<template>
  <ion-page class="splash-screen-page">
    <DuoDownload v-if="showDownload" />
    <ion-content v-else :fullscreen="true" :scroll-y="false" class="splash-screen-content">
      <!-- Same layout as /spa-loading-template.html, so the boot hand-off is invisible -->
      <div class="dn-boot" role="status" aria-label="Ładowanie DuoNest">
        <div class="dn-boot-brand">
          <img src="/logo.svg" alt="DuoNest" class="dn-boot-logo" width="96" height="96" />
          <span class="dn-boot-name">DuoNest</span>
        </div>
        <div v-if="authRestoreFailed" class="dn-boot-retry">
          <p>Nie udało się wczytać danych. Ponawiamy połączenie.</p>
          <div class="dn-boot-retry-actions">
            <button type="button" class="dn-button-secondary" :disabled="isLoggingOut" @click="retrySessionRestore">Spróbuj ponownie</button>
            <button type="button" class="dn-button-secondary" :disabled="isLoggingOut" @click="signOutUser">
              {{ isLoggingOut ? 'Wylogowywanie…' : 'Zaloguj się ponownie' }}
            </button>
          </div>
        </div>
        <div v-else class="dn-boot-spinner" aria-hidden="true">
          <span v-for="i in 8" :key="i" :style="{ '--i': i - 1 }"></span>
        </div>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import { onMounted, onScopeDispose, ref, watch, watchEffect } from 'vue'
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
const canNavigate = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

onMounted(() => {
  if (showDownload) return
  initializeClientState()
  timer = setTimeout(() => { canNavigate.value = true }, 600)
})
onScopeDispose(() => clearTimeout(timer))

watchEffect(() => {
  if (!import.meta.client || showDownload || !isAuthenticated.value || needsEmailVerification.value ||
      !isPaired.value || isLoggingOut.value || needsPairingOnboarding.value || !isFeatureEnabled('pet')) return
  const species = resolvePetSpecies(partnership.value?.pet_care?.species)
  void petRive?.preloadPetRigs(species)
})

watch([canNavigate, isAuthLoading], ([visible, loading]) => {
  if (!visible || loading || router.currentRoute.value.path !== '/') return
  const next = !isAuthenticated.value ? '/welcome'
    : needsEmailVerification.value ? '/verify-email'
      : !isPaired.value ? '/pairing'
        : needsPairingOnboarding.value ? '/onboarding' : '/tabs/nest'
  if (next === '/tabs/nest' && isMobileUiPreview && router.currentRoute.value.query.mobilePreview === 'onboarding') {
    void navigateTo('/onboarding', { replace: true })
    return
  }
  const invite = router.currentRoute.value.query.gameInvite
  const destination = next === '/tabs/nest' && typeof invite === 'string' && isMinigameInviteUrl(invite) ? invite : next
  void navigateTo(destination, { replace: true })
})
</script>

<style scoped>
.splash-screen-content {
  --background: var(--dn-auth-cream);
}

.dn-boot {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--dn-auth-cream);
}

.dn-boot-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

.dn-boot-logo {
  width: 96px;
  height: 96px;
  object-fit: contain;
}

.dn-boot-name {
  font-family: var(--ion-font-family);
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
  color: var(--dn-auth-ink);
}

.dn-boot-retry {
  position: absolute;
  bottom: calc(env(safe-area-inset-bottom) + 32px);
  padding: 0 24px;
  text-align: center;
}

.dn-boot-retry-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.dn-boot-spinner {
  position: absolute;
  left: 50%;
  bottom: calc(env(safe-area-inset-bottom) + 72px);
  width: 28px;
  height: 28px;
  margin-left: -14px;
}

.dn-boot-spinner span {
  position: absolute;
  left: 12.5px;
  top: 0;
  width: 3px;
  height: 8px;
  border-radius: 2px;
  background: var(--dn-auth-ink);
  opacity: 0.15;
  transform-origin: 1.5px 14px;
  transform: rotate(calc(var(--i) * 45deg));
  animation: dn-boot-fade 0.8s linear infinite;
  animation-delay: calc(var(--i) * 0.1s - 0.8s);
}

@keyframes dn-boot-fade {
  0% { opacity: 1; }
  100% { opacity: 0.15; }
}

@media (prefers-reduced-motion: reduce) {
  .dn-boot-spinner span {
    animation-duration: 1.6s;
  }
}
</style>
