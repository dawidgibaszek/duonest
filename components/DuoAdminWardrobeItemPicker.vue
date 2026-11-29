<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { checkmarkOutline, shirtOutline } from 'ionicons/icons'
import { PET_WARDROBE_SLOTS, type PetWardrobeItem } from '~/functions/src/petWardrobe'
import { usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

const props = defineProps<{ items: PetWardrobeItem[]; disabled?: boolean; single?: boolean; empty: string }>()
const selected = defineModel<string[]>({ required: true })
const assetUrl = usePetWardrobeAssetUrl()
const query = ref('')
const category = ref('')
const categories = computed(() => Object.entries(PET_WARDROBE_SLOTS)
  .filter(([slot]) => props.items.some(item => item.slot === slot)))
watch(categories, available => {
  if (!available.some(([slot]) => slot === category.value)) category.value = ''
})
const groups = computed(() => {
  const term = query.value.trim().toLocaleLowerCase('pl')
  const matches = props.items.filter(item => item.label.toLocaleLowerCase('pl').includes(term))
  return categories.value.filter(([slot]) => !category.value || category.value === slot).map(([slot, label]) => ({
    slot, label, items: matches.filter(item => item.slot === slot)
  })).filter(group => group.items.length)
})

function toggle(id: string) {
  if (selected.value.includes(id)) selected.value = selected.value.filter(itemId => itemId !== id)
  else selected.value = props.single ? [id] : [...selected.value, id]
}
</script>

<template>
  <div class="wardrobe-picker">
    <div class="wardrobe-picker-toolbar">
      <label v-if="items.length">
        Szukaj przedmiotu
        <input v-model="query" type="search" placeholder="Wpisz nazwę" :disabled="disabled">
      </label>
      <slot name="actions" />
    </div>
    <div v-if="items.length" class="wardrobe-picker-categories" role="group" aria-label="Filtruj według kategorii">
      <button class="dn-button-secondary" type="button" :aria-pressed="!category" :disabled="disabled"
        @click="category = ''">Wszystkie</button>
      <button v-for="[slot, label] in categories" :key="slot" class="dn-button-secondary" type="button"
        :aria-pressed="category === slot" :disabled="disabled" @click="category = slot">{{ label }}</button>
    </div>
    <div v-if="groups.length" class="wardrobe-picker-results">
      <section v-for="group in groups" :key="group.slot" class="wardrobe-picker-group">
        <h4>{{ group.label }} <span>{{ group.items.length }}</span></h4>
        <div class="wardrobe-picker-grid">
          <button v-for="item in group.items" :key="item.id" class="wardrobe-picker-item dn-local-button-colors"
            type="button" :data-pet-rarity="item.rarity" :aria-pressed="selected.includes(item.id)"
            :disabled="disabled" @click="toggle(item.id)">
            <span class="wardrobe-picker-thumb" aria-hidden="true">
              <DuoPetItemArt v-if="item.art" :art="item.art" />
              <img v-else-if="item.previewPath" :src="assetUrl(item.previewPath)" alt="" loading="lazy">
              <ion-icon v-else :icon="shirtOutline" />
            </span>
            <span class="wardrobe-picker-label">
              <strong>{{ item.label }}</strong>
              <DuoPetRarityBadge :rarity="item.rarity" />
              <small v-if="!item.active">Wycofany</small>
            </span>
            <span class="wardrobe-picker-check" aria-hidden="true">
              <ion-icon v-if="selected.includes(item.id)" :icon="checkmarkOutline" />
            </span>
          </button>
        </div>
      </section>
    </div>
    <p v-else class="wardrobe-picker-empty" role="status">{{ items.length ? 'Brak przedmiotów pasujących do filtrów.' : empty }}</p>
  </div>
</template>

<style scoped>
.wardrobe-picker, .wardrobe-picker-results, .wardrobe-picker-group { display: grid; gap: 12px; min-width: 0; }
.wardrobe-picker-toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.wardrobe-picker-toolbar label { display: grid; flex: 1 1 200px; gap: 5px; font-size: .86rem; font-weight: 700; }
.wardrobe-picker-toolbar input {
  width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid var(--dn-line); border-radius: 10px;
  background: var(--dn-field); color: var(--dn-ink); font: inherit;
}
.wardrobe-picker-categories { display: flex; flex-wrap: wrap; gap: 6px; }
.wardrobe-picker-categories button { min-height: 40px; border: 1px solid var(--dn-line); }
.wardrobe-picker-categories button[aria-pressed="true"] { border-color: var(--dn-ink); background: var(--dn-cream); }
.wardrobe-picker-results { max-height: min(52vh, 34rem); overflow: auto; padding: 3px; }
.wardrobe-picker-group h4 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: .93rem; }
.wardrobe-picker-group h4 span {
  padding: 2px 8px; border-radius: 999px; background: var(--dn-cream); font-size: .75rem; font-variant-numeric: tabular-nums;
}
.wardrobe-picker-grid { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 205px), 1fr)); }
.wardrobe-picker-item {
  display: grid; grid-template-columns: 48px minmax(0, 1fr) 20px; align-items: center; gap: 9px;
  min-height: 72px; padding: 8px; border: 1px solid var(--pet-rarity-border, var(--dn-line)); border-radius: 12px;
  background: var(--pet-rarity-card, var(--dn-field)); color: var(--dn-ink); font: inherit; text-align: left; cursor: pointer;
}
.wardrobe-picker-item:disabled { cursor: default; }
.wardrobe-picker-item[aria-pressed="true"] { box-shadow: inset 0 0 0 2px var(--dn-ink); }
.wardrobe-picker-item:focus-visible, .wardrobe-picker-toolbar input:focus-visible {
  outline: 2px solid var(--dn-ink); outline-offset: 1px;
}
.wardrobe-picker-thumb {
  display: grid; place-items: center; width: 48px; height: 48px; padding: 3px; border-radius: 8px; background: var(--dn-bg);
}
.wardrobe-picker-thumb > :is(img, svg) { width: 100%; height: 100%; object-fit: contain; }
.wardrobe-picker-label { display: grid; justify-items: start; gap: 4px; overflow-wrap: anywhere; }
.wardrobe-picker-label strong { font-size: .88rem; }
.wardrobe-picker-check {
  display: grid; place-items: center; width: 20px; height: 20px; border: 1px solid var(--dn-muted);
  border-radius: 6px; background: var(--dn-bg);
}
.wardrobe-picker-item[aria-pressed="true"] .wardrobe-picker-check {
  border-color: var(--dn-ink); background: var(--dn-ink); color: var(--dn-bg);
}
.wardrobe-picker-empty { margin: 0; color: var(--dn-muted); font-size: .88rem; }
</style>
