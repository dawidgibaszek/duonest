<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PET_WARDROBE_ACCOUNT_STATUSES, type PetWardrobeAccountFilters, type PetWardrobePair, type PetWardrobePairPage } from '~/functions/src/petWardrobe'

const props = defineProps<{
  active: boolean
  refreshId: number
  disabled: boolean
  filtersDisabled?: boolean
  selectedPairId?: string
  request: <T>(path: string, options?: RequestInit) => Promise<T>
}>()
const emit = defineEmits<{ select: [pair: PetWardrobePair]; expired: [error: unknown]; pendingFilters: [pending: boolean] }>()

const filters = defineModel<PetWardrobeAccountFilters>('filters', { required: true })
const query = ref(filters.value.q)
const status = ref(filters.value.status)
const pendingFilters = computed(() => query.value.trim() !== filters.value.q || status.value !== filters.value.status)
watch(pendingFilters, pending => emit('pendingFilters', pending), { immediate: true })
const cursors = ref<(string | null)[]>([null])
const page = ref<PetWardrobePairPage>()
const loading = ref(false)
const errorMessage = ref('')

async function loadPage(nextCursors = cursors.value, nextFilters = filters.value) {
  if (loading.value || !props.active) return
  const params = new URLSearchParams({ ...nextFilters })
  const cursor = nextCursors.at(-1)
  if (cursor) params.set('cursor', cursor)
  loading.value = true
  errorMessage.value = ''
  try {
    page.value = await props.request<PetWardrobePairPage>(`/pet-wardrobe/pairs?${params}`)
    cursors.value = nextCursors
    filters.value = nextFilters
  } catch (error) {
    emit('expired', error)
    errorMessage.value = 'Nie udało się pobrać listy Gniazdek. Spróbuj ponownie.'
  } finally {
    loading.value = false
  }
}

watch([() => props.active, () => props.refreshId], ([active]) => {
  if (active) void loadPage()
}, { immediate: true })
</script>

<template>
  <div class="wardrobe-users" :aria-busy="loading">
    <form class="wardrobe-users-filters" @submit.prevent="!filtersDisabled && loadPage([null], { q: query.trim(), status })">
      <label>Szukaj pary
        <input v-model="query" type="search" maxlength="254" placeholder="Imię lub e-mail dowolnej osoby" :disabled="loading || filtersDisabled">
      </label>
      <label>Status konta
        <select v-model="status" :disabled="loading || filtersDisabled">
          <option v-for="(label, key) in PET_WARDROBE_ACCOUNT_STATUSES" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <button class="dn-button-secondary" type="submit" :disabled="loading || filtersDisabled">Filtruj</button>
    </form>
    <p v-if="errorMessage" class="wardrobe-users-error" role="alert">{{ errorMessage }}</p>
    <p v-if="loading && !page" class="wardrobe-users-note" role="status">Wczytywanie Gniazdek…</p>
    <div v-if="page" class="wardrobe-users-table">
      <table aria-label="Pary w garderobie">
        <thead>
          <tr><th scope="col">Gniazdko</th><th scope="col">Osoby w parze</th><th scope="col">Garderoba</th></tr>
        </thead>
        <tbody>
          <tr v-for="pair in page.pairs" :key="pair.id" :class="{ 'is-selected': selectedPairId === pair.id }">
            <td>
              <strong>{{ pair.name || 'Gniazdko' }}</strong>
            </td>
            <td>
              <div class="wardrobe-pair-members">
                <div v-for="(member, index) in pair.members" :key="index">
                  <strong>{{ member.name || 'Imię niedostępne' }}</strong>
                  <small>{{ member.email || 'Brak adresu e-mail' }}</small>
                </div>
              </div>
            </td>
            <td>
              <button class="dn-button-secondary" type="button" :disabled="disabled || loading"
                :aria-pressed="selectedPairId === pair.id"
                :aria-label="'Garderoba pary ' + (pair.members.map(member => member.name || member.email).filter(Boolean).join(', ') || pair.name || pair.id)"
                @click="emit('select', pair)">
                {{ selectedPairId === pair.id ? 'Wybrane' : 'Wybierz' }}
              </button>
            </td>
          </tr>
          <tr v-if="!page.pairs.length"><td colspan="3" class="wardrobe-users-note">Brak Gniazdek pasujących do filtrów.</td></tr>
        </tbody>
      </table>
    </div>
    <nav v-if="page" class="wardrobe-users-pages" aria-label="Paginacja Gniazdek">
      <button class="dn-button-secondary" type="button" :disabled="loading || cursors.length === 1"
        @click="loadPage(cursors.slice(0, -1))">Poprzednia</button>
      <span aria-live="polite">Strona {{ cursors.length }}</span>
      <button class="dn-button-secondary" type="button" :disabled="loading || !page.nextCursor"
        @click="loadPage([...cursors, page.nextCursor])">Następna</button>
    </nav>
  </div>
</template>

<style scoped>
.wardrobe-users { display: grid; gap: 12px; min-width: 0; }
.wardrobe-users-filters { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.wardrobe-users-filters label { display: grid; gap: 5px; font-weight: 700; font-size: .86rem; flex: 1 1 150px; }
.wardrobe-users-filters label:first-child { flex: 2 1 210px; }
.wardrobe-users-filters input, .wardrobe-users-filters select {
  width: 100%; min-height: 44px; padding: 7px 10px; border: 1px solid var(--dn-line); border-radius: 10px;
  background: var(--dn-field); color: var(--dn-ink); font: inherit;
}
.wardrobe-users-table { overflow: auto; border: 1px solid var(--dn-line); border-radius: 12px; }
.wardrobe-users table { width: 100%; border-collapse: collapse; font-size: .88rem; color: var(--dn-ink); }
.wardrobe-users th, .wardrobe-users td { padding: 10px 12px; text-align: left; overflow-wrap: anywhere; }
.wardrobe-users th { background: var(--dn-cream); }
.wardrobe-users td { border-top: 1px solid var(--dn-line); }
.wardrobe-users td:first-child { width: 23%; }
.wardrobe-users td:last-child { width: 1%; white-space: nowrap; }
.wardrobe-users tr.is-selected { background: var(--dn-cream); }
.wardrobe-users small { display: block; margin-top: 3px; }
.wardrobe-pair-members { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 14px; }
.wardrobe-users-pages { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.wardrobe-users button { min-height: 40px; }
.wardrobe-users-note, .wardrobe-users-error { margin: 0; font-size: .88rem; }
.wardrobe-users-error { color: var(--dn-danger); }
@media (max-width: 600px) {
  .wardrobe-users th, .wardrobe-users td { padding: 8px 6px; }
  .wardrobe-pair-members { grid-template-columns: minmax(0, 1fr); }
}
</style>
