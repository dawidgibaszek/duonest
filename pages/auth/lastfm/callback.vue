<template>
  <ion-page>
    <ion-content :fullscreen="true">
      <div class="lastfm-callback-page dn-auth-page--entry">
        <div class="callback-card">
          <div class="logo-wrap">
            <DuoMusicLogo service="lastfm" size="large" />
          </div>

          <template v-if="appReturnUrl">
            <h3 class="status-title">Wróć do DuoNest</h3>
            <p class="status-desc">Dokończ połączenie z Last.fm w aplikacji.</p>
            <a :href="appReturnUrl" class="dn-auth-btn">Otwórz DuoNest</a>
          </template>

          <template v-else-if="status === 'loading'">
            <ion-spinner name="crescent" class="status-spinner" />
            <h3 class="status-title">Łączenie z Last.fm...</h3>
            <p class="status-desc">Weryfikujemy Twoją sesję w Last.fm, za moment wrócisz do aplikacji.</p>
          </template>

          <!-- State 2: Success -->
          <template v-else-if="status === 'success'">
            <div class="icon-circle success">
              <ion-icon :icon="ioniconsCheckmark" />
            </div>
            <h3 class="status-title">Połączono pomyślnie!</h3>
            <p class="status-desc">
              Zalogowano jako <strong>{{ username }}</strong>. Wracamy do aplikacji...
            </p>

            <button type="button" class="primary-btn" @click="returnToFlow(true)">
              Przejdź do aplikacji
            </button>
          </template>

          <!-- State 3: Error -->
          <template v-else>
            <div class="icon-circle error">
              <ion-icon :icon="ioniconsAlertCircleOutline" />
            </div>
            <h3 class="status-title">{{ exchanged ? 'Nie udało się zapisać usługi' : 'Nie udało się połączyć' }}</h3>
            <p class="status-desc error-text">{{ errorMessage }}</p>

            <div class="actions-row">
              <button v-if="result?.token && pending" type="button" class="retry-btn" @click="executeExchange">
                Ponów próbę
              </button>
              <button type="button" class="return-btn" @click="returnToFlow(exchanged)">
                Wróć do aplikacji
              </button>
            </div>
          </template>
        </div>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { appErrorWithMessage, translateAppError } from '~/utils/errorTranslator'
import { Capacitor } from '@capacitor/core'
import { ref, onMounted, watch } from 'vue'
import DuoMusicLogo from '~/components/DuoMusicLogo.vue'
import { useMusic } from '~/composables/useMusic'
import { clearLastFmLogin, lastFmAppReturnUrl, pendingLastFmLogin, readLastFmReturn } from '~/utils/lastFmLogin'

const router = useRouter()
const { query, fullPath } = router.currentRoute.value
const result = readLastFmReturn(query.state, query.token)
const appReturnUrl = !Capacitor.isNativePlatform() && query.native === '1' && result ? lastFmAppReturnUrl(result) : ''
const pending = result && !appReturnUrl ? pendingLastFmLogin(result.state) : null
const auth = appReturnUrl ? null : useDuoState()
const { refreshMusicStatus, setMusicService } = useMusic()

const status = ref<'loading' | 'success' | 'error'>('loading')
const username = ref('')
const exchanged = ref(false)
const errorMessage = ref('')

function returnToFlow(connected: boolean) {
  if (router.currentRoute.value.fullPath !== fullPath) return
  if (pending) clearLastFmLogin(pending.state)
  const path = pending?.target === 'onboarding' ? '/onboarding' : '/tabs/nest'
  return navigateTo({ path, query: { music: connected ? 'connected' : 'profile' } }, { replace: true })
}

async function executeExchange() {
  status.value = 'loading'
  errorMessage.value = ''
  if (!result?.token || !pending || !pendingLastFmLogin(pending.state) || !auth) {
    status.value = 'error'
    errorMessage.value = 'Rozpocznij logowanie do Last.fm ponownie w DuoNest.'
    return
  }

  try {
    const client = getFirebaseBridge()
    const { data } = await client.auth.getSession()
    const session = data?.session
    if (!session || session.user?.id !== pending.uid || !session.access_token) {
      throw appErrorWithMessage('Zaloguj się na konto, z którego rozpoczęto łączenie z Last.fm.')
    }

    // The Last.fm token is single-use. A failed preference save can be retried on its own.
    if (!exchanged.value) {
      const res = await $fetch<{ success: boolean; username?: string }>('/api/lastfm/callback', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: { token: result.token },
        timeout: 10000
      })
      if (!res?.success) throw new Error('Nie udało się zweryfikować konta Last.fm.')
      username.value = res.username || ''
      exchanged.value = true
    }
    if (client.auth.currentUser?.uid !== pending.uid || !pendingLastFmLogin(pending.state)) {
      throw appErrorWithMessage('Sesja logowania się zmieniła. Rozpocznij łączenie ponownie.')
    }
    if (pending.service) {
      // Onboarding reads the final connection itself on return.
      if (!await setMusicService(pending.service, { refresh: pending.target !== 'onboarding' })) {
        throw appErrorWithMessage('Konto Last.fm jest połączone. Ponów zapis wybranej usługi muzycznej.')
      }
    } else {
      await refreshMusicStatus(true)
    }
    status.value = 'success'
    await returnToFlow(true)
  } catch (err: any) {
    status.value = 'error'
    errorMessage.value = translateAppError(err, 'Nie udało się połączyć z Last.fm. Spróbuj ponownie.')
  }
}

onMounted(() => {
  if (!auth) return
  auth.initializeClientState()
  // A cold start can outlast the browser handoff. Keep the return route until the profile is ready.
  if (!auth.isAuthLoading.value) void executeExchange()
  else {
    const stop = watch(auth.isAuthLoading, loading => {
      if (loading) return
      stop()
      if (router.currentRoute.value.fullPath === fullPath) void executeExchange()
    })
  }
})
</script>

<style scoped>
.lastfm-callback-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--dn-canvas);
}

.callback-card {
  width: 100%;
  max-width: 380px;
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  padding: 32px 24px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-shadow: 0 4px 12px rgba(28, 27, 25, 0.05);
}

.logo-wrap {
  width: 54px;
  height: 54px;
  border-radius: 14px;
  background: #f8f9fb;
  border: 1px solid var(--dn-line);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 20px;
}

.status-spinner {
  width: 36px;
  height: 36px;
  color: #1c1b19;
  margin-bottom: 16px;
}

.icon-circle {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  margin-bottom: 16px;
}

.icon-circle.success {
  background: #f7f8fa;
  color: #838383;
}

.icon-circle.error {
  background: #f3f4f6;
  color: #c2412d;
}

.status-title {
  margin: 0 0 8px 0;
  font-size: 18px;
  font-weight: 700;
  color: #1c1b19;
}

.status-desc {
  margin: 0 0 16px 0;
  font-size: 13.5px;
  color: #737373;
  line-height: 1.5;
}

.error-text {
  color: #c2412d;
}

.primary-btn {
  background: #1c1b19;
  color: #ffffff;
  border: none;
  border-radius: 12px;
  padding: 10px 22px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  margin-top: 6px;
  transition: opacity 0.15s ease;
}

.primary-btn:active {
  opacity: 0.85;
}

.actions-row {
  width: 100%;
  display: flex;
  gap: 8px;
  margin-top: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

.retry-btn {
  background: #1c1b19;
  color: #ffffff;
  border: none;
  border-radius: 12px;
  padding: 10px 18px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s ease;
}

.retry-btn:active {
  opacity: 0.85;
}

.return-btn {
  background: #f2f3f5;
  color: #404040;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  padding: 10px 18px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease;
}

.return-btn:active {
  background: #e5e6e8;
}
</style>
