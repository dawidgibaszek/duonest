<script setup lang="ts">
import { chevronForwardOutline, peopleOutline, personOutline } from 'ionicons/icons'
import type { MinigameMode } from '~/composables/useMinigame'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ select: [mode: MinigameMode] }>()
</script>

<template>
  <div class="game-modes" role="group" aria-label="Tryb gry">
    <button type="button" class="dn-button-preview game-mode" :disabled="disabled" @click="emit('select', 'solo')">
      <span class="game-mode-icon"><ion-icon :icon="personOutline" aria-hidden="true" /></span>
      <span class="game-mode-copy">
        <strong>Solo</strong>
        <small>1 osoba · mniejsze nagrody</small>
      </span>
      <ion-icon class="game-mode-arrow" :icon="chevronForwardOutline" aria-hidden="true" />
    </button>
    <button type="button" class="dn-button-preview game-mode game-mode--duo" :disabled="disabled" @click="emit('select', 'duo')">
      <span class="game-mode-icon"><ion-icon :icon="peopleOutline" aria-hidden="true" /></span>
      <span class="game-mode-copy">
        <strong>Duo</strong>
        <small>2 osoby · pełne nagrody</small>
      </span>
      <ion-icon class="game-mode-arrow" :icon="chevronForwardOutline" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.game-modes {
  display: grid;
  gap: 10px;
}
.game-mode {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 78px;
  padding: 12px 16px;
  border: 0;
  border-radius: 22px;
  background: var(--game-surface);
  box-shadow: var(--game-shadow);
  color: var(--dn-ink);
  text-align: start;
  touch-action: manipulation;
}
.game-mode-icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--dn-icon-mint) 22%, white);
  color: #176957;
  font-size: 24px;
}
.game-mode--duo .game-mode-icon { background: var(--dn-accent); color: #a4386e; }
.game-mode-copy { display: grid; gap: 3px; line-height: 1.2; }
.game-mode-copy strong { font-size: 1.16rem; font-weight: 900; }
.game-mode-copy small { color: var(--dn-ink-soft); font-size: .8125rem; }
.game-mode-arrow { color: var(--dn-ink-soft); font-size: 16px; }
.game-mode:enabled { cursor: pointer; }
@media (hover: hover) {
  .game-mode:enabled:hover { background: var(--dn-canvas); }
}
.game-mode:enabled:active { background: var(--dn-cream); }
.game-mode:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
.game-mode:disabled { opacity: .6; }
</style>
