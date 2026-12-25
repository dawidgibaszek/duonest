<script setup lang="ts">
import { arrowUndoOutline, cartOutline, checkmarkOutline, chevronBackOutline, storefrontOutline, trashOutline } from 'ionicons/icons'
import {
  comparePetWardrobeRarity, fitsPetSpecies, isPetWardrobePurchasable, isPetWardrobeVisibleInShop, PET_WARDROBE_SLOTS, petWardrobePrice,
  wardrobeArtForSpecies, type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeSlot
} from '~/functions/src/petWardrobe'
import type { PetSpecies } from '~/functions/src/petSpecies'
import { formatPetCurrency, formatPetCurrencyFull } from '~/utils/petCurrencyFormat'
import { petCategoryIcons, petCategoryNames } from '~/utils/petWardrobeCategories'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  active: boolean
  initialCategory?: PetWardrobeSlot
  previewStatus: 'loading' | 'ready' | 'error'
  name: string
  species: PetSpecies
  items: readonly PetWardrobeItem[]
  ownedIds: ReadonlySet<string>
  outfit: Partial<PetWardrobeOutfit>
  diamonds: number
  ready: boolean
  loadFailed: boolean
  buying: boolean
  purchaseError: string
}>()
const emit = defineEmits<{ buy: [items: PetWardrobeItem[]]; clearError: []; refresh: []; retryPreview: [] }>()
const categoryChoice = ref<PetWardrobeSlot>()
const previewSurface = ref<HTMLElement>()
const keepMounted = ref(false)
const presented = ref(false)
const sheetReady = ref(false)
const list = ref<HTMLElement>()
const reviewing = ref(false)
type Fitting = Partial<Record<PetWardrobeSlot, string>>
const tried = ref<Fitting>({})
const inReview = ref<Fitting>({})
const fitting = computed(() => reviewing.value ? inReview.value : tried.value)
const cartIds = ref<string[]>([])

const offers = computed(() => props.items.filter(item => fitsPetSpecies(item, props.species)
  && isPetWardrobeVisibleInShop(item) && !props.ownedIds.has(item.id)))
const categories = computed(() => (Object.keys(PET_WARDROBE_SLOTS) as PetWardrobeSlot[])
  .filter(slot => offers.value.some(item => item.slot === slot)))
const category = computed(() => categoryChoice.value && categories.value.includes(categoryChoice.value)
  ? categoryChoice.value : categories.value[0])
const visibleItems = computed(() => offers.value.filter(item => item.slot === category.value).sort(comparePetWardrobeRarity))
const previewOutfit = computed(() => ({ ...props.outfit, ...fitting.value }))
const animatedPreview = computed(() => props.items.some(item =>
  previewOutfit.value[item.slot] === item.id && !!wardrobeArtForSpecies(item, props.species)?.gifPath))
const previewTarget = computed(() => presented.value ? previewSurface.value : undefined)
defineExpose({ previewTarget, previewOutfit, animatedPreview })

// The preview has one item per slot. The cart can hold several alternatives for the same slot.
const byId = computed(() => new Map(offers.value.map(item => [item.id, item])))
const cart = computed(() => cartIds.value.map(id => byId.value.get(id))
  .filter((item): item is PetWardrobeItem => !!item && isPetWardrobePurchasable(item)))
const selection = computed(() => offers.value.filter(item => tried.value[item.slot] === item.id))
const toAdd = computed(() => selection.value.filter(item => isPetWardrobePurchasable(item) && !cartIds.value.includes(item.id)))
const hasPreviewOnly = computed(() => selection.value.some(item => !isPetWardrobePurchasable(item)))
const sum = (items: PetWardrobeItem[]) => items.reduce((total, item) => total + petWardrobePrice(item.priceDiamonds), 0)
const total = computed(() => sum(cart.value))
const addPrice = computed(() => sum(toAdd.value))

function togglePreview(item: PetWardrobeItem) {
  const slots = fitting.value
  if (slots[item.slot] === item.id) delete slots[item.slot]
  else slots[item.slot] = item.id
}

function resetPreview() {
  if (reviewing.value) inReview.value = {}
  else tried.value = {}
}

function reviewCart() {
  const slots: Fitting = {}
  for (const { id, slot } of cart.value) {
    if (!slots[slot] || tried.value[slot] === id) slots[slot] = id
  }
  inReview.value = slots
  reviewing.value = true
}

function addSelection() {
  if (props.buying || !toAdd.value.length) return
  cartIds.value.push(...toAdd.value.map(item => item.id))
  emit('clearError')
}

function remove(item: PetWardrobeItem) {
  cartIds.value = cartIds.value.filter(id => id !== item.id)
  if (inReview.value[item.slot] === item.id) delete inReview.value[item.slot]
  if (tried.value[item.slot] === item.id) delete tried.value[item.slot]
  if (!cartIds.value.length) reviewing.value = false
  emit('clearError')
}

watch(open, shown => {
  if (!shown) return
  categoryChoice.value = props.initialCategory
  reviewing.value = false
  tried.value = {}
  emit('clearError')
})
watch([category, open], () => {
  if (list.value) list.value.scrollTop = 0
}, { flush: 'post' })

// Reconcile catalogue updates, purchases by the other partner and account changes.
watch(byId, available => {
  cartIds.value = cart.value.map(item => item.id)
  for (const slot of Object.keys(PET_WARDROBE_SLOTS) as PetWardrobeSlot[]) {
    const id = tried.value[slot]
    if (id && available.get(id)?.slot !== slot) delete tried.value[slot]
    const reviewed = inReview.value[slot]
    if (reviewed && (!cartIds.value.includes(reviewed) || available.get(reviewed)?.slot !== slot)) delete inReview.value[slot]
  }
  if (!cartIds.value.length) reviewing.value = false
})
watch(() => props.species, () => {
  tried.value = {}
  cartIds.value = []
  reviewing.value = false
})
</script>

<template>
  <ion-modal :is-open="open" :keep-contents-mounted="keepMounted" class="dn-form-sheet-modal dn-pastel-sheet pet-modal pet-shop"
    :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false" :can-dismiss="!buying"
    aria-labelledby="pet-shop-title" @willPresent="presented = true" @didPresent="keepMounted = true; sheetReady = true"
    @willDismiss="presented = false; sheetReady = false" @didDismiss="open = false">
    <DuoPetSheetHeader :title="reviewing ? 'Koszyk' : 'Sklep'" title-id="pet-shop-title" close-label="Zamknij sklep"
      :close-disabled="buying" @close="open = false">
      <span class="shop-balance" role="img" :aria-label="`Diamenty: ${formatPetCurrencyFull(diamonds)}`" :title="formatPetCurrencyFull(diamonds)">
        <img src="/pet-currencies/diamond.webp" alt="" width="24" height="24">
        {{ formatPetCurrency(diamonds) }}
      </span>
    </DuoPetSheetHeader>

    <div class="shop-layout">
      <section class="shop-preview" :aria-label="`Podgląd zwierzaka ${name}`">
        <div class="shop-preview-scene" aria-hidden="true">
          <div ref="previewSurface" />
        </div>
        <span class="shop-sign">
          <ion-icon :icon="storefrontOutline" aria-hidden="true" /> Przymierzalnia
        </span>
        <button v-if="Object.keys(fitting).length" type="button" class="shop-reset dn-button-preview" aria-label="Przywróć obecny strój"
          :disabled="buying" @click="resetPreview">
          <ion-icon :icon="arrowUndoOutline" aria-hidden="true" />
        </button>
        <button v-if="previewStatus === 'error'" type="button" class="dn-button-secondary shop-preview-message"
          @click="emit('retryPreview')">Ponów podgląd</button>
        <span v-else-if="!loadFailed && previewStatus === 'loading'" class="shop-preview-message" role="status">
          <ion-spinner name="crescent" aria-hidden="true" /> Wczytywanie…
        </span>
      </section>

      <section v-show="!reviewing" class="shop-stock" aria-label="Oferta sklepu">
        <DuoPetCategories v-if="category" aria-label="Kategorie dodatków" :categories="categories" :category="category"
          :presented="sheetReady && !reviewing" :tried="tried" @select="categoryChoice = $event" />
        <h3 v-if="category">{{ petCategoryNames[category] }} <span>{{ visibleItems.length }} szt.</span></h3>
        <div ref="list" class="shop-list" :class="{ 'ion-content-scroll-host': !reviewing }" :aria-busy="!ready && !loadFailed">
          <div v-if="loadFailed && !ready" class="shop-empty">
            <p role="alert">Nie udało się wczytać sklepu.</p>
            <button type="button" class="dn-button-secondary" @click="emit('refresh')">Ponów</button>
          </div>
          <p v-else-if="!ready" class="shop-empty" role="status">Wczytywanie dodatków…</p>
          <p v-else-if="!offers.length" class="shop-empty">Macie już wszystkie dostępne dodatki.</p>
          <div v-else class="shop-grid">
            <button v-for="item in visibleItems" :key="item.id" type="button" class="shop-item dn-button-preview"
              :data-pet-rarity="item.rarity" :aria-pressed="tried[item.slot] === item.id" @click="togglePreview(item)">
              <ion-icon v-if="tried[item.slot] === item.id" class="shop-selected" :icon="checkmarkOutline" aria-hidden="true" />
              <span class="shop-item-art" aria-hidden="true">
                <DuoPetItemThumbnail :item="item" :species="species" :active="active && open && presented && !reviewing">
                  <ion-icon :icon="petCategoryIcons[item.slot]" />
                </DuoPetItemThumbnail>
              </span>
              <strong>{{ item.label }}</strong>
              <DuoPetRarityBadge :rarity="item.rarity" />
              <span v-if="cartIds.includes(item.id)" class="shop-price in-cart"><ion-icon :icon="cartOutline" aria-hidden="true" /> W koszyku</span>
              <span v-else-if="!isPetWardrobePurchasable(item)" class="shop-price">Tylko podgląd</span>
              <span v-else-if="!petWardrobePrice(item.priceDiamonds)" class="shop-price">Darmowe</span>
              <span v-else class="shop-price" role="img" :aria-label="`Cena w diamentach ${formatPetCurrencyFull(petWardrobePrice(item.priceDiamonds))}`">
                <img src="/pet-currencies/diamond.webp" alt="" width="17" height="17">
                {{ formatPetCurrency(petWardrobePrice(item.priceDiamonds), { exact: true }) }}
              </span>
            </button>
          </div>
        </div>
      </section>

      <section v-if="reviewing" class="shop-review ion-content-scroll-host" aria-label="Zawartość koszyka">
        <div v-for="item in cart" :key="item.id" class="cart-row">
          <button type="button" class="cart-preview dn-button-preview" :aria-pressed="inReview[item.slot] === item.id"
            :disabled="buying" @click="togglePreview(item)">
            <span class="shop-item-art" :data-pet-rarity="item.rarity">
              <DuoPetItemThumbnail :item="item" :species="species" :active="active && open && presented">
                <ion-icon :icon="petCategoryIcons[item.slot]" />
              </DuoPetItemThumbnail>
            </span>
            <span>{{ item.label }}<small>{{ petCategoryNames[item.slot] }}</small></span>
          </button>
          <span class="shop-price">
            <img src="/pet-currencies/diamond.webp" alt="Diamenty" width="17" height="17">
            {{ formatPetCurrency(petWardrobePrice(item.priceDiamonds), { exact: true }) }}
          </span>
          <button type="button" class="cart-remove dn-button-preview" :aria-label="`Usuń z koszyka: ${item.label}`"
            :disabled="buying" @click="remove(item)"><ion-icon :icon="trashOutline" aria-hidden="true" /></button>
        </div>
      </section>
      <footer class="shop-checkout">
        <template v-if="reviewing">
          <p v-if="purchaseError" class="shop-error" role="alert">{{ purchaseError }}</p>
          <p v-else-if="diamonds < total" role="status">Brakujące diamenty <strong>{{ formatPetCurrencyFull(total - diamonds) }}</strong></p>
          <button type="button" class="shop-back dn-button-preview" :disabled="buying" @click="reviewing = false; emit('clearError')">
            <ion-icon :icon="chevronBackOutline" aria-hidden="true" /> Sklep
          </button>
          <button type="button" class="shop-primary dn-button-preview" :disabled="buying || !cart.length || diamonds < total" @click="emit('buy', cart)">
            <template v-if="buying">Kupowanie…</template>
            <template v-else-if="!total">Odbierz za darmo</template>
            <template v-else>Kup za <img src="/pet-currencies/diamond.webp" alt="diamenty" width="19" height="19"> {{ formatPetCurrency(total, { exact: true }) }}</template>
          </button>
        </template>
        <template v-else>
          <p v-if="hasPreviewOnly" role="status">Dodatki tylko do podglądu nie trafią do koszyka.</p>
          <button type="button" class="dn-button-preview" :class="cart.length && !toAdd.length ? 'shop-primary' : 'shop-cart'" :disabled="!cart.length" @click="reviewCart">
            <ion-icon :icon="cartOutline" aria-hidden="true" />
            <span aria-live="polite">Koszyk ({{ cart.length }})</span>
            <template v-if="cart.length && !toAdd.length">
              <img src="/pet-currencies/diamond.webp" alt="diamenty" width="18" height="18">{{ formatPetCurrency(total, { exact: true }) }}
            </template>
          </button>
          <button v-if="toAdd.length" type="button" class="shop-primary dn-button-preview" :disabled="buying" @click="addSelection">
            Do koszyka ({{ toAdd.length }}) <img src="/pet-currencies/diamond.webp" alt="diamenty" width="18" height="18">
            {{ formatPetCurrency(addPrice, { exact: true }) }}
          </button>
          <span v-else-if="!cart.length" class="shop-hint">Wybierz dodatki do przymiarki</span>
        </template>
      </footer>
    </div>
  </ion-modal>
</template>

<style scoped>
.pet-shop {
  --height: min(860px, calc(100dvh - max(10px, env(safe-area-inset-top, 0px))));
  --width: min(920px, 100vw);
  --shop-gap: clamp(10px, 3.5vw, 18px);
}
.pet-shop :deep(.ion-delegate-host) { min-height: 0; }
.shop-balance, .shop-price, .shop-sign, .shop-preview-message, .shop-checkout button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-weight: 850;
  font-variant-numeric: tabular-nums;
}
.shop-layout {
  display: grid;
  grid-template-rows: clamp(150px, min(30dvh, 68vw), 300px) minmax(0, 1fr) auto;
  flex: 1 1 0;
  min-height: 0;
  background: var(--dn-bg);
}
.shop-preview {
  position: relative;
  min-width: 0;
  overflow: hidden;
  container-type: size;
}
.shop-preview-scene {
  --room-art: url('/pet-rooms/shop.webp');
  display: grid;
  place-items: center;
  height: 100%;
  background: var(--pet-room-overlay), var(--dn-canvas) var(--room-art) center 83% / cover no-repeat;
}
.shop-preview-scene > div { width: min(100%, 98cqh, 360px); }
@container (aspect-ratio < 1 / 1) {
  .shop-preview-scene {
    --room-art: url('/pet-rooms/shop-portrait.webp');
    background-position: center 87%;
    align-items: end;
    padding-bottom: 4cqh;
  }
}
.shop-sign, .shop-reset, .shop-preview-message {
  position: absolute;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: .79rem;
  border-radius: 12px;
}
.shop-sign { top: 10px; left: var(--shop-gap); padding: 7px 10px; }
.shop-sign ion-icon { font-size: 17px; }
.shop-reset, .cart-remove {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  font-size: 21px;
}
.shop-reset { right: var(--shop-gap); top: 10px; }
.shop-preview-message { bottom: 8px; left: 50%; transform: translateX(-50%); padding: 7px 10px; }
.shop-preview-message ion-spinner { width: 15px; height: 15px; }
.shop-stock {
  display: grid;
  grid-template: auto minmax(0, 1fr) / clamp(78px, 23vw, 96px) minmax(0, 1fr);
  min-height: 0;
  min-width: 0;
}
.shop-stock h3 {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0;
  padding: 14px var(--shop-gap) 8px;
  font-size: 1rem;
  font-weight: 850;
}
.shop-stock h3 span { color: var(--dn-muted); font-size: .8rem; font-weight: 650; }
.shop-list, .shop-review {
  overflow-y: auto;
  overscroll-behavior: contain;
  min-width: 0;
  scrollbar-width: thin;
  padding: 4px var(--shop-gap) 14px;
}
.shop-list:only-child { grid-column: 1 / -1; grid-row: 1 / -1; }
.shop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(103px, 100%), 1fr)); gap: 10px; }
.shop-item {
  position: relative;
  display: grid;
  grid-template-rows: 58px 1fr auto auto;
  justify-items: center;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 9px 5px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  overflow-wrap: anywhere;
  font-size: .82rem;
  line-height: 1.2;
}
.shop-item strong { font-weight: 800; text-wrap: balance; }
.shop-selected {
  position: absolute;
  top: 5px;
  right: 5px;
  z-index: 1;
  padding: 4px;
  background: var(--dn-ink);
  color: var(--dn-bg);
  border-radius: 50%;
  font-size: 15px;
}
.shop-item[aria-pressed='true'], .cart-preview[aria-pressed='true'] .shop-item-art {
  border-color: var(--dn-ink);
  box-shadow: inset 0 0 0 1px var(--dn-ink);
  background: var(--dn-canvas);
}
.shop-item-art { display: grid; place-items: center; width: 62px; height: 58px; }
.shop-item-art ion-icon { font-size: 23px; }
.shop-item :deep(.pet-rarity-badge) { font-size: .68rem; padding: 3px 5px; gap: 3px; }
.shop-price { font-size: .8125rem; min-height: 22px; flex-wrap: wrap; }
.shop-price.in-cart { font-size: .75rem; }
.shop-empty { margin: 16px 0; color: var(--dn-ink-soft); text-align: center; }
.shop-review { padding-top: 10px; }
.cart-row { display: grid; grid-template-columns: minmax(0, 1fr) auto 44px; align-items: center; gap: 8px; }
.cart-row + .cart-row { border-top: 1px solid var(--dn-line); }
.cart-preview {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  text-align: left;
  background: transparent;
  font-size: .9rem;
  font-weight: 850;
  line-height: 1.25;
}
.cart-preview small { display: block; color: var(--dn-muted); margin-top: 4px; font-weight: 650; }
.cart-preview .shop-item-art {
  width: 52px;
  height: 52px;
  flex: none;
  padding: 6px;
  border-radius: 13px;
  border: 1px solid var(--dn-line);
}
.cart-remove { background: transparent; border-radius: 12px; }
.shop-checkout {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px var(--shop-gap) max(12px, var(--ion-safe-area-bottom, 0px));
  border-top: 1px solid var(--dn-line);
  background: var(--dn-bg);
}
.shop-checkout button { min-height: 47px; font-size: .875rem; padding: 8px clamp(8px, 3vw, 16px); border-radius: 14px; overflow-wrap: anywhere; }
.shop-checkout ion-icon { font-size: 21px; flex: none; }
.shop-cart, .shop-back { background: var(--dn-canvas); color: var(--dn-ink); }
.shop-primary { flex: 1; background: var(--dn-ink); color: var(--dn-bg); }
.shop-primary:disabled { background: var(--dn-line); color: var(--dn-ink-soft); }
.shop-hint { flex: 1; font-size: .85rem; text-align: center; color: var(--dn-ink-soft); text-wrap: balance; }
.shop-checkout p, .shop-error { width: 100%; margin: 0; color: var(--dn-ink-soft); text-align: center; font-size: .82rem; }
.shop-error { font-weight: 800; padding: 10px; background: var(--dn-canvas); }
.pet-shop button:not(:disabled) { cursor: pointer; }
.pet-shop button:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
@media (hover: hover) {
  .shop-item:hover { border-color: var(--dn-muted); }
  .cart-remove:hover, .shop-cart:not(:disabled):hover, .shop-reset:hover { background: var(--dn-line); }
}
@media (max-width: 355px) {
  .shop-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .shop-sign { padding: 6px; font-size: .72rem; }
}
@media (min-width: 500px) and (max-width: 599px) and (min-height: 501px) {
  .shop-layout { grid-template-rows: min(34dvh, 320px) minmax(0, 1fr) auto; }
}
@media (min-width: 600px), (min-width: 515px) and (max-height: 500px) {
  .pet-shop { --height: min(680px, 82vw, 92dvh); }
  .shop-layout { grid-template: minmax(0, 1fr) auto / 40% minmax(0, 1fr); }
  .shop-preview { grid-row: 1 / -1; }
  .shop-stock { grid-template-columns: 86px minmax(0, 1fr); }
  .shop-checkout { grid-column: 2; }
}
</style>
