<template>
  <button type="button" class="shopping-grip dn-local-button-colors" data-no-swipe
    :aria-label="`Przenieś: ${label}`" aria-describedby="shopping-drag-instructions">
    <ion-icon :icon="ioniconsReorderThreeOutline" aria-hidden="true" />
  </button>
</template>

<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<style scoped>
.shopping-grip {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--dn-accent-ink);
  cursor: grab;
  font-size: 23px;
  touch-action: none;
  user-select: none;
}
.shopping-grip:active { background: var(--dn-accent); cursor: grabbing; }
.shopping-grip:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
</style>
