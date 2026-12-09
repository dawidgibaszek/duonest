<template>
  <ion-page>
    <ion-content :fullscreen="true" class="dn-auth-content">
      <div class="dn-auth-page dn-auth-page--entry">
        <main class="welcome-shell">
          <div class="welcome-showcase">
            <DuoAuthBrand />
            <DuoAuthHero :tiles="heroTiles" class="welcome-art" />
          </div>

          <div class="dn-auth-card welcome-card">
            <header class="welcome-heading">
              <h1 class="dn-auth-title">Wasze wspólne Gniazdko</h1>
              <p class="dn-auth-subtitle">
                Zakupy, plany i małe gesty w jednym miejscu dla Was dwojga.
              </p>
            </header>

            <section v-if="deletionStatus" class="deletion-notice">
              <p role="status">{{ deletionStatus }}</p>
              <a v-if="deletionLink" :href="deletionLink" target="_blank" rel="noopener noreferrer">Sprawdź status usunięcia konta</a>
            </section>
            <div class="welcome-actions">
              <button type="button" class="dn-auth-btn" @click="goTo('register')">
                Załóż konto
              </button>
              <button type="button" class="dn-auth-btn dn-auth-btn--outline" @click="goTo('login')">
                Mam już konto
              </button>
            </div>
          </div>
        </main>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  heart as ioniconsHeart,
  cart as ioniconsCart,
  calendar as ioniconsCalendar,
  film as ioniconsFilm,
  restaurant as ioniconsRestaurant
} from 'ionicons/icons'
import type { DuoAuthHeroTile } from '~/components/DuoAuthHero.vue'
import {
  ACCOUNT_DELETION_RECEIPT_KEY, accountDeletionDate, accountDeletionStatusUrl, isAccountDeletionReceipt,
  type AccountDeletionResult
} from '~/utils/accountDeletion'

const deletionStatus = ref('')
const deletionLink = ref('')
let deletionCheck: number | undefined
let welcomeActive = true

async function checkDeletion(receipt: string, attempt = 0) {
  try {
    const response = await fetch('/api/account/deletion-status', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receipt })
    })
    if (!welcomeActive) return
    if (response.status === 404) {
      localStorage.removeItem(ACCOUNT_DELETION_RECEIPT_KEY)
      deletionStatus.value = ''
      deletionLink.value = ''
      return
    }
    if (response.ok && (await response.json()).status === 'complete') {
      localStorage.removeItem(ACCOUNT_DELETION_RECEIPT_KEY)
      deletionStatus.value = 'Twoje konto zostało usunięte.'
      return
    }
  } catch (_) {}
  if (welcomeActive && attempt < 7) deletionCheck = window.setTimeout(() => { void checkDeletion(receipt, attempt + 1) }, 8000)
}

onMounted(() => {
  try {
    const raw = localStorage.getItem(ACCOUNT_DELETION_RECEIPT_KEY)
    if (!raw) return
    const result = JSON.parse(raw) as AccountDeletionResult
    if (result.deleted) {
      deletionStatus.value = 'Twoje konto zostało usunięte.'
      localStorage.removeItem(ACCOUNT_DELETION_RECEIPT_KEY)
    } else if (result.pending) {
      const expected = accountDeletionDate(result.expectedBy)
      deletionStatus.value = expected && Date.parse(result.expectedBy ?? '') > Date.now()
        ? `Przyjęliśmy prośbę o usunięcie konta. Przewidywany termin to ${expected}.`
        : 'Przyjęliśmy prośbę o usunięcie konta. Sprawdź aktualny status.'
      if (isAccountDeletionReceipt(result.receipt)) {
        deletionLink.value = accountDeletionStatusUrl(result.receipt)
        void checkDeletion(result.receipt)
      } else {
        localStorage.removeItem(ACCOUNT_DELETION_RECEIPT_KEY)
      }
    }
  } catch (_) {}
})
onBeforeUnmount(() => {
  welcomeActive = false
  if (deletionCheck !== undefined) window.clearTimeout(deletionCheck)
})

const heroTiles: DuoAuthHeroTile[] = [
  { icon: ioniconsHeart, color: 'var(--dn-icon-rose)' },
  { icon: ioniconsCart, color: 'var(--dn-icon-mint)' },
  { icon: ioniconsCalendar, color: 'var(--dn-icon-sky)' },
  { icon: ioniconsFilm, color: 'var(--dn-icon-lilac)' },
  { icon: ioniconsRestaurant, color: 'var(--dn-icon-honey)' }
]

const goTo = (mode: 'login' | 'register') => {
  navigateTo(mode === 'register' ? '/register' : '/login')
}
</script>

<style scoped>
.deletion-notice {
  padding: 12px 16px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-soft);
}

.deletion-notice p { margin: 0; }
.deletion-notice a { display: inline-flex; align-items: center; min-height: 44px; color: var(--dn-ink); }

.welcome-shell {
  width: min(100%, 480px);
  display: grid;
  gap: 12px;
  margin: auto;
  padding: calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 20px);
}

.welcome-showcase {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--dn-line);
  border-radius: 30px;
  background: radial-gradient(ellipse at 82% 5%, var(--dn-soft), transparent 64%), var(--dn-accent);
}

.welcome-showcase .welcome-art {
  --tile: clamp(48px, 16vw, 82px);
  height: clamp(160px, 50vw, 248px);
  padding: 0;
  background: transparent;
  border-radius: 0;
  overflow: visible;
}

.welcome-art :deep(.dn-hero-scatter::before) { display: none; }
.welcome-art :deep(.dn-hero-tile) {
  border: 1px solid var(--dn-bg);
  background: color-mix(in srgb, var(--dn-icon-fill) var(--dn-tint-share), var(--dn-bg));
  box-shadow: 0 8px 22px -16px var(--dn-accent-ink);
}

.welcome-card {
  display: grid;
  align-content: center;
  gap: 22px;
  padding: clamp(18px, 5vw, 32px);
}

.welcome-heading .dn-auth-title {
  max-width: 13ch;
  font-family: var(--ion-font-family);
  font-size: clamp(32px, 8vw, 46px);
  font-weight: 750;
  letter-spacing: -.055em;
}
.welcome-heading .dn-auth-subtitle { margin-inline: 0; }

.welcome-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

@media (min-width: 760px) {
  .welcome-shell { width: min(100%, 890px); grid-template-columns: 1fr 1fr; gap: 16px; }
  .welcome-showcase { display: flex; flex-direction: column; }
  .welcome-showcase .welcome-art { flex: 1; min-height: 235px; }
}
</style>
