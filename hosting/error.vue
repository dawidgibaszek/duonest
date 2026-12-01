<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const title = computed(() => props.error.statusCode === 404 ? 'Nie znaleziono strony' : 'Nie udało się otworzyć strony')
useHead({ title, meta: [{ name: 'robots', content: 'noindex' }] })
</script>

<template>
  <main class="hosting-error">
    <div>
      <img src="/logo.svg" alt="DuoNest" width="72" height="72">
      <h1>{{ title }}</h1>
      <a href="/">Przejdź do strony pobierania</a>
    </div>
  </main>
</template>

<style scoped>
.hosting-error {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 20px;
  background: var(--dn-canvas);
  color: var(--dn-ink);
  text-align: center;
}
.hosting-error > div {
  padding: clamp(24px, 6vw, 56px);
  border: 1px solid var(--dn-line);
  border-radius: 28px;
  background: var(--dn-bg);
}
.hosting-error img { padding: 8px; border-radius: 18px; background: var(--dn-accent); }
.hosting-error h1 { margin: 16px 0; font-family: var(--dn-serif); }
.hosting-error a { display: inline-block; padding: 12px 4px; color: var(--dn-accent-ink); text-underline-offset: 3px; }
.hosting-error a:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
</style>
