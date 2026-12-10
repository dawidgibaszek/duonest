<template>
  <ion-page class="dn-auth-page--entry">
    <ion-content ref="content" class="dn-auth-content">
      <div class="dn-auth-page">
        <main class="dn-auth-body setup-body">
          <div class="setup-top">
            <DuoAuthBrand />
            <span class="setup-count">Krok {{ stepIndex + 1 }} z {{ steps.length }}</span>
          </div>

          <ol class="setup-progress" :style="{ '--setup-columns': steps.length }" aria-label="Kroki konfiguracji">
            <li v-for="(item, index) in steps" :key="item.id"
              :aria-current="item.id === step ? 'step' : undefined" :class="{ reached: index <= stepIndex }">
              <DuoNestIcon :name="item.icon" tile />
              <span class="setup-progress-label">{{ item.label }}</span>
            </li>
          </ol>

          <div ref="stepPanel" tabindex="-1" class="setup-step" :key="step">
            <DuoAuthIntro :title="activeStep.title" :icon="activeStep.icon" :description="activeStep.description" />

            <div v-if="step === 'profile'" class="dn-auth-card setup-card">
              <div class="setup-avatar-row">
                <span class="setup-avatar" :style="{ '--profile-color': color }" aria-hidden="true">
                  <img v-if="ownAvatarImage" :src="ownAvatarImage" alt="" />
                  <span v-else>{{ name.trim().charAt(0).toUpperCase() || '?' }}</span>
                </span>
                <div class="setup-avatar-actions">
                  <strong>Zdjęcie profilowe <small>(opcjonalnie)</small></strong>
                  <input ref="avatarInput" type="file" :accept="AVATAR_ACCEPT" hidden @change="pickAvatar" />
                  <button type="button" class="dn-auth-btn dn-auth-btn--outline setup-small-button"
                    :disabled="busy" @click="avatarInput?.click()">
                    {{ avatarBusy ? 'Zapisywanie…' : currentUser.avatar_url ? 'Zmień zdjęcie' : 'Dodaj zdjęcie' }}
                  </button>
                  <button v-if="currentUser.avatar_url" type="button" class="dn-auth-link setup-remove"
                    :disabled="busy" @click="changeAvatar()">Usuń zdjęcie</button>
                  <small>Popularne formaty zdjęć · do {{ AVATAR_MAX_FILE_MB }} MB</small>
                </div>
              </div>

              <DuoAuthField v-model="name" label="Imię lub pseudonim" autocomplete="nickname" maxlength="60"
                :disabled="busy" @keydown.enter.prevent="goNext()" />

              <fieldset class="setup-group">
                <legend>Kolor akcentu profilu</legend>
                <div class="setup-colors">
                  <button v-for="swatch in profileColors" :key="swatch.hex" type="button" class="setup-color dn-button-preview"
                    :style="{ '--swatch': swatch.hex }" :aria-label="swatch.label"
                    :aria-pressed="color.toLowerCase() === swatch.hex" :disabled="busy" @click="color = swatch.hex">
                    <span class="setup-color-swatch" aria-hidden="true">
                      <ion-icon v-if="color.toLowerCase() === swatch.hex" :icon="checkmark" />
                    </span>
                  </button>
                </div>
                <DuoProfileColorPicker v-model="color" class="setup-custom-color" :selected="customColorSelected" :disabled="busy" />
              </fieldset>

              <fieldset class="setup-group">
                <legend>Płeć <small>(opcjonalnie)</small></legend>
                <div class="setup-options">
                  <button v-for="option in GENDER_OPTIONS" :key="option.value" type="button"
                    class="setup-option" :aria-pressed="gender === option.value" :disabled="busy"
                    @click="gender = gender === option.value ? null : option.value">
                    <ion-icon class="dn-pastel-icon" :icon="option.icon" aria-hidden="true" />
                    {{ option.label }}
                  </button>
                </div>
              </fieldset>

              <div class="setup-group">
                <label for="setup-grammar">Forma językowa</label>
                <select id="setup-grammar" v-model="grammar" class="setup-select" :disabled="busy">
                  <option :value="null">Automatyczna</option>
                  <option v-for="option in GRAMMAR_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
              </div>
            </div>

            <DuoFeaturePicker v-else-if="step === 'tabs'" v-model="featureDraft" :disabled="busy" show-descriptions />

            <div v-else-if="step === 'music'" class="dn-auth-card setup-card">
              <p v-if="musicAccount" class="setup-status" role="status">
                <ion-icon :icon="checkmarkCircle" aria-hidden="true" /> Połączono z Last.fm jako {{ musicAccount.display_name }}.
              </p>

              <fieldset class="setup-group">
                <legend>Usługa muzyczna</legend>
                <div class="setup-platforms">
                  <button v-for="service in musicServices" :key="service.id" type="button" class="setup-platform"
                    :aria-pressed="musicService === service.id" :disabled="musicFormBusy" @click="musicService = service.id">
                    <DuoMusicLogo :service="service.id" size="xs" aria-hidden="true" />
                    {{ service.name }}
                  </button>
                </div>
              </fieldset>
              <template v-if="!musicAccount">
                <p v-if="musicService === 'spotify'" class="setup-hint">Spotify połączysz w <a href="https://www.last.fm/settings/applications" target="_blank" rel="noopener noreferrer">ustawieniach Last.fm</a>.</p>
                <p v-else class="setup-hint">Włącz przesyłanie odsłuchów do Last.fm.</p>
                <button type="button" class="dn-auth-btn" :disabled="musicFormBusy" @click="logInToLastFm">
                  {{ musicBusy ? 'Łączenie…' : 'Zaloguj przez Last.fm' }}
                </button>
                <button type="button" class="dn-auth-link setup-music-alternative" :aria-expanded="showMusicLogin"
                  :disabled="musicFormBusy" @click="showMusicLogin = !showMusicLogin">
                  {{ showMusicLogin ? 'Ukryj pole loginu' : 'Wpisz login ręcznie' }}
                </button>
                <template v-if="showMusicLogin">
                  <DuoAuthField v-model="musicLogin" label="Login Last.fm" maxlength="64"
                    autocomplete="off" autocapitalize="none" :spellcheck="false" :disabled="musicFormBusy"
                    @keydown.enter.prevent="connectAccount" />
                  <button type="button" class="dn-auth-btn dn-auth-btn--outline" :disabled="musicFormBusy || !musicLogin.trim()"
                    @click="connectAccount">Połącz Last.fm</button>
                </template>
              </template>
              <button v-else-if="musicAccount.music_service !== musicService" type="button" class="dn-auth-btn dn-auth-btn--outline"
                :disabled="musicFormBusy" @click="connectAccount">{{ musicBusy ? 'Zapisywanie…' : 'Zapisz usługę' }}</button>
            </div>

            <div v-else-if="step === 'location'" class="dn-auth-card setup-card">
              <p v-if="canStartLocation || isMobileUiPreview">Osoba z Twojej pary może odświeżać Twoją pozycję, również w tle po udzieleniu zgody w ustawieniach telefonu. Mapa i widżet mogą prosić o odczyt automatycznie. Udostępnianie pozostaje włączone, dopóki go nie zatrzymasz.</p>
              <p v-else>Gdy obie osoby udostępniają świeżą pozycję, mapa pokazuje odległość między odczytami.</p>
              <p v-if="locationAllowed" class="setup-status" role="status">
                <ion-icon :icon="checkmarkCircle" aria-hidden="true" /> Udostępnianie pozycji jest włączone na tym urządzeniu.
              </p>
              <p v-if="needsAndroidLocationSettings" class="setup-hint">Aby odświeżać pozycję w tle, wybierz „Zezwalaj cały czas” w uprawnieniach DuoNest.</p>
              <p v-else-if="!canStartLocation" class="setup-hint">{{ locationModeInfo.sub }}</p>
              <button v-if="needsAndroidLocationSettings || isMobileUiPreview" type="button" class="dn-auth-btn dn-auth-btn--outline"
                :disabled="busy || !needsAndroidLocationSettings" @click="manageAndroidLocationPermission">
                Otwórz ustawienia lokalizacji
              </button>
              <button v-if="(isMobileUiPreview || (canStartLocation && !needsAndroidLocationSettings)) && !locationAllowed" type="button" class="dn-auth-btn dn-auth-btn--outline" :disabled="busy || !canStartLocation" @click="enableLocation">
                {{ locationBusy ? 'Włączanie…' : 'Włącz udostępnianie' }}
              </button>
            </div>

            <div v-else-if="step === 'push'" class="dn-auth-card setup-card">
              <p>DuoNest używa powiadomień, żeby informować o gestach, zmianach we wspólnych planach i innych aktualizacjach, gdy aplikacja jest zamknięta.</p>
              <p>W ustawieniach możesz wybrać rodzaje powiadomień lub wyłączyć je na tym urządzeniu.</p>
              <p v-if="pushAllowed" class="setup-status" role="status">
                <ion-icon :icon="checkmarkCircle" aria-hidden="true" /> Zgoda zapisana. Powiadomienia włączą się po zakończeniu konfiguracji.
              </p>
              <p v-else-if="!isPushNativeApp" class="setup-hint">Powiadomienia możesz włączyć w aplikacji na iOS lub Androidzie.</p>
              <p v-else-if="pushPermission === 'denied'" class="setup-hint">Powiadomienia są zablokowane. Zgodę możesz zmienić w ustawieniach telefonu.</p>
              <button v-if="!pushAllowed && (isMobileUiPreview || (isPushNativeApp && pushPermission !== 'denied'))" type="button" class="dn-auth-btn dn-auth-btn--outline" :disabled="busy || !isPushNativeApp" @click="enablePush">
                {{ pushBusy ? 'Sprawdzanie…' : 'Zezwól na powiadomienia' }}
              </button>
            </div>

            <section v-else-if="telemetryChoice" class="dn-auth-card setup-card setup-telemetry" aria-label="Dobrowolne ustawienia prywatności">
              <label v-if="usageAnalytics.available || isMobileUiPreview" class="setup-telemetry-choice">
                <ion-icon :icon="barChartOutline" aria-hidden="true" />
                <span>
                  <strong>Analityka użytkowania</strong>
                  <span>Zbiorcze statystyki pomagają sprawdzić, które ekrany i funkcje są najczęściej używane. Nie zawierają imion ani adresów e-mail.</span>
                </span>
                <input v-model="telemetryChoice.analytics" type="checkbox" :disabled="busy || !usageAnalytics.available" />
              </label>
              <label v-if="diagnostics.available || isMobileUiPreview" class="setup-telemetry-choice">
                <ion-icon :icon="pulseOutline" aria-hidden="true" />
                <span>
                  <strong>Raporty diagnostyczne</strong>
                  <span>Pomagają wykrywać awarie i problemy z wydajnością. Zapisujemy je anonimowo, bez danych konta i treści z aplikacji.</span>
                </span>
                <input v-model="telemetryChoice.diagnostics" type="checkbox" :disabled="busy || !diagnostics.available" />
              </label>
              <p v-if="isMobileUiPreview" class="setup-hint">Te zgody możesz zmienić w aplikacji mobilnej.</p>
              <p v-else class="setup-hint">Możesz zakończyć bez zgody i w dowolnym momencie zmienić wybór w ustawieniach prywatności.</p>
              <button v-if="isMobileUiPreview || canEnableBothTelemetryOptions" type="button" class="dn-auth-btn dn-auth-btn--outline setup-telemetry-enable"
                :disabled="busy || !canEnableBothTelemetryOptions" @click="goNext({ analytics: true, diagnostics: true })">
                Włącz obie i zakończ
              </button>
            </section>
          </div>
          <DuoAccountDeletion v-if="step === 'profile'" />
        </main>
      </div>
    </ion-content>

    <ion-footer class="setup-footer ion-no-border">
      <div class="setup-footer-inner">
        <p v-if="error" class="dn-auth-alert dn-auth-alert--error" role="alert">{{ error }}</p>
        <p v-else-if="step === 'push' && !pushAllowed" class="setup-hint">Zgoda na powiadomienia jest opcjonalna.</p>
        <div class="setup-navigation">
          <button v-if="stepIndex > 0" type="button" class="dn-auth-btn dn-auth-btn--outline" :disabled="busy" @click="goBack">
            <ion-icon :icon="chevronBack" aria-hidden="true" /> Cofnij
          </button>
          <button type="button" class="dn-auth-btn" :disabled="busy" @click="goNext()">
            {{ nextLabel }}
            <ion-icon :icon="lastStep ? checkmark : chevronForward" aria-hidden="true" />
          </button>
        </div>
      </div>
    </ion-footer>
  </ion-page>
</template>

<script setup lang="ts">
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { useBackButton } from '@ionic/vue'
import { barChartOutline, checkmark, checkmarkCircle, chevronBack, chevronForward, pulseOutline } from 'ionicons/icons'
import { computed, nextTick, ref, watch } from 'vue'
import { normalizeGenderIdentity, type GenderIdentity, type GrammaticalGender } from '~/functions/src/duoGrammar'
import { GENDER_OPTIONS, GRAMMAR_OPTIONS } from '~/composables/duo/useGrammar'
import { loadFromStorage, saveToStorage } from '~/composables/duo/utils'
import { AVATAR_ACCEPT, AVATAR_MAX_FILE_MB } from '~/utils/avatarStorage'
import { featureSelectionUpdate, starterNestCards, type DuoFeature, type NestCard } from '~/utils/duoPersonalization'
import { translateAppError } from '~/utils/errorTranslator'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'
import { connectMusic, MUSIC_SERVICES, type MusicConnection } from '~/composables/useMusic'

const usageAnalytics = useDuoAnalytics()
const diagnostics = useDuoDiagnostics()
const allSteps = [
  { id: 'profile', label: 'Profil', icon: 'settings-profile', title: 'Twój profil', description: 'Ustaw, jak DuoNest ma się do Ciebie zwracać i jak widzi Cię druga osoba.' },
  { id: 'tabs', label: 'Zakładki', icon: 'shortcuts', title: 'Twoje zakładki', description: 'Wybierz funkcje do swojego menu. W każdej chwili możesz zmienić ten wybór w ustawieniach.' },
  { id: 'music', label: 'Muzyka', icon: 'music', title: 'Połącz muzykę', description: 'Pokaż drugiej osobie, czego słuchasz.' },
  { id: 'location', label: 'Lokalizacja', icon: 'location', title: 'Udostępniać lokalizację?', description: 'Możesz pokazywać swoją pozycję wyłącznie drugiej osobie w Waszym Gniazdku.' },
  { id: 'push', label: 'Powiadomienia', icon: 'settings-notifications', title: 'Włączyć powiadomienia?', description: 'Otrzymuj powiadomienia z Waszego Gniazdka na telefonie.' },
  { id: 'privacy', label: 'Prywatność', icon: 'settings-privacy', title: 'Pomóc ulepszać DuoNest?', description: 'Wybierz, czy chcesz pomagać w rozwijaniu aplikacji i naprawianiu usterek.' }
] as const
type Step = typeof allSteps[number]['id']
const steps = allSteps.filter(item => item.id !== 'privacy' || isMobileUiPreview || usageAnalytics.available || diagnostics.available)

const profileColors = [
  { hex: '#f080b3', label: 'Różowy' },
  { hex: '#fa9976', label: 'Brzoskwiniowy' },
  { hex: '#e9a934', label: 'Miodowy' },
  { hex: '#4fc5a0', label: 'Miętowy' },
  { hex: '#66b9eb', label: 'Błękitny' },
  { hex: '#b395ed', label: 'Lawendowy' }
]
const musicServices = MUSIC_SERVICES
const router = useRouter()
const { currentUser, currentUserAccentColor, isPaired, partnership, updateMyProfile, uploadMyAvatar, removeMyAvatar } = useDuoState()
const { onboardingStage, enabledFeatures } = useDuoPersonalization()
const { ownAvatarImage } = useDuoAvatars()
const { refreshMusicStatus, connectMusicUsername, setMusicService, errorMessage: musicError } = useMusic()
const { canStartLocation, localContinuousSharing, sharingError, startSharing, hasRememberedSharing, locationModeInfo,
  permissionState: locationPermission, openLocationSettings, refreshLocationStatus } = useDuoLocation()
const { isNativeApp: isPushNativeApp, permission: pushPermission, requestPermission,
  saveNativePushPreference, hasSavedNativePushForCurrentAccount } = usePushNotifications()

const progressKey = `duonest_onboarding:${currentUser.value.id}:${currentUser.value.partnership_id}`
const pushChoiceKey = `${progressKey}:push`
const startingFromProfile = onboardingStage.value === 'profile'
if (startingFromProfile) saveToStorage(pushChoiceKey, null)
const remembered = loadFromStorage<Step | null>(progressKey, null)
const tabsSaved = Array.isArray(currentUser.value.enabled_features)
const resumeStep = onboardingStage.value === 'features' ? (tabsSaved ? 'music' : 'tabs') : 'profile'
const rememberedStep = steps.find(item => item.id === remembered)?.id
const step = ref<Step>(!startingFromProfile && rememberedStep &&
  (tabsSaved || rememberedStep === 'profile' || rememberedStep === 'tabs') ? rememberedStep : resumeStep)
const stepIndex = computed(() => steps.findIndex(item => item.id === step.value))
const activeStep = computed(() => steps[stepIndex.value]!)
const lastStep = computed(() => stepIndex.value === steps.length - 1)
const content = ref<{ $el: HTMLIonContentElement } | null>(null)
const stepPanel = ref<HTMLElement | null>(null)

const name = ref(currentUser.value.name || '')
const gender = ref<GenderIdentity | null>(normalizeGenderIdentity(currentUser.value.gender))
const grammar = ref<GrammaticalGender | null>(GRAMMAR_OPTIONS.find(option => option.value === currentUser.value.grammatical_gender)?.value ?? null)
const color = ref(/^#[\da-f]{6}$/i.test(currentUserAccentColor.value) ? currentUserAccentColor.value : '#0284c7')
const customColorSelected = computed(() => !profileColors.some(swatch => swatch.hex === color.value.toLowerCase()))
const featureDraft = ref<DuoFeature[]>([...enabledFeatures.value])
const avatarInput = ref<HTMLInputElement | null>(null)
const avatarBusy = ref(false)
const musicLogin = ref('')
const showMusicLogin = ref(false)
const musicService = ref<string>('spotify')
const musicAccount = ref<MusicConnection | null>(null)
const musicBusy = ref(false)
const checkingMusic = ref(false)
const locationBusy = ref(false)
const locationAllowed = computed(() => canStartLocation.value && locationPermission.value !== 'denied' &&
  (localContinuousSharing.value || hasRememberedSharing('continuous')))
const needsAndroidLocationSettings = computed(() => Capacitor.getPlatform() === 'android' &&
  canStartLocation.value && (locationPermission.value === 'denied' ||
    (locationAllowed.value && locationPermission.value === 'whenInUse')))
const pushBusy = ref(false)
const pushChoice = ref(loadFromStorage(pushChoiceKey, false))
const pushAllowed = computed(() => isPushNativeApp.value && pushChoice.value && pushPermission.value !== 'denied')
type TelemetryChoice = { analytics: boolean; diagnostics: boolean }
const telemetryChoice = ref<TelemetryChoice>()
const hasSelectedTelemetry = computed(() => Boolean(telemetryChoice.value?.analytics || telemetryChoice.value?.diagnostics))
const canEnableBothTelemetryOptions = computed(() => usageAnalytics.available && diagnostics.available && !hasSelectedTelemetry.value)
const saving = ref(false)
const error = ref('')
const busy = computed(() => saving.value || avatarBusy.value || musicBusy.value || locationBusy.value || pushBusy.value ||
  (step.value === 'privacy' && usageAnalytics.saving.value))
const musicFormBusy = computed(() => busy.value || checkingMusic.value)
const returnedFromLastFm = computed(() => router.currentRoute.value.path === '/onboarding' && router.currentRoute.value.query.music === 'connected')
const nextLabel = computed(() => {
  if (saving.value) return 'Zapisywanie…'
  if (step.value === 'privacy') return hasSelectedTelemetry.value ? 'Zapisz wybór' : 'Zakończ bez zgody'
  if (lastStep.value) return 'Zakończ'
  if ((step.value === 'music' && !musicAccount.value) || (step.value === 'location' && !locationAllowed.value) ||
      (step.value === 'push' && !pushAllowed.value)) return 'Pomiń'
  return 'Dalej'
})

watch(step, current => {
  if (current === 'location') void refreshLocationStatus()
  if (current === 'privacy' && !telemetryChoice.value) {
    telemetryChoice.value = { analytics: usageAnalytics.enabled.value, diagnostics: diagnostics.enabled.value }
  }
}, { immediate: true })

watch([step, returnedFromLastFm], async ([current, connected]) => {
  if (current !== 'music' || (musicAccount.value && !connected) || checkingMusic.value) return
  checkingMusic.value = true
  try {
    const status = await refreshMusicStatus()
    if (status?.connected) {
      musicAccount.value = status
      musicService.value = status.music_service || 'spotify'
      if (connected) await addNestCard('music')
    }
  } catch (err) {
    error.value = translateAppError(err)
  } finally {
    checkingMusic.value = false
  }
}, { immediate: true })

async function openStep(next: Step) {
  error.value = ''
  step.value = next
  saveToStorage(progressKey, next)
  await nextTick()
  void content.value?.$el.scrollToTop(0)
  stepPanel.value?.focus({ preventScroll: true })
}

function goBack() {
  const previous = steps[stepIndex.value - 1]
  if (previous && !busy.value) void openStep(previous.id)
}

if (Capacitor.getPlatform() === 'android') {
  useBackButton(105, processNextHandler => {
    if (router.currentRoute.value.path !== '/onboarding') return processNextHandler()
    if (busy.value) return
    if (stepIndex.value > 0) goBack()
    else void App.minimizeApp()
  })
}

function pickAvatar(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void changeAvatar(file)
}

async function changeAvatar(file?: File) {
  if (busy.value) return
  error.value = ''
  avatarBusy.value = true
  try {
    if (file) await uploadMyAvatar(file)
    else await removeMyAvatar()
  } catch (err) {
    error.value = translateAppError(err)
  } finally {
    avatarBusy.value = false
  }
}

async function connectAccount() {
  const login = musicLogin.value.trim()
  if (musicFormBusy.value || (!musicAccount.value && !login)) return
  error.value = ''
  musicBusy.value = true
  try {
    if (!musicAccount.value) {
      if (!await connectMusicUsername(login)) {
        error.value = musicError.value || 'Nie udało się połączyć z Last.fm.'
        return
      }
      musicAccount.value = { connected: true, visible_to_partner: true, display_name: login }
    }
    if (!musicAccount.value.music_service) await addNestCard('music')
    if (await setMusicService(musicService.value)) {
      musicAccount.value.music_service = musicService.value
    } else {
      error.value = 'Nie udało się zapisać usługi muzycznej. Spróbuj ponownie.'
    }
  } catch (err) {
    error.value = translateAppError(err)
  } finally {
    musicBusy.value = false
  }
}

async function logInToLastFm() {
  if (musicFormBusy.value) return
  error.value = ''
  musicBusy.value = true
  try {
    if (!await connectMusic({ target: 'onboarding', service: musicService.value })) {
      error.value = musicError.value || 'Nie udało się otworzyć logowania do Last.fm.'
    }
  } finally {
    musicBusy.value = false
  }
}

async function addNestCard(card: NestCard) {
  const cards = currentUser.value.nest_cards ?? starterNestCards(enabledFeatures.value)
  if (!cards.includes(card)) await updateMyProfile({ nest_cards: [...cards, card] })
}

async function enableLocation() {
  if (busy.value) return
  error.value = ''
  locationBusy.value = true
  try {
    if (await startSharing() === false) return
    if (!locationAllowed.value) {
      error.value = sharingError.value || 'Nie udało się włączyć udostępniania lokalizacji.'
      return
    }
    await addNestCard('location')
  } catch (err) {
    error.value = translateAppError(err)
  } finally {
    locationBusy.value = false
  }
}

async function manageAndroidLocationPermission() {
  if (busy.value) return
  error.value = ''
  locationBusy.value = true
  try {
    await openLocationSettings()
  } catch (err) {
    error.value = translateAppError(err)
  } finally {
    locationBusy.value = false
  }
}

async function enablePush() {
  if (busy.value || !isPushNativeApp.value) return
  error.value = ''
  pushBusy.value = true
  try {
    pushChoice.value = await requestPermission({ deferRegistration: true })
    saveToStorage(pushChoiceKey, pushChoice.value)
    if (!pushChoice.value && pushPermission.value !== 'denied') {
      error.value = 'Zgoda na powiadomienia nie została zapisana. Możesz spróbować ponownie lub zakończyć konfigurację.'
    }
  } finally {
    pushBusy.value = false
  }
}

async function goNext(telemetryOverride?: TelemetryChoice) {
  if (busy.value) return
  error.value = ''
  const partnershipId = partnership.value?.id
  if (!isPaired.value || !partnershipId) {
    await navigateTo('/pairing', { replace: true })
    return
  }
  if (step.value === 'profile' && !name.value.trim()) {
    error.value = 'Podaj imię lub pseudonim.'
    return
  }

  const next = steps[stepIndex.value + 1]
  saving.value = true
  try {
    if (step.value === 'profile') {
      const saved = await updateMyProfile({
        name: name.value.trim(),
        avatar_color: color.value,
        gender: gender.value,
        grammatical_gender: grammar.value,
        ...(onboardingStage.value === 'profile' ? { onboarding_stage: 'features' } : {})
      })
      if (!saved) throw new Error('Nie udało się zapisać profilu.')
    }
    if (step.value === 'tabs' && !await updateMyProfile(featureSelectionUpdate(featureDraft.value))) {
      throw new Error('Nie udało się zapisać zakładek.')
    }
    if (next) {
      await openStep(next.id)
      return
    }
    const choice = telemetryOverride ?? telemetryChoice.value
    if (choice) {
      await Promise.all([
        usageAnalytics.available && choice.analytics !== usageAnalytics.enabled.value
          ? usageAnalytics.setEnabled(choice.analytics) : undefined,
        diagnostics.available && choice.diagnostics !== diagnostics.enabled.value
          ? diagnostics.setEnabled(choice.diagnostics) : undefined
      ])
    }
    const cards = currentUser.value.nest_cards ?? starterNestCards(enabledFeatures.value)
    // Firebase Messaging can register only after Firestore confirms completion.
    if (isPushNativeApp.value && (pushChoice.value || !hasSavedNativePushForCurrentAccount())) {
      saveNativePushPreference(pushAllowed.value)
    }
    const saved = await updateMyProfile({
      nest_cards: locationAllowed.value && !cards.includes('location') ? [...cards, 'location'] : cards,
      onboarding_stage: 'complete',
      onboarding_partnership_id: partnershipId
    })
    if (!saved) throw new Error('Nie udało się zakończyć konfiguracji.')
    saveToStorage(progressKey, null)
    saveToStorage(pushChoiceKey, null)
    await navigateTo('/tabs/nest', { replace: true })
  } catch (err) {
    error.value = translateAppError(err)
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.setup-body { container-type: inline-size; }
.setup-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.setup-count { color: var(--dn-accent-ink); font-size: 13px; font-weight: 750; }
.setup-progress {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 6.5rem), 1fr));
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
.setup-progress li {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 8px 6px 9px;
  border-bottom: 3px solid var(--dn-line);
  border-radius: 15px 15px 6px 6px;
  color: var(--dn-muted);
  font-size: .75rem;
  font-weight: 650;
}
.setup-progress li.reached { border-color: var(--dn-accent-press); }
.setup-progress li[aria-current="step"] {
  color: var(--dn-accent-ink);
  border-color: var(--dn-accent-ink);
  background: var(--dn-accent);
}
.setup-progress .nest-icon { font-size: 16px; }
.setup-progress-label {
  text-align: center;
  white-space: nowrap;
}
@container (min-width: 18rem) {
  .setup-progress { grid-template-columns: repeat(3, minmax(max-content, 1fr)); }
}
@container (min-width: 28rem) {
  .setup-progress { grid-template-columns: repeat(var(--setup-columns), minmax(max-content, 1fr)); }
}
.setup-step, .setup-card { display: grid; gap: 12px; }
.setup-step:focus { outline: none; }
@media (prefers-reduced-motion: no-preference) {
  .setup-step { animation: setup-enter 180ms ease-out; }
}
@keyframes setup-enter {
  from { opacity: 0; transform: translateY(5px); }
  to { opacity: 1; transform: translateY(0); }
}
.setup-card > p { margin: 0; color: var(--dn-ink-soft); line-height: 1.5; }
.setup-card a { color: var(--dn-accent-ink); text-decoration: underline; }
.setup-card > .dn-auth-btn { width: 100%; }
.setup-telemetry { gap: 0; }
.setup-telemetry-choice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 12px;
  align-items: start;
  padding: 14px 0;
  border-bottom: 1px solid var(--dn-line);
  color: var(--dn-ink);
  cursor: pointer;
}
.setup-telemetry-choice:first-child { padding-top: 0; }
.setup-telemetry-choice ion-icon { margin-top: 2px; font-size: 20px; }
.setup-telemetry-choice strong { display: block; margin-bottom: 4px; }
.setup-telemetry-choice span span { display: block; color: var(--dn-ink-soft); font-size: 14px; line-height: 1.45; }
.setup-telemetry-choice input { width: 20px; height: 20px; margin: 0; accent-color: var(--dn-ink); }
.setup-telemetry .setup-hint { margin-top: 12px; }
.setup-telemetry .setup-telemetry-enable { margin: 14px 0 0; }
.setup-avatar-row { display: flex; align-items: center; gap: 12px; }
.setup-avatar {
  display: grid;
  place-items: center;
  width: 64px;
  aspect-ratio: 1;
  flex: none;
  overflow: hidden;
  border-radius: 50%;
  background: color-mix(in srgb, var(--profile-color) 22%, var(--dn-bg));
  border: 2px solid var(--profile-color);
  font-size: 25px;
  font-weight: 750;
}
.setup-avatar img { width: 100%; height: 100%; object-fit: cover; }
.setup-avatar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.setup-avatar-actions strong, .setup-avatar-actions > small { flex-basis: 100%; }
.setup-avatar-actions small, .setup-group small { color: var(--dn-muted); font-weight: 500; }
.setup-avatar-actions .setup-small-button, .setup-avatar-actions .setup-remove { min-height: 44px; margin: 0; }
.setup-avatar-actions .setup-remove { padding-inline: 4px; }
.setup-group { padding: 0; margin: 0; border: 0; min-width: 0; }
.setup-group legend, .setup-group > label[for] { display: block; margin-bottom: 6px; font-weight: 700; }
.setup-options, .setup-platforms { display: flex; flex-wrap: wrap; gap: 6px; }
.setup-colors { display: grid; grid-template-columns: repeat(6, minmax(0, 44px)); gap: 4px; }
.setup-color {
  display: grid;
  place-items: center;
  min-height: 44px;
  padding: 0 3px;
  border-radius: 12px;
  background: transparent;
  color: var(--dn-ink);
}
.setup-color-swatch {
  display: grid;
  place-items: center;
  width: min(100%, 32px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--swatch);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dn-ink) 12%, transparent);
}
.setup-color[aria-pressed="true"] .setup-color-swatch {
  outline: 1px solid var(--dn-accent-ink);
  outline-offset: 2px;
}
.setup-custom-color { margin-top: 6px; }
.setup-color:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: 1px;
}
.setup-option, .setup-select {
  min-height: 44px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-field);
  color: var(--dn-ink);
  font: inherit;
}
.setup-option { --dn-button-surface: var(--dn-button-state, var(--dn-bg)); display: flex; align-items: center; gap: 5px; padding: 5px 9px; font-size: 13px; }
.setup-select { width: 100%; padding: 6px 10px; }
.setup-select:focus-visible { outline: 2px solid var(--dn-accent-ink); }
.setup-platform {
  --dn-button-surface: var(--dn-button-state, var(--dn-soft));
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 36px;
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 650;
}
.setup-music-alternative { justify-self: center; min-height: 36px; }
.setup-card .setup-status {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 10px;
  border-radius: 14px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
}
.setup-status ion-icon { flex: none; }
.setup-card .setup-hint, .setup-hint { margin: 0; color: var(--dn-muted); font-size: 13px; }
.setup-footer { background: var(--dn-bg); border-top: 1px solid var(--dn-line); }
.setup-footer-inner {
  display: grid;
  gap: 7px;
  width: min(100%, 480px);
  margin-inline: auto;
  padding: 9px 16px max(9px, env(safe-area-inset-bottom));
}
.setup-footer-inner .dn-auth-alert { margin: 0; }
.setup-navigation { display: flex; gap: 8px; }
.setup-navigation .dn-auth-btn { gap: 5px; margin: 0; width: auto; }
.setup-navigation .dn-auth-btn:last-child { flex: 1; }
</style>
