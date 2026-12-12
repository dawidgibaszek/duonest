<script setup lang="ts">
import type { MinigameSettlement } from '~/composables/useMinigame'

defineProps<{ status: MinigameSettlement; connected: boolean }>()
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <section class="pet-game-settlement">
    <p role="status">
      {{ status === 'failed' ? 'Rozliczenie nie zostało potwierdzone.' :
        status === 'retrying' ? 'Ponawiamy zapis rozliczenia…' : 'Zapisujemy rozliczenie gry…' }}
    </p>
    <button v-if="status === 'failed'" type="button" class="dn-button-primary" :disabled="!connected" @click="emit('retry')">
      Ponów zapis
    </button>
  </section>
</template>

<style scoped>
.pet-game-settlement {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 16px;
  border-radius: 20px;
  background: var(--game-surface);
  box-shadow: var(--game-shadow);
  text-align: center;
}
.pet-game-settlement.is-inline { padding: 8px; font-size: .85rem; }
.pet-game-settlement p { margin: 0; color: var(--dn-ink-soft); }
</style>
