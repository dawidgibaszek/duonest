<template>
  <ion-page>
    <ion-content :fullscreen="true" class="dn-auth-content">
      <div class="dn-auth-page dn-auth-page--entry">
        <main class="welcome-shell">
          <div class="welcome-showcase">
            <DuoAuthBrand />
            <DuoAuthHero :tiles="heroTiles" class="welcome-art" />
          </div>

          <div class="dn-auth-card welcome-card">
            <header class="welcome-heading">
              <h1 class="dn-auth-title">Wasze wspólne Gniazdko</h1>
              <p class="dn-auth-subtitle">
                Zakupy, plany i małe gesty w jednym miejscu dla Was dwojga.
              </p>
            </header>

            <div class="welcome-actions">
              <button type="button" class="dn-auth-btn" @click="goTo('register')">
                Załóż konto
              </button>
              <button type="button" class="dn-auth-btn dn-auth-btn--outline" @click="goTo('login')">
                Mam już konto
              </button>
            </div>
          </div>
        </main>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  heart as ioniconsHeart,
  cart as ioniconsCart,
  calendar as ioniconsCalendar,
  film as ioniconsFilm,
  restaurant as ioniconsRestaurant
} from 'ionicons/icons'
import type { DuoAuthHeroTile } from '~/components/DuoAuthHero.vue'

const heroTiles: DuoAuthHeroTile[] = [
  { icon: ioniconsHeart, color: 'var(--dn-icon-rose)' },
  { icon: ioniconsCart, color: 'var(--dn-icon-mint)' },
  { icon: ioniconsCalendar, color: 'var(--dn-icon-sky)' },
  { icon: ioniconsFilm, color: 'var(--dn-icon-lilac)' },
  { icon: ioniconsRestaurant, color: 'var(--dn-icon-honey)' }
]

const goTo = (mode: 'login' | 'register') => {
  navigateTo(mode === 'register' ? '/register' : '/login')
}
</script>

<style scoped>
.welcome-shell {
  width: min(100%, 480px);
  display: grid;
  gap: 12px;
  margin: auto;
  padding: calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 20px);
}

.welcome-showcase {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--dn-line);
  border-radius: 30px;
  background: radial-gradient(ellipse at 82% 5%, var(--dn-soft), transparent 64%), var(--dn-accent);
}

.welcome-showcase .welcome-art {
  --tile: clamp(48px, 16vw, 82px);
  height: clamp(160px, 50vw, 248px);
  padding: 0;
  background: transparent;
  border-radius: 0;
  overflow: visible;
}

.welcome-art :deep(.dn-hero-scatter::before) { display: none; }
.welcome-art :deep(.dn-hero-tile) {
  border: 1px solid var(--dn-bg);
  background: color-mix(in srgb, var(--dn-icon-fill) var(--dn-tint-share), var(--dn-bg));
  box-shadow: 0 8px 22px -16px var(--dn-accent-ink);
}

.welcome-card {
  display: grid;
  align-content: center;
  gap: 22px;
  padding: clamp(18px, 5vw, 32px);
}

.welcome-heading .dn-auth-title {
  max-width: 13ch;
  font-family: var(--ion-font-family);
  font-size: clamp(32px, 8vw, 46px);
  font-weight: 750;
  letter-spacing: -.055em;
}
.welcome-heading .dn-auth-subtitle { margin-inline: 0; }

.welcome-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

@media (min-width: 760px) {
  .welcome-shell { width: min(100%, 890px); grid-template-columns: 1fr 1fr; gap: 16px; }
  .welcome-showcase { display: flex; flex-direction: column; }
  .welcome-showcase .welcome-art { flex: 1; min-height: 235px; }
}
</style>
