<template>
  <ion-page>
    <ion-content :fullscreen="true" class="dn-auth-content">
      <div class="dn-auth-page dn-auth-page--entry terms-page">
        <main class="dn-auth-body terms-body">
          <DuoAuthBrand />
          <form class="dn-auth-card dn-auth-form community-terms" aria-labelledby="terms-title" @submit.prevent="accept">
            <header class="terms-heading">
              <span class="terms-icon"><ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" /></span>
              <h1 id="terms-title">Zasady DuoNest</h1>
              <p>Zapoznaj się z regulaminem, zanim zaczniesz korzystać ze wspólnego Gniazdka.</p>
            </header>
            <div class="terms-documents">
              <p>Dbaj o prywatność drugiej osoby i udostępniaj treści, do których masz prawa. W razie naruszenia możesz zgłosić treść lub osobę i zablokować kolejny kontakt.</p>
              <DuoLegalLinks class="terms-links" />
            </div>
            <label class="terms-consent">
              <input v-model="checked" type="checkbox" required :disabled="busy || !version">
              <span>Akceptuję regulamin DuoNest.</span>
            </label>
            <p v-if="error" class="dn-auth-alert dn-auth-alert--error" role="alert">{{ error }}</p>
            <button v-if="!version && error" type="button" class="dn-auth-btn dn-auth-btn--outline" :disabled="busy" @click="load">
              Spróbuj ponownie
            </button>
            <button v-else type="submit" class="dn-auth-btn" :disabled="busy || !version || !checked">
              <span>{{ busy ? (version ? 'Zapisywanie…' : 'Sprawdzanie regulaminu…') : 'Przejdź do Gniazdka' }}</span>
              <ion-spinner v-if="busy" name="crescent" aria-hidden="true" />
              <ion-icon v-else :icon="arrowForwardOutline" aria-hidden="true" />
            </button>
          </form>
          <footer class="terms-footer">
            <button type="button" class="dn-auth-link dn-auth-link--muted" :disabled="busy" @click="signOutUser()">Wyloguj się</button>
            <DuoAccountDeletion v-if="authUser" />
          </footer>
        </main>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { arrowForwardOutline, shieldCheckmarkOutline } from 'ionicons/icons'
import { acceptCommunityTerms, readCommunityTerms } from '~/composables/useCommunityTerms'
import { isMinigameInviteUrl } from '~/functions/src/minigameInvite'

const route = useRoute()
const { authUser, signOutUser } = useDuoState()
const checked = ref(false)
const busy = ref(false)
const version = ref(0)
const error = ref('')

function continueToApp() {
  const invite = route.query.gameInvite
  return navigateTo(typeof invite === 'string' && isMinigameInviteUrl(invite) ? invite : '/tabs/nest', { replace: true })
}

async function load() {
  if (!authUser.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const status = await readCommunityTerms(authUser.value.id)
    if (status.accepted) return await continueToApp()
    version.value = status.version
  } catch {
    error.value = 'Nie udało się sprawdzić aktualnej wersji regulaminu.'
  } finally {
    busy.value = false
  }
}

async function accept() {
  if (!authUser.value || !checked.value || !version.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await acceptCommunityTerms(authUser.value.id, version.value)
    await continueToApp()
  } catch {
    error.value = 'Nie udało się zapisać akceptacji. Spróbuj ponownie.'
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.terms-page {
  background: color-mix(in srgb, var(--dn-cream) 26%, var(--dn-bg));
}

.terms-page .terms-body {
  gap: 16px;
}

.terms-page .community-terms {
  gap: 12px;
  padding: clamp(18px, 5vw, 28px);
}

.terms-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 12px;
  border-radius: 14px;
  background: var(--dn-cream);
  color: var(--dn-ink);
  font-size: 24px;
}

.terms-heading h1 {
  margin: 0;
  color: var(--dn-ink);
  font: 800 clamp(30px, 7vw, 40px)/1.12 var(--ion-font-family);
  letter-spacing: -.035em;
}

.terms-heading p {
  margin: 8px 0 0;
  color: var(--dn-ink-soft);
  font-size: .9375rem;
  line-height: 1.5;
}

.terms-documents {
  padding-top: 12px;
  border-top: 1px solid var(--dn-line);
}

.terms-documents p {
  margin: 0;
  font-size: .9375rem;
  line-height: 1.5;
}

.terms-documents .terms-links { justify-content: flex-start; column-gap: 12px; }

.terms-consent {
  display: flex;
  min-height: 52px;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-canvas);
  font-size: .9375rem;
  font-weight: 650;
}

.terms-consent:has(input:enabled) { cursor: pointer; }
.terms-consent:has(input:checked) { border-color: var(--dn-ink); }
.terms-consent:has(input:focus-visible) { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.terms-consent:has(input:disabled) { color: var(--dn-muted); }

.terms-consent input {
  width: 20px;
  height: 20px;
  margin: 0;
  flex: none;
  accent-color: var(--dn-ink);
}

@supports selector(label:has(input:focus-visible)) {
  .terms-consent input:focus-visible { outline: none; }
}

.community-terms button[type="submit"] {
  --dn-button-surface: var(--dn-ink);
  --dn-button-ink: var(--dn-bg);
  border-color: var(--dn-ink);
}

.community-terms .dn-auth-btn { margin: 0; }

.community-terms button[type="submit"]:disabled {
  --dn-button-surface: var(--dn-canvas);
  --dn-button-ink: var(--dn-muted);
  border-color: var(--dn-line);
  opacity: 1;
}

.terms-footer {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0 20px;
  padding-inline: 2px;
  font-size: .875rem;
}

.terms-footer > button {
  min-height: 44px;
}

.terms-footer > :has(form) {
  flex: 1 0 100%;
}

@media (min-width: 640px) {
  .terms-page .terms-body { justify-content: safe center; }
}
</style>
