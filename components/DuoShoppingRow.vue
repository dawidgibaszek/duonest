<template>
  <ion-item-sliding class="shopping-list-row">
    <ion-item lines="none" class="shopping-row" :class="{ 'is-bought': item.is_completed }">
      <button type="button" class="shopping-row-toggle dn-local-button-colors"
        :aria-pressed="item.is_completed" :aria-label="`${item.is_completed ? 'Przywróć' : 'Oznacz jako kupione'}: ${item.title}`"
        @click="$emit('toggle')">
        <span class="shopping-row-check" aria-hidden="true">
          <ion-icon v-if="item.is_completed" :icon="ioniconsCheckmarkOutline" />
        </span>
        <span class="shopping-row-title">{{ item.title }}</span>
        <span v-if="item.quantity" class="shopping-row-quantity">
          {{ /^\d+$/.test(item.quantity) ? `×${item.quantity}` : item.quantity }}
        </span>
      </button>
      <ion-icon v-if="pending" slot="end" class="shopping-row-pending"
        :icon="ioniconsTimeOutline" aria-label="Oczekuje na synchronizację" role="img" />
      <button type="button" slot="end" class="shopping-row-edit dn-local-button-colors" aria-haspopup="dialog"
        :aria-label="`Edytuj ${item.title}`" @click.stop="$emit('edit')">
        <ion-icon :icon="ioniconsPencilOutline" aria-hidden="true" />
      </button>
      <slot name="grip" />
    </ion-item>
    <ion-item-options side="end" @ionSwipe="$emit('remove')">
      <ion-item-option color="danger" expandable @click="$emit('remove')" :aria-label="`Usuń ${item.title}`">
        <ion-icon slot="icon-only" :icon="ioniconsTrashOutline" aria-hidden="true" />
      </ion-item-option>
    </ion-item-options>
  </ion-item-sliding>
</template>

<script setup lang="ts">
import type { ShoppingItem } from '~/types/duo'

defineProps<{ item: ShoppingItem; pending?: boolean }>()
defineEmits<{ toggle: []; edit: []; remove: [] }>()
</script>

<style scoped>
.shopping-list-row { border-bottom: 1px solid var(--dn-line); }
.shopping-list-row:last-child { border-bottom: 0; }
.shopping-row {
  --background: var(--dn-bg);
  --padding-start: 0;
  --inner-padding-end: 4px;
  --min-height: 52px;
}
.shopping-row-toggle {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  min-height: 52px;
  padding: 8px 0 8px 12px;
  border: 0;
  background: transparent;
  color: var(--dn-ink);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.shopping-row-check {
  display: grid;
  place-items: center;
  width: 23px;
  height: 23px;
  border: 1px solid var(--dn-accent-ink);
  border-radius: 50%;
}
.shopping-row-title { min-width: 0; font-size: 15px; font-weight: 720; overflow-wrap: anywhere; }
.shopping-row-quantity {
  max-width: 8ch;
  color: var(--dn-ink-soft);
  font-size: 13px;
  font-weight: 680;
  overflow-wrap: anywhere;
}
.is-bought .shopping-row-check { background: var(--dn-accent-ink); color: var(--dn-bg); }
.is-bought .shopping-row-title { color: var(--dn-muted); text-decoration: line-through; }
.shopping-row-edit {
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--dn-ink-soft);
  font-size: 17px;
  cursor: pointer;
}
.shopping-row-pending { margin: 0 0 0 7px; color: var(--dn-ink-soft); font-size: 15px; }
.shopping-row-edit:focus-visible,
.shopping-row-toggle:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
@media (hover: hover) {
  .shopping-row-edit:hover { background: var(--dn-soft); }
}
</style>
