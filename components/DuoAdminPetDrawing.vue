<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { arrowUndoOutline, backspaceOutline, brushOutline, cloudUploadOutline } from 'ionicons/icons'
import { PET_WARDROBE_LIMITS, type PetWardrobeArt, type PetWardrobeStroke } from '~/functions/src/petWardrobe'
import { readPetWardrobeImageBytes } from '~/utils/petWardrobeArt'
import { loadPetWardrobeGif, petWardrobeGifFrame, type WardrobeGif } from '~/utils/petWardrobeGif'

const art = defineModel<PetWardrobeArt>({ required: true })
const importing = defineModel<boolean>('importing', { required: true })
const props = defineProps<{ disabled: boolean; furGuide: boolean; species: import('~/functions/src/petSpecies').PetSpecies }>()
const limits = PET_WARDROBE_LIMITS
const color = ref('#5b345d')
const brushWidth = ref(0.035)
const tool = ref<'draw' | 'erase'>('draw')
const activeStroke = ref<PetWardrobeStroke>()
const erasing = shallowRef<PetWardrobeStroke[]>()
const undoHistory = shallowRef<PetWardrobeStroke[][]>([])
type Point = [number, number]
let lastErasePoint: Point | undefined
const importError = ref('')
const showGuide = ref(true)
let pointerId: number | undefined
let disposed = false
const animation = shallowRef<WardrobeGif>()
const gifCanvas = ref<HTMLCanvasElement>()
const frameIndex = ref(0)
const playingGif = ref(false)
const gifSpeed = computed({
  get: () => art.value.gifSpeed ?? 1,
  set: (gifSpeed: number) => { art.value = { ...art.value, gifSpeed } }
})

onBeforeUnmount(() => {
  disposed = true
  if (importing.value) importing.value = false
})

const pointCount = computed(() => art.value.strokes.reduce((count, stroke) => count + stroke.points.length / 2, 0))
const full = computed(() => art.value.strokes.length >= PET_WARDROBE_LIMITS.maxStrokes ||
  pointCount.value >= PET_WARDROBE_LIMITS.maxPoints)
const gestureActive = computed(() => !!activeStroke.value || !!erasing.value)
const boardDisabled = computed(() => props.disabled || importing.value || (tool.value === 'draw' && full.value))
const visibleArt = computed(() => ({
  ...art.value,
  image: animation.value ? undefined : art.value.image,
  strokes: erasing.value ?? (activeStroke.value ? [...art.value.strokes, activeStroke.value] : art.value.strokes)
}))

watch(() => art.value.gif, async (gif, _, onCleanup) => {
  animation.value = undefined
  frameIndex.value = 0
  playingGif.value = false
  if (!gif || !import.meta.client) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const decoded = await loadPetWardrobeGif(`data:image/gif;base64,${gif}`)
    if (!current) return
    animation.value = decoded
    playingGif.value = decoded.frames.length > 1 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    if (current) importError.value = 'Nie udało się odczytać klatek GIF-a.'
  }
}, { immediate: true })

watch([animation, playingGif, gifSpeed], ([gif, playing, speed], _, onCleanup) => {
  if (!gif || !playing) return
  const startedAt = performance.now() - (gif.frames[frameIndex.value - 1]?.endsAt ?? 0) / speed
  let request = 0
  function advance(now: number) {
    frameIndex.value = petWardrobeGifFrame(gif!, now - startedAt, speed)
    request = requestAnimationFrame(advance)
  }
  request = requestAnimationFrame(advance)
  onCleanup(() => cancelAnimationFrame(request))
})

watch([gifCanvas, animation, frameIndex], ([canvas, gif, index]) => {
  const frame = gif?.frames[index]?.pixels
  if (!canvas || !frame) return
  if (canvas.width !== frame.width || canvas.height !== frame.height) {
    canvas.width = frame.width
    canvas.height = frame.height
  }
  canvas.getContext('2d')?.putImageData(frame, 0, 0)
}, { flush: 'post' })
const guideStyle = computed(() => {
  const { x, y, width } = art.value
  return { width: `${100 / width}%`, left: `${-100 * x / width}%`, top: `${-100 * y / width}%` }
})

function pngPreview(drawable: CanvasImageSource, sourceWidth: number, sourceHeight: number) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  const longestSide = Math.max(sourceWidth, sourceHeight)
  if (!context || !longestSide) throw new Error('Image unavailable')
  for (const maxSide of [limits.maxImageSide, 320, 256, 192, 128]) {
    const side = Math.min(longestSide, maxSide)
    canvas.width = side
    canvas.height = side
    const width = side * sourceWidth / longestSide
    const height = side * sourceHeight / longestSide
    context.drawImage(drawable, (side - width) / 2, (side - height) / 2, width, height)
    const png = canvas.toDataURL('image/png').split(',')[1]
    if (png && png.length <= limits.maxImageBase64Length) return png
  }
  throw new Error('Image too large')
}

async function importImage(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || importing.value || props.disabled) return
  importError.value = ''
  const gif = file.type === 'image/gif' || (!file.type && /\.gif$/i.test(file.name))
  if (gif ? file.size > limits.maxGifBase64Length * 3 / 4
    : !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > limits.maxImageSourceBytes) {
    importError.value = gif ? 'GIF może mieć do 384 KB.' : 'Wybierz GIF albo grafikę PNG, JPG lub WebP do 10 MB.'
    return
  }

  importing.value = true
  const url = URL.createObjectURL(file)
  try {
    if (gif) {
      const source = await readPetWardrobeImageBytes(file)
      const decoded = await loadPetWardrobeGif(`data:image/gif;base64,${source}`)
      if (disposed) return
      const frame = decoded.frames[0].pixels
      const canvas = document.createElement('canvas')
      canvas.width = frame.width
      canvas.height = frame.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('GIF canvas unavailable')
      context.putImageData(frame, 0, 0)
      art.value = { ...art.value, image: pngPreview(canvas, frame.width, frame.height), gif: source, gifSpeed: 1 }
      return
    }

    const image = new Image()
    image.src = url
    await image.decode()
    if (disposed) return

    const png = pngPreview(image, image.naturalWidth, image.naturalHeight)
    art.value = { ...art.value, image: png, gif: undefined, gifSpeed: undefined }
  } catch {
    if (!disposed) importError.value = gif
      ? 'Nie udało się wczytać GIF-a. Użyj pliku do 256 × 256 px, do 90 klatek i do 3 mln pikseli łącznie.'
      : 'Nie udało się wczytać grafiki. Wybierz inny plik.'
  } finally {
    URL.revokeObjectURL(url)
    if (!disposed) importing.value = false
  }
}

function pointerPoint(event: PointerEvent): Point | undefined {
  const { left, top, width, height } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (!width || !height) return
  const normalize = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000
  const x = (event.clientX - left) / width
  return [normalize(art.value.flipX ? 1 - x : x), normalize((event.clientY - top) / height)]
}

function addPoint([x, y]: Point) {
  const stroke = activeStroke.value
  if (!stroke || stroke.points.length / 2 >= limits.maxPointsPerStroke ||
    pointCount.value + stroke.points.length / 2 >= limits.maxPoints) return
  if (stroke.points.at(-2) !== x || stroke.points.at(-1) !== y) stroke.points.push(x, y)
}

function distanceToLineSquared([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
}

function sideOf(a: Point, b: Point, point: Point) {
  return (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])
}

function eraseAt(point: Point) {
  const strokes = erasing.value
  if (!strokes) return
  const start = lastErasePoint ?? point
  lastErasePoint = point
  const next = strokes.filter(({ points, width }) => {
    const threshold = ((brushWidth.value + width) / 2) ** 2
    let previous: Point = [points[0], points[1]]
    if (distanceToLineSquared(previous, start, point) <= threshold) return false
    for (let index = 2; index < points.length; index += 2) {
      const current: Point = [points[index], points[index + 1]]
      const crosses = sideOf(start, point, previous) * sideOf(start, point, current) < 0 &&
        sideOf(previous, current, start) * sideOf(previous, current, point) < 0
      if (crosses || distanceToLineSquared(current, start, point) <= threshold ||
        distanceToLineSquared(start, previous, current) <= threshold ||
        distanceToLineSquared(point, previous, current) <= threshold) return false
      previous = current
    }
    return true
  })
  if (next.length !== strokes.length) erasing.value = next
}

function commitStrokes(strokes: PetWardrobeStroke[]) {
  undoHistory.value = [...undoHistory.value.slice(-29), art.value.strokes]
  art.value = { ...art.value, strokes }
}

function undoStroke() {
  const previous = undoHistory.value.at(-1)
  undoHistory.value = undoHistory.value.slice(0, -1)
  art.value = { ...art.value, strokes: previous ?? art.value.strokes.slice(0, -1) }
}

function startStroke(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || boardDisabled.value || pointerId !== undefined) return
  const point = pointerPoint(event)
  if (!point) return
  pointerId = event.pointerId
  const board = event.currentTarget as HTMLElement
  board.setPointerCapture(event.pointerId)
  if (tool.value === 'erase') {
    erasing.value = art.value.strokes
    eraseAt(point)
  } else {
    activeStroke.value = { color: color.value, width: brushWidth.value, points: [] }
    addPoint(point)
  }
}

function moveStroke(event: PointerEvent) {
  if (event.pointerId !== pointerId) return
  const point = pointerPoint(event)
  if (!point) return
  if (erasing.value) eraseAt(point)
  else addPoint(point)
}

function finishStroke(event: PointerEvent) {
  if (event.pointerId !== pointerId) return
  if (event.type === 'pointerup') moveStroke(event)
  const stroke = activeStroke.value
  if (stroke?.points.length) commitStrokes([...art.value.strokes, stroke])
  if (erasing.value && erasing.value.length !== art.value.strokes.length) commitStrokes(erasing.value)
  activeStroke.value = undefined
  erasing.value = undefined
  lastErasePoint = undefined
  pointerId = undefined
}
</script>

<template>
  <div class="pet-drawing">
    <label class="pet-drawing-upload">
      <ion-icon :icon="cloudUploadOutline" aria-hidden="true" />
      <span>
        <strong>{{ art.image ? 'Zmień grafikę' : 'Wgraj grafikę' }}</strong>
        <small>GIF, PNG, JPG lub WebP</small>
      </span>
      <input type="file" accept="image/gif,image/png,image/jpeg,image/webp" :disabled="disabled || importing || gestureActive"
        @change="importImage">
    </label>
    <p v-if="importing" class="pet-drawing-note" role="status">Wczytywanie grafiki…</p>
    <p v-if="importError" class="pet-drawing-note pet-drawing-error" role="alert">{{ importError }}</p>
    <fieldset v-if="animation" class="pet-drawing-gif" :disabled="disabled || importing || gestureActive">
      <legend>Animacja GIF</legend>
      <div class="pet-drawing-actions">
        <button type="button" class="dn-button-secondary" :disabled="animation.frames.length < 2"
          @click="playingGif = !playingGif">{{ playingGif ? 'Zatrzymaj' : 'Odtwórz' }}</button>
        <label><input v-model="art.flipX" type="checkbox"> Odbij w poziomie</label>
      </div>
      <label>Klatka {{ frameIndex + 1 }} / {{ animation.frames.length }}
        <input v-model.number="frameIndex" type="range" min="0" :max="animation.frames.length - 1"
          :disabled="animation.frames.length < 2" @input="playingGif = false">
      </label>
      <label>Tempo
        <select v-model.number="gifSpeed">
          <option v-for="speed in [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]" :key="speed" :value="speed">
            {{ speed.toLocaleString('pl-PL') }}×
          </option>
        </select>
      </label>
    </fieldset>
    <div class="pet-drawing-toolbar">
      <div class="pet-drawing-tool-row">
        <div class="pet-drawing-tools" role="group" aria-label="Narzędzie rysowania">
          <button type="button" :disabled="disabled || gestureActive" :aria-pressed="tool === 'draw'" @click="tool = 'draw'">
            <ion-icon :icon="brushOutline" aria-hidden="true" /> Pędzel
          </button>
          <button type="button" :disabled="disabled || gestureActive" :aria-pressed="tool === 'erase'" @click="tool = 'erase'">
            <ion-icon :icon="backspaceOutline" aria-hidden="true" /> Gumka
          </button>
        </div>
        <label v-if="furGuide" class="pet-drawing-guide-toggle">
          <input v-model="showGuide" type="checkbox"> Pokaż sylwetkę zwierzaka
        </label>
      </div>
      <div class="pet-drawing-brush">
        <label v-if="tool === 'draw'">Kolor <input v-model="color" type="color" :disabled="disabled"></label>
        <label>
          {{ tool === 'draw' ? 'Grubość pędzla' : 'Grubość gumki' }}
          <input v-model.number="brushWidth" type="range" :min="PET_WARDROBE_LIMITS.minBrushWidth"
            :max="PET_WARDROBE_LIMITS.maxBrushWidth" step="0.001" :disabled="disabled">
        </label>
      </div>
    </div>
    <div class="pet-drawing-board" role="img" aria-label="Przezroczysta plansza do rysowania"
      :aria-disabled="boardDisabled"
      @pointerdown="startStroke" @pointermove="moveStroke" @pointerup="finishStroke"
      @pointercancel="finishStroke" @lostpointercapture="finishStroke">
      <DuoPetCharacter v-if="furGuide && showGuide" active still :species="species" :outfit="{}" class="pet-drawing-guide" :style="guideStyle" />
      <canvas v-if="animation" ref="gifCanvas" class="pet-drawing-gif-frame" :class="{ 'is-flipped': art.flipX }" />
      <DuoPetItemArt :art="visibleArt" />
    </div>
    <div class="pet-drawing-actions">
      <button class="dn-button-secondary" type="button" :disabled="disabled || (!art.strokes.length && !undoHistory.length) || gestureActive"
        @click="undoStroke"><ion-icon :icon="arrowUndoOutline" aria-hidden="true" /> Cofnij</button>
      <button class="dn-button-secondary" type="button" :disabled="disabled || !art.strokes.length || gestureActive"
        @click="commitStrokes([])">Wyczyść kreski</button>
      <button v-if="art.image" class="dn-button-secondary" type="button" :disabled="disabled || importing || gestureActive"
        @click="art = { ...art, image: undefined, gif: undefined, gifSpeed: undefined }">Usuń grafikę</button>
    </div>
    <p class="pet-drawing-note pet-drawing-usage">{{ art.strokes.length }} / {{ limits.maxStrokes }} kresek · {{ pointCount }} / {{ limits.maxPoints }} punktów</p>
    <p v-if="tool === 'erase'" class="pet-drawing-note">Dotknij kreski, aby ją usunąć.</p>
    <p v-if="full" class="pet-drawing-note" role="status">Osiągnięto limit rysunku. Usuń kreskę, aby rysować dalej.</p>
  </div>
</template>

<style scoped>
.pet-drawing { display: grid; gap: 12px; align-content: start; min-width: 0; }
.pet-drawing-toolbar {
  display: grid; gap: 9px; min-width: 0; padding: 9px; border: 1px solid var(--dn-line);
  border-radius: 12px; background: var(--dn-canvas);
}
.pet-drawing-brush, .pet-drawing-actions, .pet-drawing-tool-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pet-drawing-tool-row { justify-content: space-between; }
.pet-drawing-tools {
  display: flex; flex-wrap: wrap; gap: 3px; padding: 3px; border: 1px solid var(--dn-line);
  border-radius: 10px; background: white;
}
.pet-drawing-tools button {
  display: inline-flex; align-items: center; gap: 5px; min-height: 36px; padding: 6px 9px; border: 0;
  border-radius: 7px; background: transparent; color: var(--dn-ink); font: inherit; font-size: .84rem; font-weight: 700;
}
.pet-drawing-tools [aria-pressed="true"] { background: var(--dn-ink); color: white; }
.pet-drawing-tools button:disabled { opacity: .5; }
.pet-drawing-brush label { display: grid; gap: 5px; font-size: .84rem; font-weight: 700; }
.pet-drawing-brush label:last-child { flex: 1; min-width: min(115px, 100%); }
.pet-drawing-brush input[type="color"] { width: 44px; height: 36px; padding: 3px; border: 1px solid var(--dn-line); border-radius: 8px; background: white; cursor: pointer; }
.pet-drawing-brush input[type="range"] { width: 100%; min-height: 36px; margin: 0; accent-color: var(--dn-ink); }
.pet-drawing-board {
  width: 100%; aspect-ratio: 1; position: relative; overflow: hidden; border: 1px solid var(--dn-line); border-radius: 12px;
  touch-action: none; user-select: none; cursor: crosshair;
  background: repeating-conic-gradient(var(--dn-line) 0% 25%, white 0% 50%) 0 0 / 20px 20px;
}
.pet-drawing-board[aria-disabled="true"] { cursor: default; }
.pet-drawing-board :deep(svg), .pet-drawing-board :deep(canvas) { display: block; width: 100%; height: 100%; pointer-events: none; }
.pet-drawing-board > svg { position: relative; }
.pet-drawing-gif-frame { position: absolute; inset: 0; object-fit: contain; }
.pet-drawing-gif-frame.is-flipped { transform: scaleX(-1); }
.pet-drawing-gif {
  display: grid; gap: 8px; margin: 0; padding: 8px; border: 1px solid var(--dn-line);
  border-radius: 12px; font-size: .86rem;
}
.pet-drawing-gif > label { display: grid; gap: 4px; }
.pet-drawing-gif input[type="range"] { width: 100%; margin: 0; accent-color: var(--dn-ink); }
.pet-drawing-gif select { min-height: 36px; border: 1px solid var(--dn-line); border-radius: 8px; background: var(--dn-field); }
.pet-drawing-board .pet-drawing-guide { position: absolute; pointer-events: none; }
.pet-drawing-board .pet-drawing-guide.is-ready { opacity: .45; }
.pet-drawing-guide-toggle { display: flex; align-items: center; gap: 7px; font-size: .86rem; }
.pet-drawing-guide-toggle input { accent-color: var(--dn-ink); }
.pet-drawing-actions .dn-button-secondary { display: inline-flex; align-items: center; gap: 5px; min-height: 40px; }
.pet-drawing-note { margin: 0; font-size: .85rem; }
.pet-drawing-usage { font-variant-numeric: tabular-nums; }
.pet-drawing-error { color: var(--dn-danger); }
.pet-drawing-upload {
  display: flex; position: relative; align-items: center; gap: 10px; min-height: 58px; padding: 8px 12px;
  border: 1px dashed var(--dn-line); border-radius: 12px; background: var(--dn-field); color: var(--dn-ink);
}
.pet-drawing-upload ion-icon { font-size: 23px; flex: 0 0 auto; }
.pet-drawing-upload strong, .pet-drawing-upload small { display: block; }
.pet-drawing-upload strong { font-size: .91rem; }
.pet-drawing-upload small { margin-top: 2px; font-size: .77rem; }
.pet-drawing-upload input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.pet-drawing-upload:focus-within, .pet-drawing-tools button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
</style>
