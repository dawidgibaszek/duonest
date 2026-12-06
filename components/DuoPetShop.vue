<script setup lang="ts">
import { closeOutline, shirtOutline, storefrontOutline } from 'ionicons/icons'
import {
  comparePetWardrobeRarity, fitsPetSpecies, isPetWardrobePurchasable, isPetWardrobeVisibleInShop, PET_WARDROBE_SLOTS, petWardrobePrice,
  wardrobeArtForSpecies, type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeSlot
} from '~/functions/src/petWardrobe'
import type { PetSpecies } from '~/functions/src/petSpecies'
import { formatPetCurrency, formatPetCurrencyFull } from '~/utils/petCurrencyFormat'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  active: boolean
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
const emit = defineEmits<{ buy: [item: PetWardrobeItem]; refresh: [] }>()
const categoryChoice = ref<PetWardrobeSlot>()
const selectedId = ref<string>()
const previewStatus = ref<'loading' | 'ready' | 'error'>('loading')
const previewAttempt = ref(0)
const keepMounted = ref(false)
const presented = ref(false)
const list = ref<HTMLElement>()

const offers = computed(() => props.items.filter(item => fitsPetSpecies(item, props.species)
  && isPetWardrobeVisibleInShop(item) && !props.ownedIds.has(item.id)))
const categories = computed(() => (Object.keys(PET_WARDROBE_SLOTS) as PetWardrobeSlot[])
  .filter(slot => offers.value.some(item => item.slot === slot)))
const category = computed(() => categoryChoice.value && categories.value.includes(categoryChoice.value)
  ? categoryChoice.value : categories.value[0])
const visibleItems = computed(() => offers.value.filter(item => item.slot === category.value).sort(comparePetWardrobeRarity))
const selected = computed(() => visibleItems.value.find(item => item.id === selectedId.value))
const selectedPrice = computed(() => petWardrobePrice(selected.value?.priceDiamonds))
const canBuySelected = computed(() => !!selected.value && isPetWardrobePurchasable(selected.value))
const previewOutfit = computed(() => selected.value
  ? { ...props.outfit, [selected.value.slot]: selected.value.id }
  : props.outfit)
const animatedPreview = computed(() => props.items.some(item =>
  previewOutfit.value[item.slot] === item.id && !!wardrobeArtForSpecies(item, props.species)?.gifPath))

watch(open, shown => {
  if (!shown) return
  categoryChoice.value = undefined
  selectedId.value = undefined
})
watch(() => props.species, () => { previewStatus.value = 'loading' })
watch(category, () => {
  selectedId.value = undefined
  if (list.value) list.value.scrollTop = 0
})
</script>

<template>
  <ion-modal :is-open="open" :keep-contents-mounted="keepMounted" class="dn-form-sheet-modal dn-pastel-sheet pet-shop"
    :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false"
    aria-labelledby="pet-shop-title" @didPresent="keepMounted = true; presented = true"
    @willDismiss="presented = false" @didDismiss="open = false">
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true" />
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <ion-icon class="dn-pastel-icon" data-tone="lilac" :icon="storefrontOutline" aria-hidden="true" />
            <h2 id="pet-shop-title" class="dn-form-sheet-title">Sklep</h2>
          </div>
          <div class="shop-header-actions">
            <span class="shop-balance" role="img" :aria-label="`Diamenty: ${formatPetCurrencyFull(diamonds)}`"
              :title="formatPetCurrencyFull(diamonds)">
              <img src="/pet-currencies/diamond.webp" alt="" width="22" height="22">
              {{ formatPetCurrency(diamonds) }}
            </span>
            <button type="button" class="dn-form-sheet-close" aria-label="Zamknij sklep" @click="open = false">
              <ion-icon :icon="closeOutline" aria-hidden="true" />
            </button>
          </div>
        </div>
      </ion-toolbar>
    </ion-header>

    <div class="shop-layout">
      <section class="shop-preview" :aria-label="`Podgląd zwierzaka ${name}`">
        <div class="shop-preview-scene" :data-species="species" aria-hidden="true">
          <DuoPetCharacter :key="`${species}:${previewAttempt}`" :active="active && open && presented"
            :species="species" :items="items" :outfit="previewOutfit" :outfit-ready="ready" :still="!animatedPreview" cache-preview
            @status="previewStatus = $event" />
        </div>
        <button v-if="previewStatus === 'error'" type="button" class="dn-button-secondary shop-preview-message"
          @click="previewStatus = 'loading'; previewAttempt++">Ponów podgląd</button>
        <span v-else-if="!loadFailed && previewStatus === 'loading'" class="dn-pill shop-preview-message shop-preview-loader dn-pet-loading" role="status">
          <ion-spinner name="crescent" aria-hidden="true" />
          Wczytywanie…
        </span>
      </section>
      <nav v-if="categories.length" class="shop-categories" aria-label="Kategorie dodatków">
        <button v-for="slot in categories" :key="slot" type="button" :aria-pressed="slot === category"
          @click="categoryChoice = slot">{{ PET_WARDROBE_SLOTS[slot] }}</button>
      </nav>
      <div ref="list" class="shop-list ion-content-scroll-host" :aria-busy="!ready && !loadFailed">
        <div v-if="loadFailed && !ready" class="shop-empty">
          <p role="alert">Nie udało się wczytać sklepu.</p>
          <button type="button" class="dn-button-secondary" @click="emit('refresh')">Ponów</button>
        </div>
        <p v-else-if="!ready" class="shop-empty" role="status">Wczytywanie dodatków…</p>
        <p v-else-if="!offers.length" class="shop-empty">Macie już wszystkie dostępne dodatki.</p>
        <div v-else class="shop-grid">
          <button v-for="item in visibleItems" :key="item.id" type="button" class="shop-item dn-button-preview"
            :data-pet-rarity="item.rarity" :aria-pressed="selectedId === item.id" @click="selectedId = item.id">
            <span class="shop-item-art" aria-hidden="true">
              <DuoPetItemThumbnail :item="item" :species="species" :active="active && open && presented">
                <ion-icon :icon="shirtOutline" />
              </DuoPetItemThumbnail>
            </span>
            <strong>{{ item.label }}</strong>
            <DuoPetRarityBadge :rarity="item.rarity" />
            <span v-if="!isPetWardrobePurchasable(item)" class="shop-price">Tylko podgląd</span>
            <span v-else-if="petWardrobePrice(item.priceDiamonds) === 0" class="shop-price">Darmowe</span>
            <span v-else class="shop-price" :class="{ 'is-unaffordable': diamonds < petWardrobePrice(item.priceDiamonds) }"
              role="img" :aria-label="`Cena w diamentach ${formatPetCurrencyFull(petWardrobePrice(item.priceDiamonds))}`"
              :title="formatPetCurrencyFull(petWardrobePrice(item.priceDiamonds))">
              <img src="/pet-currencies/diamond.webp" alt="" width="17" height="17">
              {{ formatPetCurrency(petWardrobePrice(item.priceDiamonds)) }}
            </span>
          </button>
        </div>
      </div>
      <div v-if="selected || purchaseError" class="shop-checkout">
        <p v-if="purchaseError" class="shop-error" role="alert">{{ purchaseError }}</p>
        <button v-if="selected" type="button" class="dn-button-primary" :disabled="buying || !canBuySelected || diamonds < selectedPrice"
          @click="emit('buy', selected)">
          <span v-if="buying">Kupowanie…</span>
          <span v-else-if="!canBuySelected">Niedostępny do kupienia</span>
          <span v-else-if="diamonds < selectedPrice">Za mało diamentów</span>
          <span v-else-if="selectedPrice === 0">Odbierz dodatek</span>
          <span v-else role="img" :aria-label="`Kup za ${formatPetCurrencyFull(selectedPrice)} diamentów`">
            Kup za {{ formatPetCurrency(selectedPrice, { exact: true }) }} <img src="/pet-currencies/diamond.webp" alt="" width="19" height="19">
          </span>
        </button>
      </div>
    </div>
  </ion-modal>
</template>

<style scoped>
.pet-shop {
  --height: min(810px, calc(100dvh - max(10px, env(safe-area-inset-top, 0px))));
  --width: min(640px, 100vw);
  --shop-gutter: clamp(12px, 4vw, 20px);
}
.pet-shop :deep(.ion-delegate-host) { min-height: 0; }
.pet-shop .dn-form-sheet-header ion-toolbar {
  --padding-start: 0;
  --padding-end: 0;
  padding-inline: var(--shop-gutter);
}
.shop-header-actions, .shop-balance, .shop-price, .shop-checkout button > span {
  display: inline-flex; align-items: center; gap: 5px;
}
.shop-header-actions { gap: 8px; }
.shop-balance, .shop-price {
  padding: 4px 8px; border: 1px solid var(--dn-line); border-radius: 999px;
  background: var(--dn-bg); color: var(--dn-ink); font-weight: 750; font-variant-numeric: tabular-nums;
}
.shop-balance { font-size: .82rem; }
.shop-balance img, .shop-price img, .shop-checkout img { flex: none; object-fit: contain; }
.shop-layout {
  display: flex; flex-direction: column; flex: 1 1 0; min-height: 0;
  background: var(--dn-canvas);
}
.shop-preview {
  position: relative; flex: none; height: clamp(110px, 24dvh, 190px); overflow: hidden;
  margin: 8px var(--shop-gutter) 0; border: 1px solid var(--dn-line); border-radius: 22px;
  background: radial-gradient(ellipse at center, var(--dn-bg), transparent 72%), var(--dn-cream);
}
.shop-preview-scene { position: absolute; inset: 0; container-type: size; }
.shop-preview-scene > * {
  position: absolute; top: 50%; left: 50%; width: min(100%, 145cqh);
  transform: translate(-50%, var(--shop-preview-offset, -53%));
}
.shop-preview-scene[data-species='cat'] { --shop-preview-offset: -57%; }
.shop-preview-scene[data-species='dog'] { --shop-preview-offset: -60%; }
.shop-preview-message { position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%); margin: 0; font-size: .79rem; }
.shop-preview-loader {
  border: 1px solid var(--dn-line);
  background: var(--dn-bg);
  font-weight: 650;
  pointer-events: none;
}
.shop-preview-loader ion-spinner { flex: none; width: 14px; height: 14px; color: var(--dn-accent-ink); }
.shop-categories {
  display: flex; flex: none; gap: 6px; overflow-x: auto; overscroll-behavior-x: contain;
  padding: 10px var(--shop-gutter) 6px;
}
.shop-categories button {
  flex: none; min-height: 36px; padding: 5px 11px; border: 1px solid var(--dn-line); border-radius: 999px;
  background: var(--dn-bg); color: var(--dn-ink-soft); font-size: .77rem; font-weight: 700; cursor: pointer;
}
.shop-categories button[aria-pressed='true'] {
  border-color: var(--dn-accent-ink); background: var(--dn-accent); color: var(--dn-accent-ink);
}
.shop-list {
  flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior-y: contain;
  padding: 5px var(--shop-gutter) max(12px, env(safe-area-inset-bottom, 0px));
}
.shop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(126px, 100%), 1fr)); gap: 8px; }
.shop-item {
  display: grid; justify-items: center; align-content: start; gap: 5px; min-width: 0; padding: 8px 6px;
  border: 1px solid var(--pet-rarity-border, var(--dn-line)); border-radius: 16px;
  background: var(--pet-rarity-card, var(--dn-bg)); color: var(--dn-ink); text-align: center;
  overflow-wrap: anywhere; font-size: .78rem; cursor: pointer;
}
.shop-item[aria-pressed='true'] { border-color: var(--dn-accent-ink); box-shadow: inset 0 0 0 1px var(--dn-accent-ink); }
.shop-item-art { display: grid; place-items: center; width: 52px; height: 48px; }
.shop-item-art :is(img, svg) { width: 100%; height: 100%; object-fit: contain; }
.shop-item-art ion-icon { font-size: 23px; }
.shop-price { font-size: .74rem; }
.shop-price.is-unaffordable {
  background: color-mix(in srgb, var(--dn-danger) 12%, var(--dn-bg));
  color: color-mix(in srgb, var(--dn-danger) 85%, var(--dn-ink));
}
.shop-empty { margin: 4px 0; color: var(--dn-ink-soft); text-align: center; }
.shop-checkout {
  display: grid; flex: none; gap: 6px; padding: 8px var(--shop-gutter) max(12px, env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--dn-line); background: var(--dn-bg);
}
.shop-checkout button { min-height: 44px; }
.shop-error { margin: 0; color: var(--dn-danger); text-align: center; font-size: .8rem; }
.shop-item:focus-visible, .shop-categories button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -2px; }
</style>
