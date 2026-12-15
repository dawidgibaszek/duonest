<script setup lang="ts">
import { checkmarkOutline, chevronDownOutline, colorPaletteOutline, lockClosedOutline } from 'ionicons/icons'
import { sudokuColors, type SudokuColor } from '~/minigames/sudokuRules'

defineProps<{ color: SudokuColor; partnerColor?: SudokuColor; disabled?: boolean }>()
defineEmits<{ change: [color: SudokuColor] }>()
const expanded = ref(false)
const labels: Record<SudokuColor, string> = {
  rose: 'Różowy', sky: 'Niebieski', mint: 'Miętowy', honey: 'Miodowy', lilac: 'Fioletowy'
}
</script>

<template>
  <div class="sudoku-picker dn-local-button-colors">
    <button type="button" class="sudoku-picker-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
      <ion-icon :icon="colorPaletteOutline" aria-hidden="true" />
      Personalizuj kolor
      <span aria-live="polite">{{ labels[color] }}</span>
      <ion-icon :icon="chevronDownOutline" aria-hidden="true" />
    </button>
    <div v-if="expanded" class="sudoku-swatches" role="group" aria-label="Twój kolor">
      <button v-for="tone in sudokuColors" :key="tone" type="button"
        :aria-label="tone === partnerColor ? labels[tone] + ', kolor drugiej osoby' : labels[tone]"
        :aria-pressed="tone === color" :disabled="disabled || tone === partnerColor"
        :style="{ '--swatch': `var(--dn-icon-${tone})` }" @click="$emit('change', tone)">
        <ion-icon v-if="tone === color || tone === partnerColor"
          :icon="tone === color ? checkmarkOutline : lockClosedOutline" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.sudoku-picker {
  border-radius: 20px;
  background: var(--game-surface);
  box-shadow: var(--game-shadow);
}
.sudoku-picker button {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: var(--dn-ink);
  cursor: pointer;
}
.sudoku-picker button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -2px; }
.sudoku-picker-toggle { width: 100%; padding: 6px 12px; font-size: .88rem; font-weight: 800; }
.sudoku-picker-toggle ion-icon { flex: none; font-size: 18px; }
.sudoku-picker-toggle[aria-expanded="true"] ion-icon:last-child { transform: rotate(180deg); }
.sudoku-picker-toggle span {
  margin-inline-start: auto;
  padding: 5px 9px;
  border-radius: 10px;
  background: var(--sudoku-self-fill);
  font-size: .78rem;
}
.sudoku-swatches { display: grid; grid-template-columns: repeat(5, 1fr); padding: 0 6px 6px; }
.sudoku-swatches button { position: relative; justify-content: center; padding: 0; }
.sudoku-swatches button::before {
  content: '';
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--swatch);
}
.sudoku-swatches button[aria-pressed="true"]::before { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.sudoku-swatches button:disabled { cursor: default; }
.sudoku-swatches ion-icon { position: absolute; font-size: 18px; --ionicon-stroke-width: 56px; }
@media (hover: hover) {
  .sudoku-picker button:enabled:hover { background: var(--dn-canvas); }
}
</style>
