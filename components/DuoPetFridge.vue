<script setup lang="ts">
import { translateAppError } from '~/utils/errorTranslator'
import { closeOutline, restaurantOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { newDocumentId } from '~/composables/duo/utils'
import { PET_FOOD_STATS, petFoodQuantity, type PetFoodStock, type PetFridge } from '~/functions/src/petFood'
import type { PetSpecies } from '~/functions/src/petSpecies'
import { formatPetCurrency, formatPetCurrencyFull } from '~/utils/petCurrencyFormat'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ partnershipId?: string; species: PetSpecies; coins: number; stock?: PetFoodStock; busy: boolean }>()
type Food = PetFridge['items'][number]
const emit = defineEmits<{ select: [item: Food] }>()
const catalog = shallowRef<PetFridge>()
const error = ref(false)
const attempt = ref(0)
const taking = ref(false)
const selectionError = ref('')
let pending: { id: string; foodId: string; priceCoins: number | null; requestId: string } | undefined

const items = computed(() => catalog.value?.items.map(item => {
  const quantity = petFoodQuantity(props.stock, item.id)
  return { item, quantity, tooExpensive: !quantity && props.coins < item.priceCoins }
}) ?? [])

async function select(item: Food, quantity: number) {
  const id = props.partnershipId
  const shown = catalog.value
  if (!id || !open.value || !shown || taking.value || props.busy) return
  const priceCoins = quantity ? null : item.priceCoins
  const request = pending?.id === id && pending.foodId === item.id && pending.priceCoins === priceCoins
    ? pending : { id, foodId: item.id, priceCoins, requestId: newDocumentId('pet_') }
  pending = request
  taking.value = true
  selectionError.value = ''
  try {
    await getFirebaseBridge().callApi('/api/duo/mutate', { action: 'pet/take-food', ...request })
    pending = undefined
    if (open.value && props.partnershipId === id && catalog.value === shown) emit('select', item)
  } catch (cause) {
    const status = (cause as { status?: number })?.status
    if (status && status < 500 && status !== 429) pending = undefined
    if (open.value && props.partnershipId === id && catalog.value === shown) {
      selectionError.value = translateAppError(cause, 'Nie udało się wyjąć jedzenia. Spróbuj ponownie.')
    }
  } finally {
    taking.value = false
  }
}

watch([open, () => props.partnershipId, () => props.species, attempt], async ([shown, id], _, onCleanup) => {
  catalog.value = undefined
  error.value = false
  selectionError.value = ''
  if (!shown || !id) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const result = await getFirebaseBridge().callApi<PetFridge>('/api/duo/mutate', { action: 'pet/fridge', id })
    if (current) catalog.value = result
  } catch {
    if (current) error.value = true
  }
})
</script>

<template>
  <ion-modal :is-open="open" class="dn-form-sheet-modal dn-pastel-sheet pet-fridge"
    :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false"
    aria-labelledby="pet-fridge-title" @didDismiss="open = false">
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true" />
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <DuoNestIcon name="pet" tile />
            <h2 id="pet-fridge-title" class="dn-form-sheet-title">Lodówka</h2>
          </div>
          <button type="button" class="dn-form-sheet-close" aria-label="Zamknij lodówkę" @click="open = false">
            <ion-icon :icon="closeOutline" aria-hidden="true" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="fridge-content">
        <p v-if="error" role="alert">Nie udało się otworzyć katalogu jedzenia.</p>
        <button v-if="error" type="button" class="dn-button-secondary" @click="attempt++">Spróbuj ponownie</button>
        <p v-else-if="!catalog" role="status">Wczytywanie jedzenia…</p>
        <p v-else-if="!items.length">Lodówka jest pusta.</p>
        <template v-else>
          <p v-if="selectionError" class="fridge-selection-error" role="alert">{{ selectionError }}</p>
          <div class="fridge-items">
            <button v-for="{ item, quantity, tooExpensive } in items" :key="item.id" class="fridge-item dn-button-preview" type="button"
              :disabled="taking || busy || tooExpensive || !Object.keys(item.effects).length" @click="select(item, quantity)">
              <img v-if="item.image" :src="item.image" alt="" loading="lazy">
              <ion-icon v-else :icon="restaurantOutline" aria-hidden="true" />
              <strong>{{ item.label }}</strong>
              <span v-if="quantity" class="fridge-price fridge-stock">{{ quantity }} szt.</span>
              <span v-else-if="item.priceCoins === 0" class="fridge-price fridge-free">Darmowe</span>
              <span v-else class="fridge-price" :class="{ 'is-unaffordable': tooExpensive }" role="img"
                :aria-label="`Cena w monetach ${formatPetCurrencyFull(item.priceCoins)}${tooExpensive ? ' · za mało monet' : ''}`">
                <img src="/pet-currencies/coin.webp" alt="" width="15" height="15">
                <span>{{ formatPetCurrency(item.priceCoins, { exact: true }) }}</span>
              </span>
              <template v-if="Object.keys(item.effects).length">
                <span v-for="(delta, stat) in item.effects" :key="stat" class="fridge-effect">
                  {{ PET_FOOD_STATS[stat] }} <b>{{ delta > 0 ? '+' : '' }}{{ delta }}</b>
                </span>
              </template>
              <span v-else class="fridge-effect">Brak efektów dla tego zwierzaka</span>
            </button>
          </div>
        </template>
      </div>
    </ion-content>
  </ion-modal>
</template>

<style scoped>
.pet-fridge { --height: min(560px, 90dvh); }
.fridge-content { padding: 14px 16px calc(20px + env(safe-area-inset-bottom)); }
.fridge-content p { margin: 0 0 12px; }
.fridge-items { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(125px, 100%), 1fr)); gap: 8px; }
.fridge-item {
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 7px;
  border: 1px solid var(--dn-line); border-radius: 14px; background: var(--dn-cream); color: var(--dn-cream-ink);
  overflow-wrap: anywhere;
}
.fridge-item:not(:disabled) { cursor: pointer; }
.fridge-item:disabled { opacity: .7; }
.fridge-item img, .fridge-item ion-icon { width: 50px; height: 50px; object-fit: contain; }
.fridge-effect { font-size: .8rem; }
.fridge-price {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px; border-radius: 999px;
  background: var(--dn-bg); color: var(--dn-ink); font-size: .76rem; font-weight: 750;
}
.fridge-price img { width: 15px; height: 15px; }
.fridge-price.is-unaffordable {
  background: color-mix(in srgb, var(--dn-danger) 12%, var(--dn-bg));
  color: color-mix(in srgb, var(--dn-danger) 85%, var(--dn-ink));
}
.fridge-stock, .fridge-free { background: color-mix(in srgb, var(--dn-icon-mint) 27%, var(--dn-bg)); }
.fridge-stock { padding: 2px 6px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.fridge-selection-error { color: var(--dn-danger); }
</style>
