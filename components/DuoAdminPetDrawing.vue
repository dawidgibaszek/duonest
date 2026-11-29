<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { arrowUndoOutline, backspaceOutline, brushOutline, cloudUploadOutline } from 'ionicons/icons'
import { PET_WARDROBE_LIMITS, type PetWardrobeArt, type PetWardrobeStroke } from '~/functions/src/petWardrobe'

const art = defineModel<PetWardrobeArt>({ required: true })
const importing = defineModel<boolean>('importing', { required: true })
const props = defineProps<{ disabled: boolean; furGuide: boolean }>()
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
  strokes: erasing.value ?? (activeStroke.value ? [...art.value.strokes, activeStroke.value] : art.value.strokes)
}))
const guideStyle = computed(() => {
  const { x, y, width } = art.value
  return { width: `${100 / width}%`, left: `${-100 * x / width}%`, top: `${-100 * y / width}%` }
})

async function importImage(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || importing.value || props.disabled) return
  importError.value = ''
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > limits.maxImageSourceBytes) {
    importError.value = 'Wybierz grafikę PNG, JPG lub WebP o rozmiarze do 10 MB.'
    return
  }

  importing.value = true
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (disposed) return

    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    const longestSide = Math.max(image.naturalWidth, image.naturalHeight)
    if (!context || longestSide === 0) throw new Error('Image unavailable')
    for (const maxSide of [limits.maxImageSide, 320, 256, 192, 128]) {
      const side = Math.min(longestSide, maxSide)
      canvas.width = side
      canvas.height = side
      const width = side * image.naturalWidth / longestSide
      const height = side * image.naturalHeight / longestSide
      context.drawImage(image, (side - width) / 2, (side - height) / 2, width, height)
      const png = canvas.toDataURL('image/png').split(',')[1]
      if (png && png.length <= limits.maxImageBase64Length) {
        art.value = { ...art.value, image: png }
        return
      }
    }
    throw new Error('Image too large')
  } catch {
    if (!disposed) importError.value = 'Nie udało się wczytać grafiki. Wybierz inny plik.'
  } finally {
    URL.revokeObjectURL(url)
    if (!disposed) importing.value = false
  }
}

function pointerPoint(event: PointerEvent): Point | undefined {
  const { left, top, width, height } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (!width || !height) return
  const normalize = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000
  return [normalize((event.clientX - left) / width), normalize((event.clientY - top) / height)]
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
        <small>PNG, JPG lub WebP</small>
      </span>
      <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="disabled || importing || gestureActive"
        @change="importImage">
    </label>
    <p v-if="importing" class="pet-drawing-note" role="status">Wczytywanie grafiki…</p>
    <p v-if="importError" class="pet-drawing-note pet-drawing-error" role="alert">{{ importError }}</p>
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
          <input v-model="showGuide" type="checkbox"> Pokaż wzór królika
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
      <DuoPetCharacter v-if="furGuide && showGuide" active still :outfit="{}" class="pet-drawing-guide" :style="guideStyle" />
      <DuoPetItemArt :art="visibleArt" />
    </div>
    <div class="pet-drawing-actions">
      <button class="dn-button-secondary" type="button" :disabled="disabled || (!art.strokes.length && !undoHistory.length) || gestureActive"
        @click="undoStroke"><ion-icon :icon="arrowUndoOutline" aria-hidden="true" /> Cofnij</button>
      <button class="dn-button-secondary" type="button" :disabled="disabled || !art.strokes.length || gestureActive"
        @click="commitStrokes([])">Wyczyść kreski</button>
      <button v-if="art.image" class="dn-button-secondary" type="button" :disabled="disabled || importing || gestureActive"
        @click="art = { ...art, image: undefined }">Usuń grafikę</button>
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
.pet-drawing-board .pet-drawing-guide { position: absolute; pointer-events: none; }
.pet-drawing-board .pet-drawing-guide.is-ready { opacity: .45; }
.pet-drawing-guide-toggle { display: flex; align-items: center; gap: 7px; font-size: .86rem; }
.pet-drawing-guide-toggle input { accent-color: var(--dn-ink); }
.pet-drawing-actions .dn-button-secondary { display: inline-flex; align-items: center; gap: 5px; min-height: 40px; }
.pet-drawing-note { margin: 0; font-size: .85rem; }
.pet-drawing-usage { font-variant-numeric: tabular-nums; }
.pet-drawing-error { color: #942943; }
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
