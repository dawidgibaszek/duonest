<script setup lang="ts">
const props = defineProps<{ title: string }>()
useHead({ title: `${props.title} | DuoNest` })
</script>

<template>
  <ion-page>
    <ion-content class="legal-content">
      <main class="legal-page">
        <a class="home-link" href="/">DuoNest</a>
        <h1>{{ title }}</h1>
        <slot />
        <footer><DuoLegalLinks local /></footer>
      </main>
    </ion-content>
  </ion-page>
</template>

<style scoped>
.legal-content { --background: var(--dn-bg); }

.legal-page {
  box-sizing: border-box;
  max-width: 760px;
  margin: 0 auto;
  padding: clamp(24px, 6vw, 56px) clamp(20px, 5vw, 40px);
  color: var(--dn-ink);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.legal-page :deep(a) {
  color: var(--dn-ink);
  text-underline-offset: .2em;
}

.home-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-weight: 800;
}

.legal-page h1 {
  margin: 16px 0 24px;
  font: 650 clamp(2rem, 6vw, 3rem)/1.1 var(--dn-serif);
}

.legal-page :deep(h2) {
  margin: 28px 0 8px;
  font-size: 1.15rem;
  font-weight: 800;
}

.legal-page :deep(p) { margin: 0 0 12px; }
.legal-page :deep(li + li) { margin-top: 8px; }

.legal-page footer {
  margin-top: 32px;
  padding-top: 8px;
  border-top: 1px solid var(--dn-line);
}
</style>
