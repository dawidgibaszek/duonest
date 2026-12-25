<script setup lang="ts">
import { banOutline, checkmarkOutline, storefrontOutline } from 'ionicons/icons'
import { petCategoryIcons, petCategoryNames } from '~/utils/petWardrobeCategories'
import { comparePetWardrobeRarity, fitsPetSpecies, isPetWardrobeVisibleInShop, PET_WARDROBE_SLOTS, type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeSlot } from '~/functions/src/petWardrobe'
import type { PetSpecies } from '~/functions/src/petSpecies'

const open = defineModel<boolean>('open', { required: true })
const category = defineModel<PetWardrobeSlot>('category', { required: true })
const props = defineProps<{
  active: boolean
  previewStatus: 'loading' | 'ready' | 'error'
  species: PetSpecies
  available: boolean
  name: string
  items: readonly PetWardrobeItem[]
  ownedIds: ReadonlySet<string>
  outfit: Partial<PetWardrobeOutfit>
  ready: boolean
  loadFailed: boolean
  saving: boolean
  saveFailed: boolean
}>()
const emit = defineEmits<{ equip: [slot: PetWardrobeSlot, itemId: string | null]; refresh: []; retryPreview: []; shop: [] }>()
const { closeThen, didDismiss } = useSheetTransition(open)

const visibleSlots = Object.keys(PET_WARDROBE_SLOTS) as PetWardrobeSlot[]
const inventory = ref<HTMLElement>()
const previewSurface = ref<HTMLElement>()
const previewTarget = computed(() => presented.value ? previewSurface.value : undefined)
defineExpose({ previewTarget })
const keepMounted = ref(false)
const presented = ref(false)
const sheetReady = ref(false)
const selectedItem = computed(() => props.outfit[category.value] ?? null)
const inventoryBySlot = computed(() => {
  const slots = new Map<PetWardrobeSlot, PetWardrobeItem[]>()
  for (const item of props.items) {
    if (!props.ownedIds.has(item.id) || !fitsPetSpecies(item, props.species)) continue
    const list = slots.get(item.slot) ?? []
    list.push(item)
    slots.set(item.slot, list)
  }
  return slots
})
const ownedItems = computed(() => [...(inventoryBySlot.value.get(category.value) ?? [])].sort(comparePetWardrobeRarity))
const offers = computed(() => props.items.filter(item => item.slot === category.value &&
  !props.ownedIds.has(item.id) && fitsPetSpecies(item, props.species) && isPetWardrobeVisibleInShop(item))
  .sort(comparePetWardrobeRarity))
// A shop teaser should never start a second Rive player for a custom fur palette.
const samples = computed(() => offers.value
  .filter(item => item.slot !== 'pet_fur' || (item.furTone && !item.furPalettePath && !item.art && !item.furArt))
  .slice(0, 3))
const previewError = computed(() => props.previewStatus === 'error' || (!props.ready && props.loadFailed))
const previewLoading = computed(() => props.available && !previewError.value && (!props.ready || props.previewStatus === 'loading'))

watch(category, () => {
  if (inventory.value) inventory.value.scrollTop = 0
}, { flush: 'post' })

function retryPreview() {
  if (!props.ready) {
    emit('refresh')
    return
  }
  emit('retryPreview')
}
</script>

<template>
  <ion-modal
    :is-open="open"
    :keep-contents-mounted="keepMounted"
    class="dn-form-sheet-modal dn-pastel-sheet pet-modal bunny-wardrobe"
    :breakpoints="[0, 1]"
    :initial-breakpoint="1"
    :expand-to-scroll="false"
    aria-labelledby="bunny-wardrobe-title"
    @willPresent="presented = true"
    @didPresent="keepMounted = true; sheetReady = true"
    @willDismiss="presented = false; sheetReady = false"
    @didDismiss="didDismiss"
  >
    <DuoPetSheetHeader title="Garderoba" title-id="bunny-wardrobe-title" close-label="Zamknij garderobę" @close="open = false">
      <button v-if="available" type="button" class="wardrobe-shop wardrobe-shop-link dn-button-preview" @click="closeThen(() => emit('shop'))">
        <ion-icon :icon="storefrontOutline" aria-hidden="true" /> Sklep
      </button>
    </DuoPetSheetHeader>

    <div class="wardrobe-layout">
      <section class="wardrobe-stage" aria-labelledby="bunny-preview-title" :aria-busy="previewLoading">
        <div class="wardrobe-stage-heading">
          <h3 id="bunny-preview-title">{{ name }}</h3>
        </div>
        <div class="wardrobe-scene">
          <div v-if="available" ref="previewSurface" class="wardrobe-rabbit" />
          <Transition name="wardrobe-fade">
            <div v-if="previewLoading || previewError || !available" class="wardrobe-scene-status"
              :class="{ 'is-loading': previewLoading }">
              <span v-if="previewLoading" class="wardrobe-status-pill dn-pet-loading" role="status">
                <ion-spinner name="crescent" aria-hidden="true" />
                {{ ready ? 'Wczytywanie stroju…' : 'Wczytywanie garderoby…' }}
              </span>
              <div v-else-if="previewError" class="wardrobe-status-pill wardrobe-status-pill--error">
                <span role="alert">Nie udało się wczytać podglądu.</span>
                <button type="button" class="dn-button-secondary" @click="retryPreview">Ponów</button>
              </div>
              <span v-else class="wardrobe-status-pill">Połącz się w parę, aby korzystać z garderoby.</span>
            </div>
          </Transition>
        </div>
        <div class="wardrobe-save-status" role="status">
          <Transition name="wardrobe-fade">
            <span v-if="saveFailed" class="wardrobe-save-error">Nie udało się zapisać stroju.</span>
            <span v-else-if="saving"><ion-spinner name="crescent" aria-hidden="true" /> Zapisywanie stroju…</span>
          </Transition>
        </div>
      </section>

      <section class="wardrobe-inventory" aria-labelledby="bunny-inventory-title">
        <DuoPetCategories aria-label="Kategorie garderoby" :categories="visibleSlots" :category="category"
          :inventory="inventoryBySlot" :presented="sheetReady" @select="category = $event" />
        <div class="wardrobe-inventory-heading">
          <h3 id="bunny-inventory-title">{{ petCategoryNames[category] }}</h3>
          <span v-if="ready && ownedItems.length">{{ ownedItems.length }} szt.</span>
        </div>
        <div ref="inventory" class="wardrobe-items-scroll ion-content-scroll-host" :aria-busy="available && !ready && !loadFailed">
          <div v-if="ready" :key="category" class="wardrobe-inventory-content">
            <div class="wardrobe-grid">
              <button
                type="button"
                class="wardrobe-tile wardrobe-tile--empty dn-button-preview"
                :aria-pressed="selectedItem === null"
                @click="emit('equip', category, null)"
              >
                <span class="wardrobe-tile-art" aria-hidden="true"><ion-icon :icon="banOutline" /></span>
                <span class="wardrobe-tile-label">{{ category === 'pet_fur' ? 'Naturalna sierść' : 'Bez dodatku' }}</span>
                <span v-if="selectedItem === null" class="wardrobe-tile-marker" aria-hidden="true">
                  <ion-icon :icon="checkmarkOutline" />
                </span>
              </button>
              <component
                :is="item.active ? 'button' : 'div'"
                v-for="item in ownedItems"
                :key="item.id"
                :type="item.active ? 'button' : undefined"
                class="wardrobe-tile dn-button-preview"
                :data-pet-rarity="item.rarity"
                :aria-pressed="item.active ? selectedItem === item.id : undefined"
                @click="item.active && emit('equip', category, item.id)"
              >
                <span class="wardrobe-tile-art" aria-hidden="true">
                  <DuoPetItemThumbnail :item="item" :species="species" :active="active && open && presented">
                    <ion-icon :icon="petCategoryIcons[category]" />
                  </DuoPetItemThumbnail>
                </span>
                <span class="wardrobe-tile-label">{{ item.label }}</span>
                <DuoPetRarityBadge v-if="item.active" :rarity="item.rarity" />
                <span v-else class="wardrobe-tile-archived">Archiwalny</span>
                <span v-if="selectedItem === item.id" class="wardrobe-tile-marker" aria-hidden="true">
                  <ion-icon :icon="checkmarkOutline" />
                </span>
              </component>
            </div>
            <div v-if="!ownedItems.length" class="wardrobe-empty">
              <p>Nie masz jeszcze dodatków w tej kategorii.</p>
              <button v-if="offers.length" type="button" class="wardrobe-offers dn-button-preview" @click="closeThen(() => emit('shop'))">
                <span v-if="samples.length" class="wardrobe-samples" aria-hidden="true">
                  <span v-for="item in samples" :key="item.id" :data-pet-rarity="item.rarity">
                    <DuoPetItemThumbnail :item="item" :species="species" :active="active && open && presented" />
                  </span>
                </span>
                <span class="wardrobe-shop"><ion-icon :icon="storefrontOutline" aria-hidden="true" /> Zobacz w sklepie</span>
              </button>
            </div>
          </div>
          <div v-else-if="available && !loadFailed" class="wardrobe-grid" aria-hidden="true">
            <div v-for="slot in 6" :key="slot" class="wardrobe-tile wardrobe-skeleton" />
          </div>
        </div>
      </section>
    </div>
  </ion-modal>
</template>

<style scoped>
.bunny-wardrobe {
  --height: min(860px, calc(100dvh - max(10px, env(safe-area-inset-top, 0px))));
  --width: min(920px, 100vw);
  --wardrobe-gutter: clamp(10px, 3.5vw, 18px);
}
.bunny-wardrobe :deep(.ion-delegate-host) { min-height: 0; }
.wardrobe-shop {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 14px;
  color: var(--dn-bg);
  background: var(--dn-ink);
  font-size: .875rem;
  font-weight: 800;
  cursor: pointer;
}
.wardrobe-shop ion-icon { flex: none; font-size: 18px; }
.wardrobe-layout {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  flex: 1 1 0;
  min-height: 0;
  background: var(--dn-bg);
}
.wardrobe-stage {
  position: relative;
  min-width: 0;
  height: clamp(142px, 31dvh, 300px);
  overflow: hidden;
  container-type: size;
  background: var(--dn-cream);
}
.wardrobe-stage-heading {
  position: absolute;
  z-index: 1;
  top: 12px;
  left: var(--wardrobe-gutter);
  max-width: 45%;
  padding: 6px 12px;
  border-radius: 12px;
  background: var(--dn-bg);
}
.wardrobe-stage-heading h3 {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: .9rem;
  font-weight: 850;
}
.wardrobe-scene {
  --room-art: url('/pet-rooms/wardrobe.webp');
  display: grid;
  place-items: center;
  height: 100%;
  background: var(--pet-room-overlay), var(--room-art) center 84% / cover no-repeat;
}
@container (aspect-ratio < 1 / 1) {
  .wardrobe-scene {
    --room-art: url('/pet-rooms/wardrobe-portrait.webp');
    align-items: end;
    padding-bottom: 6cqh;
  }
}
.wardrobe-scene > .wardrobe-rabbit {
  width: min(100%, 94cqh, 360px);
}
.wardrobe-scene-status {
  position: absolute;
  z-index: 1;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 0 10px;
  pointer-events: none;
}
.wardrobe-scene-status.is-loading { align-items: end; padding-bottom: 4px; }
.wardrobe-status-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 11px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: .75rem;
  font-weight: 650;
}
.wardrobe-status-pill--error { pointer-events: auto; }
.wardrobe-status-pill--error button { min-height: 44px; }
.wardrobe-status-pill ion-spinner,
.wardrobe-save-status ion-spinner { width: 14px; height: 14px; color: var(--dn-accent-ink); }
.wardrobe-save-status {
  position: absolute;
  bottom: 8px;
  inset-inline: 8px;
  display: grid;
  place-items: center;
  pointer-events: none;
  color: var(--dn-muted);
  font-size: .8125rem;
  text-align: center;
}
.wardrobe-save-status > span { background: var(--dn-bg); padding: 6px 10px; border-radius: 12px; grid-area: 1 / 1; display: flex; align-items: center; gap: 6px; }
.wardrobe-save-status .wardrobe-save-error { color: var(--dn-danger); }
.wardrobe-inventory {
  display: grid;
  grid-template: auto minmax(0, 1fr) / clamp(82px, 24vw, 108px) minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}
.wardrobe-inventory-heading {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 6px;
  padding: 16px var(--wardrobe-gutter) 8px;
  color: var(--dn-muted);
  font-size: .8rem;
}
.wardrobe-inventory-heading h3 {
  margin: 0;
  color: var(--dn-ink);
  font-size: 1rem;
  font-weight: 800;
  overflow-wrap: anywhere;
}
.wardrobe-items-scroll {
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding: 5px var(--wardrobe-gutter) calc(14px + env(safe-area-inset-bottom, 0px));
}
.wardrobe-inventory-content { animation: wardrobe-in .23s ease-out both; }
.wardrobe-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(103px, 100%), 1fr)); gap: 10px; }
.wardrobe-tile:only-child {
  grid-column: 1 / -1;
  grid-template: auto / auto 1fr auto;
  gap: 10px;
  min-height: 64px;
  padding: 10px 14px;
  text-align: left;
}
.wardrobe-tile:only-child .wardrobe-tile-label { justify-self: start; align-self: center; }
.wardrobe-tile:only-child .wardrobe-tile-marker { position: static; }
.wardrobe-tile {
  position: relative;
  display: grid;
  grid-template-rows: 64px minmax(2.3em, auto) 1fr;
  justify-items: center;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 108px;
  padding: 10px 4px;
  border: 1px solid var(--pet-rarity-border, var(--dn-line));
  border-radius: 16px;
  background: var(--pet-rarity-card, var(--dn-bg));
  color: var(--dn-ink);
  text-align: center;
  font-size: .8125rem;
  transition: border-color .18s ease, box-shadow .18s ease, transform .16s ease, background-color .18s ease;
}
button.wardrobe-tile { cursor: pointer; }
.wardrobe-tile[aria-pressed='true'] {
  border-color: var(--dn-accent-ink);
  box-shadow: inset 0 0 0 1px var(--dn-accent-ink);
}
.wardrobe-tile--empty { background: var(--dn-field); }
.wardrobe-tile-art {
  display: grid;
  place-items: center;
  width: min(100%, 64px);
  height: 100%;
  color: var(--dn-muted);
  font-size: 22px;
}
.wardrobe-tile-art :is(img, svg) { width: 100%; height: 100%; object-fit: contain; }
.wardrobe-tile-label { align-self: start; font-weight: 750; line-height: 1.2; overflow-wrap: anywhere; }
.wardrobe-tile-archived { color: var(--dn-muted); font-size: .65rem; }
.wardrobe-tile :deep(.pet-rarity-badge) { gap: 3px; padding: 3px 5px; font-size: .68rem; }
.wardrobe-tile :deep(.pet-rarity-badge)::before { width: 4px; height: 4px; }
.wardrobe-tile-marker {
  position: absolute;
  top: 5px;
  right: 5px;
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border-radius: 50%;
  background: var(--dn-field);
  color: var(--dn-muted);
  font-size: 15px;
}
.wardrobe-tile[aria-pressed='true'] .wardrobe-tile-marker {
  background: var(--dn-accent-ink);
  color: var(--dn-bg);
  animation: wardrobe-check .19s ease-out both;
}
.wardrobe-empty { padding: 12px 0; color: var(--dn-ink-soft); text-align: center; font-size: .9rem; }
.wardrobe-empty p { text-wrap: balance; }
.wardrobe-shop-link { background: var(--dn-canvas); color: var(--dn-ink); }
.wardrobe-offers {
  display: inline-grid;
  justify-items: center;
  gap: 18px;
  max-width: 100%;
  padding: 6px;
  background: transparent;
  cursor: pointer;
}
.wardrobe-samples { display: flex; max-width: 100%; min-width: 0; justify-content: center; padding: 6px 0; }
.wardrobe-samples > span {
  width: clamp(54px, 16vw, 82px);
  min-width: 0;
  aspect-ratio: 1;
  background: var(--pet-rarity-card, var(--dn-canvas));
  border-radius: 16px;
  padding: 8px;
  box-shadow: 0 4px 10px rgb(var(--dn-ink-rgb) / .1);
}
.wardrobe-samples > span:first-child:not(:only-child) { transform: rotate(-10deg) translateY(4px); }
.wardrobe-samples > span:last-child:not(:only-child) { transform: rotate(10deg) translateY(4px); }
.wardrobe-shop:focus-visible, .wardrobe-offers:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.wardrobe-skeleton {
  background: linear-gradient(110deg, var(--dn-field) 30%, var(--dn-bg) 48%, var(--dn-field) 66%);
  background-size: 230% 100%;
  animation: wardrobe-shimmer 1.5s ease-in-out infinite;
}
.wardrobe-tile:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
button.wardrobe-tile:active { transform: scale(.965); }
.wardrobe-fade-enter-active,
.wardrobe-fade-leave-active { transition: opacity .2s ease; }
.wardrobe-fade-enter-from,
.wardrobe-fade-leave-to { opacity: 0; }
@keyframes wardrobe-in { from { opacity: 0; transform: translateY(5px); } }
@keyframes wardrobe-check { from { opacity: 0; transform: scale(.6); } }
@keyframes wardrobe-shimmer { from { background-position: 100% 0; } to { background-position: -70% 0; } }
@media (min-width: 720px), (min-width: 515px) and (max-height: 500px) {
  .wardrobe-layout { grid-template: minmax(0, 1fr) / 42% minmax(0, 1fr); }
  .wardrobe-stage { height: auto; }
  .wardrobe-inventory { grid-template-columns: 90px minmax(0, 1fr); }
}
@media (min-width: 720px) and (min-height: 550px) {
  .bunny-wardrobe { --height: min(680px, 92dvh); }
}
@media (max-width: 355px) {
  .wardrobe-shop { padding-inline: 10px; }
  .wardrobe-grid { gap: 6px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) {
  .wardrobe-scene > .wardrobe-rabbit, .wardrobe-tile,
  .wardrobe-fade-enter-active, .wardrobe-fade-leave-active { transition: none; }
  .wardrobe-inventory-content, .wardrobe-skeleton, .wardrobe-tile[aria-pressed='true'] .wardrobe-tile-marker { animation: none; }
}
</style>
