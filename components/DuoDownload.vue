<template>
  <ion-content :fullscreen="true" class="download-screen-content">
    <main class="download-screen">
      <div class="download-card">
        <div class="download-logo">
          <img src="/logo.svg" alt="" width="112" height="112">
        </div>
        <h1>DuoNest</h1>
        <p>Jedno gniazdko dla Was dwojga.</p>
        <div class="download-actions">
          <a class="download-badge dn-button-preview" href="https://testflight.apple.com/join/65eqqkxe">
            <ion-icon :icon="logoApple" aria-hidden="true" />
            <span><small>Pobierz betę iOS przez</small><strong>TestFlight</strong></span>
          </a>
          <button type="button" class="download-badge" disabled>
            <ion-icon :icon="logoGooglePlaystore" aria-hidden="true" />
            <span><small>Android · testy zamknięte</small><strong>Google Play</strong></span>
          </button>
        </div>
        <DuoLegalLinks :local="localLegalLinks" />
      </div>
    </main>
  </ion-content>
</template>

<script setup lang="ts">
import { logoApple, logoGooglePlaystore } from 'ionicons/icons'

defineProps<{ localLegalLinks?: boolean }>()
</script>

<style scoped>
.download-screen-content { --background: var(--dn-cream); }

.download-screen {
  min-height: 100%;
  display: grid;
  place-items: center;
  padding: max(28px, env(safe-area-inset-top)) 20px max(28px, env(safe-area-inset-bottom));
}

.download-card {
  width: min(100%, 620px);
  padding: clamp(36px, 8vw, 72px) clamp(18px, 5vw, 48px);
  border: 1px solid var(--dn-cream-deep);
  border-radius: 36px;
  background: var(--dn-bg);
  text-align: center;
}

.download-logo {
  display: grid;
  place-items: center;
  width: clamp(112px, 23vw, 144px);
  aspect-ratio: 1;
  margin: 0 auto 24px;
  border-radius: 32px;
  background: var(--dn-cream);
}

.download-logo img { width: 76%; height: auto; }
.download-card h1 { margin: 0; font: 650 clamp(40px, 8vw, 68px)/1 var(--dn-serif); color: var(--dn-ink); }
.download-card p { margin: 16px auto 32px; font-size: clamp(15px, 3vw, 18px); color: var(--dn-muted); }
.download-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }

.download-badge {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 15px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-ink);
  color: var(--dn-bg);
  min-height: 52px;
  width: min(100%, 210px);
  box-sizing: border-box;
  text-align: left;
  text-decoration: none;
}

.download-badge:disabled { background: var(--dn-cream); color: var(--dn-muted); opacity: 1; cursor: not-allowed; }
.download-badge[href]:hover { opacity: .88; }
.download-badge:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 3px; }
.download-badge ion-icon { flex: 0 0 auto; font-size: 25px; }
.download-badge small, .download-badge strong { display: block; line-height: 1.12; color: inherit; }
.download-badge small { font-size: 11px; margin-bottom: 3px; }
.download-badge strong { font-size: 17px; }
</style>
