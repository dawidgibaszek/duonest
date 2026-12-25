<template>
  <ion-page>
    <ion-content :fullscreen="true" class="dn-auth-content">
      <DuoAuthHero
        title="Wasze wspólne Gniazdko"
        description="Zakupy, plany i małe gesty w jednym miejscu dla Was dwojga."
      >
        <section v-if="deletionStatus" class="deletion-notice">
          <p role="status">{{ deletionStatus }}</p>
          <a v-if="deletionLink" :href="deletionLink" target="_blank" rel="noopener noreferrer">Sprawdź status usunięcia konta</a>
        </section>
        <div class="dn-auth-stack">
          <button type="button" class="dn-auth-btn" @click="goTo('register')">
            Załóż konto
          </button>
          <button type="button" class="dn-auth-btn dn-auth-btn--outline" @click="goTo('login')">
            Mam już konto
          </button>
        </div>
      </DuoAuthHero>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { SESSION_EXPIRED_NOTICE } from '~/composables/duo/useAuthSession'
import {
  ACCOUNT_DELETION_RECEIPT_KEY, accountDeletionDate, accountDeletionStatusUrl, isAccountDeletionReceipt,
  type AccountDeletionResult
} from '~/utils/accountDeletion'

const { triggerToast } = useDuoState()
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
    if (sessionStorage.getItem(SESSION_EXPIRED_NOTICE)) {
      sessionStorage.removeItem(SESSION_EXPIRED_NOTICE)
      triggerToast('Sesja wygasła', { type: 'warning' })
    }
  } catch { /* Storage may be disabled. */ }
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

const goTo = (mode: 'login' | 'register') => {
  navigateTo(mode === 'register' ? '/register' : '/login')
}
</script>

<style scoped>
.deletion-notice {
  margin-bottom: 16px;
  padding: 12px 16px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-soft);
}

.deletion-notice p { margin: 0; }
.deletion-notice a { display: inline-flex; align-items: center; min-height: 44px; color: var(--dn-ink); }

</style>
