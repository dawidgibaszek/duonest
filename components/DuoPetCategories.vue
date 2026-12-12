<script setup lang="ts">
import { PET_WARDROBE_SLOTS, type PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { petCategoryIcons, petCategoryNames } from '~/utils/petWardrobeCategories'

const props = defineProps<{
  categories: PetWardrobeSlot[]
  category: PetWardrobeSlot
  presented: boolean
  inventory?: ReadonlyMap<PetWardrobeSlot, readonly unknown[]>
  tried?: Partial<Record<PetWardrobeSlot, string>>
}>()
defineEmits<{ select: [category: PetWardrobeSlot] }>()
const rail = ref<HTMLElement>()

function centerCategory() {
  const strip = rail.value
  const button = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (!strip || !button || strip.scrollHeight <= strip.clientHeight) return
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  strip.scrollTo({ top: button.offsetTop - (strip.clientHeight - button.offsetHeight) / 2, behavior })
}

// Ionic lays out the rail at a temporary height during the sheet entrance.
watch([() => props.category, () => props.presented], () => {
  if (props.presented) centerCategory()
}, { flush: 'post' })
onMounted(() => { if (props.presented) centerCategory() })
</script>

<template>
  <div ref="rail" class="wardrobe-categories" role="group">
    <button v-for="slot in categories" :key="slot" type="button" class="wardrobe-category dn-button-preview"
      :aria-label="inventory?.has(slot) ? `${PET_WARDROBE_SLOTS[slot]}, liczba dodatków: ${inventory.get(slot)?.length}`
        : PET_WARDROBE_SLOTS[slot] + (tried?.[slot] ? ', przymierzono' : '')"
      :aria-pressed="category === slot" @click="$emit('select', slot)">
      <ion-icon :icon="petCategoryIcons[slot]" aria-hidden="true" />
      <span>{{ petCategoryNames[slot] }}</span>
      <span v-if="inventory?.has(slot)" class="wardrobe-count">{{ inventory.get(slot)?.length }}</span>
      <span v-if="tried?.[slot]" class="trial-dot" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.wardrobe-categories {
  position: relative;
  grid-row: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 10px 6px calc(14px + var(--ion-safe-area-bottom, 0px));
  background: var(--category-background, var(--dn-canvas));
  scrollbar-width: thin;
}
.wardrobe-category {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  gap: 4px;
  min-height: 61px;
  padding: 8px 3px;
  border-radius: 14px;
  background: transparent;
  color: var(--dn-ink-soft);
  font: inherit;
  font-size: .75rem;
  font-weight: 750;
  cursor: pointer;
}
.wardrobe-category ion-icon { font-size: 23px; }
.wardrobe-category[aria-pressed='true'] { background: var(--dn-ink); color: var(--dn-bg); }
.wardrobe-count {
  position: absolute;
  top: 4px;
  right: 3px;
  padding: 2px 4px;
  border-radius: 8px;
  color: var(--dn-ink);
  background: var(--dn-cream-deep);
  font-size: .68rem;
}
.trial-dot {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 9px;
  height: 9px;
  background: var(--dn-ink);
  border: 1px solid var(--dn-bg);
  border-radius: 50%;
}
.wardrobe-category:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
@media (prefers-reduced-motion: no-preference) {
  .wardrobe-category:active { transform: scale(.965); }
}
</style>
