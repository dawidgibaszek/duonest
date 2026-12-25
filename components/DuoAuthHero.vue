<template>
  <div class="dn-auth-page dn-auth-page--entry auth-splash">
    <main class="auth-sheet">
      <slot name="back" />
      <header class="auth-heading">
        <img src="/logo.svg" alt="DuoNest" width="72" height="72" />
        <h1>{{ title }}</h1>
        <p v-if="description">{{ description }}</p>
      </header>
      <slot />
    </main>
    <slot name="footer" />
  </div>
</template>

<script setup lang="ts">
defineProps<{ title: string; description?: string }>()
</script>

<style scoped>
.auth-splash {
  align-items: center;
  justify-content: center;
  padding: calc(env(safe-area-inset-top) + 24px) max(env(safe-area-inset-right), 14px)
    calc(env(safe-area-inset-bottom) + 16px) max(env(safe-area-inset-left), 14px);
  background: color-mix(in srgb, var(--dn-bg) 96%, var(--dn-ink));
  --auth-stroke: color-mix(in srgb, var(--dn-ink) 15%, var(--dn-bg));
  --dn-auth-muted: color-mix(in srgb, var(--dn-ink) 77%, var(--dn-bg));
  --dn-auth-faint: var(--dn-auth-muted);
}

.auth-sheet {
  position: relative;
  width: min(100%, 456px);
  padding: 22px clamp(22px, 7vw, 38px) 30px;
  background: var(--dn-bg);
  border: 1px solid color-mix(in srgb, var(--dn-ink) 10%, var(--dn-bg));
  border-radius: 26px;
  box-shadow: 0 10px 32px -24px rgba(var(--dn-ink-rgb), .18);
}

.auth-sheet :deep(.dn-auth-back) {
  position: absolute;
  top: 16px;
  left: 12px;
  border: none;
  --dn-button-surface: transparent;
}

.auth-sheet :deep(.dn-auth-back:active) {
  --dn-button-surface: var(--auth-stroke);
}

.auth-heading {
  text-align: center;
  margin-bottom: 24px;
}

.auth-heading img {
  display: block;
  margin: 0 auto 8px;
}

.auth-heading h1 {
  margin: 0;
  font: 800 clamp(26px, 7vw, 30px)/1.16 var(--ion-font-family);
  letter-spacing: -.035em;
  text-wrap: balance;
}

.auth-heading p {
  margin: 6px auto 0;
  max-width: 36ch;
  font-size: 15px;
  line-height: 1.45;
  color: var(--dn-auth-muted);
  text-wrap: balance;
}

@media (max-width: 360px), (max-height: 760px) {
  .auth-splash { padding-inline: max(8px, env(safe-area-inset-left)) max(8px, env(safe-area-inset-right)); }
  .auth-sheet { padding: 14px 20px 20px; border-radius: 22px; }
  .auth-heading { margin-bottom: 18px; }
  .auth-heading img { width: 58px; height: 58px; margin-bottom: 4px; }
  .auth-heading p { font-size: 14px; }
}

[data-dn-keyboard] .auth-splash { justify-content: flex-start; padding-top: calc(env(safe-area-inset-top) + 8px); }
[data-dn-keyboard] .auth-heading img { display: none; }
[data-dn-keyboard] .auth-heading h1 { font-size: 22px; padding-inline: 26px; }
[data-dn-keyboard] .auth-heading { margin: 6px 0 16px; }
[data-dn-keyboard] .auth-sheet :deep(.dn-auth-back) { top: 10px; left: 6px; }
</style>
