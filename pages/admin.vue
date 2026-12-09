<template>
  <ion-page>
    <ion-content fullscreen>
      <main class="admin" :class="{ 'admin--login': !dashboard }">
        <header class="admin-header">
          <img src="/logo.svg" alt="DuoNest" width="48" height="48">
          <button v-if="dashboard" type="button" class="dn-button-secondary" @click="logout">Wyloguj</button>
        </header>

        <div v-if="loading" class="admin-card admin-loading" role="status">Ładowanie panelu…</div>
        <form v-else-if="!dashboard" class="admin-card admin-login" @submit.prevent="login">
          <h1>Panel administratora</h1>
          <label for="admin-email">Adres e-mail</label>
          <input id="admin-email" name="email" type="email" autocomplete="username" required maxlength="254">
          <label for="admin-password">Hasło</label>
          <input id="admin-password" name="password" type="password" autocomplete="current-password" required maxlength="4096">
          <p v-if="loginError" class="admin-error" role="alert">{{ loginError }}</p>
          <button class="dn-button-primary" type="submit" :disabled="busy">{{ signInMethod === 'password' ? 'Logowanie…' : 'Zaloguj się' }}</button>
          <div class="dn-auth-divider">lub</div>
          <button class="dn-button-secondary admin-social" type="button" :disabled="busy" @click="signIn('google')">
            <ion-icon :icon="logoGoogle" aria-hidden="true" />
            {{ signInMethod === 'google' ? 'Łączenie z Google…' : 'Kontynuuj z Google' }}
          </button>
          <button class="dn-button-secondary admin-social" type="button" :disabled="busy" @click="signIn('apple')">
            <ion-icon :icon="logoApple" aria-hidden="true" />
            {{ signInMethod === 'apple' ? 'Łączenie z Apple…' : 'Kontynuuj z Apple' }}
          </button>
        </form>

        <template v-else>
          <div class="admin-title">
            <h1>Panel administratora</h1>
            <button class="dn-button-secondary" type="button" :disabled="busy" @click="refresh">Odśwież</button>
          </div>
          <p v-if="dashboardError" class="admin-error" role="alert">{{ dashboardError }}</p>
          <nav class="admin-nav" aria-label="Sekcje panelu">
            <button v-for="[key, label] in sections" :key="key" type="button" :aria-pressed="section === key" @click="section = key">{{ label }}</button>
          </nav>
          <section v-show="section === 'overview'" class="admin-totals" aria-label="Statystyki aplikacji">
            <div v-for="[key, label] in totalLabels" :key="key" class="admin-card admin-total">
              <span>{{ label }}</span>
              <strong>{{ formatNumber(dashboard.totals[key]) }}</strong>
            </div>
          </section>

          <DuoAdminAnalytics
            v-show="section === 'overview' || section === 'releases'"
            class="admin-card"
            :request="adminRequest"
            :minimum="publishedSettings"
            :refresh-id="refreshId"
            :pane="section === 'wardrobe' || section === 'food' || section === 'community' ? 'history' : section"
            @expired="handleExpired"
          />

          <DuoAdminWardrobe
            v-if="dashboard.canPublish === true"
            v-show="section === 'wardrobe'"
            class="admin-card"
            :active="section === 'wardrobe'"
            :request="adminRequest"
            :refresh-id="refreshId"
            @expired="handleExpired"
          />

          <DuoAdminPetFood
            v-if="dashboard.canPublish === true && section === 'food'"
            class="admin-card"
            :request="adminRequest"
            :refresh-id="refreshId"
            @expired="handleExpired"
          />

          <DuoAdminCommunityReports
            v-if="dashboard.canPublish === true && section === 'community'"
            class="admin-card"
            :request="adminRequest"
            :refresh-id="refreshId"
            @expired="handleExpired"
          />

          <section v-show="section === 'diagnostics'" class="admin-card">
              <h2>Diagnostyka</h2>
              <div class="admin-nav admin-platforms" role="group" aria-label="Platforma raportów">
                <button type="button" :aria-pressed="diagnosticsPlatform === 'ios'" @click="diagnosticsPlatform = 'ios'">iOS</button>
                <button type="button" :aria-pressed="diagnosticsPlatform === 'android'" @click="diagnosticsPlatform = 'android'">Android</button>
              </div>
              <p class="admin-note">
                {{ diagnosticsPlatform === 'ios' ? 'Raporty MetricKit' : 'Czas startu, płynność i zakończenia procesu zarejestrowane przez system' }} · ostatnie 30 dni.
              </p>
              <p v-if="dashboard.reportsTruncated?.[diagnosticsPlatform]" class="admin-note">Pokazano 500 najnowszych raportów.</p>
              <div v-if="platformReports.length" class="admin-filter admin-filter-grid">
                <label>Build
                  <select v-model="buildFilter">
                    <option value="">Wszystkie</option>
                    <option v-for="build in builds" :key="build">{{ build }}</option>
                  </select>
                </label>
                <label>Od dnia <input v-model="diagnosticsFrom" type="date"></label>
                <label>Do dnia <input v-model="diagnosticsTo" type="date" :min="diagnosticsFrom || undefined"></label>
              </div>
              <p v-else class="admin-empty">Brak raportów z tej platformy.</p>
              <div v-if="diagnosticGroups.length" class="admin-diagnostic-groups">
                <h3>Problemy według buildu</h3>
                <div v-for="item in diagnosticGroups" :key="item.build + ':' + item.key">
                  <span><strong>{{ metricLabels[item.key] }}</strong><small>{{ item.build }} · raporty: {{ formatNumber(item.reports) }}</small></span>
                  <strong>{{ formatNumber(item.count) }}</strong>
                </div>
              </div>
              <div v-if="visibleReports.length" class="admin-report-list">
                <details v-for="(report, index) in visibleReports" :key="report.id || `${report.day}-${report.build}-${index}`">
                  <summary>
                    <strong>{{ reportBuild(report) }}</strong>
                    <span>{{ report.day }} · {{ report.kind === 'metrics' ? 'Wydajność' : 'Diagnostyka' }}</span>
                  </summary>
                  <dl>
                    <template v-for="(value, key) in report.values" :key="key">
                      <dt>{{ metricLabels[key] || key }}</dt>
                      <dd>{{ formatNumber(value) }}</dd>
                    </template>
                  </dl>
                </details>
              </div>
              <p v-else-if="platformReports.length" class="admin-empty">Brak raportów pasujących do filtrów.</p>
            </section>

            <form v-show="section === 'releases'" class="admin-card admin-settings" @submit.prevent="saveSettings">
              <h2>Aktualizacje aplikacji</h2>
              <div class="admin-nav admin-platforms" role="group" aria-label="Platforma aktualizacji">
                <button v-for="(label, platform) in releaseLabels" :key="platform" type="button" :disabled="saving"
                  :aria-pressed="releasePlatform === platform" @click="releasePlatform = platform">{{ label }}</button>
              </div>
              <p class="admin-note">Pusta minimalna wersja wyłącza blokadę. Podnoś próg, gdy nowy build jest już dostępny dla użytkowników.</p>
              <p v-if="settingsError" class="admin-error" role="alert">{{ settingsError }}</p>
              <template v-if="settings">
                <p v-if="!mayPublish" class="admin-note">Masz dostęp do odczytu ustawień.</p>
                <fieldset class="admin-fields" :disabled="!mayPublish || saving || settingsLoading">
                <label for="admin-version">Minimalna wersja</label>
                <input id="admin-version" v-model.trim="settings.version" placeholder="np. 1.0" maxlength="32">
                <label for="admin-build">Minimalny build w tej wersji</label>
                <input id="admin-build" v-model.trim="settings.build" placeholder="np. 5" maxlength="32">
                <label for="admin-update-url">Link do aktualizacji</label>
                <input id="admin-update-url" v-model.trim="settings.url" type="url" placeholder="https://…" maxlength="500" aria-describedby="admin-update-url-help">
                <p id="admin-update-url-help" class="admin-note">
                  {{ releasePlatform === 'android' ? 'Google Play lub https://duonestapp.pl. Puste pole otwiera Google Play.' : 'App Store, TestFlight lub https://duonestapp.pl. Puste pole otwiera stronę TestFlight w App Store.' }}
                </p>
                <button v-if="mayPublish" class="dn-button-primary" type="submit" :disabled="saving">{{ saving ? 'Publikowanie…' : 'Opublikuj zmiany' }}</button>
                </fieldset>
                <p v-if="settingsSaved" class="admin-note" role="status">Ustawienia opublikowane w Firebase.</p>
              </template>
              <p v-else-if="settingsLoading" class="admin-note" role="status">Wczytywanie ustawień…</p>
              <button v-else class="dn-button-secondary" type="button" @click="loadSettings()">Spróbuj ponownie</button>
            </form>

          <section v-show="section === 'history'" class="admin-card admin-history">
            <h2>Historia ustawień aktualizacji</h2>
            <p class="admin-note">Ostatnie zmiany wprowadzone przez panel.</p>
            <p v-if="historyError" class="admin-error" role="alert">{{ historyError }}</p>
            <p v-else-if="history === null" class="admin-note" role="status">Wczytywanie historii…</p>
            <p v-else-if="!history.length" class="admin-empty">Brak zmian w historii.</p>
            <div v-else class="admin-report-list">
              <details v-for="entry in history" :key="entry.id">
                <summary><strong>{{ releaseLabels[entry.platform ?? 'ios'] }} · {{ auditDate.format(entry.date) }}</strong><span>{{ auditStatus[entry.status] ?? entry.status }}</span></summary>
                <dl>
                  <dt>Administrator (UID)</dt><dd>{{ entry.actor }}</dd>
                  <dt>Minimalna wersja</dt><dd>{{ auditChange(entry.previous?.version, entry.version) }}</dd>
                  <dt>Minimalny build</dt><dd>{{ auditChange(entry.previous?.build, entry.build) }}</dd>
                  <template v-if="entry.url !== undefined">
                    <dt>Link do aktualizacji</dt><dd>{{ auditChange(entry.previous?.url, entry.url) }}</dd>
                  </template>
                </dl>
              </details>
            </div>
          </section>
        </template>
      </main>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { getApps, initializeApp } from 'firebase/app'
import { browserPopupRedirectResolver, connectAuthEmulator, getAuth, initializeAuth, inMemoryPersistence, signInWithEmailAndPassword, signInWithPopup, signOut } from 'firebase/auth'
import { logoApple, logoGoogle } from 'ionicons/icons'
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { useFirebase } from '~/composables/useFirebase'
import { createFirebaseOAuthProvider } from '~/utils/firebaseOAuth'
import { translateAppError } from '~/utils/errorTranslator'
import { compareAppVersions, normalizeAndroidUpdateUrl, normalizeIosUpdateUrl } from '~/functions/src/appVersion'

type DiagnosticsPlatform = 'ios' | 'android'
type Report = { id?: string; platform?: DiagnosticsPlatform; day: string; version: string; build: string; kind: string; values: Record<string, number> }
type Dashboard = { totals: Record<string, number>; reports: Report[]; reportsTruncated?: Record<DiagnosticsPlatform, boolean>; expiresAt: number; canPublish?: boolean }
type ReleaseSettings = { version: string; build: string; url: string; revision: string }
type AuditEntry = Pick<ReleaseSettings, 'version' | 'build'> & {
  id: string; actor: string; date: number; status: string; url?: string
  platform?: DiagnosticsPlatform
  previous?: Omit<ReleaseSettings, 'revision'>
}
type SignInMethod = 'password' | 'google' | 'apple'

useHead({ title: 'Administracja DuoNest', meta: [{ name: 'robots', content: 'noindex, nofollow' }] })

const { app } = useFirebase()
const loading = ref(true)
const busy = ref(false)
const signInMethod = ref<SignInMethod | null>(null)
const saving = ref(false)
const loginError = ref('')
const dashboardError = ref('')
const settingsError = ref('')
const settingsSaved = ref(false)
const settingsLoading = ref(false)
const dashboard = ref<Dashboard | null>(null)
const releaseLabels = { ios: 'iOS', android: 'Android' } as const
const releasePlatform = ref<DiagnosticsPlatform>('ios')
const settings = ref<ReleaseSettings | null>(null)
const publishedSettings = ref<ReleaseSettings | null>(null)
let settingsLoad = 0
const mayPublish = computed(() => dashboard.value?.canPublish !== false)
const history = ref<AuditEntry[] | null>(null)
const historyError = ref('')
const refreshId = ref(0)
const sectionOptions = [
  ['overview', 'Przegląd'], ['releases', 'Wydania'], ['diagnostics', 'Diagnostyka'],
  ['history', 'Historia zmian'], ['wardrobe', 'Garderoba'], ['food', 'Jedzenie'], ['community', 'Zgłoszenia']
] as const
const sections = computed(() => sectionOptions.filter(([key]) => !['wardrobe', 'food', 'community'].includes(key) || dashboard.value?.canPublish === true))
const section = ref<typeof sectionOptions[number][0]>('overview')
const diagnosticsPlatform = ref<DiagnosticsPlatform>('ios')
const buildFilter = ref('')
const diagnosticsFrom = ref('')
const diagnosticsTo = ref('')
let expiryTimer: number | undefined

const totalLabels = [['profiles', 'Profile'], ['partnerships', 'Pary'], ['tasks', 'Zadania'], ['meals', 'Obiady']] as const
const metricLabels: Record<string, string> = {
  cpuSeconds: 'Czas CPU (s)', gpuSeconds: 'Czas GPU (s)', foregroundSeconds: 'Czas na ekranie (s)',
  backgroundSeconds: 'Czas w tle (s)', peakMemoryMB: 'Szczytowe użycie pamięci (MB)',
  launchSamples: 'Próbki uruchomienia', launchMeanMs: 'Średni czas uruchomienia (ms)',
  hangSamples: 'Próbki zawieszenia', hangMeanMs: 'Średni czas zawieszenia (ms)',
  crashes: 'Awarie', hangs: 'Zawieszenia', cpuExceptions: 'Przeciążenia CPU',
  diskWriteExceptions: 'Nadmierne zapisy na dysk', launchDiagnostics: 'Problemy z uruchomieniem',
  anrs: 'Brak odpowiedzi (ANR)', lowMemoryExits: 'Zakończenia z braku pamięci',
  startupMs: 'Czas startu interfejsu (ms)', frames: 'Zmierzone klatki', slowFrames: 'Klatki ≥ 50 ms',
  frozenFrames: 'Klatki ≥ 700 ms', missedFrameSamples: 'Pominięte próbki klatek'
}
const reportBuild = (report: Report) => `${report.version} (${report.build})`
const platformReports = computed(() => dashboard.value?.reports.filter(report => (report.platform ?? 'ios') === diagnosticsPlatform.value) ?? [])
const builds = computed(() => [...new Set(platformReports.value.map(reportBuild))])
watch(diagnosticsPlatform, () => { buildFilter.value = '' })
const visibleReports = computed(() => platformReports.value.filter(report =>
  (!buildFilter.value || reportBuild(report) === buildFilter.value) &&
  (!diagnosticsFrom.value || report.day >= diagnosticsFrom.value) &&
  (!diagnosticsTo.value || report.day <= diagnosticsTo.value)))
const diagnosticGroups = computed(() => {
  const result = new Map<string, { build: string; key: string; count: number; reports: number }>()
  for (const report of visibleReports.value) {
    if (report.kind !== 'diagnostics') continue
    for (const [key, value] of Object.entries(report.values)) {
      if (!value || !metricLabels[key]) continue
      const build = reportBuild(report)
      const id = build + ':' + key
      const group = result.get(id) ?? { build, key, count: 0, reports: 0 }
      group.count += value
      group.reports++
      result.set(id, group)
    }
  }
  return [...result.values()].sort((a, b) => b.count - a.count)
})
const auditDate = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
const auditStatus: Record<string, string> = { published: 'Opublikowano', pending: 'Wynik niepotwierdzony', failed: 'Publikacja odrzucona' }
const auditChange = (previous: string | undefined, value: string) => previous !== undefined && previous !== value
  ? `${previous || '-'} → ${value || '-'}` : value || '-'
const numberFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 })
const formatNumber = (value: number) => numberFormat.format(value)

function resetDashboard() {
  window.clearTimeout(expiryTimer)
  dashboard.value = null
  ++settingsLoad
  settings.value = null
  settingsLoading.value = false
  publishedSettings.value = null
  history.value = null
  historyError.value = ''
  section.value = 'overview'
  settingsSaved.value = false
  releasePlatform.value = 'ios'
}

async function adminRequest<T>(path: string, options: RequestInit = {}) {
  const response = await fetch('/api/admin' + path, { ...options, cache: 'no-store', credentials: 'same-origin' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw Object.assign(new Error('Admin request failed'), { status: response.status, code: body?.error })
  }
  return response.status === 204 ? undefined as T : await response.json() as T
}

function errorStatus(error: unknown) {
  return (error as { status?: number })?.status
}

function handleExpired(error: unknown) {
  const { status, code } = (error ?? {}) as { status?: number; code?: string }
  if (status !== 401 && !(status === 403 && code === 'admin_login_denied')) return false
  resetDashboard()
  loginError.value = 'Sesja wygasła lub dostęp został cofnięty. Zaloguj się ponownie.'
  return true
}

async function loadSettings() {
  const platform = releasePlatform.value
  const load = ++settingsLoad
  settingsError.value = ''
  settingsSaved.value = false
  settingsLoading.value = true
  try {
    const data = await adminRequest<ReleaseSettings>(`/${platform}-settings`)
    if (!dashboard.value || load !== settingsLoad) return
    settings.value = { ...data }
    if (platform === 'ios') publishedSettings.value = data
  } catch (error) {
    if (load === settingsLoad && !handleExpired(error)) settingsError.value = 'Nie udało się pobrać ustawień Firebase.'
  } finally {
    if (load === settingsLoad) settingsLoading.value = false
  }
}

watch(releasePlatform, () => {
  settings.value = null
  if (dashboard.value) void loadSettings()
})

async function loadHistory() {
  historyError.value = ''
  try {
    const data = await adminRequest<AuditEntry[]>('/history')
    if (dashboard.value) history.value = data
  } catch (error) {
    if (!handleExpired(error)) historyError.value = 'Nie udało się wczytać historii zmian.'
  }
}

async function loadDashboard() {
  const data = await adminRequest<Dashboard>('/dashboard')
  window.clearTimeout(expiryTimer)
  dashboard.value = data
  if (['wardrobe', 'food', 'community'].includes(section.value) && data.canPublish !== true) section.value = 'overview'
  if (!builds.value.includes(buildFilter.value)) buildFilter.value = ''
  expiryTimer = window.setTimeout(() => {
    resetDashboard()
    loginError.value = 'Sesja wygasła. Zaloguj się ponownie.'
  }, Math.max(0, data.expiresAt - Date.now()))
}

async function refresh() {
  busy.value = true
  dashboardError.value = ''
  try {
    await loadDashboard()
    refreshId.value++
    await Promise.all([loadSettings(), loadHistory()])
  } catch (error) {
    if (!handleExpired(error)) dashboardError.value = 'Nie udało się odświeżyć danych.'
  } finally {
    busy.value = false
  }
}

async function login(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement
  const data = new FormData(form)
  const password = form.elements.namedItem('password') as HTMLInputElement
  await signIn('password', {
    email: String(data.get('email') ?? '').trim(),
    password: String(data.get('password') ?? '')
  })
  password.value = ''
}

async function signIn(...args: [method: 'password', credentials: { email: string; password: string }] | [method: 'google' | 'apple']) {
  const [method, credentials] = args
  if (busy.value) return
  busy.value = true
  signInMethod.value = method
  loginError.value = ''
  try {
    // This transient login is separate from the normal DuoNest app session.
    const name = 'duonest-admin'
    const existing = getApps().find(candidate => candidate.name === name)
    const adminAuth = existing ? getAuth(existing) : initializeAuth(initializeApp(app.options, name), { persistence: inMemoryPersistence })
    if (import.meta.dev && useAppConfig().firebaseUseEmulators && !adminAuth.emulatorConfig) {
      connectAuthEmulator(adminAuth, 'http://127.0.0.1:9099', { disableWarnings: true })
    }
    try {
      const credential = method === 'password'
        ? await signInWithEmailAndPassword(adminAuth, credentials.email, credentials.password)
        : await signInWithPopup(adminAuth, createFirebaseOAuthProvider(method), browserPopupRedirectResolver)
      const token = await credential.user.getIdToken()
      await adminRequest('/session', { method: 'POST', headers: { Authorization: 'Bearer ' + token } })
    } finally {
      await signOut(adminAuth)
    }
    await loadDashboard()
    await Promise.all([loadSettings(), loadHistory()])
  } catch (error) {
    resetDashboard()
    const code = (error as { code?: string })?.code
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return
    if (code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      loginError.value = 'Nieprawidłowy e-mail lub hasło. Jeśli zwykle logujesz się przez Google lub Apple, wybierz tę metodę.'
    } else if (errorStatus(error) === 403) {
      loginError.value = 'To konto nie ma dostępu do panelu. Wybierz konto administratora ze zweryfikowanym adresem e-mail.'
    } else if (errorStatus(error) === 401) {
      loginError.value = 'Nie udało się otworzyć sesji panelu. Sprawdź, czy przeglądarka zezwala na pliki cookie, i spróbuj ponownie.'
    } else if (errorStatus(error) === 502 || errorStatus(error) === 503) {
      loginError.value = 'Panel jest chwilowo niedostępny.'
    } else {
      loginError.value = translateAppError(error)
    }
  } finally {
    signInMethod.value = null
    busy.value = false
  }
}

async function saveSettings() {
  if (!settings.value || saving.value || settingsLoading.value || !mayPublish.value) return
  settingsError.value = ''
  settingsSaved.value = false
  const platform = releasePlatform.value
  const { version, build, url } = settings.value
  if (version && compareAppVersions(version, '0') === null) {
    settingsError.value = 'Wpisz poprawną wersję, np. 1.0.'
    return
  }
  if (version && build && (compareAppVersions(build, '0') === null || (platform === 'android' && !/^\d+$/.test(build)))) {
    settingsError.value = 'Wpisz poprawny numer buildu, np. 6.'
    return
  }
  const normalizeUrl = platform === 'android' ? normalizeAndroidUpdateUrl : normalizeIosUpdateUrl
  if (url && !normalizeUrl(url)) {
    settingsError.value = platform === 'android'
      ? 'Podaj link HTTPS do Google Play lub https://duonestapp.pl.'
      : 'Podaj link HTTPS do App Store, TestFlight lub https://duonestapp.pl.'
    return
  }
  saving.value = true
  try {
    const data = await adminRequest<ReleaseSettings>(`/${platform}-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...settings.value, build: version ? build : '' })
    })
    if (!dashboard.value) return
    settings.value = { ...data }
    if (platform === 'ios') publishedSettings.value = data
    settingsSaved.value = true
    await loadHistory()
  } catch (error) {
    if (handleExpired(error)) return
    switch (errorStatus(error)) {
      case 400: settingsError.value = 'Formularz zawiera nieprawidłowe dane. Odśwież panel i spróbuj ponownie.'; break
      case 409: settingsError.value = 'Ktoś w międzyczasie zmienił ustawienia. Wczytaj najnowsze dane.'; settings.value = null; break
      default: settingsError.value = 'Nie udało się opublikować ustawień.'
    }
  } finally {
    saving.value = false
  }
}

async function logout() {
  try {
    await adminRequest('/session', { method: 'DELETE' })
    resetDashboard()
    loginError.value = ''
  } catch {
    dashboardError.value = 'Nie udało się wylogować. Sprawdź połączenie i spróbuj ponownie.'
  }
}

onMounted(async () => {
  try {
    await loadDashboard()
    await Promise.all([loadSettings(), loadHistory()])
  } catch (error) {
    if (errorStatus(error) !== 401 && errorStatus(error) !== 403) loginError.value = 'Panel jest chwilowo niedostępny.'
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => window.clearTimeout(expiryTimer))
</script>

<style scoped>
ion-content { --background: var(--dn-field); }
.admin { max-width: 1080px; margin: 0 auto; padding: max(18px, env(safe-area-inset-top)) 20px max(30px, env(safe-area-inset-bottom)); color: var(--dn-ink); }
.admin--login { max-width: 480px; }
.admin-header, .admin-title, .admin-report-list summary { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.admin-header { margin-bottom: 24px; }
.admin h1, .admin h2 { font-family: var(--dn-serif); color: var(--dn-ink); margin: 0; line-height: 1.1; }
.admin h1 { font-size: clamp(30px, 6vw, 44px); }
.admin h2 { font-size: 25px; }
.admin-title { margin-bottom: 20px; }
.admin-nav { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; }
.admin-nav button { background: white; border: 1px solid var(--dn-line); color: var(--dn-ink); border-radius: 999px; min-height: 42px; padding: 8px 15px; font: inherit; font-size: .85rem; font-weight: 700; }
.admin-nav button[aria-pressed="true"] { background: var(--dn-ink); color: white; border-color: var(--dn-ink); }
.admin-platforms { margin: 14px 0 8px; }
.admin-card { background: white; border: 1px solid var(--dn-line); border-radius: 22px; padding: 22px; }
.admin-login, .admin-settings { display: grid; gap: 10px; align-self: start; }
.admin-login h1 { margin-bottom: 12px; }
.admin label { font-size: .83rem; font-weight: 700; }
.admin input, .admin select { width: 100%; min-height: 46px; padding: 10px 14px; border: 1px solid var(--dn-line); border-radius: 13px; background: var(--dn-field); color: var(--dn-ink); font: inherit; }
.admin input:focus-visible, .admin select:focus-visible, .admin summary:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.admin-login button, .admin-settings button { margin-top: 8px; }
.admin-login .admin-social { margin-top: 0; }
.admin-social ion-icon { font-size: 19px; }
.admin-totals { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
.admin-total { display: grid; gap: 8px; background: var(--dn-cream); border-color: var(--dn-cream-deep); }
.admin-total span, .admin-note { color: var(--dn-muted); font-size: .9rem; }
.admin-total strong { font-family: var(--dn-serif); font-size: 30px; }
.admin-note, .admin-empty { margin: 8px 0; line-height: 1.5; }
.admin-empty { margin-top: 16px; padding: 16px; background: var(--dn-field); border-radius: 14px; }
.admin-filter { margin: 16px 0; display: grid; gap: 6px; }
.admin-filter-grid { grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 8px; }
.admin-filter-grid label { display: grid; gap: 5px; min-width: 0; }
.admin-diagnostic-groups { margin: 12px 0; background: var(--dn-field); padding: 12px; border-radius: 14px; }
.admin-diagnostic-groups h3 { font-family: var(--dn-serif); margin: 0 0 8px; font-size: 1.12rem; }
.admin-diagnostic-groups > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; font-size: .85rem; }
.admin-diagnostic-groups small { display: block; color: var(--dn-muted); }
.admin-fields { display: grid; gap: 10px; min-width: 0; border: 0; padding: 0; margin: 0; }
.admin-history { margin-top: 16px; }
.admin-history dd { text-align: right; overflow-wrap: anywhere; }
.admin-history dl { grid-template-columns: minmax(95px, 1fr) minmax(0, 2fr); }
.admin-report-list { max-height: 480px; overflow-y: auto; }
.admin-report-list details { border-top: 1px solid var(--dn-line); padding: 12px 4px; }
.admin-report-list summary { cursor: pointer; }
.admin-report-list summary span { color: var(--dn-muted); font-size: .8rem; text-align: right; }
.admin-report-list dl { margin: 12px 0 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; font-size: .85rem; }
.admin-report-list dd { margin: 0; font-weight: 700; }
.admin-error { margin: 4px 0; color: var(--dn-danger); font-size: .85rem; }
@media (max-width: 720px) {
  .admin-totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
