<template>
  <div class="dn-list-loading" role="status">
    <span v-if="!slow || retrying">Wczytywanie danych…</span>
    <template v-else>
      <span>Wczytywanie trwa dłużej.</span>
      <button type="button" @click="retry">Spróbuj ponownie</button>
    </template>
    <div v-for="row in 3" :key="row" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { RefreshSection } from '~/composables/duo/useRealtimeSync'
import { useDuoState } from '~/composables/useDuoState'

const props = defineProps<{ section: RefreshSection }>()
const { initFirebaseSync } = useDuoState()
const slow = ref(false)
const retrying = ref(false)
let timer: ReturnType<typeof setTimeout>
onMounted(() => { timer = setTimeout(() => { slow.value = true }, 5000) })
onUnmounted(() => clearTimeout(timer))

async function retry() {
  if (retrying.value) return
  retrying.value = true
  try { await initFirebaseSync(props.section) }
  finally { retrying.value = false }
}
</script>

<style scoped>
.dn-list-loading {
  display: grid;
  justify-items: start;
  gap: 12px;
  padding: 18px 12px;
  color: var(--dn-muted);
  font-size: .875rem;
}
.dn-list-loading button {
  padding: 12px 16px;
  background: var(--dn-ink);
  color: var(--dn-bg);
  font-weight: 700;
  border-radius: 14px;
}
.dn-list-loading div {
  width: 100%;
  height: 54px;
  background: var(--dn-ink);
  opacity: .06;
  border-radius: 16px;
}
</style>
