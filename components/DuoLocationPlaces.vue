<script setup lang="ts">
import { App } from '@capacitor/app'
import { briefcaseOutline, heartOutline, homeOutline, schoolOutline, barbellOutline } from 'ionicons/icons'
import { capturePrivateLocation, readPrivateLocationPlaces, writePrivateLocationPlaces } from '~/composables/useDuoLocationSharing'
import { locationPlaceKinds, maxSavedLocationPlaces, type LocationPlace, type LocationPlaceKind } from '../shared/locationPlaces'
import { useConfirm } from '~/composables/useConfirm'

const props = defineProps<{ uid: string }>()
const { confirm } = useConfirm()
const kinds = { home: 'Dom', work: 'Praca', study: 'Uczelnia', fitness: 'Siłownia', favorite: 'Ulubione' }
const icons = { home: homeOutline, work: briefcaseOutline, study: schoolOutline, fitness: barbellOutline, favorite: heartOutline }
const places = shallowRef<LocationPlace[]>()
const editing = ref(false)
const selected = shallowRef<LocationPlace>()
const name = ref('')
const radius = ref(150)
const kind = ref<LocationPlaceKind>('favorite')
const busy = ref(false)
const error = ref('')
const active = ref(true)
let alive = true
let generation = 0
let listener: { remove(): Promise<void> } | undefined

function reset() {
  generation++
  places.value = undefined
  selected.value = undefined
  name.value = ''
  editing.value = false
  busy.value = false
  error.value = ''
}

async function load() {
  const current = generation
  busy.value = true
  try {
    const saved = await readPrivateLocationPlaces(props.uid)
    if (alive && current === generation) places.value = saved
  } catch {
    if (alive && current === generation) error.value = 'Nie udało się otworzyć zapisanych miejsc.'
  } finally { if (alive && current === generation) busy.value = false }
}

function edit(place?: LocationPlace) {
  selected.value = place
  name.value = place?.name ?? ''
  kind.value = place?.kind ?? 'favorite'
  radius.value = place?.radius ?? 150
  editing.value = true
  error.value = ''
}

async function persist(remove = false) {
  if (!places.value || busy.value || !active.value) return
  const current = generation
  const uid = props.uid
  const previous = selected.value
  if (remove && (!previous || !await confirm({
    title: 'Usunąć zapisane miejsce?', message: previous.name, type: 'danger', confirmText: 'Usuń'
  }))) return
  if (!alive || !active.value || current !== generation || !places.value) return
  busy.value = true
  error.value = ''
  try {
    let next = places.value.filter(place => place.id !== previous?.id)
    if (!remove) {
      const location = previous ?? await capturePrivateLocation(uid)
      if (!alive || !active.value || current !== generation) return
      if ('accuracy' in location && location.accuracy > radius.value) {
        error.value = 'Dokładność aktualnego pomiaru jest mniejsza niż wybrany obszar. Zmierz ponownie na otwartej przestrzeni lub zwiększ promień.'
        return
      }
      const place = {
        id: previous?.id ?? crypto.randomUUID(), name: name.value.trim(), kind: kind.value, radius: radius.value,
        latitude: location.latitude, longitude: location.longitude
      }
      next = [...next, place]
    }
    await writePrivateLocationPlaces(uid, next)
    if (alive && current === generation) {
      places.value = next
      editing.value = false
      selected.value = undefined
    }
  } catch {
    if (alive && current === generation) error.value = 'Nie udało się zapisać zmiany. Sprawdź dostęp do lokalizacji.'
  } finally { if (alive && current === generation) busy.value = false }
}

watch(() => props.uid, () => {
  reset()
  if (active.value) void load()
}, { immediate: true })
onMounted(() => {
  void App.addListener('appStateChange', state => {
    active.value = state.isActive
    if (!active.value) reset()
    else void load()
  }).then(handle => {
    if (!alive) return handle.remove()
    listener = handle
  }).catch(() => {})
})
onBeforeUnmount(() => {
  alive = false
  reset()
  void listener?.remove()
})
</script>

<template>
  <div class="location-places">
    <header class="places-intro">
      <span class="places-badge"><ion-icon :icon="homeOutline" aria-hidden="true" /></span>
      <div>
        <h3>Prywatna lista miejsc</h3>
        <p>Zapisz bieżącą pozycję jako miejsce. Nazwy i współrzędne pozostają na tym telefonie.</p>
      </div>
    </header>
    <p v-if="error" class="places-error" role="alert">{{ error }}</p>
    <p v-if="!places && busy" role="status">Otwieram zapisane miejsca…</p>
    <button v-else-if="!places" type="button" class="dn-button-secondary" @click="load">Spróbuj ponownie</button>
    <form v-else-if="editing" class="place-form" @submit.prevent="persist()">
      <h3>{{ selected ? 'Edytuj miejsce' : 'Nowe miejsce' }}</h3>
      <label>Nazwa <input v-model.trim="name" required maxlength="60" autocomplete="off"></label>
      <label>Typ miejsca
        <select v-model="kind">
          <option v-for="value in locationPlaceKinds" :key="value" :value="value">{{ kinds[value] }}</option>
        </select>
      </label>
      <label>Promień w metrach <input v-model.number="radius" type="number" min="50" max="1000" required inputmode="numeric"></label>
      <div class="place-actions">
        <button type="submit" class="dn-button-primary" :disabled="busy || !name">{{ selected ? 'Zapisz zmiany' : 'Zapisz bieżącą pozycję' }}</button>
        <button type="button" class="dn-button-secondary" :disabled="busy" @click="editing = false">Anuluj</button>
        <button v-if="selected" type="button" class="dn-button-secondary" :disabled="busy" @click="persist(true)">Usuń miejsce</button>
      </div>
    </form>
    <template v-else>
      <p v-if="places.length === 0" class="place-empty">Brak zapisanych miejsc.</p>
      <ul v-else class="place-list">
        <li v-for="place in places" :key="place.id">
          <button type="button" @click="edit(place)">
            <ion-icon :icon="icons[place.kind]" aria-hidden="true" />
            <span><strong>{{ place.name }}</strong><small>{{ kinds[place.kind] }} · {{ place.radius }} m</small></span>
          </button>
        </li>
      </ul>
      <button type="button" class="dn-button-primary place-add" :disabled="places.length >= maxSavedLocationPlaces" @click="edit()">Dodaj miejsce</button>
    </template>
  </div>
</template>

<style scoped>
.location-places { color: var(--dn-ink); }
.places-intro { display: flex; align-items: center; gap: 14px; padding: 16px; border: 1px solid var(--dn-line); border-radius: 22px; background: var(--dn-canvas); }
.places-badge { display: grid; flex: 0 0 44px; height: 44px; place-items: center; border-radius: 50%; background: var(--dn-ink); color: var(--dn-bg); font-size: 20px; }
.location-places h3 { margin: 0 0 4px; font: 600 1.2rem/1.2 var(--dn-serif); }
.location-places p { margin: 0; color: var(--dn-muted); font-size: .88rem; line-height: 1.45; }
.location-places button { min-height: 44px; }
.place-empty, .place-form, .place-list { margin-top: 16px; }
.location-places .places-error { margin: 12px 0; padding: 12px; color: var(--dn-cream-ink); background: var(--dn-cream); border-radius: 12px; }
.place-list { display: grid; gap: 8px; list-style: none; padding: 0; }
.place-list button { --dn-button-surface: var(--dn-bg); width: 100%; color: inherit; border: 1px solid var(--dn-line); border-radius: 17px; padding: 10px 12px; display: flex; align-items: center; gap: 12px; text-align: left; }
.place-list button:hover { --dn-button-surface: var(--dn-canvas); }
.place-list ion-icon { flex: 0 0 20px; padding: 10px; border-radius: 50%; background: var(--dn-cream); color: var(--dn-cream-ink); font-size: 20px; }
.place-list small { display: block; color: var(--dn-muted); }
.place-form { display: grid; gap: 12px; padding: 14px; border: 1px solid var(--dn-line); border-radius: 17px; }
.place-form label { display: grid; gap: 4px; max-width: 360px; }
.place-form :is(input, select) { min-height: 44px; padding: 4px 10px; border: 1px solid var(--dn-line); border-radius: 10px; background: var(--dn-canvas); color: var(--dn-ink); }
.place-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.place-add, .place-actions .dn-button-primary { --dn-button-surface: var(--dn-ink); --dn-button-ink: var(--dn-bg); }
</style>
