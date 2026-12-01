<script setup lang="ts">
import {
  banOutline, checkmarkOutline, closeOutline, colorPaletteOutline, eyeOutline, happyOutline,
  handLeftOutline, handRightOutline, lockClosedOutline, pawOutline, shirtOutline
} from 'ionicons/icons'
import { PET_WARDROBE_SLOTS, type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'
import type { PetSpecies } from '~/functions/src/petSpecies'

const open = defineModel<boolean>('open', { required: true })
const category = defineModel<PetWardrobeSlot>('category', { required: true })
const props = defineProps<{
  active: boolean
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
const emit = defineEmits<{ equip: [slot: PetWardrobeSlot, itemId: string | null]; refresh: [] }>()
const assetUrl = usePetWardrobeAssetUrl()

function outlineIcon(path: string) {
  return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}
const categoryIcons = {
  pet_fur: colorPaletteOutline,
  pet_headwear: outlineIcon('M6 15.4l1.6-7.1c.2-1 1-1.6 2-1.6h4.8c1 0 1.8.6 2 1.6l1.6 7.1M6.8 12h10.4M6.1 14.1c-2.4.5-3.6 1.2-3.6 2.3C2.5 18 6.7 19 12 19s9.5-1 9.5-2.6c0-1.1-1.2-1.8-3.6-2.3M6 15.4c3.7.9 8.3.9 12 0'),
  pet_eyewear: eyeOutline,
  pet_face: outlineIcon('M6 8.6c2.2-.2 3.8-1.2 6-1.6 2.2.4 3.8 1.4 6 1.6v5.1c0 2.3-3 4-6 4.8-3-.8-6-2.5-6-4.8V8.6ZM6 9H4a2 2 0 0 0-2 2v.7A2.3 2.3 0 0 0 4.3 14H6m12-5h2a2 2 0 0 1 2 2v.7a2.3 2.3 0 0 1-2.3 2.3H18m-9-2.5h6m-6 2.7h6'),
  pet_expression: happyOutline,
  pet_neckwear: outlineIcon('M10.4 13.1a10 10 0 0 1-6.9-3.2L6 5.7c2.9 2.5 8.4 2.5 11.4 0l2.5 4.2a8.5 8.5 0 0 1-3.8 2.5m-5.7.7 1.7-1.7 3 .1 1 1-2.2 1.8-3.5-1.2Zm.4.4-1.7 5.2 3.7 1.1 1.1-5.6m1.5-1.1 4.1 3.7-2.6 2.5-3.3-4'),
  clothes: shirtOutline, pet_left_shoe: pawOutline, pet_right_shoe: pawOutline,
  pet_left_held_item: handLeftOutline, pet_right_held_item: handRightOutline
} satisfies Record<PetWardrobeSlot, string>
const categoryNames = {
  ...PET_WARDROBE_SLOTS, pet_left_held_item: 'Lewa łapka', pet_right_held_item: 'Prawa łapka'
}
const view = ref<'owned' | 'locked'>('owned')
const rail = ref<HTMLElement>()
const inventory = ref<HTMLElement>()
const previewStatus = ref<'loading' | 'ready' | 'error'>('loading')
const previewKey = ref(0)
const hasPreview = ref(false)
const showPreviewLoader = ref(false)
const selectedItem = computed(() => props.outfit[category.value] ?? null)
const categoryItems = computed(() => props.items.filter(item =>
  item.slot === category.value && (item.active || props.ownedIds.has(item.id))))
const ownedItems = computed(() => categoryItems.value.filter(item => props.ownedIds.has(item.id)))
const lockedItems = computed(() => categoryItems.value.filter(item => !props.ownedIds.has(item.id)))
const visibleItems = computed(() => view.value === 'owned' ? ownedItems.value : lockedItems.value)
const previewError = computed(() => previewStatus.value === 'error' || (!props.ready && props.loadFailed))
const previewLoading = computed(() => props.available && !previewError.value && (!props.ready || previewStatus.value === 'loading'))

function selectCategory(slot: PetWardrobeSlot) {
  category.value = slot
  view.value = 'owned'
}

function centerCategory() {
  const strip = rail.value
  const button = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (!strip || !button || strip.scrollWidth <= strip.clientWidth) return
  const offset = button.getBoundingClientRect().left - strip.getBoundingClientRect().left
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  strip.scrollTo({ left: strip.scrollLeft + offset - (strip.clientWidth - button.offsetWidth) / 2, behavior })
}

watch([category, view], () => {
  if (inventory.value) inventory.value.scrollTop = 0
}, { flush: 'post' })
watch(category, centerCategory, { flush: 'post' })
watch(open, shown => {
  if (!shown) return
  view.value = 'owned'
  hasPreview.value = false
  previewStatus.value = 'loading'
})
watch(previewStatus, value => {
  if (value === 'ready') hasPreview.value = true
})
watch(() => props.species, () => {
  hasPreview.value = false
  previewStatus.value = 'loading'
})
watch(previewLoading, (loading, _, onCleanup) => {
  if (!loading || !hasPreview.value) {
    showPreviewLoader.value = loading
    return
  }
  const timer = setTimeout(() => { showPreviewLoader.value = true }, 140)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })

function retryPreview() {
  if (!props.ready) {
    emit('refresh')
    return
  }
  hasPreview.value = false
  previewStatus.value = 'loading'
  previewKey.value++
}
</script>

<template>
  <ion-modal
    :is-open="open"
    class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--pet bunny-wardrobe"
    :breakpoints="[0, 1]"
    :initial-breakpoint="1"
    :expand-to-scroll="false"
    aria-labelledby="bunny-wardrobe-title"
    @didPresent="centerCategory"
    @didDismiss="open = false"
  >
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true" />
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <DuoNestIcon name="pet" tile />
            <h2 id="bunny-wardrobe-title" class="dn-form-sheet-title">Garderoba</h2>
          </div>
          <button type="button" class="dn-form-sheet-close" aria-label="Zamknij garderobę" @click="open = false">
            <ion-icon :icon="closeOutline" aria-hidden="true" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>

    <div class="wardrobe-layout">
      <section class="wardrobe-stage" aria-labelledby="bunny-preview-title" :aria-busy="previewLoading">
        <div class="wardrobe-stage-heading">
          <h3 id="bunny-preview-title">{{ name }}</h3>
          <span>Podgląd</span>
        </div>
        <div class="wardrobe-scene" :class="{ 'is-loading': showPreviewLoader, 'has-error': previewError }">
          <div class="wardrobe-platform" aria-hidden="true" />
          <DuoPetCharacter
            v-if="available"
            :key="`${species}:${previewKey}`"
            :species="species"
            class="wardrobe-rabbit"
            :active="active && open"
            :outfit="outfit"
            :outfit-ready="ready"
            :items="items"
            @status="previewStatus = $event"
          />
          <Transition name="wardrobe-fade">
            <div v-if="showPreviewLoader || previewError || !available" class="wardrobe-scene-status">
              <span v-if="showPreviewLoader" class="wardrobe-status-pill" role="status">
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
        <div ref="rail" class="wardrobe-categories" role="group" aria-label="Kategorie garderoby">
          <button
            v-for="(label, slot) in categoryNames"
            :key="slot"
            type="button"
            class="wardrobe-category"
            :aria-label="PET_WARDROBE_SLOTS[slot]"
            :aria-pressed="category === slot"
            @click="selectCategory(slot)"
          >
            <ion-icon class="dn-pastel-icon" data-tone="rose" :icon="categoryIcons[slot]" aria-hidden="true" />
            <span>{{ label }}</span>
          </button>
        </div>
        <div class="wardrobe-inventory-heading">
          <h3 id="bunny-inventory-title">{{ categoryNames[category] }}</h3>
          <div class="wardrobe-filters" role="group" aria-label="Dostępność przedmiotów">
            <button type="button" :aria-pressed="view === 'owned'" @click="view = 'owned'">
              Moje <span>{{ ownedItems.length }}</span>
            </button>
            <button type="button" :aria-pressed="view === 'locked'" @click="view = 'locked'">
              <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
              Zablokowane <span>{{ lockedItems.length }}</span>
            </button>
          </div>
        </div>
        <div ref="inventory" class="wardrobe-items-scroll ion-content-scroll-host" :aria-busy="available && !ready && !loadFailed">
          <div v-if="ready" :key="category + view" class="wardrobe-inventory-content">
            <div v-if="view === 'owned' || visibleItems.length" class="wardrobe-grid">
              <button
                v-if="view === 'owned'"
                type="button"
                class="wardrobe-tile wardrobe-tile--empty"
                :aria-pressed="selectedItem === null"
                @click="emit('equip', category, null)"
              >
                <span class="wardrobe-tile-art" aria-hidden="true"><ion-icon :icon="banOutline" /></span>
                <span class="wardrobe-tile-label">{{ category === 'pet_fur' ? 'Kremowa sierść' : 'Bez dodatku' }}</span>
                <span v-if="selectedItem === null" class="wardrobe-tile-marker" aria-hidden="true">
                  <ion-icon :icon="checkmarkOutline" />
                </span>
              </button>
              <component
                :is="view === 'owned' && item.active ? 'button' : 'div'"
                v-for="item in visibleItems"
                :key="item.id"
                :type="view === 'owned' && item.active ? 'button' : undefined"
                class="wardrobe-tile"
                :data-pet-rarity="item.rarity"
                :aria-pressed="view === 'owned' && item.active ? selectedItem === item.id : undefined"
                @click="view === 'owned' && item.active && emit('equip', category, item.id)"
              >
                <span class="wardrobe-tile-art" aria-hidden="true">
                  <DuoPetItemArt v-if="item.art" :art="item.art" />
                  <img v-else-if="item.previewPath" :src="assetUrl(item.previewPath)" alt="" loading="lazy" />
                  <ion-icon v-else :icon="categoryIcons[category]" />
                </span>
                <span class="wardrobe-tile-label">{{ item.label }}</span>
                <DuoPetRarityBadge v-if="item.active" :rarity="item.rarity" />
                <span v-else class="wardrobe-tile-archived">Archiwalny</span>
                <span v-if="view === 'locked' || selectedItem === item.id" class="wardrobe-tile-marker" aria-hidden="true">
                  <ion-icon :icon="view === 'locked' ? lockClosedOutline : checkmarkOutline" />
                </span>
              </component>
            </div>
            <p v-else class="wardrobe-empty">Brak zablokowanych przedmiotów w tej kategorii.</p>
            <p v-if="view === 'owned' && !ownedItems.length" class="wardrobe-empty">Nie masz jeszcze dodatków w tej kategorii.</p>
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
  --width: min(820px, 100vw);
  --wardrobe-gutter: clamp(12px, 4vw, 20px);
}
.bunny-wardrobe :deep(.ion-delegate-host) { min-height: 0; }
.bunny-wardrobe .dn-form-sheet-header { flex: none; }
.wardrobe-layout {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  flex: 1 1 0;
  min-height: 0;
  background: var(--dn-canvas);
}
.wardrobe-stage {
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-width: 0;
  height: clamp(154px, 31dvh, 275px);
  margin: 10px var(--wardrobe-gutter) 0;
  overflow: hidden;
  isolation: isolate;
  border: 1px solid var(--dn-line);
  border-radius: 22px;
  background:
    radial-gradient(ellipse at 50% 34%, var(--dn-bg), transparent 69%),
    linear-gradient(170deg, var(--dn-cream, var(--dn-field)), var(--dn-accent));
}
.wardrobe-stage-heading {
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 13px 0;
  min-width: 0;
}
.wardrobe-stage-heading h3 {
  margin: 0;
  overflow: hidden;
  color: var(--dn-ink);
  font-family: var(--dn-serif);
  font-size: clamp(17px, 5vw, 23px);
  font-weight: 600;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wardrobe-stage-heading > span {
  padding: 4px 8px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  color: var(--dn-muted);
  font-size: .68rem;
  font-weight: 650;
}
.wardrobe-scene {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 0;
  container-type: size;
}
.wardrobe-platform {
  position: absolute;
  bottom: 7%;
  width: min(78%, 38cqh);
  height: 10%;
  border-radius: 50%;
  background: var(--dn-accent-ink);
  filter: blur(10px);
  opacity: .19;
}
.wardrobe-scene > .wardrobe-rabbit {
  width: min(100%, 115cqh, 320px);
  transform: translateY(-3%);
  transition: opacity .18s ease;
}
.wardrobe-scene.is-loading .wardrobe-rabbit.is-ready,
.wardrobe-scene.has-error .wardrobe-rabbit.is-ready { opacity: .38; }
.wardrobe-scene-status {
  position: absolute;
  z-index: 1;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 0 10px;
  pointer-events: none;
}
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
  z-index: 1;
  display: grid;
  place-items: center;
  min-height: 26px;
  color: var(--dn-muted);
  font-size: .72rem;
  text-align: center;
}
.wardrobe-save-status > span { grid-area: 1 / 1; display: flex; align-items: center; gap: 6px; }
.wardrobe-save-status .wardrobe-save-error { color: var(--dn-danger); }
.wardrobe-inventory {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}
.wardrobe-categories {
  display: flex;
  gap: 6px;
  position: relative;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  padding: 10px var(--wardrobe-gutter) 5px;
  scrollbar-width: thin;
  scrollbar-color: var(--dn-field-line) transparent;
}
.wardrobe-category,
.wardrobe-filters button {
  border: 1px solid var(--dn-line);
  background: var(--dn-bg);
  color: var(--dn-muted);
  font: inherit;
  font-weight: 650;
  cursor: pointer;
  transition: background-color .2s ease, color .2s ease, border-color .2s ease, transform .16s ease;
}
.wardrobe-category {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  gap: 3px;
  min-width: 58px;
  min-height: 52px;
  padding: 5px 9px;
  border-radius: 14px;
  font-size: .69rem;
  white-space: nowrap;
}
.wardrobe-category ion-icon { font-size: 21px; }
.wardrobe-category[aria-pressed='true'],
.wardrobe-filters button[aria-pressed='true'] {
  border-color: var(--dn-accent-ink);
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
}
.wardrobe-inventory-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  padding: 4px var(--wardrobe-gutter);
}
.wardrobe-inventory-heading h3 {
  margin: 0;
  color: var(--dn-ink);
  font-size: .92rem;
  overflow-wrap: anywhere;
}
.wardrobe-filters { display: flex; gap: 4px; }
.wardrobe-filters button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding: 0 8px;
  border-color: transparent;
  border-radius: 14px;
  background: transparent;
  font-size: .7rem;
}
.wardrobe-filters button span { font-variant-numeric: tabular-nums; }
.wardrobe-items-scroll {
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-gutter: stable;
  padding: 5px var(--wardrobe-gutter) calc(14px + env(safe-area-inset-bottom, 0px));
}
.wardrobe-inventory-content { animation: wardrobe-in .23s ease-out both; }
.wardrobe-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.wardrobe-tile {
  position: relative;
  display: grid;
  grid-template-rows: 43px minmax(2.2em, auto) 1fr;
  justify-items: center;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 108px;
  padding: 7px 4px;
  border: 1px solid var(--pet-rarity-border, var(--dn-line));
  border-radius: 16px;
  background: var(--pet-rarity-card, var(--dn-bg));
  color: var(--dn-ink);
  text-align: center;
  font-size: .75rem;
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
  width: min(100%, 52px);
  height: 100%;
  color: var(--dn-muted);
  font-size: 22px;
}
.wardrobe-tile-art :is(img, svg) { width: 100%; height: 100%; object-fit: contain; }
.wardrobe-tile-label { align-self: start; font-weight: 650; line-height: 1.15; overflow-wrap: anywhere; }
.wardrobe-tile-archived { color: var(--dn-muted); font-size: .65rem; }
.wardrobe-tile :deep(.pet-rarity-badge) { gap: 3px; padding: 2px 5px; font-size: .61rem; }
.wardrobe-tile :deep(.pet-rarity-badge)::before { width: 4px; height: 4px; }
.wardrobe-tile-marker {
  position: absolute;
  top: 5px;
  right: 5px;
  display: grid;
  width: 19px;
  height: 19px;
  place-items: center;
  border-radius: 50%;
  background: var(--dn-field);
  color: var(--dn-muted);
  font-size: 12px;
}
.wardrobe-tile[aria-pressed='true'] .wardrobe-tile-marker {
  background: var(--dn-accent-ink);
  color: var(--dn-bg);
  animation: wardrobe-check .19s ease-out both;
}
.wardrobe-empty {
  margin: 10px 2px 0;
  color: var(--dn-muted);
  font-size: .82rem;
}
.wardrobe-skeleton {
  background: linear-gradient(110deg, var(--dn-field) 30%, var(--dn-bg) 48%, var(--dn-field) 66%);
  background-size: 230% 100%;
  animation: wardrobe-shimmer 1.5s ease-in-out infinite;
}
.wardrobe-category:focus-visible,
.wardrobe-filters button:focus-visible,
.wardrobe-tile:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
.wardrobe-category:active,
.wardrobe-filters button:active,
button.wardrobe-tile:active { transform: scale(.965); }
.wardrobe-fade-enter-active,
.wardrobe-fade-leave-active { transition: opacity .2s ease; }
.wardrobe-fade-enter-from,
.wardrobe-fade-leave-to { opacity: 0; }
@keyframes wardrobe-in { from { opacity: 0; transform: translateY(5px); } }
@keyframes wardrobe-check { from { opacity: 0; transform: scale(.6); } }
@keyframes wardrobe-shimmer { from { background-position: 100% 0; } to { background-position: -70% 0; } }
@media (min-width: 680px) {
  .wardrobe-layout {
    grid-template: minmax(0, 1fr) / minmax(0, .8fr) minmax(0, 1.2fr);
    gap: 10px;
  }
  .wardrobe-stage { height: auto; margin: 12px 0 14px var(--wardrobe-gutter); }
  .wardrobe-platform { bottom: calc(50% - min(38cqh, 100px)); height: 22px; width: min(63%, 180px); }
  .wardrobe-categories {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    overflow: visible;
  }
  .wardrobe-category { min-width: 0; padding-inline: 4px; white-space: normal; }
}
@media (max-width: 355px) {
  .wardrobe-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) {
  .wardrobe-scene > .wardrobe-rabbit, .wardrobe-category, .wardrobe-filters button, .wardrobe-tile,
  .wardrobe-fade-enter-active, .wardrobe-fade-leave-active { transition: none; }
  .wardrobe-inventory-content, .wardrobe-skeleton, .wardrobe-tile[aria-pressed='true'] .wardrobe-tile-marker { animation: none; }
}
</style>
