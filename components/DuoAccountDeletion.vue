<template>
  <div class="account-deletion">
    <button
      v-if="!open"
      ref="trigger"
      type="button"
      :class="outlined ? 'dn-button-secondary is-destructive account-deletion-button' : 'dn-button-link account-deletion-link'"
      @click="showConfirmation"
    >
      <ion-icon v-if="outlined" :icon="ioniconsTrashOutline" aria-hidden="true" />
      Usuń konto
    </button>
    <form v-else class="account-deletion-form" :aria-labelledby="titleId" @submit.prevent="submit">
      <h3 :id="titleId" ref="title" tabindex="-1">Trwale usunąć konto?</h3>
      <p>Usuniemy Twój profil i dane konta. Jeśli masz Gniazdko, zostanie ono usunięte wraz ze wspólnymi danymi. Druga osoba zachowa swoje konto.</p>
      <p>Zazwyczaj usuwanie kończy się w ciągu 24 godzin. Po przyjęciu prośby otrzymasz link do sprawdzenia jej statusu.</p>
      <label v-if="provider === 'password'" class="account-deletion-field">
        Obecne hasło
        <input v-model="password" type="password" autocomplete="current-password" maxlength="4096" required :disabled="busy" />
      </label>
      <p v-else-if="provider">Potwierdź tożsamość przez {{ provider === 'apple' ? 'Apple' : 'Google' }}.</p>
      <p v-if="error" class="dn-auth-alert dn-auth-alert--error" role="alert">{{ error }}</p>
      <p v-if="busy" role="status">Trwa potwierdzanie i usuwanie konta.</p>
      <div class="account-deletion-actions">
        <button type="button" class="dn-button-secondary" :disabled="busy" @click="cancel">Anuluj</button>
        <button type="submit" class="dn-button-link account-deletion-link" :disabled="busy || !provider || (provider === 'password' && !password)">
          Usuń konto na stałe
        </button>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import { getFirebaseBridge, type AccountDeletionProvider } from '~/composables/useFirebaseBridge'
import { translateAppError } from '~/utils/errorTranslator'

defineProps<{ outlined?: boolean }>()

const { deleteUserAccount } = useDuoState()
const titleId = useId()
const title = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const open = ref(false)
const busy = ref(false)
const provider = ref<AccountDeletionProvider | null>(null)
const password = ref('')
const error = ref('')

async function showConfirmation() {
  provider.value = getFirebaseBridge().accountDeletionProvider()
  error.value = provider.value ? '' : 'Zaloguj się ponownie, żeby usunąć konto.'
  open.value = true
  await nextTick()
  title.value?.focus()
}

async function cancel() {
  password.value = ''
  error.value = ''
  open.value = false
  await nextTick()
  trigger.value?.focus()
}

async function submit() {
  if (busy.value || !provider.value) return
  busy.value = true
  error.value = ''
  try {
    await deleteUserAccount(password.value)
  } catch (failure) {
    error.value = translateAppError(failure, 'Nie udało się potwierdzić usunięcia konta. Jeśli nadal możesz się zalogować, spróbuj ponownie.')
  } finally {
    password.value = ''
    busy.value = false
  }
}
</script>

<style scoped>
.account-deletion {
  text-align: start;
}

.account-deletion-button {
  --dn-button-surface: var(--dn-bg);
  width: 100%;
  border: 1px solid color-mix(in srgb, var(--dn-danger) 35%, var(--dn-bg));
}

.account-deletion-button:active {
  --dn-button-surface: color-mix(in srgb, var(--dn-danger) 8%, var(--dn-bg));
}

.account-deletion-button ion-icon {
  font-size: 18px;
}

.account-deletion-link {
  --dn-button-ink: var(--dn-danger);
  min-height: 44px;
  padding: 8px 0;
  color: var(--dn-danger);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.account-deletion-link:disabled {
  opacity: 0.55;
}

.account-deletion-form,
.account-deletion-field {
  display: grid;
  gap: 8px;
}

.account-deletion-form {
  color: var(--dn-ink);
}

.account-deletion-form h3,
.account-deletion-form p {
  margin: 0;
}

.account-deletion-form h3 {
  font-size: 1.05rem;
}

.account-deletion-field input {
  width: 100%;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-bg);
  color: var(--dn-ink);
}

.account-deletion-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
</style>
