<script setup lang="ts">
defineProps<{ local?: boolean }>()

const links = [
  { path: '/polityka-prywatnosci', label: 'Polityka prywatności' },
  { path: '/regulamin', label: 'Regulamin' },
  { path: '/pomoc', label: 'Pomoc i kontakt' }
]
</script>

<template>
  <nav class="legal-links" aria-label="Informacje o DuoNest">
    <a v-for="link in links" :key="link.path" class="dn-button-link"
      :href="local ? link.path : `https://duonestapp.pl${link.path}`"
      :target="local ? undefined : '_blank'"
      :rel="local ? undefined : 'noopener noreferrer'"
    >{{ link.label }}</a>
  </nav>
</template>

<style scoped>
.legal-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0 16px;
  font-size: .875rem;
}

.legal-links a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--dn-ink);
  text-decoration: underline;
  text-underline-offset: .2em;
}
</style>
