<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const title = computed(() => props.error.statusCode === 404 ? 'Nie znaleziono strony' : 'Nie udało się otworzyć aplikacji')
useHead({ title, meta: [{ name: 'robots', content: 'noindex' }] })
</script>

<template>
  <main class="app-error">
    <section>
      <img src="/logo.svg" alt="DuoNest" width="72" height="72">
      <h1>{{ title }}</h1>
      <button type="button" class="dn-button-primary" @click="clearError({ redirect: '/' })">Wróć do DuoNest</button>
    </section>
  </main>
</template>

<style scoped>
.app-error {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 20px;
  background: var(--dn-canvas);
  color: var(--dn-ink);
  text-align: center;
}
.app-error section {
  padding: clamp(24px, 6vw, 48px);
  border: 1px solid var(--dn-line);
  border-radius: 28px;
  background: var(--dn-bg);
}
.app-error h1 { margin: 16px 0; font-family: var(--dn-serif); }
</style>
