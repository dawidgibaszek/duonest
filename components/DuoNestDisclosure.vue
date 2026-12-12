<template>
  <div class="nest-disclosure" :data-expanded="expanded">
    <button type="button" class="nest-disclosure-trigger" :class="triggerClass || 'dn-local-button-colors'" :disabled="disabled"
      :aria-label="$slots.summary ? label : undefined" :aria-expanded="expanded" :aria-controls="panelId" @click="expanded = !expanded">
      <slot name="summary">{{ label }}</slot>
      <ion-icon class="nest-disclosure-chevron dn-pastel-icon" :icon="ioniconsChevronDownOutline" aria-hidden="true" />
    </button>
    <div :id="panelId" class="nest-disclosure-panel" :inert="!expanded">
      <div class="nest-disclosure-body"><slot /></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ label?: string; triggerClass?: string; disabled?: boolean }>()
const panelId = useId()
const expanded = defineModel<boolean>('expanded', { default: false })
</script>

<style scoped>
.nest-disclosure-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 40px;
  padding: 4px 2px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.nest-disclosure-chevron { flex: none; margin-inline-start: auto; }
.nest-disclosure-panel { display: grid; grid-template-rows: 0fr; opacity: 0; }
.nest-disclosure-body { min-height: 0; overflow: hidden; visibility: hidden; }
[data-expanded="true"] > .nest-disclosure-panel { grid-template-rows: 1fr; opacity: 1; }
[data-expanded="true"] > .nest-disclosure-panel > .nest-disclosure-body { visibility: visible; }
[data-expanded="true"] > button .nest-disclosure-chevron { transform: rotate(180deg); }
@media (prefers-reduced-motion: no-preference) {
  .nest-disclosure-panel { transition: grid-template-rows 240ms ease-in-out, opacity 180ms ease; }
  .nest-disclosure-body { transition: visibility 0s 240ms; }
  [data-expanded="true"] > .nest-disclosure-panel > .nest-disclosure-body { transition-delay: 0s; }
  .nest-disclosure-chevron { transition: transform 240ms ease-in-out; }
}
</style>
