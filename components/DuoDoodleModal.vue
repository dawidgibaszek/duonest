<template>
  <ion-modal
    :is-open="isOpen"
    :can-dismiss="canDismissDoodle"
    :aria-labelledby="titleId"
    class="duo-doodle-modal"
    @willPresent="handleModalWillPresent"
    @didPresent="handleModalPresented"
    @didDismiss="emit('close')"
  >
    <div class="doodle-studio">
      <header class="doodle-header">
        <button type="button" class="doodle-icon-btn" aria-label="Zamknij rysunek" @click="handleClose">
          <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
        </button>

        <div class="doodle-heading">
          <h2 :id="titleId">Rysunek dla drugiej osoby</h2>
        </div>

        <button
          type="button"
          class="dn-button-primary doodle-save-btn"
          :disabled="!editorReady || isSavingDoodle || (!hasLocalChanges && !savedInSession && strokes.length === 0)"
          @click="handleSave"
        >
          Gotowe
        </button>
      </header>

      <div
        ref="containerRef"
        class="doodle-canvas-container"
        data-no-swipe
        @pointerdown="handlePointerDown"
        @pointermove="handlePointerMove"
        @pointerup="handlePointerUp"
        @pointercancel="handlePointerUp"
        @lostpointercapture.self="handlePointerUp"
      >
        <div class="doodle-board" :style="{ width: boardWidth + 'px' }">
          <canvas
            ref="canvasRef"
            class="doodle-touch-canvas"
            :width="canvasWidth"
            :height="canvasHeight"
            aria-label="Płótno Twojego rysunku"
            @contextrestored="redrawFullCanvas"
          ></canvas>

          <div v-if="!editorReady || strokes.length === 0" class="doodle-canvas-hint">
            <ion-icon :icon="ioniconsBrushOutline" aria-hidden="true" />
            <p role="status">{{ editorReady ? 'Rysuj jednym palcem. Dwoma powiększaj i przesuwaj płótno.' : editorLoadFailed ? 'Nie udało się wczytać rysunku' : 'Wczytywanie rysunku…' }}</p>
          </div>
        </div>
      </div>

      <footer class="doodle-toolbar" aria-label="Narzędzia rysowania">
        <div class="doodle-toolbar-actions">
          <div class="doodle-segment doodle-tool-modes" role="group" aria-label="Narzędzie">
            <button type="button" :aria-pressed="currentTool === 'brush'" @click="setTool('brush')">
              <ion-icon :icon="ioniconsBrushOutline" aria-hidden="true" />
              <span>Pędzel</span>
            </button>
            <button type="button" :aria-pressed="currentTool === 'eraser'" @click="setTool('eraser')">
              <DuoIcon name="eraser" :size="16" aria-hidden="true" />
              <span>Gumka</span>
            </button>
          </div>

          <div class="doodle-canvas-actions">
            <button
              type="button"
              class="doodle-icon-btn"
              :disabled="isClosing || strokes.length === 0"
              aria-label="Cofnij ostatnią kreskę"
              @click="handleUndo"
            >
              <ion-icon :icon="ioniconsArrowUndoOutline" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="doodle-icon-btn"
              :disabled="isClosing || strokes.length === 0"
              aria-label="Wyczyść rysunek"
              @click="handleClear"
            >
              <ion-icon :icon="ioniconsTrashOutline" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="doodle-size-control">
          <span :id="sizeLabelId" class="doodle-control-label">Rozmiar</span>
          <div class="doodle-segment doodle-sizes" role="group" :aria-labelledby="sizeLabelId">
            <button
              v-for="option in currentSizeOptions"
              :key="option.size"
              type="button"
              :aria-label="option.label"
              :aria-pressed="currentSize === option.size"
              @click="setSize(option.size)"
            >
              <span
                class="doodle-size-dot"
                :class="{ eraser: currentTool === 'eraser' }"
                :style="{ '--dot-size': option.dotSize + 'px' }"
                aria-hidden="true"
              ></span>
            </button>
          </div>
        </div>

        <div class="doodle-color-control" :class="{ inactive: currentTool === 'eraser' }">
          <label class="doodle-control-label" :for="colorId">Kolor</label>
          <input
            :id="colorId"
            v-model.number="colorPosition"
            class="doodle-color-range"
            type="range"
            min="0"
            :max="lastColorPosition"
            :disabled="currentTool === 'eraser'"
            :style="{ '--doodle-color': currentColor, '--doodle-spectrum': colorSpectrum }"
            @change="bumpDrawingIdleTimer"
          />
        </div>
      </footer>
    </div>
  </ion-modal>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, nextTick, useId } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import type { DuoDoodleStroke } from '~/types/duo'
import { newDocumentId } from '~/composables/duo/utils'
import { trackDuoEvent } from '~/composables/useDuoAnalytics'
import DuoIcon from '~/components/DuoIcon.vue'
import { hslToHex } from '~/utils/duoColors'
import { DOODLE_HEIGHT, DOODLE_WIDTH, doodleDayKey, drawDoodleStroke } from '~/utils/duoDoodle'

const props = defineProps<{
  isOpen: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const {
  partnership,
  currentUser,
  ownDoodle,
  ownDoodleLoaded,
  triggerToast,
  saveDoodle,
  readOwnDoodleForDay
} = useDuoState()
const today = useDoodleToday()
let editorDay = today.value
let editorPartnershipId: string | undefined
let editorAuthorId: string | undefined
const titleId = useId()
const sizeLabelId = useId()
const colorId = useId()

// Elements
const containerRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const boardWidth = ref(0)
const pixelRatio = ref(1)
const canvasWidth = computed(() => Math.max(2, 2 * Math.round(boardWidth.value * pixelRatio.value / 2)))
const canvasHeight = computed(() => canvasWidth.value / 2)
// The viewport uses fractions of the unzoomed board. Saved strokes always use board coordinates.
let scale = 1
let offsetX = 0
let offsetY = 0
type Contact = { x: number; y: number }
const contacts = new Map<number, Contact>()
let drawingPointer: number | null = null
let touchStroke = false
let strokeStartTime = 0
let strokeEstablished = false
let pinch: { distance: number; scale: number; anchor: Contact } | null = null
let renderFrame = 0

// Drawing State
const currentTool = ref<'brush' | 'eraser'>('brush')
const currentBrushSize = ref(5)
const currentEraserSize = ref(16)

const brushSizes = [
  { size: 2.5, dotSize: 4, label: 'Cienki pędzel' },
  { size: 5, dotSize: 7, label: 'Normalny pędzel' },
  { size: 10, dotSize: 12, label: 'Gruby pędzel' },
  { size: 22, dotSize: 17, label: 'Marker' }
]

const eraserSizes = [
  { size: 8, dotSize: 6, label: 'Mała gumka' },
  { size: 16, dotSize: 10, label: 'Średnia gumka' },
  { size: 26, dotSize: 14, label: 'Duża gumka' },
  { size: 44, dotSize: 18, label: 'Szeroka gumka' }
]

const currentSizeOptions = computed(() => currentTool.value === 'eraser' ? eraserSizes : brushSizes)
const currentSize = computed(() => currentTool.value === 'eraser' ? currentEraserSize.value : currentBrushSize.value)

const grayEnd = 32
const hueStart = 56
const firstHue = 348
const lastColorPosition = hueStart + 360
const colorPosition = ref(hueStart)

const getBrushColor = (position: number) => {
  if (position <= grayEnd) {
    return hslToHex(0, 0, 90 * position / grayEnd)
  }
  if (position < hueStart) {
    const progress = (position - grayEnd) / (hueStart - grayEnd)
    return hslToHex(firstHue, 77 * progress, 90 - 40 * progress)
  }
  return hslToHex((firstHue + position - hueStart) % 360, 77, 50)
}

const currentColor = computed(() => getBrushColor(colorPosition.value))
const spectrumPositions = [
  0, grayEnd, (grayEnd + hueStart) / 2, hueStart,
  ...[0, 60, 120, 180, 240, 300].map(hue => hueStart + 360 - firstHue + hue),
  lastColorPosition
]
const spectrumStops = spectrumPositions.map(position => {
  return `${getBrushColor(position)} ${100 * position / lastColorPosition}%`
})
const colorSpectrum = `linear-gradient(to right, ${spectrumStops.join(', ')})`

// Strokes list (each point is normalized 0..1)
const strokes = ref<DuoDoodleStroke[]>([])
let currentActiveStroke: DuoDoodleStroke | null = null
let isDrawingActive = false

let resizeObserver: ResizeObserver | null = null
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let lastSavedStrokesJson = '[]'
let loadGeneration = 0
const IDLE_AUTO_SAVE_MS = 4000
const editorReady = ref(false)
const editorLoadFailed = ref(false)
const hasLocalChanges = ref(false)
const isSavingDoodle = ref(false)
const savedInSession = ref(false)
let sharedInSession = false
let activeSavePromise: Promise<boolean> | null = null
const isClosing = ref(false)
const editorAccountMatches = () => !!editorPartnershipId &&
  partnership.value?.id === editorPartnershipId && currentUser.value.id === editorAuthorId

const cancelAutoSave = () => {
  clearTimeout(autoSaveTimer ?? undefined)
  autoSaveTimer = null
}

const scheduleAutoSave = (delayMs = IDLE_AUTO_SAVE_MS) => {
  cancelAutoSave()
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    void performAutoSave()
  }, delayMs)
}

const saveCurrentStrokes = async (): Promise<boolean> => {
  const snapshot = JSON.stringify(strokes.value)
  if (snapshot === lastSavedStrokesJson) {
    hasLocalChanges.value = false
    return true
  }

  const savedStrokes = JSON.parse(snapshot) as DuoDoodleStroke[]
  const share = !sharedInSession && savedStrokes.length > 0
  if (!editorAccountMatches() || !await saveDoodle(savedStrokes, editorDay, share)) return false
  sharedInSession ||= share
  lastSavedStrokesJson = snapshot
  hasLocalChanges.value = JSON.stringify(strokes.value) !== snapshot
  savedInSession.value = true
  return true
}

const performAutoSave = async () => {
  if (!props.isOpen || isClosing.value || activeSavePromise || !hasLocalChanges.value) return
  if (isDrawingActive) {
    scheduleAutoSave()
    return
  }

  isSavingDoodle.value = true
  const snapshot = JSON.stringify(strokes.value)
  const saving = saveCurrentStrokes()
  activeSavePromise = saving
  try {
    await saving
  } catch {
    // A manual save or the next edit can retry.
  } finally {
    isSavingDoodle.value = false
    activeSavePromise = null
    if (props.isOpen && !isClosing.value && snapshot !== JSON.stringify(strokes.value) && hasLocalChanges.value) {
      scheduleAutoSave()
    }
  }
}

const loadOwnStrokes = async () => {
  const pid = partnership.value?.id
  if (!props.isOpen || !pid || !editorAccountMatches() || !ownDoodleLoaded.value || hasLocalChanges.value || isDrawingActive || isSavingDoodle.value) return

  const generation = ++loadGeneration
  const day = editorDay
  const dayKey = doodleDayKey(day)
  const latest = ownDoodle.value
  try {
    // A device in another timezone may already have saved for the next local date.
    const drawing = latest?.day_key === dayKey ? latest
      : latest && latest.day_key > dayKey ? await readOwnDoodleForDay(pid, day) : null
    if (generation !== loadGeneration || !editorAccountMatches() || hasLocalChanges.value || isDrawingActive) return
    lastSavedStrokesJson = JSON.stringify(drawing?.strokes ?? [])
    strokes.value = JSON.parse(lastSavedStrokesJson)
    editorLoadFailed.value = false
    editorReady.value = true
    void nextTick(redrawFullCanvas)
  } catch {
    if (generation === loadGeneration) editorLoadFailed.value = true
  }
}

const handleModalWillPresent = () => { void nextTick(redrawFullCanvas) }

const handleModalPresented = () => { redrawFullCanvas() }

watch(() => props.isOpen, (open) => {
  resetContacts()
  scale = 1
  offsetX = offsetY = 0
  if (open) {
    editorDay = today.value
    editorPartnershipId = partnership.value?.id
    editorAuthorId = currentUser.value.id
    lastSavedStrokesJson = '[]'
    strokes.value = []
    editorReady.value = false
    editorLoadFailed.value = false
    hasLocalChanges.value = false
    savedInSession.value = false
    sharedInSession = false
    void loadOwnStrokes()
  } else {
    loadGeneration++
    cancelAutoSave()
  }
})

watch([ownDoodle, ownDoodleLoaded], () => { void loadOwnStrokes() })
watch([() => partnership.value?.id, () => currentUser.value.id], () => {
  if (props.isOpen && !editorAccountMatches()) emit('close')
})

// Setup ResizeObserver when containerRef is available
const setupResizeObserver = (el: HTMLElement) => {
  resizeObserver = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    boardWidth.value = Math.min(width, height * DOODLE_WIDTH / DOODLE_HEIGHT)
    pixelRatio.value = Math.min(window.devicePixelRatio || 1, 3)
    void nextTick(redrawFullCanvas)
  })
  resizeObserver.observe(el)
}

watch(containerRef, (el) => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (el) {
    setupResizeObserver(el)
    redrawFullCanvas()
  }
}, { flush: 'post' })

const bumpDrawingIdleTimer = () => {
  if (hasLocalChanges.value && !isDrawingActive) scheduleAutoSave()
}

const setTool = (tool: 'brush' | 'eraser') => {
  currentTool.value = tool
  bumpDrawingIdleTimer()
}

const setSize = (size: number) => {
  const selectedSize = currentTool.value === 'eraser' ? currentEraserSize : currentBrushSize
  selectedSize.value = size
  bumpDrawingIdleTimer()
}

function redrawFullCanvas() {
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  ctx.resetTransform()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(scale * canvas.width / DOODLE_WIDTH, 0, 0, scale * canvas.height / DOODLE_HEIGHT,
    offsetX * canvas.width, offsetY * canvas.height)
  for (const stroke of strokes.value) drawDoodleStroke(ctx, stroke)
}

function scheduleRedraw() {
  if (renderFrame) return
  renderFrame = requestAnimationFrame(() => { renderFrame = 0; redrawFullCanvas() })
}

function resetContacts() {
  contacts.clear()
  pinch = null
  drawingPointer = null
  currentActiveStroke = null
  isDrawingActive = false
}

function pinchGeometry() {
  const [a, b] = contacts.values()
  if (!a || !b) return null
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
}

function startPinch(rect: DOMRect) {
  const pair = pinchGeometry()
  pinch = pair && {
    distance: pair.distance, scale,
    anchor: { x: ((pair.x - rect.left) / rect.width - offsetX) / scale,
      y: ((pair.y - rect.top) / rect.height - offsetY) / scale }
  }
}

function boardPoint(e: PointerEvent, rect: DOMRect) {
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  return [clamp(((e.clientX - rect.left) / rect.width - offsetX) / scale),
    clamp(((e.clientY - rect.top) / rect.height - offsetY) / scale)] as const
}

function handlePointerDown(e: PointerEvent) {
  if (!editorReady.value || !editorAccountMatches() || isClosing.value || editorDay !== today.value || e.button !== 0) return
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect?.width || !rect.height) return
  if (contacts.size && (e.pointerType !== 'touch' || drawingPointer !== null && !touchStroke)) return
  contacts.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const surface = e.currentTarget as HTMLElement
  surface.setPointerCapture(e.pointerId)
  if (contacts.size > 1) {
    if (contacts.size === 2) {
      // Discard the first touch of a pinch, but keep a line already drawn before the gesture.
      if (currentActiveStroke && !strokeEstablished && strokes.value.at(-1)?.id === currentActiveStroke.id) {
        strokes.value.pop()
      }
      currentActiveStroke = null
      drawingPointer = null
      isDrawingActive = false
      hasLocalChanges.value = JSON.stringify(strokes.value) !== lastSavedStrokesJson
      bumpDrawingIdleTimer()
      startPinch(rect)
      scheduleRedraw()
    }
    return
  }
  if (e.target !== canvasRef.value) return
  drawingPointer = e.pointerId
  touchStroke = e.pointerType === 'touch'
  strokeStartTime = e.timeStamp
  strokeEstablished = false
  hasLocalChanges.value = true
  isDrawingActive = true
  cancelAutoSave()
  currentActiveStroke = {
    id: newDocumentId('stroke-'), color: currentColor.value, width: currentSize.value,
    points: [...boardPoint(e, rect)], isEraser: currentTool.value === 'eraser'
  }
  strokes.value.push(currentActiveStroke)
  scheduleRedraw()
}

function handlePointerMove(e: PointerEvent) {
  if (!contacts.has(e.pointerId)) return
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect?.width || !rect.height) return
  contacts.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pinch) {
    const pair = pinchGeometry()
    if (!pair) return
    scale = Math.max(1, Math.min(5, pinch.scale * pair.distance / pinch.distance))
    const clampOffset = (n: number) => Math.max(1 - scale, Math.min(0, n))
    offsetX = clampOffset((pair.x - rect.left) / rect.width - pinch.anchor.x * scale)
    offsetY = clampOffset((pair.y - rect.top) / rect.height - pinch.anchor.y * scale)
    scheduleRedraw()
    return
  }
  if (drawingPointer !== e.pointerId || !currentActiveStroke) return
  const [x, y] = boardPoint(e, rect)
  const pts = currentActiveStroke.points
  if (Math.hypot(x - pts[pts.length - 2]!, y - pts[pts.length - 1]!) < 0.002 / scale) return
  if (!strokeEstablished && e.timeStamp - strokeStartTime >= 120) {
    strokeEstablished = Math.hypot((x - pts[0]!) * rect.width, (y - pts[1]!) * rect.height) * scale >= 8
  }
  pts.push(x, y)
  scheduleRedraw()
}

function handlePointerUp(e: PointerEvent) {
  if (!contacts.delete(e.pointerId)) return
  if (drawingPointer === e.pointerId) {
    drawingPointer = null
    isDrawingActive = false
    currentActiveStroke = null
    scheduleAutoSave()
  }
  const rect = canvasRef.value?.getBoundingClientRect()
  if (rect && contacts.size >= 2) startPinch(rect)
  else pinch = null
}

const handleUndo = () => {
  if (isDrawingActive || strokes.value.length === 0) return
  strokes.value.pop()
  hasLocalChanges.value = JSON.stringify(strokes.value) !== lastSavedStrokesJson
  redrawFullCanvas()
  scheduleAutoSave(2000)
}

const handleClear = () => {
  resetContacts()
  strokes.value = []
  hasLocalChanges.value = lastSavedStrokesJson !== '[]'
  redrawFullCanvas()
  scheduleAutoSave(1500)
}


const flushBeforeClosing = async () => {
  if (isClosing.value) return false
  isClosing.value = true
  try {
    cancelAutoSave()
    resetContacts()
    await activeSavePromise?.catch(() => false)
    if (!hasLocalChanges.value || !editorAccountMatches()) return true

    isSavingDoodle.value = true
    if (await saveCurrentStrokes()) return true
  } catch {
    // Leave the editor open with the draft when the save fails.
  } finally {
    isSavingDoodle.value = false
    isClosing.value = false
  }
  triggerToast('Nie zapisano rysunku', { type: 'warning' })
  return false
}

const canDismissDoodle = async () => !props.isOpen || await flushBeforeClosing()

const handleClose = async () => {
  if (await flushBeforeClosing()) emit('close')
}

watch(today, () => {
  if (props.isOpen) void handleClose()
})

const handleSave = async () => {
  if (!await flushBeforeClosing()) return
  if (savedInSession.value && editorAccountMatches()) {
    if (strokes.value.length) {
      trackDuoEvent('duo_doodle_saved')
      triggerToast('Zapisano rysunek', { type: 'love' })
    } else {
      triggerToast('Wyczyszczono rysunek')
    }
  }
  emit('close')
}

const handleDocumentVisibilityChange = () => {
  if (!props.isOpen || isClosing.value || document.visibilityState !== 'hidden') return
  cancelAutoSave()
  resetContacts()
  void performAutoSave()
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleDocumentVisibilityChange)
  }
})

onUnmounted(() => {
  cancelAnimationFrame(renderFrame)
  resetContacts()
  cancelAutoSave()
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
  }
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
})
</script>

<style scoped>
.duo-doodle-modal {
  --background: var(--dn-canvas);
  --border-radius: 0;
  --height: 100%;
  --width: 100%;
}

.doodle-studio {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 12px;
  box-sizing: border-box;
  height: 100%;
  padding: max(8px, env(safe-area-inset-top))
    max(12px, env(safe-area-inset-right))
    max(8px, env(safe-area-inset-bottom))
    max(12px, env(safe-area-inset-left));
  background: var(--dn-canvas);
  color: var(--dn-ink);
  user-select: none;
  -webkit-user-select: none;
}

.doodle-header {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 1px solid var(--dn-line);
  border-radius: 22px;
  background: var(--dn-bg);
}

.duo-doodle-modal.section-page--drawing .doodle-header {
  background: var(--dn-accent);
}

.doodle-heading h2 {
  margin: 0;
  font-family: var(--dn-serif);
  font-size: clamp(1.125rem, 5vw, 1.625rem);
  font-weight: 600;
  line-height: 1.1;
}

.doodle-icon-btn,
.doodle-segment button {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border-radius: 999px;
  color: var(--dn-ink);
  cursor: pointer;
  touch-action: manipulation;
}

.doodle-icon-btn {
  border: 1px solid var(--dn-line);
  background: var(--dn-bg);
  font-size: 20px;
}

.doodle-icon-btn:disabled {
  opacity: 0.42;
  cursor: default;
}

.doodle-save-btn {
  min-height: 44px;
  padding: 0 14px;
  font-size: 0.875rem;
  border-radius: 999px;
}

.doodle-canvas-container {
  touch-action: none;
  user-select: none;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  min-height: 0;
  margin: 8px;
}

.doodle-board {
  position: relative;
}

.doodle-board::before {
  content: '';
  position: absolute;
  inset: -8px;
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  background: var(--dn-bg);
  pointer-events: none;
}

.doodle-touch-canvas {
  position: relative;
  display: block;
  width: 100%;
  height: auto;
  touch-action: none;
  cursor: crosshair;
}

.doodle-canvas-hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  padding: 12px;
  color: var(--dn-muted);
  text-align: center;
  pointer-events: none;
}

.doodle-canvas-hint ion-icon {
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 24px;
}

.doodle-canvas-hint p {
  margin: 0;
  font-size: 0.8125rem;
}

.doodle-toolbar {
  display: grid;
  gap: 6px 12px;
  box-sizing: border-box;
  width: min(100%, 640px);
  justify-self: center;
  padding: 8px;
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  background: var(--dn-bg);
}

.doodle-toolbar-actions,
.doodle-size-control,
.doodle-color-control {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.doodle-canvas-actions {
  display: flex;
  gap: 4px;
}

.doodle-segment {
  display: grid;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-canvas);
}

.doodle-tool-modes {
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.doodle-segment button {
  --dn-button-surface: var(--dn-button-state, transparent);
  gap: 4px;
  background: transparent;
  font-size: 0.8125rem;
  font-weight: 600;
}

.doodle-segment button ion-icon {
  font-size: 16px;
}

.doodle-segment button[aria-pressed="true"] {
  --dn-button-surface: var(--dn-accent-deep);
  --dn-button-ink: var(--dn-accent-ink);
}

.doodle-size-control {
  justify-content: space-between;
}

.doodle-sizes {
  grid-template-columns: repeat(4, 44px);
}

.doodle-size-dot {
  width: var(--dot-size);
  height: var(--dot-size);
  border: 1.5px solid currentColor;
  border-radius: 50%;
  background: currentColor;
}

.doodle-size-dot.eraser {
  background: transparent;
}

.doodle-control-label {
  flex: 0 0 4rem;
  padding-inline-start: 4px;
  color: var(--dn-muted);
  font-size: 0.8125rem;
  font-weight: 600;
}

.doodle-color-control.inactive {
  opacity: 0.45;
}

.doodle-color-range {
  flex: 1;
  min-width: 0;
  height: 44px;
  margin: 0;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  cursor: pointer;
  touch-action: none;
}

.doodle-color-range:disabled {
  cursor: default;
}

.doodle-color-range::-webkit-slider-runnable-track {
  height: 12px;
  border-radius: 999px;
  background: var(--doodle-spectrum);
  box-shadow: inset 0 0 0 1px var(--dn-line);
}

.doodle-color-range::-moz-range-track {
  height: 12px;
  border-radius: 999px;
  background: var(--doodle-spectrum);
  box-shadow: inset 0 0 0 1px var(--dn-line);
}

.doodle-color-range::-webkit-slider-thumb {
  width: 28px;
  height: 28px;
  margin-top: -8px;
  border: 3px solid var(--dn-bg);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--dn-muted);
  background: var(--doodle-color);
  appearance: none;
  -webkit-appearance: none;
}

.doodle-color-range::-moz-range-thumb {
  box-sizing: border-box;
  width: 28px;
  height: 28px;
  border: 3px solid var(--dn-bg);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--dn-muted);
  background: var(--doodle-color);
}

.doodle-studio :is(button, input):focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: 2px;
}

@media (min-width: 560px) {
  .doodle-toolbar {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .doodle-toolbar-actions {
    grid-column: 1 / -1;
    justify-content: space-between;
  }

  .doodle-tool-modes {
    flex: 0 1 260px;
  }

  .doodle-color-control .doodle-control-label {
    flex-basis: auto;
  }
}

@media (min-width: 650px) and (max-height: 480px) and (orientation: landscape) {
  .doodle-studio {
    grid-template-columns: minmax(0, 1fr) 280px;
    grid-template-rows: auto minmax(0, 1fr);
  }

  .doodle-header {
    grid-column: 1 / -1;
  }

  .doodle-toolbar {
    grid-template-columns: minmax(0, 1fr);
    align-self: end;
  }
}
</style>
