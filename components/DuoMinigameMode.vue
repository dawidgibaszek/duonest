<script setup lang="ts">
import { peopleOutline, personOutline } from 'ionicons/icons'
import type { MinigameMode } from '~/composables/useMinigame'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ select: [mode: MinigameMode] }>()
</script>

<template>
  <div class="game-modes" role="group" aria-label="Tryb gry">
    <button type="button" class="dn-button-secondary" :disabled="disabled" @click="emit('select', 'solo')">
      <ion-icon :icon="personOutline" aria-hidden="true" />
      <span><strong>Solo</strong><small>1 osoba · mniejsze nagrody</small></span>
    </button>
    <button type="button" class="dn-button-secondary" :disabled="disabled" @click="emit('select', 'duo')">
      <ion-icon :icon="peopleOutline" aria-hidden="true" />
      <span><strong>Duo</strong><small>2 osoby · pełne nagrody</small></span>
    </button>
  </div>
</template>

<style scoped>
.game-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.game-modes button { display: flex; align-items: center; gap: 8px; justify-content: center; text-align: left; min-height: 60px; padding: 8px; }
.game-modes span { display: grid; gap: 2px; min-width: 0; line-height: 1.15; }
.game-modes ion-icon { flex: none; font-size: 1.125rem; }
.game-modes small { color: var(--dn-ink-soft); font-size: .75rem; overflow-wrap: anywhere; }
.game-modes button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
</style>
