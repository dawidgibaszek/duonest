<script setup lang="ts">
import { addOutline, checkmarkOutline, personOutline } from 'ionicons/icons'
import type { MinigamePlayer } from '~/composables/useMinigame'
import { useDuoAvatars } from '~/composables/useDuoAvatars'

const props = defineProps<{ self?: MinigamePlayer; partner?: MinigamePlayer; preparingLabel: string; solo?: boolean }>()
const { currentUser, partnerUser } = useDuoState()
const { ownAvatarImage, partnerAvatarImage } = useDuoAvatars()
const failedImages = reactive({ self: false, partner: false })
watch(ownAvatarImage, () => { failedImages.self = false })
watch(partnerAvatarImage, () => { failedImages.partner = false })

const players = computed(() => [
  { slot: 'self' as const, label: 'Ty', player: props.self, image: ownAvatarImage.value, name: currentUser.value?.name },
  { slot: 'partner' as const, label: partnerUser.value?.name?.trim() || 'Druga osoba', player: props.partner,
    image: partnerAvatarImage.value, name: partnerUser.value?.name }
].filter(player => !props.solo || player.slot === 'self'))

function playerStatus(slot: 'self' | 'partner', player?: MinigamePlayer) {
  if (!player) return slot === 'partner' ? 'Wolne miejsce' : 'Łączenie…'
  if (!player.connected) return 'Przywracanie połączenia'
  return player.ready ? 'Gotowość' : props.preparingLabel
}
</script>

<template>
  <ul class="pet-game-players" :class="{ 'is-solo': solo }" aria-label="Gotowość graczy">
    <li v-for="{ slot, label, player, image, name } in players" :key="slot" :data-player="player?.connected ? slot : undefined"
      :class="{ 'is-ready': player?.ready && player.connected, 'is-open': slot === 'partner' && !player }">
      <span class="pet-game-player-avatar" aria-hidden="true">
        <img v-if="player && image && !failedImages[slot]" :src="image" alt="" @error="failedImages[slot] = true" />
        <span v-else-if="player && name?.trim()">{{ name.trim().charAt(0).toUpperCase() }}</span>
        <ion-icon v-else :icon="slot === 'partner' && !player ? addOutline : personOutline" />
        <span v-if="player?.ready && player.connected" class="pet-game-ready"><ion-icon :icon="checkmarkOutline" /></span>
      </span>
      <span class="pet-game-player-copy">
        <strong :title="label">{{ label }}</strong>
        <small>{{ playerStatus(slot, player) }}</small>
      </span>
    </li>
  </ul>
</template>

<style scoped>
.pet-game-players {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pet-game-players li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 66px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 20px;
  background: var(--game-surface);
  box-shadow: var(--game-shadow);
}
.pet-game-players.is-solo { grid-template-columns: 1fr; }
.pet-game-player-avatar {
  position: relative;
  display: grid;
  flex: 0 0 34px;
  place-items: center;
  height: 34px;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  background: var(--dn-accent);
  color: var(--dn-ink);
  font-weight: 850;
}
.pet-game-player-avatar img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
.pet-game-players li.is-open { border: 1px dashed #997964; background: var(--dn-cream); }
.is-ready .pet-game-player-avatar { background: color-mix(in srgb, var(--dn-icon-mint) 24%, white); }
.is-ready .pet-game-player-copy small { color: #176957; }
.is-open .pet-game-player-avatar { border-style: dashed; background: transparent; }
.pet-game-ready {
  position: absolute;
  inset: auto -2px -2px auto;
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border: 1px solid var(--dn-bg);
  border-radius: 50%;
  background: var(--dn-icon-mint);
  color: var(--dn-ink);
  font-size: 10px;
}
.pet-game-player-copy { display: grid; min-width: 0; gap: 2px; line-height: 1.15; }
.pet-game-player-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .88rem; }
.pet-game-player-copy small { color: var(--dn-ink-soft); font-size: .73rem; overflow-wrap: anywhere; }
</style>
