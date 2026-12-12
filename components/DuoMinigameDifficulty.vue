<script setup lang="ts">
import { gameDifficultyRewards, gameRewardForMode, type GameDifficulty } from '~/minigames/difficulty'
import type { MinigameMode } from '~/composables/useMinigame'

const props = defineProps<{
  difficulty: GameDifficulty
  editable?: boolean
  mode: MinigameMode
  rewardUnit: string
  everySecondUnit: string
  diamondRange?: { minDiamonds: number; maxDiamonds: number }
}>()
const emit = defineEmits<{ change: [difficulty: GameDifficulty] }>()
const options = { easy: 'Łatwy', hard: 'Trudny' } as const
const coins = computed(() => Math.max(1, gameRewardForMode(gameDifficultyRewards[props.difficulty].coins, props.mode)))
const coinUnit = computed(() => props.mode === 'solo' && props.difficulty === 'easy' ? props.everySecondUnit : props.rewardUnit)
const diamondLabel = computed(() => {
  const { minDiamonds, maxDiamonds } = props.diamondRange ?? gameDifficultyRewards[props.difficulty]
  const minimum = gameRewardForMode(minDiamonds, props.mode)
  const maximum = gameRewardForMode(maxDiamonds, props.mode)
  return minimum === maximum ? `${maximum} ${maximum === 1 ? 'diament' : 'diamentów'}` : `${minimum}–${maximum} diamentów`
})
</script>

<template>
  <div class="game-settings">
    <fieldset class="game-choice">
      <legend>Poziom trudności</legend>
      <div>
        <button v-for="(label, value) in options" :key="value" type="button" class="dn-button-preview"
          :aria-pressed="difficulty === value" :disabled="!editable" @click="emit('change', value)">
          {{ label }}
        </button>
      </div>
    </fieldset>
    <slot />
    <div class="game-rewards" aria-live="polite">
      <div>
        <img src="/pet-currencies/coin.webp" alt="" width="20" height="20">
        <span><strong>{{ coins === 1 ? '1 moneta' : '2 monety' }}</strong><small>{{ coinUnit }}</small></span>
      </div>
      <div>
        <img src="/pet-currencies/diamond.webp" alt="" width="20" height="20">
        <span><strong>{{ diamondLabel }}</strong><small>za wygraną</small></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.game-settings {
  display: grid;
  gap: 12px;
  padding: 16px;
  border-radius: 22px;
  background: var(--game-surface);
  box-shadow: var(--game-shadow);
}
.game-settings :deep(.game-choice) { min-width: 0; margin: 0; padding: 0; border: 0; }
.game-settings :deep(.game-choice legend) { margin-bottom: 6px; padding: 0; font-size: .92rem; font-weight: 850; }
.game-settings :deep(.game-choice > div) {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: 3px;
  padding: 3px;
  border-radius: 999px;
  background: var(--dn-soft);
}
.game-settings :deep(.game-choice button) {
  min-height: 44px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--dn-ink);
  font-weight: 750;
}
.game-settings :deep(.game-choice button[aria-pressed="true"]) {
  border-color: var(--dn-line);
  background: var(--dn-bg);
  box-shadow: 0 2px 4px #53382c21;
  font-weight: 900;
}
.game-settings :deep(.game-choice button:enabled) { cursor: pointer; }
.game-settings :deep(.game-choice button:enabled:active) { background: var(--dn-cream); }
.game-settings :deep(.game-choice button:focus-visible) { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.game-settings :deep(.game-choice button:disabled:not([aria-pressed="true"])) { opacity: .6; }
.game-rewards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.game-rewards > div {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 9px;
  border-radius: 14px;
  background: #fff0cf;
  color: var(--dn-ink);
  line-height: 1.15;
}
.game-rewards > div + div { background: color-mix(in srgb, var(--dn-icon-sky) 18%, white); }
.game-rewards span { display: grid; min-width: 0; gap: 2px; overflow-wrap: anywhere; }
.game-rewards strong { font-size: .78rem; }
.game-rewards small { color: var(--dn-ink-soft); font-size: .72rem; }
.game-rewards img { flex: none; object-fit: contain; }
</style>
