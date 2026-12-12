<script setup lang="ts">
defineProps<{ currency: 'coin' | 'diamond'; amount: number }>()
</script>

<template>
  <span :key="amount" class="petting-prize" :class="{ 'has-gain': amount > 0 }"
    :aria-label="`${currency === 'coin' ? 'Monety' : 'Diamenty'}: ${amount}`" role="img">
    <img :src="`/pet-currencies/${currency}.webp`" alt="" width="22" height="22">
    <strong>{{ amount }}</strong>
  </span>
</template>

<style scoped>
.petting-prize {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-width: 46px; font-variant-numeric: tabular-nums;
}
.petting-prize img { object-fit: contain; }
@media (prefers-reduced-motion: no-preference) {
  .petting-prize.has-gain { animation: prize-pop 380ms ease-out; }
  @keyframes prize-pop {
    40% { transform: translateY(-4px) scale(1.2); }
  }
}
</style>
