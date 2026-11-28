<template>
  <label class="duo-profile-color-picker" :class="{ selected }" :style="{ '--profile-swatch': color }">
    <span class="profile-swatch" aria-hidden="true"></span>
    <span>Własny kolor</span>
    <DuoNestIcon name="profile-color" />
    <input v-model="color" type="color" :disabled="disabled" />
  </label>
</template>

<script setup lang="ts">
defineProps<{ selected?: boolean; disabled?: boolean }>()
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
