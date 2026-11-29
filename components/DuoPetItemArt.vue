<script setup lang="ts">
import type { PetWardrobeArt, PetWardrobeStroke } from '~/functions/src/petWardrobe'
import { readPetWardrobeDrawing, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

const props = defineProps<{ art: PetWardrobeArt }>()
const assetUrl = usePetWardrobeAssetUrl()
const storedDrawing = shallowRef<PetWardrobeStroke[]>([])
const imageUrl = computed(() => {
  if (props.art.imagePath) return assetUrl(props.art.imagePath)
  return props.art.image ? 'data:image/png;base64,' + props.art.image : undefined
})

watch(() => props.art.drawingPath, async (path, _, onCleanup) => {
  storedDrawing.value = []
  if (!path || !import.meta.client) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const drawing = await readPetWardrobeDrawing(assetUrl(path))
    if (current) storedDrawing.value = drawing
  } catch {
    // The wardrobe can still display the imported image when only the drawing is unavailable.
  }
}, { immediate: true })

const strokes = computed(() => props.art.drawingPath ? storedDrawing.value : props.art.strokes)
const shapes = computed(() => strokes.value.map(stroke => {
  const points: string[] = []
  for (let index = 0; index + 1 < stroke.points.length; index += 2) {
    points.push(`${stroke.points[index]},${stroke.points[index + 1]}`)
  }
  return { color: stroke.color, width: stroke.width, points: points.join(' '), dot: points.length === 1 ? stroke.points : null }
}))
</script>

<template>
  <svg class="pet-item-art" :class="{ 'is-flipped': art.flipX }" viewBox="0 0 1 1" width="100%" height="100%" aria-hidden="true" focusable="false">
    <image v-if="imageUrl" :href="imageUrl" width="1" height="1" />
    <template v-for="(shape, index) in shapes" :key="index">
      <circle v-if="shape.dot" :cx="shape.dot[0]" :cy="shape.dot[1]" :r="shape.width / 2" :fill="shape.color" />
      <polyline v-else :points="shape.points" fill="none" :stroke="shape.color" :stroke-width="shape.width"
        stroke-linecap="round" stroke-linejoin="round" />
    </template>
  </svg>
</template>

<style scoped>
.pet-item-art { display: block; pointer-events: none; }
.pet-item-art.is-flipped { transform: scaleX(-1); }
</style>
