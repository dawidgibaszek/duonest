<script setup lang="ts">
import { getApps, initializeApp } from 'firebase/app'
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check'
import {
  browserPopupRedirectResolver, getAdditionalUserInfo, getAuth, initializeAuth, inMemoryPersistence,
  OAuthProvider, revokeAccessToken, signInWithEmailAndPassword, signInWithPopup, signOut, type Auth, type User
} from 'firebase/auth'
import LegalPage from '../components/LegalPage.vue'
import { useFirebase } from '~/composables/useFirebase'
import { createFirebaseOAuthProvider } from '~/utils/firebaseOAuth'
import { isAccountDeletionReceipt, accountDeletionDate, type AccountDeletionResult } from '~/utils/accountDeletion'
import { resolveWebAppCheckSiteKey } from '~/utils/duoApiClient'
import { translateAppError } from '~/utils/errorTranslator'

const { app: defaultApp } = useFirebase()
const config = useRuntimeConfig()
const email = ref('')
const password = ref('')
const account = shallowRef<User | null>(null)
const newSocialAccount = ref(false)
const busy = ref(false)
const error = ref('')
const receipt = ref('')
const expectedBy = ref('')
const completedAt = ref('')
const complete = ref(false)
const statusMessage = ref('')
const copied = ref(false)
let auth: Auth | undefined
let appCheck: AppCheck | undefined
let appleAccessToken = ''
let checkTimer: number | undefined
let mounted = false

function clientAuth() {
  if (auth) return auth
  const name = 'duonest-account-deletion'
  const existing = getApps().find(app => app.name === name)
  const client = existing ?? initializeApp(defaultApp.options, name)
  const siteKey = resolveWebAppCheckSiteKey(client.options.appId, window.location.hostname, config.public.appCheckRecaptchaSiteKey)
  if (siteKey) appCheck = initializeAppCheck(client, { provider: new ReCaptchaEnterpriseProvider(siteKey) })
  auth = existing ? getAuth(client) : initializeAuth(client, { persistence: inMemoryPersistence })
  return auth
}

async function request(path: string, body: object, user?: User) {
  clientAuth()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (appCheck) headers['X-Firebase-AppCheck'] = (await getToken(appCheck)).token
  if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`
  return fetch(path, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
}

async function resetSignIn() {
  const current = auth
  account.value = null
  appleAccessToken = ''
  newSocialAccount.value = false
  if (current) await signOut(current).catch(() => undefined)
}

async function authenticate(method: 'password' | 'google' | 'apple') {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const client = clientAuth()
    const result = method === 'password'
      ? await signInWithEmailAndPassword(client, email.value.trim(), password.value)
      : await signInWithPopup(client, createFirebaseOAuthProvider(method), browserPopupRedirectResolver)
    if (method !== 'apple' && result.user.providerData.some(provider => provider.providerId === 'apple.com')) {
      await resetSignIn()
      error.value = 'To konto jest połączone z Apple. Zaloguj się przez Apple, żeby odwołać dostęp przed usunięciem konta.'
      return
    }
    appleAccessToken = method === 'apple' ? OAuthProvider.credentialFromResult(result)?.accessToken ?? '' : ''
    if (method === 'apple' && !appleAccessToken) {
      await resetSignIn()
      error.value = 'Nie udało się potwierdzić dostępu Apple. Spróbuj ponownie.'
      return
    }
    newSocialAccount.value = method !== 'password' && getAdditionalUserInfo(result)?.isNewUser === true
    account.value = result.user
  } catch (failure) {
    error.value = translateAppError(failure, 'Nie udało się zalogować. Spróbuj ponownie.')
  } finally {
    password.value = ''
    busy.value = false
  }
}

async function deleteAccount() {
  if (!account.value || !auth || busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (appleAccessToken) {
      await revokeAccessToken(auth, appleAccessToken)
      appleAccessToken = ''
    }
    const response = await request('/api/account/delete', {}, account.value)
    if (response.status === 401) {
      await resetSignIn()
      error.value = 'Sesja potwierdzenia wygasła. Zaloguj się ponownie.'
      return
    }
    if (!response.ok) throw new Error('Deletion request failed')
    const result = await response.json() as AccountDeletionResult
    if (result.deleted) complete.value = true
    else {
      if (!isAccountDeletionReceipt(result.receipt)) throw new Error('Missing deletion receipt')
      receipt.value = result.receipt
      expectedBy.value = accountDeletionDate(result.expectedBy)
      window.history.replaceState(window.history.state, '', `#status=${result.receipt}`)
      void checkStatus()
    }
    await resetSignIn()
  } catch (failure) {
    error.value = translateAppError(failure, 'Nie udało się otrzymać potwierdzenia. Spróbuj ponownie lub napisz do pomocy.')
  } finally {
    busy.value = false
  }
}

async function checkStatus(attempt = 0) {
  if (!receipt.value) return
  if (checkTimer !== undefined) window.clearTimeout(checkTimer)
  statusMessage.value = ''
  try {
    const response = await request('/api/account/deletion-status', { receipt: receipt.value })
    if (response.status === 404) {
      statusMessage.value = 'Ten link wygasł albo jest nieprawidłowy.'
      return
    }
    if (!response.ok) throw new Error('Status unavailable')
    const status = await response.json()
    if (status.status === 'complete') {
      complete.value = true
      completedAt.value = accountDeletionDate(status.completedAt)
      return
    }
    expectedBy.value = accountDeletionDate(status.expectedBy)
  } catch {
    statusMessage.value = 'Status jest chwilowo niedostępny. Spróbuj ponownie za chwilę.'
  }
  if (mounted && attempt < 7) checkTimer = window.setTimeout(() => { void checkStatus(attempt + 1) }, 8000)
}

async function copyStatusLink() {
  try {
    await navigator.clipboard.writeText(window.location.href)
    copied.value = true
  } catch {
    statusMessage.value = 'Skopiuj adres strony z paska przeglądarki.'
  }
}

onMounted(() => {
  mounted = true
  const code = new URLSearchParams(window.location.hash.slice(1)).get('status')
  if (isAccountDeletionReceipt(code)) {
    receipt.value = code
    void checkStatus()
  }
})
onBeforeUnmount(() => {
  mounted = false
  if (checkTimer !== undefined) window.clearTimeout(checkTimer)
  void resetSignIn()
})
</script>

<template>
  <LegalPage title="Usunięcie konta DuoNest">
    <div v-if="receipt || complete" class="deletion-panel">
      <p v-if="complete" role="status">Twoje konto zostało usunięte.<template v-if="completedAt"> Zakończono {{ completedAt }}.</template></p>
      <p v-else-if="statusMessage" role="status">{{ statusMessage }}</p>
      <template v-else>
        <p role="status">Prośba jest w trakcie realizacji.<template v-if="expectedBy"> Przewidywany termin to {{ expectedBy }}.</template></p>
        <p>Zachowaj prywatny link, aby później sprawdzić wynik. Link działa przez 30 dni od zakończenia usuwania.</p>
      </template>
      <div v-if="receipt" class="deletion-actions">
        <button v-if="!complete" type="button" class="dn-button-secondary" @click="checkStatus()">Sprawdź ponownie</button>
        <button type="button" class="dn-button-secondary" @click="copyStatusLink">Kopiuj link</button>
      </div>
      <p v-if="copied" role="status">Skopiowano link do statusu.</p>
      <p v-if="complete && statusMessage" role="status">{{ statusMessage }}</p>
    </div>

    <template v-else>
      <p>Możesz usunąć konto i powiązane dane bez instalowania aplikacji. Zaloguj się w ten sam sposób, którego używasz w DuoNest.</p>
      <div v-if="account" class="deletion-panel">
        <h2>Potwierdź usunięcie</h2>
        <p>Konto DuoNest <strong>{{ account.email || account.displayName }}</strong></p>
        <p v-if="newSocialAccount">Przy tym logowaniu powstało nowe konto. Jeśli szukasz wcześniejszego konta, wróć do logowania i wybierz właściwą metodę.</p>
        <p>Usuniemy konto, profil i powiązane dane. Jeśli masz Gniazdko, usuniemy także jego bieżącą zawartość. Druga osoba zachowa swoje konto i prywatną historię lokalizacji.</p>
        <p>Zazwyczaj usuwanie kończy się w ciągu 24 godzin. Po przyjęciu prośby otrzymasz link do sprawdzenia jej statusu.</p>
        <div class="deletion-actions">
          <button type="button" class="dn-button-primary" :disabled="busy" @click="deleteAccount">Usuń konto na stałe</button>
          <button type="button" class="dn-button-secondary" :disabled="busy" @click="resetSignIn">Wróć do logowania</button>
        </div>
      </div>
      <div v-else class="deletion-panel">
        <h2>Potwierdź konto</h2>
        <form class="deletion-form" @submit.prevent="authenticate('password')">
          <label>Adres e-mail<input v-model="email" type="email" autocomplete="username" maxlength="254" required :disabled="busy"></label>
          <label>Hasło<input v-model="password" type="password" autocomplete="current-password" maxlength="4096" required :disabled="busy"></label>
          <button type="submit" class="dn-button-primary" :disabled="busy">Zaloguj się</button>
        </form>
        <div class="deletion-actions">
          <button type="button" class="dn-button-secondary" :disabled="busy" @click="authenticate('google')">Zaloguj przez Google</button>
          <button type="button" class="dn-button-secondary" :disabled="busy" @click="authenticate('apple')">Zaloguj przez Apple</button>
        </div>
      </div>
      <p v-if="busy" role="status">Trwa potwierdzanie.</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </template>

    <p>Jeśli potrzebujesz pomocy, napisz na <a href="mailto:kontakt@duonestapp.pl?subject=Usuni%C4%99cie%20konta%20DuoNest">kontakt@duonestapp.pl</a>.</p>
  </LegalPage>
</template>

<style scoped>
.deletion-panel {
  padding: clamp(14px, 4vw, 24px);
  margin: 20px 0;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-soft);
}

.deletion-panel h2 { margin-top: 0; }
.deletion-form, .deletion-form label { display: grid; gap: 6px; }
.deletion-form { justify-items: start; gap: 12px; margin-bottom: 12px; }
.deletion-form label { width: min(100%, 340px); }
.deletion-form input {
  min-width: 0;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  color: var(--dn-ink);
  background: var(--dn-bg);
}
.deletion-actions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
