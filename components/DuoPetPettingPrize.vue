<script setup lang="ts">
const props = defineProps<{ currency: 'coin' | 'diamond'; amount: number; progress: number }>()
const gain = ref(0)
watch(() => props.amount, (total, previous) => {
  gain.value = Math.max(0, total - previous)
})
</script>

<template>
  <span class="petting-prize" :aria-label="`${currency === 'coin' ? 'Monety' : 'Diamenty po ukończeniu rundy'}: ${amount}`" role="img">
    <img :src="`/pet-currencies/${currency}.webp`" alt="" width="22" height="22">
    <strong>{{ amount }}</strong>
    <span class="petting-prize-track" aria-hidden="true"><i :style="{ transform: `scaleX(${progress})` }" /></span>
    <DuoMinigameRewardGain v-if="gain" :key="amount" :currency="currency" :amount="gain"
      class="petting-prize-pop" @animationend.self="gain = 0" />
  </span>
</template>

<style scoped>
.petting-prize {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-width: 46px; padding-bottom: 4px; position: relative; font-variant-numeric: tabular-nums;
}
.petting-prize img { object-fit: contain; }
.petting-prize-track {
  position: absolute; inset: auto 5px 0; height: 3px; overflow: hidden;
  border-radius: 2px; background: var(--dn-line);
}
.petting-prize-track i {
  display: block; height: 100%; background: var(--dn-glyph-honey);
  transform-origin: left center; transition: transform 120ms ease-out;
}
.petting-prize + .petting-prize .petting-prize-track i { background: var(--dn-glyph-teal); }
@media (prefers-reduced-motion: reduce) {
  .petting-prize-track i { transition: none; }
}
.petting-prize .petting-prize-pop {
  --reward-gain-duration: 1400ms;
  inset: auto 0 100%; background: var(--dn-cream);
}
</style>
