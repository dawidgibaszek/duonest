<template>
  <button
    v-if="canReadClipboard"
    type="button"
    class="paste-clipboard-btn"
    aria-label="Wklej link ze schowka"
    @click="paste"
    @keydown.enter.stop
  >
    Wklej
  </button>
</template>

<script setup lang="ts">
const emit = defineEmits<{ paste: [text: string] }>()
const canReadClipboard = import.meta.client && typeof navigator.clipboard?.readText === 'function'

const paste = async () => {
  try {
    const text = (await navigator.clipboard.readText()).trim()
    if (text) emit('paste', text)
  } catch {
    // System paste is still available in the input if clipboard access is denied.
  }
}
</script>

<style scoped>
.paste-clipboard-btn {
  --dn-button-surface: transparent;
  --dn-button-ink: var(--dn-accent-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 5px 11px;
  margin-right: 8px;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 700;
  border: none;
  cursor: pointer;
  transition: transform 0.15s ease;
  touch-action: manipulation;
  flex-shrink: 0;
}

.paste-clipboard-btn:active {
  transform: scale(0.95);
}
</style>
