<script setup lang="ts">
import { computed } from 'vue'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import DuoPetItemArt from '~/components/DuoPetItemArt.vue'
import { hasPetWardrobeArt, isPetFurTone, wardrobeArtForSpecies, type PetWardrobeItem } from '~/functions/src/petWardrobe'
import type { PetSpecies } from '~/functions/src/petSpecies'

const props = defineProps<{ item: PetWardrobeItem; species: PetSpecies; active: boolean }>()
const customFur = computed(() => props.item.slot === 'pet_fur' &&
  hasPetWardrobeArt(wardrobeArtForSpecies(props.item, props.species)))
const thumbnailArt = computed(() => hasPetWardrobeArt(props.item.art) ? props.item.art : undefined)
const furPreview = computed(() => {
  const { item, species } = props
  return item.slot === 'pet_fur' && isPetFurTone(item.furTone)
    ? `/pet-fur-previews/${species}-${item.furTone}.webp`
    : undefined
})
</script>

<template>
  <DuoPetCharacter v-if="customFur" :key="species" still :active="active"
    :species="species" :items="[item]" :outfit="{ pet_fur: item.id }" />
  <DuoPetItemArt v-else-if="furPreview" :preview-url="furPreview" />
  <DuoPetItemArt v-else-if="thumbnailArt || item.previewPath" :art="thumbnailArt" :preview-path="item.previewPath" />
  <slot v-else />
</template>
