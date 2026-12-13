<script setup lang="ts">
import { moveOutline } from 'ionicons/icons'

defineProps<{ icon?: string; label: string }>()
</script>

<template>
  <span class="briar-prop-hint" aria-hidden="true">
    <ion-icon :icon="icon ?? moveOutline" />
    {{ label }}
  </span>
</template>

<style scoped>
.briar-prop-hint {
  position: absolute;
  bottom: calc(100% + 7px);
  left: 50%;
  translate: -50% 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  border: 1.5px solid #392637;
  box-shadow: var(--hud-shadow);
  white-space: nowrap;
  user-select: none;
  width: max-content;
  height: 28px;
  gap: 4px;
  padding: 0 9px;
  font-size: 13px;
  font-weight: 900;
}
.briar-prop-hint ion-icon { pointer-events: none; font-size: 15px; }
.briar-prop-hint::before {
  content: '';
  position: absolute;
  inset: -8px 0 -9px;
}
.briar-prop-hint::after {
  content: '';
  position: absolute;
  bottom: -5px;
  width: 8px;
  height: 8px;
  rotate: 45deg;
  border-right: inherit;
  border-bottom: inherit;
  border-radius: 0 0 2px;
  background: inherit;
}
button:disabled > .briar-prop-hint { display: none; }
@media (max-width: 350px), (max-height: 520px) {
  .briar-prop-hint { padding-inline: 7px; }
  .briar-prop-hint ion-icon { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .briar-prop-hint { animation: briar-nudge 1.6s ease-in-out 2; }
  @keyframes briar-nudge {
    30% { transform: translateY(-4px); }
    60% { transform: translateY(0); }
  }
}
</style>
