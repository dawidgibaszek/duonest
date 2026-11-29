<script setup lang="ts">
import { PET_RARITIES, type PetWardrobeRarity } from '~/functions/src/petWardrobe'

defineProps<{ rarity: PetWardrobeRarity }>()
</script>

<template>
  <span class="pet-rarity-badge" :data-pet-rarity="rarity">
    {{ PET_RARITIES[rarity]?.label ?? PET_RARITIES.ordinary.label }}
  </span>
</template>

<style scoped>
.pet-rarity-badge {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid var(--pet-rarity-border, var(--dn-line));
  border-radius: 999px;
  background: var(--pet-rarity-badge, var(--dn-field));
  color: var(--pet-rarity-badge-ink, var(--pet-rarity-ink, var(--dn-ink)));
  font-size: .75rem;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}
.pet-rarity-badge::before {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--pet-rarity-accent, currentColor);
  content: '';
}
</style>
