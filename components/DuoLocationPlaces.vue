<script setup lang="ts">
import { App } from '@capacitor/app'
import { briefcaseOutline, heartOutline, homeOutline, schoolOutline, barbellOutline } from 'ionicons/icons'
import { captureLocation, maxLocationAddressQueryLength, readLocationPlaces, searchLocationAddresses, writeLocationPlaces, type LocationAddressMatch } from '~/composables/useDuoLocationPlaces'
import { locationPlaceKinds, maxSavedLocationPlaces, type LocationPlace, type LocationPlaceKind } from '../shared/locationPlaces'
import { useConfirm } from '~/composables/useConfirm'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'

const props = defineProps<{ uid: string; available: boolean }>()
const availabilityId = useId()
const positionGroupId = useId()
const addressQueryId = useId()
const addressGroupId = useId()
const { confirm } = useConfirm()
const kinds = { home: 'Dom', work: 'Praca', study: 'Uczelnia', fitness: 'Siłownia', favorite: 'Ulubione' }
const icons = { home: homeOutline, work: briefcaseOutline, study: schoolOutline, fitness: barbellOutline, favorite: heartOutline }
const places = shallowRef<LocationPlace[]>()
const editing = ref(false)
const emit = defineEmits<{ expand: [] }>()
const selected = shallowRef<LocationPlace>()
const name = ref('')
const radius = ref(150)
const kind = ref<LocationPlaceKind>('favorite')
const positionSource = ref<'current' | 'address'>('current')
const addressQuery = ref('')
const addressMatches = shallowRef<LocationAddressMatch[]>()
const addressChoice = shallowRef<LocationAddressMatch>()
const addressError = ref('')
const operation = ref<'load' | 'search' | 'save'>()
const busy = computed(() => operation.value !== undefined)
const useAddress = computed(() => !selected.value && positionSource.value === 'address')
const error = ref('')
const active = ref(true)
let alive = true
let generation = 0
let listener: { remove(): Promise<void> } | undefined

function reset() {
  generation++
  places.value = undefined
  name.value = ''
  operation.value = undefined
  closeEditor()
}

async function load() {
  if (busy.value) return
  const current = generation
  error.value = ''
  operation.value = 'load'
  try {
    const saved = await readLocationPlaces(props.uid)
    if (alive && current === generation) places.value = saved
  } catch {
    if (alive && current === generation) error.value = 'Nie udało się otworzyć zapisanych miejsc.'
  } finally { if (alive && current === generation) operation.value = undefined }
}

function clearAddressMatches() {
  addressMatches.value = undefined
  addressChoice.value = undefined
  addressError.value = ''
}

function closeEditor() {
  editing.value = false
  selected.value = undefined
  addressQuery.value = ''
  clearAddressMatches()
  error.value = ''
}

function edit(place?: LocationPlace) {
  selected.value = place
  name.value = place?.name ?? ''
  kind.value = place?.kind ?? 'favorite'
  radius.value = place?.radius ?? 150
  positionSource.value = 'current'
  editing.value = true
  error.value = ''
  emit('expand')
}

async function findAddress() {
  const query = addressQuery.value.trim()
  if (!props.available || !editing.value || !useAddress.value || busy.value || !active.value || query.length < 3) return
  const current = generation
  clearAddressMatches()
  error.value = ''
  operation.value = 'search'
  try {
    const matches = await searchLocationAddresses(props.uid, query)
    if (alive && current === generation) addressMatches.value = matches
  } catch {
    if (alive && current === generation) addressError.value = 'Nie udało się wyszukać adresu. Spróbuj ponownie lub wybierz bieżącą pozycję.'
  } finally { if (alive && current === generation) operation.value = undefined }
}

async function persist(remove = false) {
  if (!props.available || !places.value || busy.value || !active.value) return
  const current = generation
  const uid = props.uid
  const previous = selected.value
  const match = useAddress.value ? addressChoice.value : undefined
  if (!remove && useAddress.value && !match) return
  if (remove && (!previous || !await confirm({
    title: 'Usunąć zapisane miejsce?', message: previous.name, type: 'danger', confirmText: 'Usuń'
  }))) return
  if (!alive || !active.value || current !== generation || !places.value) return
  operation.value = 'save'
  error.value = ''
  try {
    let next = places.value.filter(place => place.id !== previous?.id)
    if (!remove) {
      const location = previous ?? match ?? await captureLocation(uid)
      if (!alive || !active.value || current !== generation) return
      if ('accuracy' in location && location.accuracy > radius.value) {
        error.value = 'Dokładność aktualnego pomiaru jest mniejsza niż wybrany obszar. Zmierz ponownie na otwartej przestrzeni lub zwiększ promień.'
        return
      }
      const address = previous?.address ?? match?.label
      const place: LocationPlace = {
        id: previous?.id ?? crypto.randomUUID(), name: name.value.trim(), kind: kind.value, radius: radius.value,
        latitude: location.latitude, longitude: location.longitude, ...(address ? { address } : {})
      }
      next = [...next, place]
    }
    await writeLocationPlaces(uid, next)
    if (alive && current === generation) {
      places.value = next
      closeEditor()
    }
  } catch {
    if (alive && current === generation) {
      error.value = remove || previous || match
        ? 'Nie udało się zapisać zmiany. Spróbuj ponownie.'
        : 'Nie udało się zapisać bieżącej pozycji. Sprawdź dostęp do lokalizacji.'
    }
  } finally { if (alive && current === generation) operation.value = undefined }
}

watch(() => props.uid, () => {
  reset()
  if (props.available && active.value) void load()
}, { immediate: true })
onMounted(() => {
  if (!props.available) return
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
    <p v-if="available && !editing" class="place-intro">Zapisane miejsca i ich adresy pozostają na tym telefonie.</p>
    <p v-else-if="!available" :id="availabilityId" class="place-intro">Miejsca są przechowywane na telefonie. Możesz je wyświetlać i dodawać w aplikacji DuoNest na iOS lub Androidzie.</p>
    <p v-if="error" class="places-error" role="alert">{{ error }}</p>
    <p v-if="!places && busy" role="status">Otwieram zapisane miejsca…</p>
    <button v-else-if="available && !places" type="button" class="dn-button-secondary" @click="load">Spróbuj ponownie</button>
    <form v-else-if="editing" class="place-form" @submit.prevent="persist()">
      <h3>{{ selected ? 'Edytuj miejsce' : 'Nowe miejsce' }}</h3>
      <label>Nazwa <input v-model.trim="name" :disabled="busy" required maxlength="60" autocomplete="off"></label>
      <p v-if="selected?.address">{{ selected.address }}</p>
      <fieldset v-if="!selected" class="place-source" :disabled="busy" @change="error = ''">
        <legend>Położenie</legend>
        <label><input v-model="positionSource" :name="positionGroupId" type="radio" value="current"> Bieżąca pozycja</label>
        <label><input v-model="positionSource" :name="positionGroupId" type="radio" value="address"> Adres</label>
      </fieldset>
      <div v-if="useAddress" class="place-address-search">
        <label :for="addressQueryId">Wpisz adres</label>
        <div class="place-address-controls">
          <input :id="addressQueryId" v-model="addressQuery" :maxlength="maxLocationAddressQueryLength"
            :disabled="busy" autocomplete="off" enterkeyhint="search" placeholder="Ulica, numer, miasto"
            @input="clearAddressMatches" @keydown.enter.prevent="findAddress">
          <button type="button" class="dn-button-secondary" :disabled="!available || busy || addressQuery.trim().length < 3" @click="findAddress">
            {{ operation === 'search' ? 'Szukam…' : 'Szukaj' }}
          </button>
        </div>
        <p v-if="addressError" class="places-error" role="alert">{{ addressError }}</p>
        <p v-else-if="operation === 'search'" role="status">Wyszukuję pasujące adresy…</p>
        <p v-else-if="addressMatches?.length === 0" role="status">Brak pasujących adresów. Dodaj numer budynku lub nazwę miasta.</p>
        <fieldset v-else-if="addressMatches?.length" class="place-address-matches" :disabled="busy">
          <legend>Wybierz adres</legend>
          <label v-for="match in addressMatches" :key="JSON.stringify(match)">
            <input v-model="addressChoice" :name="addressGroupId" :value="match" type="radio">
            {{ match.label }}
          </label>
        </fieldset>
        <p v-else>Adres wyszukuje usługa systemowa telefonu.</p>
      </div>
      <label>Typ miejsca
        <select v-model="kind" :disabled="busy">
          <option v-for="value in locationPlaceKinds" :key="value" :value="value">{{ kinds[value] }}</option>
        </select>
      </label>
      <label>Promień w metrach <input v-model.number="radius" :disabled="busy" type="number" min="50" max="1000" required inputmode="numeric"></label>
      <div class="place-actions">
        <button type="submit" class="dn-button-primary" :disabled="!available || busy || !name || (useAddress && !addressChoice)">
          {{ selected ? 'Zapisz zmiany' : useAddress ? 'Zapisz miejsce' : 'Zapisz bieżącą pozycję' }}
        </button>
        <button type="button" class="dn-button-secondary" :disabled="busy" @click="closeEditor">Anuluj</button>
        <button v-if="selected" type="button" class="dn-button-secondary" :disabled="busy" @click="persist(true)">Usuń miejsce</button>
      </div>
    </form>
    <template v-else>
      <p v-if="places?.length === 0" class="place-empty">Brak zapisanych miejsc.</p>
      <ul v-else-if="places?.length" class="place-list">
        <li v-for="place in places" :key="place.id">
          <button type="button" @click="edit(place)">
            <ion-icon :icon="icons[place.kind]" aria-hidden="true" />
            <span>
              <strong>{{ place.name }}</strong>
              <small v-if="place.address">{{ place.address }}</small>
              <small>{{ kinds[place.kind] }} · {{ place.radius }} m</small>
            </span>
          </button>
        </li>
      </ul>
      <button type="button" class="dn-button-primary place-add" :disabled="available ? !places || places.length >= maxSavedLocationPlaces : !isMobileUiPreview"
        :aria-describedby="!available ? availabilityId : undefined" @click="edit()">{{ isMobileUiPreview ? 'Podgląd dodawania miejsca' : 'Dodaj miejsce' }}</button>
    </template>
  </div>
</template>

<style scoped>
.location-places { display: grid; gap: 10px; color: var(--dn-ink); }
.location-places h3 { margin: 0; font: 700 1rem/1.26 var(--dn-sans, system-ui); }
.location-places p { margin: 0; color: var(--location-glass-muted); font-size: .8125rem; line-height: 1.45; }
.location-places button { min-height: 44px; }
.location-places :is(.place-intro, .place-empty) { padding: 12px; border: 1px solid var(--location-glass-edge); border-radius: 16px; background: var(--location-glass-control); }
.location-places .places-error { margin: 12px 0; padding: 12px; color: var(--dn-cream-ink); background: var(--dn-cream); border-radius: 12px; }
.place-list { display: grid; overflow: hidden; list-style: none; padding: 0; margin: 0; border: 1px solid var(--location-glass-edge); border-radius: 18px; background: var(--location-glass-control); }
.place-list li + li { border-top: 1px solid var(--location-glass-edge); }
.place-list button { --dn-button-surface: transparent; width: 100%; color: inherit; border: 0; padding: 9px 11px; display: flex; align-items: center; gap: 11px; text-align: left; overflow-wrap: anywhere; }
.place-list button:hover { --dn-button-surface: var(--dn-canvas); }
.place-list ion-icon { flex: none; width: 44px; height: 44px; padding: 11px; border-radius: 50%; background: var(--dn-cream); color: var(--dn-cream-ink); }
.place-list small { display: block; color: var(--location-glass-muted); }
.place-form { display: grid; gap: 12px; }
.place-form label { display: grid; gap: 4px; min-width: 0; }
.place-form :is(input:not([type="radio"]), select) { min-width: 0; min-height: 44px; padding: 4px 10px; border: 1px solid var(--location-glass-edge); border-radius: 12px; background: var(--location-glass-control); color: var(--dn-ink); }
.place-form fieldset { display: grid; min-width: 0; gap: 6px; margin: 0; padding: 0; border: 0; }
.place-form legend { margin-bottom: 4px; padding: 0; }
.place-form .place-source { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.place-form :is(.place-source, .place-address-matches) label {
  display: flex;
  align-items: center;
  min-height: 44px;
  max-width: none;
  gap: 8px;
  padding: 6px 9px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 12px;
  background: var(--location-glass-control);
  overflow-wrap: anywhere;
  font-size: .875rem;
}
.place-form input[type="radio"] { flex: none; width: 16px; height: 16px; margin: 0; accent-color: var(--dn-ink); }
.place-form label:has(input[type="radio"]:checked) { background: var(--dn-canvas); }
.place-address-search { display: grid; gap: 6px; min-width: 0; }
.place-address-controls { display: grid; grid-template-columns: minmax(0, 1fr) max-content; gap: 6px; }
.place-address-controls button, .place-actions .dn-button-secondary { border: 1px solid var(--location-glass-edge); background: var(--location-glass-control); padding-inline: 12px; }
.place-address-controls button:disabled { background: var(--dn-canvas); color: var(--dn-muted); }
.location-places .place-address-search .places-error { margin: 0; padding: 8px; }
.place-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.place-add, .place-actions .dn-button-primary { background: var(--dn-ink); color: var(--dn-bg); }
.place-add:disabled { background: var(--location-glass-control); color: var(--location-glass-muted); opacity: 1; cursor: default; }
</style>
