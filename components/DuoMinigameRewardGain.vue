<script setup lang="ts">
defineProps<{ currency: 'coin' | 'diamond'; amount: number }>()
</script>

<template>
  <span class="pet-reward-gain" aria-hidden="true">
    <img :src="`/pet-currencies/${currency}.webp`" alt="" width="24" height="24">
    +{{ amount }}
  </span>
</template>

<style scoped>
.pet-reward-gain {
  position: absolute;
  z-index: 3;
  inset: 40% 0 auto;
  width: max-content;
  margin-inline: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px 3px 5px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-ink);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--dn-ink) 18%, transparent);
  font-size: .85rem;
  font-weight: 850;
  pointer-events: none;
  animation: reward-rise var(--reward-gain-duration, 1050ms) ease-out both;
}
.pet-reward-gain img { flex: none; object-fit: contain; }
@keyframes reward-rise {
  0% { opacity: 0; transform: translateY(10px) scale(.75); }
  24% { opacity: 1; transform: translateY(-4px) scale(1.08); }
  66% { opacity: 1; transform: translateY(-12px) scale(1); }
  100% { opacity: 0; transform: translateY(-30px) scale(.92); }
}
@media (prefers-reduced-motion: reduce) {
  .pet-reward-gain { animation-name: reward-fade; }
}
@keyframes reward-fade {
  0%, 100% { opacity: 0; }
  22%, 78% { opacity: 1; }
}
</style>
