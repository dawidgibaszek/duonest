<template>
  <section class="community-queue">
    <h2>Zgłoszenia nadużyć</h2>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">Wczytywanie…</p>
    <p v-else-if="!reports.length && !error">Brak otwartych zgłoszeń.</p>
    <article v-for="report in reports" :key="report.id">
      <h3>{{ reasons[report.reason] || 'Inny powód' }}</h3>
      <p>{{ report.kind === 'person' ? 'Zgłoszenie konta' : 'Zgłoszenie treści · ' + (areas[report.area] || 'Inne miejsce') }} · {{ formatDate(report.createdAt) }}</p>
      <p v-if="report.details" class="community-details">{{ report.details }}</p>
      <div v-if="confirmId === report.id" class="community-review">
        <p>Wstrzymanie odetnie dostęp do konta i rozłączy jego Gniazdko.</p>
        <button type="button" class="dn-button-secondary" :disabled="saving" @click="confirmId = null">Anuluj</button>
        <button type="button" class="dn-button-primary" :disabled="saving" @click="review(report.id, 'disable')">Wstrzymaj konto</button>
      </div>
      <div v-else class="community-review">
        <button type="button" class="dn-button-secondary" :disabled="saving" @click="review(report.id, 'dismiss')">Zamknij zgłoszenie</button>
        <button type="button" class="dn-button-secondary" :disabled="saving" @click="confirmId = report.id">Wstrzymaj konto</button>
      </div>
    </article>
  </section>
</template>

<script setup lang="ts">
interface Report {
  id: string
  kind: string
  area: string
  reason: string
  details: string
  createdAt?: string
}

const props = defineProps<{ request: <T>(path: string, options?: RequestInit) => Promise<T>; refreshId: number }>()
const emit = defineEmits<{ expired: [error: unknown] }>()
const loading = ref(false)
const saving = ref(false)
const reports = ref<Report[]>([])
const confirmId = ref<string | null>(null)
const error = ref('')
const reasons: Record<string, string> = {
  harassment: 'Nękanie lub groźby', sexual: 'Treść intymna lub seksualna',
  violence: 'Przemoc lub mowa nienawiści', privacy: 'Naruszenie prywatności', other: 'Inny powód'
}
const areas: Record<string, string> = {
  profile: 'Profil lub zdjęcie', drawing: 'Rysunek', note: 'Gest lub notatka', lists: 'Lista, plan lub zadanie'
}
const time = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
const formatDate = (value?: string) => value ? time.format(new Date(value)) : 'Brak daty'

async function load() {
  loading.value = true
  error.value = ''
  try {
    reports.value = await props.request<Report[]>('/community-reports')
  } catch (failure) {
    emit('expired', failure)
    error.value = 'Nie udało się odczytać zgłoszeń.'
  } finally {
    loading.value = false
  }
}

async function review(id: string, action: 'dismiss' | 'disable') {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    await props.request('/community-reports/' + encodeURIComponent(id), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action })
    })
    reports.value = reports.value.filter(report => report.id !== id)
    confirmId.value = null
    if (!reports.value.length) await load()
  } catch (failure) {
    emit('expired', failure)
    error.value = (failure as { code?: string })?.code || 'Nie udało się zapisać decyzji.'
  } finally {
    saving.value = false
  }
}

watch(() => props.refreshId, load, { immediate: true })
</script>

<style scoped>
.community-queue article { padding: .8rem 0; border-top: 1px solid var(--dn-line); }
.community-queue h3 { margin: 0 0 .4rem; font-size: 1rem; }
.community-review { display: flex; flex-wrap: wrap; gap: .5rem; }
.community-review p { width: 100%; }
.community-details { overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
