<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type { PetWardrobeArt, PetWardrobeStroke } from '~/functions/src/petWardrobe'
import { readPetWardrobeDrawing, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

const props = defineProps<{ art?: PetWardrobeArt; previewPath?: string; previewUrl?: string }>()
const assetUrl = usePetWardrobeAssetUrl()
const storedDrawing = shallowRef<PetWardrobeStroke[]>([])
const decodedUrl = shallowRef<string>()
const imageUrl = computed(() => {
  const art = props.art
  if (art) return art.imagePath ? assetUrl(art.imagePath) : art.image ? 'data:image/png;base64,' + art.image : undefined
  return props.previewUrl || (props.previewPath ? assetUrl(props.previewPath) : undefined)
})

watch(imageUrl, () => { decodedUrl.value = undefined }, { flush: 'sync' })

async function revealImage(event: Event) {
  const element = event.currentTarget as HTMLImageElement
  const source = element.getAttribute('src')
  try {
    await element.decode()
  } catch {
    if (!element.complete || !element.naturalWidth) return
  }
  if (source && source === imageUrl.value && element.isConnected) decodedUrl.value = source
}

watch(() => props.art?.drawingPath, async (path, _, onCleanup) => {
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

const strokes = computed(() => props.art?.drawingPath ? storedDrawing.value : props.art?.strokes ?? [])
const shapes = computed(() => strokes.value.map(stroke => {
  const points: string[] = []
  for (let index = 0; index + 1 < stroke.points.length; index += 2) {
    points.push(`${stroke.points[index]},${stroke.points[index + 1]}`)
  }
  return { color: stroke.color, width: stroke.width, points: points.join(' '), dot: points.length === 1 ? stroke.points : null }
}))
</script>

<template>
  <span class="pet-item-art" :class="{ 'is-flipped': art?.flipX }" aria-hidden="true">
    <img v-if="imageUrl" :key="imageUrl" :src="imageUrl" @load="revealImage"
      :class="{ 'is-decoded': decodedUrl === imageUrl }" alt="" draggable="false" />
    <svg v-if="shapes.length" viewBox="0 0 1 1" focusable="false">
      <template v-for="(shape, index) in shapes" :key="index">
        <circle v-if="shape.dot" :cx="shape.dot[0]" :cy="shape.dot[1]" :r="shape.width / 2" :fill="shape.color" />
        <polyline v-else :points="shape.points" fill="none" :stroke="shape.color" :stroke-width="shape.width"
          stroke-linecap="round" stroke-linejoin="round" />
      </template>
    </svg>
  </span>
</template>

<style scoped>
.pet-item-art { display: block; position: relative; width: 100%; height: 100%; pointer-events: none; }
.pet-item-art > :is(img, svg) { position: absolute; inset: 0; width: 100%; height: 100%; }
.pet-item-art img { object-fit: contain; visibility: hidden; }
.pet-item-art img.is-decoded { visibility: visible; }
.pet-item-art.is-flipped { transform: scaleX(-1); }
</style>
