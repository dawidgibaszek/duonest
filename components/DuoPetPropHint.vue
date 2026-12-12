<script setup lang="ts">
import { moveOutline } from 'ionicons/icons'

defineProps<{ icon?: string; label?: string }>()
</script>

<template>
  <span class="briar-prop-hint" :class="{ 'has-label': label }" aria-hidden="true">
    <ion-icon :icon="icon ?? moveOutline" />
    {{ label }}
  </span>
</template>

<style scoped>
.briar-prop-hint {
  position: absolute;
  top: 10%;
  left: var(--hint-x, 90%);
  translate: -50% -50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  box-shadow: var(--hud-shadow), 0 1px 3px #53382c30;
  font-size: 19px;
  white-space: nowrap;
  user-select: none;
}
.briar-prop-hint.has-label {
  top: auto;
  bottom: calc(100% + 9px);
  left: 50%;
  translate: -50% 0;
  width: max-content;
  height: 27px;
  gap: 4px;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 800;
}
.briar-prop-hint ion-icon { pointer-events: none; }
.has-label ion-icon { font-size: 15px; }
.has-label::before {
  content: '';
  position: absolute;
  inset: -8px 0 -9px;
}
.has-label::after {
  content: '';
  position: absolute;
  bottom: -3px;
  width: 8px;
  height: 8px;
  rotate: 45deg;
  border-radius: 0 0 2px;
  background: inherit;
}
button:disabled > .briar-prop-hint { display: none; }
@media (max-width: 350px), (max-height: 480px) {
  .has-label ion-icon { display: none; }
}
@media (max-height: 480px) and (orientation: landscape) {
  .briar-prop-hint.has-label {
    top: 60%;
    bottom: auto;
    left: -9px;
    translate: -100% -50%;
  }
  .has-label::after { right: -3px; bottom: auto; rotate: -45deg; }
  .briar-arcade > .has-label { left: calc(100% + 9px); translate: 0 -50%; }
  .briar-arcade > .has-label::after { left: -3px; rotate: 135deg; }
}
@media (prefers-reduced-motion: no-preference) {
  .briar-prop-hint { animation: briar-nudge 1.6s ease-in-out 2; }
  @keyframes briar-nudge {
    30% { transform: translateY(-4px); }
    60% { transform: translateY(0); }
  }
}
</style>
