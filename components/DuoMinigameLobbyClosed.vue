<script setup lang="ts">
import { logOutOutline } from 'ionicons/icons'

defineProps<{ headingId: string }>()
</script>

<template>
  <div class="game-lobby-closed" role="status">
    <span class="game-lobby-closed-icon" aria-hidden="true"><ion-icon :icon="logOutOutline" /></span>
    <div>
      <h2 :id="headingId">Poczekalnia została zamknięta</h2>
      <p>Druga osoba opuściła poczekalnię.</p>
    </div>
  </div>
</template>

<style scoped>
.game-lobby-closed {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-canvas);
  color: var(--dn-ink);
}
.game-lobby-closed-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--dn-cream);
  font-size: 21px;
}
.game-lobby-closed h2 { margin: 0; font-size: 1.05rem; font-weight: 850; line-height: 1.2; }
.game-lobby-closed p { margin: 4px 0 0; color: var(--dn-ink-soft); font-size: .85rem; line-height: 1.3; }
</style>
