<template>
  <div class="community-safety">
    <template v-if="partnershipId">
      <div>
        <button type="button" class="community-row dn-local-button-colors" :disabled="busy" @click="startReport('content')">
          <ion-icon :icon="documentTextOutline" aria-hidden="true" />
          Zgłoś treść
        </button>
        <button type="button" class="community-row dn-local-button-colors" :disabled="busy" @click="startReport('person')">
          <ion-icon :icon="flagOutline" aria-hidden="true" />
          Zgłoś osobę
        </button>
        <button type="button" class="community-row community-row--danger dn-local-button-colors" :disabled="busy" @click="block">
          <ion-icon :icon="banOutline" aria-hidden="true" />
          Zablokuj kontakt
        </button>
      </div>
      <form v-if="kind" class="community-report" :aria-label="kind === 'content' ? 'Zgłoszenie treści' : 'Zgłoszenie osoby'" @submit.prevent="report">
        <label v-if="kind === 'content'">
          Miejsce w aplikacji
          <select v-model="area" :disabled="busy" required>
            <option value="profile">Profil lub zdjęcie</option>
            <option value="drawing">Rysunek</option>
            <option value="note">Gest lub notatka</option>
            <option value="lists">Lista, plan lub zadanie</option>
            <option value="other">Inne miejsce</option>
          </select>
        </label>
        <label>
          Powód zgłoszenia
          <select v-model="reason" :disabled="busy" required>
            <option value="" disabled>Wybierz powód</option>
            <option value="harassment">Nękanie lub groźby</option>
            <option value="sexual">Treść intymna lub seksualna</option>
            <option value="violence">Przemoc lub mowa nienawiści</option>
            <option value="privacy">Naruszenie prywatności</option>
            <option value="other">Inny powód</option>
          </select>
        </label>
        <label>
          {{ kind === 'content' ? 'Opisz treść i wskaż, gdzie ją znajdziemy' : 'Opisz, co się stało (opcjonalnie)' }}
          <textarea v-model="details" maxlength="1000" :required="kind === 'content'" :disabled="busy" rows="3" />
        </label>
        <p>Opis trafi do osoby obsługującej zgłoszenia DuoNest.</p>
        <div class="community-actions">
          <button type="button" class="dn-button-secondary" :disabled="busy" @click="kind = null">Anuluj</button>
          <button type="submit" class="dn-button-primary" :disabled="busy || !reason || (kind === 'content' && !details.trim())">Wyślij zgłoszenie</button>
        </div>
      </form>
    </template>
    <details @toggle="loadBlocks">
      <summary class="community-row">
        <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
        Zablokowane osoby
        <ion-icon class="community-chevron" :icon="chevronDownOutline" aria-hidden="true" />
      </summary>
      <p v-if="loading" role="status">Wczytywanie…</p>
      <ul v-else-if="blocks.length">
        <li v-for="person in blocks" :key="person.id">
          <span>{{ person.name || 'Konto DuoNest' }}</span>
          <button type="button" class="dn-button-secondary" :disabled="busy" @click="unblock(person.id)">Odblokuj</button>
        </li>
      </ul>
      <p v-else-if="!error">Lista jest pusta.</p>
    </details>
    <p v-if="error" class="community-message" role="alert">{{ error }}</p>
    <p v-if="message" class="community-message" role="status">{{ message }}</p>
  </div>
</template>

<script setup lang="ts">
import { banOutline, chevronDownOutline, documentTextOutline, flagOutline, lockClosedOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { useConfirm } from '~/composables/useConfirm'
import { useDuoState } from '~/composables/useDuoState'

const props = defineProps<{ partnershipId?: string }>()
const { disconnectPartnership } = useDuoState()
const { confirm } = useConfirm()
const busy = ref(false)
const loading = ref(false)
const kind = ref<'person' | 'content' | null>(null)
const area = ref('profile')
const reason = ref('')
const details = ref('')
const requestId = ref('')
const blocks = ref<{ id: string; name: string }[]>([])
const error = ref('')
const message = ref('')

function startReport(value: 'person' | 'content') {
  kind.value = value
  area.value = 'profile'
  reason.value = ''
  details.value = ''
  requestId.value = crypto.randomUUID()
  error.value = ''
  message.value = ''
}

async function report() {
  if (!props.partnershipId || !kind.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await getFirebaseBridge().callApi('/api/community', {
      action: 'report', kind: kind.value, area: area.value, reason: reason.value,
      details: details.value, partnershipId: props.partnershipId, requestId: requestId.value
    })
    kind.value = null
    details.value = ''
    message.value = 'Zgłoszenie przyjęte.'
  } catch {
    error.value = 'Nie udało się wysłać zgłoszenia. Spróbuj ponownie.'
  } finally {
    busy.value = false
  }
}

async function block() {
  const pid = props.partnershipId
  if (!pid || busy.value) return
  const confirmed = await confirm({
    title: 'Zablokować kontakt?',
    message: 'DuoNest rozłączy Wasze konta, zakończy udostępnianie danych i uniemożliwi ponowne połączenie. Blokadę możesz później cofnąć.',
    confirmText: 'Zablokuj', type: 'danger', icon: 'warning'
  })
  if (!confirmed || pid !== props.partnershipId) return
  busy.value = true
  try {
    await disconnectPartnership(pid)
  } finally {
    busy.value = false
  }
}

async function loadBlocks(event: Event) {
  if (!(event.currentTarget as HTMLDetailsElement).open) return
  loading.value = true
  error.value = ''
  try {
    const response = await getFirebaseBridge().callApi<{ blocks: typeof blocks.value }>('/api/community', { action: 'blocks' })
    blocks.value = response.blocks
  } catch {
    error.value = 'Nie udało się otworzyć listy blokad. Zamknij ją i otwórz ponownie.'
  } finally {
    loading.value = false
  }
}

async function unblock(id: string) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await getFirebaseBridge().callApi('/api/community', { action: 'unblock', id })
    blocks.value = blocks.value.filter(person => person.id !== id)
    message.value = 'Blokada została cofnięta.'
  } catch {
    error.value = 'Nie udało się cofnąć blokady.'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.community-report, .community-report label { display: grid; gap: .55rem; min-width: 0; }
.community-safety p { margin: 0; }
.community-actions { display: flex; flex-wrap: wrap; gap: .45rem; }
.community-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 4px 8px;
  border: 0;
  border-top: 1px solid var(--dn-line);
  background: transparent;
  color: var(--dn-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  text-align: start;
  cursor: pointer;
}
.community-row--danger { color: var(--dn-danger); }
.community-row:disabled { opacity: .45; cursor: default; }
.community-row:is(:hover, :active):not(:disabled) { background: var(--dn-soft); }
.community-row:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
.community-row ion-icon { flex: none; font-size: 16px; }
.community-row::-webkit-details-marker { display: none; }
.community-chevron { margin-inline-start: auto; }
details[open] .community-chevron { transform: rotate(180deg); }
.community-safety details > p { padding: 0 8px 8px 32px; color: var(--dn-muted); font-size: .875rem; }
.community-safety ul { list-style: none; padding: 0; margin: 0; }
.community-safety li { display: flex; justify-content: space-between; align-items: center; gap: .75rem; }
.community-report { margin-bottom: 8px; padding: .8rem; border: 1px solid var(--dn-line); border-radius: 12px; }
.community-report select, .community-report textarea {
  width: 100%; min-height: 44px; padding: .5rem; border: 1px solid var(--dn-line);
  border-radius: 8px; background: var(--dn-bg); color: var(--dn-ink); font: inherit;
}
.community-message, .community-report p { font-size: .9rem; }
</style>
