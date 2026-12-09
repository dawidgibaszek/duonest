<template>
  <ion-page>
    <ion-content :fullscreen="true" class="dn-auth-content">
      <div class="dn-auth-page dn-auth-page--entry terms-page">
        <main class="dn-auth-body">
          <DuoAuthBrand />
          <header class="terms-heading">
            <h1>Zasady DuoNest</h1>
            <p>Zapoznaj się z regulaminem, zanim zaczniesz korzystać ze wspólnego Gniazdka.</p>
          </header>
          <form class="dn-auth-card dn-auth-form community-terms" @submit.prevent="accept">
            <p>Dbaj o prywatność drugiej osoby i udostępniaj treści, do których masz prawa. W razie naruszenia możesz zgłosić treść lub osobę i zablokować kolejny kontakt.</p>
            <DuoLegalLinks />
            <label class="terms-consent">
              <input v-model="checked" type="checkbox" required :disabled="busy || !version">
              <span>Akceptuję regulamin DuoNest.</span>
            </label>
            <p v-if="error" class="dn-auth-alert dn-auth-alert--error" role="alert">{{ error }}</p>
            <button v-if="!version && error" type="button" class="dn-auth-btn dn-auth-btn--outline" :disabled="busy" @click="load">
              Spróbuj ponownie
            </button>
            <button v-else type="submit" class="dn-auth-btn" :disabled="busy || !version || !checked">
              {{ busy ? (version ? 'Zapisywanie…' : 'Sprawdzanie regulaminu…') : 'Przejdź do Gniazdka' }}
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

.terms-heading {
  margin: clamp(14px, 5vw, 36px) 2px 6px;
}

.terms-heading h1 {
  margin: 0;
  color: var(--dn-ink);
  font: 800 clamp(30px, 7vw, 40px)/1.12 var(--ion-font-family);
  letter-spacing: -.035em;
}

.terms-heading p {
  max-width: 39ch;
  margin: 8px 0 0;
  color: var(--dn-ink-soft);
  font-size: .9375rem;
  line-height: 1.5;
}

.terms-page .community-terms {
  gap: 12px;
  padding: clamp(16px, 5vw, 24px);
  border-radius: 20px;
}

.community-terms > p {
  margin: 0;
  line-height: 1.55;
}

.terms-consent {
  display: flex;
  min-height: 44px;
  align-items: center;
  gap: 10px;
  padding-block: 8px 2px;
  border-top: 1px solid var(--dn-line);
  font-weight: 650;
}

.terms-consent input {
  width: 20px;
  height: 20px;
  margin: 0;
  flex: none;
  accent-color: var(--dn-ink);
}

.community-terms button[type="submit"] {
  --dn-button-surface: var(--dn-ink);
  --dn-button-ink: var(--dn-bg);
  margin: 0;
  border-color: var(--dn-ink);
}

.community-terms button[type="submit"]:disabled {
  --dn-button-surface: var(--dn-canvas);
  --dn-button-ink: var(--dn-muted);
  border-color: var(--dn-line);
  opacity: 1;
}

.terms-footer {
  display: flex;
  align-items: flex-start;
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
</style>
