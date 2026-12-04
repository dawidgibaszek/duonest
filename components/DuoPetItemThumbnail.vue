<script setup lang="ts">
import { computed } from 'vue'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import DuoPetItemArt from '~/components/DuoPetItemArt.vue'
import { hasPetWardrobeArt, wardrobeArtForSpecies, type PetWardrobeItem } from '~/functions/src/petWardrobe'
import type { PetSpecies } from '~/functions/src/petSpecies'
import { usePetRive } from '~/utils/petRive'

const props = defineProps<{ item: PetWardrobeItem; species: PetSpecies; active: boolean }>()
const { loadPetRigManifest, legacyFurPreviewUrl } = usePetRive()
watch(() => props.active && props.item.slot === 'pet_fur', active => {
  if (active) void loadPetRigManifest().catch(() => {})
}, { immediate: true })
const customFur = computed(() => props.item.slot === 'pet_fur' &&
  (props.item.furPalettePath || hasPetWardrobeArt(wardrobeArtForSpecies(props.item, props.species))))
const thumbnailArt = computed(() => hasPetWardrobeArt(props.item.art) ? props.item.art : undefined)
const furPreview = computed(() => {
  const { item, species } = props
  return item.slot === 'pet_fur' ? legacyFurPreviewUrl(species, item.furTone) : undefined
})
</script>

<template>
  <DuoPetCharacter v-if="customFur" :key="species" still :active="active"
    :species="species" :items="[item]" :outfit="{ pet_fur: item.id }" />
  <DuoPetItemArt v-else-if="furPreview" :preview-url="furPreview" />
  <DuoPetItemArt v-else-if="thumbnailArt || item.previewPath" :art="thumbnailArt" :preview-path="item.previewPath" />
  <slot v-else />
</template>
