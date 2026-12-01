<script setup lang="ts">
import { newDocumentId } from '~/composables/duo/utils'
import {
  PET_FOOD_MAX_IMAGE_LENGTH, PET_FOOD_MAX_ITEMS, PET_FOOD_STATS, petFoodPrice, type PetFoodCatalog, type PetFoodItem
} from '~/functions/src/petFood'
import type { PetStats } from '~/functions/src/petCare'
import type { PetSpecies, PetSpeciesOption } from '~/functions/src/petSpecies'

const props = defineProps<{ request: <T>(path: string, options?: RequestInit) => Promise<T>; refreshId: number }>()
const emit = defineEmits<{ expired: [error: unknown] }>()
const availableSpecies = shallowRef<PetSpeciesOption[]>([])
const items = shallowRef<PetFoodItem[]>([])
type EffectDrafts = Record<PetSpecies, Partial<Record<keyof PetStats, number | ''>>>
const draft = ref<Omit<PetFoodItem, 'effects'> & { effects: EffectDrafts }>()
const busy = ref(false)
const loading = ref(false)
const importing = ref(false)
const removing = ref(false)
const error = ref('')
const message = ref('')
const locked = computed(() => busy.value || importing.value || loading.value)
const existing = computed(() => items.value.some(item => item.id === draft.value?.id))

function report(errorValue: unknown, fallback: string) {
  emit('expired', errorValue)
  const code = (errorValue as { code?: unknown })?.code
  error.value = typeof code === 'string' && !/^[a-z_]+$/.test(code) ? code : fallback
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const catalog = await props.request<PetFoodCatalog>('/pet-food')
    items.value = catalog.items
    availableSpecies.value = catalog.species
    const editing = draft.value
    if (editing) {
      for (const { id } of catalog.species) editing.effects[id] ??= {}
    }
  } catch (cause) {
    report(cause, 'Nie udało się wczytać katalogu jedzenia.')
  } finally {
    loading.value = false
  }
}
watch(() => props.refreshId, () => { if (!locked.value) void load() }, { immediate: true })

function edit(item?: PetFoodItem) {
  draft.value = {
    id: item?.id ?? newDocumentId('food_'),
    label: item?.label ?? '',
    image: item?.image ?? null,
    priceCoins: petFoodPrice(item?.priceCoins),
    effects: Object.fromEntries(availableSpecies.value.map(({ id }) => [id, { ...item?.effects[id] }])) as EffectDrafts
  }
  removing.value = false
  error.value = message.value = ''
}

async function importImage(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  const item = draft.value
  input.value = ''
  if (!file || !item || locked.value) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    error.value = 'Wybierz plik PNG, JPG lub WebP o rozmiarze do 10 MB.'
    return
  }
  importing.value = true
  error.value = ''
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context || !image.naturalWidth || !image.naturalHeight) throw new Error()
    for (const maxSide of [192, 128]) {
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const data = canvas.toDataURL('image/webp', .85)
      if (data.startsWith('data:image/webp;base64,') && data.length <= PET_FOOD_MAX_IMAGE_LENGTH) {
        item.image = data
        return
      }
    }
    throw new Error()
  } catch {
    error.value = 'Nie udało się przygotować grafiki. Wybierz inny plik.'
  } finally {
    URL.revokeObjectURL(url)
    importing.value = false
  }
}

async function save() {
  const item = draft.value
  if (!item || locked.value || removing.value) return
  busy.value = true
  error.value = message.value = ''
  try {
    const effects = Object.fromEntries(availableSpecies.value.map(({ id }) => [
      id, Object.fromEntries(Object.entries(item.effects[id] ?? {}).filter(([, value]) => value !== ''))
    ]))
    const saved = await props.request<{ item: PetFoodItem }>(`/pet-food/${item.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...item, effects })
    })
    items.value = [...items.value.filter(row => row.id !== item.id), saved.item].sort((a, b) => a.label.localeCompare(b.label, 'pl'))
    edit(saved.item)
    message.value = 'Zapisano produkt.'
  } catch (cause) {
    report(cause, 'Nie udało się zapisać produktu.')
  } finally {
    busy.value = false
  }
}

async function remove() {
  const item = draft.value
  if (!item || locked.value || !removing.value) return
  busy.value = true
  error.value = message.value = ''
  try {
    await props.request(`/pet-food/${item.id}`, { method: 'DELETE' })
    items.value = items.value.filter(row => row.id !== item.id)
    draft.value = undefined
    removing.value = false
    message.value = 'Usunięto produkt.'
  } catch (cause) {
    report(cause, 'Nie udało się usunąć produktu.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="food-admin">
    <header class="food-admin-actions">
      <h2>Katalog jedzenia</h2>
      <button type="button" class="dn-button-primary" :disabled="locked || !availableSpecies.length || items.length >= PET_FOOD_MAX_ITEMS" @click="edit()">Dodaj produkt</button>
    </header>
    <p v-if="loading" role="status">Wczytywanie katalogu…</p>
    <p v-else-if="!items.length && !error">Katalog jest pusty.</p>
    <div v-else class="food-admin-actions">
      <button v-for="item in items" :key="item.id" type="button" class="dn-button-secondary"
        :disabled="locked" :aria-pressed="draft?.id === item.id" @click="edit(item)">
        <img v-if="item.image" :src="item.image" alt="" width="32" height="32">
        {{ item.label }}
      </button>
    </div>

    <form v-if="draft" @submit.prevent="save">
      <fieldset :disabled="locked || removing">
        <legend>{{ existing ? 'Edytuj produkt' : 'Nowy produkt' }}</legend>
        <label>Nazwa <input v-model.trim="draft.label" maxlength="64" required></label>
        <label>Cena w monetach <input v-model.number="draft.priceCoins" type="number" min="0" step="1" required></label>
        <div class="food-admin-actions">
          <img v-if="draft.image" class="food-admin-preview" :src="draft.image" alt="Podgląd produktu">
          <label>Grafika produktu <input type="file" accept="image/png,image/jpeg,image/webp" @change="importImage"></label>
          <button v-if="draft.image" class="dn-button-secondary" type="button" @click="draft.image = null">Usuń grafikę</button>
        </div>
        <p>Wpisz zmiany w punktach. Wartości ujemne obniżają statystyki, a puste pola je pomijają.</p>
        <div class="food-admin-effects">
          <fieldset v-for="{ id, label: speciesLabel } in availableSpecies" :key="id">
            <legend>{{ speciesLabel }}</legend>
            <label v-for="(label, stat) in PET_FOOD_STATS" :key="stat">{{ label }}
              <input v-model.number="draft.effects[id][stat]" type="number" min="-100" max="100" step="1" placeholder="0">
            </label>
          </fieldset>
        </div>
        <div class="food-admin-actions">
          <button class="dn-button-primary" type="submit">Zapisz produkt</button>
          <button v-if="existing" class="dn-button-secondary" type="button" @click="removing = true">Usuń produkt</button>
        </div>
      </fieldset>
    </form>
    <div v-if="removing && draft" class="food-admin-actions">
      <p>Usunąć „{{ draft.label }}” z lodówek?</p>
      <button type="button" class="dn-button-secondary" :disabled="locked" @click="removing = false">Anuluj</button>
      <button type="button" class="dn-button-primary" :disabled="locked" @click="remove">Potwierdź usunięcie</button>
    </div>
    <p v-if="error" class="food-admin-error" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.food-admin, .food-admin fieldset { display: grid; gap: 12px; min-width: 0; }
.food-admin h2, .food-admin p { margin: 0; }
.food-admin form { margin-top: 8px; }
.food-admin fieldset { border: 1px solid var(--dn-line); border-radius: 14px; padding: 12px; }
.food-admin legend { padding-inline: 5px; font-weight: 700; }
.food-admin label { display: grid; gap: 4px; min-width: 0; }
.food-admin input { width: 100%; padding: 8px; border: 1px solid var(--dn-line); border-radius: 8px; background: var(--dn-bg); color: var(--dn-ink); }
.food-admin-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.food-admin-actions button { display: inline-flex; align-items: center; gap: 6px; }
.food-admin-actions img { object-fit: contain; }
.food-admin-preview { width: 64px; height: 64px; }
.food-admin-effects { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 8px; }
.food-admin-error { color: var(--dn-danger); }
</style>
