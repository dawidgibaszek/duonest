<script setup lang="ts">
import { translateAppError } from '~/utils/errorTranslator'
import { checkmarkCircle, checkmarkOutline, chevronDownOutline, chevronForwardOutline, optionsOutline, restaurantOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { newDocumentId } from '~/composables/duo/utils'
import { PET_FOOD_STATS, petFoodQuantity, type PetFoodStock, type PetFridge } from '~/functions/src/petFood'
import { petStatOptions } from '~/utils/petStatOptions'
import type { PetSpecies } from '~/functions/src/petSpecies'
import { formatPetCurrency, formatPetCurrencyFull } from '~/utils/petCurrencyFormat'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ partnershipId?: string; species: PetSpecies; coins: number; stock?: PetFoodStock; busy: boolean }>()
type Food = PetFridge['items'][number]
const emit = defineEmits<{ select: [item: Food] }>()
const catalog = shallowRef<PetFridge>()
const error = ref(false)
const attempt = ref(0)
const processing = ref<string>()
const selectionError = ref('')
const purchased = shallowRef<Food & { requestId: string }>()
const pendingRequests = reactive(new Map<string, string>())
const content = ref<{ $el: HTMLIonContentElement }>()
const stockOnly = ref(false)
const includeNegative = ref(false)

function requestKey(foodId: string, priceCoins: number | null) {
  return JSON.stringify([props.partnershipId, foodId, priceCoins])
}
const items = computed(() => catalog.value?.items.flatMap(item => {
  const deltas = Object.values(item.effects)
  if (!deltas.some(Boolean)) return []
  const quantity = petFoodQuantity(props.stock, item.id)
  const beneficial = deltas.some(delta => delta > 0)
  const retryingPurchase = pendingRequests.has(requestKey(item.id, item.priceCoins))
  const tooExpensive = !stockOnly.value && !retryingPurchase && props.coins < item.priceCoins
  return [{ item, quantity, beneficial, tooExpensive, retryingPurchase }]
}) ?? [])

const stockItems = computed(() => items.value.filter(row => row.quantity))
const stockCount = computed(() => stockItems.value.reduce((sum, row) => sum + row.quantity, 0))
const sourceItems = computed(() => stockOnly.value ? stockItems.value : items.value)
const hasNegativeOnly = computed(() => sourceItems.value.some(row => !row.beneficial))
const filteredItems = computed(() => includeNegative.value ? sourceItems.value : sourceItems.value.filter(row => row.beneficial))
const effect = ref<keyof typeof PET_FOOD_STATS | ''>('')
const effectTrigger = useId()
const anyEffect = { id: '', label: 'Każdy efekt', icon: optionsOutline } as const
const availableEffects = computed(() => petStatOptions.filter(stat =>
  filteredItems.value.some(({ item }) => item.effects[stat.id])))
const selectedEffect = computed(() => availableEffects.value.find(stat => stat.id === effect.value) ?? anyEffect)
const visibleItems = computed(() => {
  const stat = effect.value
  if (!stat) return filteredItems.value
  return filteredItems.value.filter(({ item }) => item.effects[stat])
    .sort((a, b) => (b.item.effects[stat] ?? 0) - (a.item.effects[stat] ?? 0))
})

watch(availableEffects, options => {
  if (effect.value && !options.some(stat => stat.id === effect.value)) effect.value = ''
})
watch([stockOnly, effect, includeNegative], () => {
  if (open.value) void content.value?.$el.scrollToTop()
})
watch(stockOnly, () => {
  purchased.value = undefined
  selectionError.value = ''
})
watch(() => props.partnershipId, () => pendingRequests.clear())

function resetFilters() {
  stockOnly.value = false
  includeNegative.value = false
  effect.value = ''
}

function showPurchase() {
  if (!purchased.value || processing.value) return
  effect.value = ''
  includeNegative.value = !items.value.find(row => row.item.id === purchased.value?.id)?.beneficial
  stockOnly.value = true
}

async function select(item: Food) {
  const id = props.partnershipId
  const shown = catalog.value
  if (!id || !open.value || !shown || processing.value || props.busy) return
  const taking = stockOnly.value
  const action = taking ? 'pet/take-food' : 'pet/buy-food'
  const priceCoins = taking ? null : item.priceCoins
  const key = requestKey(item.id, priceCoins)
  const retry = pendingRequests.get(key)
  if (taking ? !petFoodQuantity(props.stock, item.id) : (!retry && props.coins < item.priceCoins)) return
  const requestId = retry ?? newDocumentId('pet_')
  pendingRequests.set(key, requestId)
  processing.value = item.id
  selectionError.value = ''
  try {
    await getFirebaseBridge().callApi('/api/duo/mutate', { action, id, foodId: item.id, priceCoins, requestId })
    pendingRequests.delete(key)
    if (open.value && props.partnershipId === id && catalog.value === shown) {
      if (taking) emit('select', item)
      else purchased.value = { ...item, requestId }
    }
  } catch (cause) {
    const status = (cause as { status?: number })?.status
    if (status && status < 500 && status !== 408 && status !== 429) pendingRequests.delete(key)
    if (open.value && props.partnershipId === id && catalog.value === shown) {
      purchased.value = undefined
      selectionError.value = translateAppError(cause, taking
        ? 'Nie udało się wyjąć jedzenia. Spróbuj ponownie.'
        : 'Nie udało się kupić jedzenia. Spróbuj ponownie.')
    }
  } finally {
    processing.value = undefined
  }
}

watch([open, () => props.partnershipId, () => props.species, attempt], async ([shown, id], _, onCleanup) => {
  resetFilters()
  catalog.value = undefined
  error.value = false
  selectionError.value = ''
  purchased.value = undefined
  if (!shown || !id) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const result = await getFirebaseBridge().callApi<PetFridge>('/api/duo/mutate', { action: 'pet/fridge', id })
    if (!current) return
    if (result.species === props.species) catalog.value = result
    else error.value = true
  } catch {
    if (current) error.value = true
  }
})
</script>

<template>
  <ion-modal :is-open="open" class="dn-form-sheet-modal dn-pastel-sheet pet-modal pet-fridge"
    :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false"
    aria-labelledby="pet-fridge-title" @didDismiss="open = false">
    <DuoPetSheetHeader title="Lodówka" title-id="pet-fridge-title" close-label="Zamknij lodówkę" @close="open = false">
      <span class="fridge-balance" role="img" :aria-label="`Monety: ${formatPetCurrencyFull(coins)}`" :title="formatPetCurrencyFull(coins)">
        <img src="/pet-currencies/coin.webp" alt="" width="24" height="24">
        {{ formatPetCurrency(coins) }}
      </span>
      <template #controls>
        <div v-if="items.length" class="fridge-filters dn-local-button-colors">
          <div role="group" aria-label="Źródło jedzenia">
            <button type="button" :aria-pressed="!stockOnly" :disabled="!!processing" @click="stockOnly = false">Sklep</button>
            <button type="button" class="fridge-stock-tab" :aria-pressed="stockOnly" :disabled="!!processing"
              :aria-label="`Zapasy, liczba porcji: ${formatPetCurrencyFull(stockCount)}`" @click="stockOnly = true">
              Zapasy
              <span :key="stockCount" class="fridge-count" :class="{ 'is-empty': !stockCount }"
                :title="formatPetCurrencyFull(stockCount)" aria-hidden="true">{{ formatPetCurrency(stockCount) }}</span>
            </button>
          </div>
          <button v-if="availableEffects.length" :id="effectTrigger" class="fridge-effect-picker" type="button"
            aria-haspopup="dialog" :aria-label="`Filtruj według efektu: ${selectedEffect.label}`">
            <ion-icon :icon="selectedEffect.icon" aria-hidden="true" />
            {{ selectedEffect.label }}
            <ion-icon :icon="chevronDownOutline" aria-hidden="true" />
          </button>
          <ion-toggle v-if="hasNegativeOnly" class="fridge-negative-toggle" justify="space-between"
            :checked="includeNegative" @ionChange="includeNegative = $event.detail.checked">
            Pokaż też jedzenie, które tylko szkodzi
          </ion-toggle>
        </div>
        <div role="status" aria-atomic="true">
          <button v-if="purchased" :key="purchased.requestId" type="button" class="fridge-purchase dn-button-preview"
            :disabled="!!processing" @click="showPurchase">
            <span class="fridge-purchase-art" aria-hidden="true">
              <img v-if="purchased.image" :src="purchased.image" alt="" width="34" height="34">
              <ion-icon :icon="checkmarkCircle" />
            </span>
            <span><strong>Zakup udany</strong>Jedzenie znajdziesz w zapasach.</span>
            <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
          </button>
        </div>
        <p v-if="selectionError" class="fridge-feedback" role="alert">{{ selectionError }}</p>
      </template>
    </DuoPetSheetHeader>
    <ion-content ref="content">
      <div class="fridge-content">
        <p v-if="error" role="alert">Nie udało się otworzyć katalogu jedzenia.</p>
        <button v-if="error" type="button" class="dn-button-secondary" @click="attempt++">Spróbuj ponownie</button>
        <p v-else-if="!catalog" role="status">Wczytywanie jedzenia…</p>
        <p v-else-if="!items.length">Brak jedzenia dla tego zwierzaka.</p>
        <div v-else-if="!visibleItems.length" class="fridge-empty">
          <ion-icon :icon="restaurantOutline" aria-hidden="true" />
          <template v-if="stockOnly && !sourceItems.length">
            <p role="status">Brak zapasów dla tego zwierzaka.</p>
            <button type="button" class="dn-button-secondary" @click="stockOnly = false">Przejdź do sklepu</button>
          </template>
          <p v-else-if="!filteredItems.length" role="status">Brak jedzenia z dodatnim efektem dla tego zwierzaka.</p>
          <template v-else>
            <p role="status">Żaden produkt nie pasuje do filtrów.</p>
            <button type="button" class="dn-button-secondary" @click="effect = ''">Pokaż każdy efekt</button>
          </template>
        </div>
        <template v-else>
          <div class="fridge-items">
            <button v-for="{ item, quantity, tooExpensive, retryingPurchase } in visibleItems" :key="item.id" class="fridge-item dn-button-preview" type="button"
              :aria-busy="processing === item.id" :disabled="!!processing || busy || tooExpensive" @click="select(item)">
              <span class="fridge-art" aria-hidden="true">
                <img v-if="item.image" :src="item.image" alt="" loading="lazy">
                <ion-icon v-else :icon="restaurantOutline" />
              </span>
              <span class="fridge-details">
                <strong>{{ item.label }}</strong>
                <span class="fridge-effects">
                  <span v-for="(delta, stat) in item.effects" :key="stat" class="fridge-effect" :class="{ 'is-filtered': effect === stat }">
                    {{ PET_FOOD_STATS[stat] }} <b :class="{ 'is-negative': delta < 0 }">{{ delta > 0 ? '+' : '' }}{{ delta }}</b>
                  </span>
                </span>
              </span>
              <span v-if="!stockOnly && quantity" class="fridge-quantity">W zapasach · {{ quantity }} szt.</span>
              <span class="fridge-action">
                <ion-spinner v-if="processing === item.id" name="crescent" :aria-label="stockOnly ? 'Wyjmowanie jedzenia' : 'Kupowanie jedzenia'" />
                <span v-else-if="stockOnly" class="fridge-price">Wyjmij · {{ quantity }} szt.</span>
                <span v-else-if="retryingPurchase" class="fridge-price">Ponów zakup</span>
                <span v-else-if="item.priceCoins === 0" class="fridge-price">Dodaj za darmo</span>
                <span v-else class="fridge-price" role="img"
                  :aria-label="`${tooExpensive ? 'Cena w monetach' : 'Kup za'} ${formatPetCurrencyFull(item.priceCoins)}${tooExpensive ? ' · za mało monet' : ''}`">
                  {{ tooExpensive ? 'Cena' : 'Kup za' }}
                  <img src="/pet-currencies/coin.webp" alt="" width="18" height="18">
                  {{ formatPetCurrency(item.priceCoins, { exact: true }) }}
                </span>
                <small v-if="tooExpensive">Za mało monet</small>
              </span>
            </button>
          </div>
        </template>
      </div>
    </ion-content>
    <ion-popover v-if="availableEffects.length" :trigger="effectTrigger" alignment="end" :arrow="false"
      :dismiss-on-select="true" :show-backdrop="false" class="fridge-effect-menu" aria-label="Filtruj według efektu">
      <ion-item v-for="option in [anyEffect, ...availableEffects]" :key="option.id" button :detail="false"
        lines="none" :aria-pressed="effect === option.id" @click="effect = option.id">
        <ion-icon slot="start" :icon="option.icon" aria-hidden="true" />
        {{ option.label }}
        <ion-icon v-if="effect === option.id" slot="end" :icon="checkmarkOutline" aria-hidden="true" />
      </ion-item>
    </ion-popover>
  </ion-modal>
</template>

<style scoped>
ion-modal.pet-fridge {
  --height: min(748px, 90dvh);
  --gutter: clamp(12px, 4vw, 20px);
  --background: var(--dn-bg);
}
.pet-fridge ion-content { --background: var(--dn-bg); }
.fridge-balance, .fridge-price {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-weight: 850;
  font-variant-numeric: tabular-nums;
}
.fridge-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 16px var(--gutter) 8px;
  background: var(--dn-bg);
}
.fridge-filters div { display: flex; border-radius: 14px; background: var(--dn-canvas); }
.fridge-filters button {
  min-height: 44px;
  padding: 0 clamp(8px, 2.6vw, 16px);
  border: 0;
  border-radius: 14px;
  color: var(--dn-ink-soft);
  background: transparent;
  cursor: pointer;
  font: inherit;
  font-size: .85rem;
  font-weight: 800;
}
.fridge-filters button[aria-pressed='true'] { background: var(--dn-ink); color: var(--dn-bg); }
.fridge-stock-tab { display: flex; align-items: center; gap: 6px; }
.fridge-count {
  display: grid;
  place-items: center;
  min-width: 21px;
  height: 21px;
  padding-inline: 5px;
  border-radius: 999px;
  background: var(--dn-ink);
  color: var(--dn-bg);
  font-size: .75rem;
  font-variant-numeric: tabular-nums;
}
.fridge-count.is-empty { background: var(--dn-accent-deep); color: var(--dn-ink-soft); }
[aria-pressed='true'] .fridge-count { background: var(--dn-bg); color: var(--dn-ink); }
.fridge-filters .fridge-effect-picker {
  flex: 1 0 auto;
  display: flex;
  align-items: center;
  gap: 7px;
  border: 1px solid var(--dn-line);
}
.fridge-effect-picker ion-icon { font-size: 18px; }
.fridge-effect-picker ion-icon:last-child { margin-left: auto; font-size: 16px; }
.fridge-effect-menu { --width: 216px; --background: var(--dn-bg); --offset-y: 6px; }
.fridge-effect-menu::part(content) { border-radius: 16px; }
.fridge-effect-menu ion-item {
  --min-height: 46px;
  --background: var(--dn-bg);
  --color: var(--dn-ink);
  font-size: .9rem;
  font-weight: 700;
}
.fridge-effect-menu ion-item[aria-pressed="true"] { --background: color-mix(in srgb, var(--dn-ink) 5%, var(--dn-bg)); }
.fridge-effect-menu ion-icon { font-size: 19px; color: var(--dn-ink); }
.fridge-effect-menu ion-icon[slot="start"] { margin-right: 10px; }
.fridge-negative-toggle {
  flex: 1 0 100%;
  height: 44px;
  font-size: .85rem;
  font-weight: 700;
  --track-background-checked: var(--dn-ink);
  --handle-background-checked: var(--dn-bg);
}
.fridge-negative-toggle::part(label) { white-space: normal; }
.fridge-content { padding: 18px var(--gutter) calc(22px + var(--ion-safe-area-bottom, 0px)); }
.fridge-content p { margin: 0 0 12px; }
.fridge-items {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.fridge-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  overflow-wrap: anywhere;
  box-shadow: 0 3px 10px rgb(var(--dn-ink-rgb) / .05);
}
.fridge-item:not(:disabled) { cursor: pointer; }
.pet-fridge button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.fridge-art {
  display: grid;
  place-items: center;
  width: 100%;
  height: 74px;
  font-size: 32px;
}
.fridge-art img { width: 100%; height: 74px; object-fit: contain; }
.fridge-details { display: grid; width: 100%; gap: 8px; }
.fridge-details strong { font-size: .95rem; line-height: 1.2; font-weight: 850; text-wrap: balance; }
.fridge-effects { display: grid; gap: 3px; color: var(--dn-ink-soft); font-size: .8125rem; line-height: 1.35; }
.fridge-effect { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 3px; }
.fridge-effect.is-filtered { order: -1; font-weight: 800; }
.fridge-effect b { color: var(--dn-ink); font-weight: 850; }
.fridge-effect .is-negative { padding-inline: 5px; background: var(--dn-ink); color: var(--dn-bg); border-radius: 6px; }
.fridge-feedback { margin: 0 var(--gutter) 10px; color: var(--dn-ink); font-size: .875rem; font-weight: 800; }
.fridge-purchase {
  display: flex;
  align-items: center;
  gap: 12px;
  width: calc(100% - 2 * var(--gutter));
  margin: 0 var(--gutter) 12px;
  padding: 10px 12px;
  border: 0;
  border-radius: 16px;
  background: var(--dn-canvas);
  color: var(--dn-ink-soft);
  font: inherit;
  font-size: .8125rem;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
}
.fridge-purchase strong { display: block; color: var(--dn-ink); font-size: .9rem; font-weight: 850; }
.fridge-purchase > ion-icon { flex: none; margin-left: auto; font-size: 17px; }
.fridge-purchase-art {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 24px;
}
.fridge-purchase-art img { object-fit: contain; }
.fridge-purchase-art img + ion-icon {
  position: absolute;
  right: -3px;
  bottom: -1px;
  background: var(--dn-bg);
  border-radius: 50%;
  font-size: 18px;
}
@media (prefers-reduced-motion: no-preference) {
  .fridge-count:not(.is-empty) { animation: fridge-count-in .28s ease-out; }
  .fridge-purchase { animation: fridge-purchase-in .2s ease-out; }
  @keyframes fridge-count-in { 45% { transform: scale(1.16); } }
  @keyframes fridge-purchase-in { from { opacity: 0; transform: translateY(-4px); } }
}
.fridge-quantity { color: var(--dn-ink-soft); font-size: .75rem; line-height: 1.3; }
.fridge-action {
  display: grid;
  place-items: center;
  margin-top: auto;
  width: 100%;
  min-height: 36px;
  background: var(--dn-ink);
  color: var(--dn-bg);
  border-radius: 11px;
  font-size: .8125rem;
}
.fridge-price { flex-wrap: wrap; padding: 4px; }
.fridge-item:disabled .fridge-action { background: var(--dn-canvas); color: var(--dn-ink-soft); }
.fridge-action small { font-size: .73rem; font-weight: 650; margin-bottom: 5px; }
.fridge-item ion-spinner { width: 22px; height: 22px; }
.fridge-empty { text-align: center; padding: 48px 0; color: var(--dn-ink-soft); }
.fridge-empty ion-icon { font-size: 38px; margin-bottom: 12px; }
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .fridge-art img { transition: transform .18s ease-out; }
  .fridge-item:hover:not(:disabled) .fridge-art img { transform: translateY(-3px); }
}
@media (min-width: 550px) {
  .fridge-items { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 355px) {
  .fridge-filters .fridge-effect-picker { gap: 4px; padding-inline: 6px; }
  .fridge-item { padding: 10px 8px; }
  .fridge-items { gap: 8px; }
}
</style>
