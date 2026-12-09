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
          <button type="button" class="download-badge dn-button-preview" disabled>
            <ion-icon :icon="logoApple" aria-hidden="true" />
            <span><small>Download on the</small><strong>App Store</strong></span>
          </button>
          <a class="download-badge dn-button-preview" href="/downloads/DuoNest.apk" download>
            <ion-icon :icon="logoAndroid" aria-hidden="true" />
            <span><small>Pobierz APK</small><strong>Android</strong></span>
          </a>
        </div>
        <p class="download-availability">Android · wersja {{ androidVersion }} (build {{ androidBuild }})</p>
        <p v-if="localLegalLinks" class="download-location">Na wspólnej mapie możecie odświeżać wzajemnie swoją pozycję także wtedy, gdy druga osoba nie korzysta z aplikacji. Po włączeniu wybranej funkcji i nadaniu uprawnień DuoNest pobiera lokalizację w tle do odczytów na mapie i w widżecie oraz do zapisywania historii podróży.</p>
        <DuoLegalLinks :local="localLegalLinks" />
      </div>
    </main>
  </ion-content>
</template>

<script setup lang="ts">
import { logoApple, logoAndroid } from 'ionicons/icons'

defineProps<{ localLegalLinks?: boolean }>()

const androidVersion = '1.0.14'
const androidBuild = 14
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
  min-width: 145px;
  text-align: left;
  text-decoration: none;
}

.download-badge:disabled { opacity: .72; cursor: default; }
.download-badge ion-icon { flex: 0 0 auto; font-size: 25px; }
.download-badge small, .download-badge strong { display: block; line-height: 1.12; color: inherit; }
.download-badge small { font-size: 10px; }
.download-badge strong { font-size: 17px; }
.download-card .download-availability { margin: 20px 0 0; font-size: 13px; }
.download-card .download-location { max-width: 46ch; margin: 20px auto 16px; font-size: 14px; line-height: 1.5; }
</style>
