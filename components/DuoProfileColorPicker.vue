<template>
  <label class="duo-profile-color-picker" :class="{ selected, compact }" :style="{ '--profile-swatch': color }">
    <span class="profile-swatch" aria-hidden="true">
      <ion-icon v-if="compact" :icon="colorPaletteOutline" />
    </span>
    <template v-if="!compact">
      <span>Własny kolor</span>
      <DuoNestIcon name="profile-color" />
    </template>
    <input v-model="color" type="color" aria-label="Własny kolor" :disabled="disabled" />
  </label>
</template>

<script setup lang="ts">
import { colorPaletteOutline } from 'ionicons/icons'

defineProps<{ selected?: boolean; disabled?: boolean; compact?: boolean }>()
const color = defineModel<string>({ required: true })
</script>

<style scoped>
.duo-profile-color-picker {
  position: relative;
  display: grid;
  grid-template-columns: 24px 1fr auto;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-field);
  color: var(--dn-ink);
  font-size: 14px;
  font-weight: 700;
}
.duo-profile-color-picker.selected { background: var(--dn-accent); border-color: var(--dn-accent-press); }
.duo-profile-color-picker:has(input:focus-visible) {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: 1px;
}
.profile-swatch {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--profile-swatch);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dn-ink) 12%, transparent);
}
.duo-profile-color-picker.compact {
  grid-template-columns: 1fr;
  justify-items: center;
  border: none;
  background: transparent;
  padding: 0 3px;
}
.compact .profile-swatch {
  display: grid;
  place-items: center;
  max-width: 32px;
  background: var(--dn-bg);
  font-size: 19px;
}
.compact.selected .profile-swatch {
  box-shadow: inset 0 0 0 4px var(--profile-swatch);
  outline: 1px solid var(--dn-ink);
  outline-offset: 2px;
}
.duo-profile-color-picker input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.duo-profile-color-picker input:disabled { cursor: default; }
</style>
