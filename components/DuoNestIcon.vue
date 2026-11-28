<template>
  <span class="nest-icon dn-pastel-icon" :class="{ 'nest-icon--tile': tile }" :data-tone="symbol[1]" aria-hidden="true">
    <ion-icon :icon="symbol[0]" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  apps, brush, cafe, calendar, cart, chatbubble, checkmarkCircle, cloud, colorPalette,
  flower, gift, handLeft, happy, heart, home, key, listCircle, location, lockClosed, mail, moon, musicalNotes,
  notifications, paw, people, person, phonePortrait, restaurant, shieldCheckmark, sparkles, star,
  sunny, ticket, trophy, volumeMedium, wallet
} from 'ionicons/icons'

const props = defineProps<{ name: string; tile?: boolean }>()
const symbols: Record<string, [string, string]> = {
  summary: [home, 'rose'], points: [star, 'rose'], rewards: [trophy, 'peach'],
  mood: [sunny, 'honey'], music: [musicalNotes, 'lilac'], gestures: [heart, 'rose'],
  today: [calendar, 'sky'], doodle: [brush, 'rose'], shortcuts: [apps, 'lilac'],
  location: [location, 'mint'], shopping: [cart, 'sky'], tasks: [listCircle, 'mint'],
  meals: [restaurant, 'peach'], savings: [wallet, 'periwinkle'], pet: [paw, 'rose'],
  calendar: [calendar, 'teal'], movies: [ticket, 'lilac'], wishlist: [gift, 'rose'], drawing: [brush, 'coral'],
  'settings-profile': [person, 'rose'], 'settings-notifications': [notifications, 'honey'],
  'settings-privacy': [shieldCheckmark, 'mint'], 'settings-account': [lockClosed, 'lilac'],
  'settings-sound': [volumeMedium, 'peach'], 'settings-vibration': [phonePortrait, 'sky'],
  'profile-color': [colorPalette, 'peach'], 'profile-language': [chatbubble, 'sky'],
  'auth-email': [mail, 'sky'], 'auth-key': [key, 'lilac'], 'auth-success': [checkmarkCircle, 'mint'],
  'mood-happy': [happy, 'honey'], 'mood-loved': [heart, 'rose'],
  'mood-romantic': [flower, 'lilac'], 'mood-cozy': [cafe, 'peach'],
  'mood-tired': [moon, 'lilac'], 'mood-stressed': [cloud, 'sky'],
  'mood-excited': [sparkles, 'honey'], 'nudge-hug': [people, 'mint'],
  'nudge-kiss': [sparkles, 'lilac'], 'nudge-tea': [cafe, 'honey'],
  'nudge-love': [heart, 'rose'], 'nudge-massage': [handLeft, 'peach']
}
const symbol = computed(() => symbols[props.name] ?? symbols.summary!)
</script>

<style scoped>
.nest-icon {
  --wash: #fcecf2;
  display: inline-grid;
  place-items: center;
  flex: none;
  font-size: 1.2em;
}
.nest-icon:is([data-tone="honey"], [data-tone="peach"]) { --wash: var(--dn-accent); }
.nest-icon[data-tone="lilac"] { --wash: var(--dn-soft); }
.nest-icon[data-tone="sky"] { --wash: #edf5fc; }
.nest-icon[data-tone="mint"] { --wash: #edf6ef; }
.nest-icon[data-tone="periwinkle"] { --wash: #f0f1ff; }
.nest-icon[data-tone="teal"] { --wash: #eaf7f7; }
.nest-icon[data-tone="coral"] { --wash: #fff0f0; }
.nest-icon--tile {
  width: 1.85em;
  height: 1.85em;
  border-radius: 32%;
  background: var(--wash);
}
</style>
