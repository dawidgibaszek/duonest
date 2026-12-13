<template>
  <ion-modal
    :is-open="isOpen"
    :can-dismiss="canDismissDoodle"
    :focus-trap="!confirmState.isOpen"
    :aria-labelledby="titleId"
    class="duo-doodle-modal section-page--drawing"
    @didDismiss="emit('close')"
  >
    <div class="doodle-studio dn-local-button-colors" data-no-swipe>
      <header class="doodle-header">
        <button type="button" aria-label="Zamknij rysunek" @click="handleClose">
          <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
        </button>
        <div>
          <h2 :id="titleId">Twój rysunek</h2>
          <span role="status">{{ saveStatus }}</span>
        </div>
        <button type="button" class="doodle-save-btn"
          :disabled="!editorReady || isClosing || (!hasLocalChanges && !savedInSession && !strokes.length && !activeStroke)"
          @click="handleSave">
          Gotowe
        </button>
      </header>

      <div class="doodle-workspace">
        <div class="doodle-controls">
          <div role="group" aria-label="Historia rysunku">
            <button type="button" :disabled="!canUndo" aria-label="Cofnij" title="Cofnij" @click="undo">
              <ion-icon :icon="ioniconsArrowUndoOutline" aria-hidden="true" />
            </button>
            <button type="button" :disabled="!canRedo" aria-label="Ponów" title="Ponów" @click="redo">
              <ion-icon :icon="ioniconsArrowRedoOutline" aria-hidden="true" />
            </button>
            <button type="button" :disabled="busy || !strokes.length" aria-label="Wyczyść rysunek" title="Wyczyść rysunek" @click="handleClear">
              <ion-icon :icon="ioniconsTrashOutline" aria-hidden="true" />
            </button>
          </div>
          <div role="group" aria-label="Powiększenie">
            <button type="button" aria-label="Pomniejsz" :disabled="zoom <= 1 || busy" @click="zoomTo(zoom - 0.5)">
              <ion-icon :icon="ioniconsRemoveOutline" aria-hidden="true" />
            </button>
            <button type="button" class="doodle-zoom" aria-label="Pokaż cały rysunek" title="Pokaż cały rysunek"
              :disabled="busy" @click="zoomTo(1)">{{ Math.round(zoom * 100) }}%</button>
            <button type="button" aria-label="Powiększ" :disabled="zoom >= MAX_ZOOM || busy" @click="zoomTo(zoom + 0.5)">
              <ion-icon :icon="ioniconsAddOutline" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div
          ref="containerRef"
          class="doodle-canvas-container"
          @pointerdown="handlePointerDown"
          @pointermove="handlePointerMove"
          @pointerup="handlePointerUp"
          @pointercancel="handlePointerUp"
          @lostpointercapture.self="handlePointerUp"
          @contextmenu.prevent
        >
          <div class="doodle-board" :style="{ width: viewportWidth + 'px', height: viewportHeight + 'px' }">
            <canvas ref="canvasRef" class="doodle-touch-canvas" :class="{ panning: moving }"
              :width="canvasWidth" :height="canvasHeight" aria-label="Płótno Twojego rysunku"
              @contextrestored="scheduleRedraw"></canvas>
            <div v-if="!editorReady || (!strokes.length && !activeStroke && zoom === 1)" class="doodle-canvas-hint">
              <svg v-if="editorReady" viewBox="0 0 124 48" fill="none" stroke="currentColor"
                stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 32C24 10 39 42 57 34C73 27 89 9 76 5C68 2 62 12 61 16C58 3 43 2 43 14C43 26 58 37 63 41C83 19 96 39 121 18"/>
              </svg>
              <p role="status">{{ editorReady ? 'Narysuj coś miłego' : editorLoadFailed ? 'Nie udało się wczytać rysunku' : 'Wczytywanie rysunku…' }}</p>
            </div>
          </div>
        </div>
        <p class="doodle-help">
          <template v-if="zoom > 1">Wybierz {{ Math.round(zoom * 100) }}%, aby zobaczyć całą kartkę.</template>
          <template v-else>
            <span class="touch-tip">Dwoma palcami powiększaj i przesuwaj kartkę.</span>
            <span class="mouse-tip">Powiększ kartkę przyciskiem +, żeby dorysować szczegóły.</span>
          </template>
        </p>
      </div>

      <footer class="doodle-toolbar" aria-label="Narzędzia rysowania">
        <div class="doodle-tools" role="group" aria-label="Narzędzie">
          <button type="button" :aria-pressed="!moving && currentTool === 'brush'" @click="setTool('brush')">
            <ion-icon :icon="ioniconsBrushOutline" aria-hidden="true" /> Pędzel
          </button>
          <button type="button" :aria-pressed="!moving && currentTool === 'eraser'" @click="setTool('eraser')">
            <DuoIcon name="eraser" :size="19" aria-hidden="true" /> Gumka
          </button>
          <button type="button" :aria-pressed="moving" :disabled="zoom === 1" @click="moving = !moving">
            <ion-icon :icon="ioniconsHandLeftOutline" aria-hidden="true" /> Przesuń
          </button>
        </div>
        <label class="doodle-width">
          <svg viewBox="0 0 80 46" aria-hidden="true">
            <path d="M15 28Q29 11 40 23T65 18" fill="none" stroke-linecap="round"
              :stroke="currentTool === 'eraser' ? 'var(--dn-field-line)' : currentColor"
              :stroke-width="Math.min(26, currentSize * 0.8)" />
          </svg>
          <input v-model.number="currentSize" type="range" min="2" :max="maxSize" step="0.5"
            :aria-label="currentTool === 'eraser' ? 'Rozmiar gumki' : 'Grubość pędzla'"
            :style="{ '--fill': (currentSize - 2) * 100 / (maxSize - 2) + '%' }"
            @input="moving = false; bumpDrawingIdleTimer()" />
          <span>{{ currentSize.toLocaleString('pl-PL') }}</span>
        </label>
        <div class="doodle-colors" role="group" aria-label="Kolor pędzla">
          <button v-for="color in palette" :key="color.hex" type="button" :aria-label="color.label"
            :aria-pressed="currentColor === color.hex && currentTool === 'brush' && !moving"
            @click="chooseColor(color.hex)">
            <span class="swatch" :style="{ background: color.hex }"></span>
          </button>
          <label class="custom-color" :class="{ selected: customSelected }">
            <span class="swatch" :style="{ background: customSelected ? currentColor : undefined }"></span>
            <input type="color" aria-label="Własny kolor" :value="currentColor"
              @input="chooseColor(($event.target as HTMLInputElement).value)" />
          </label>
        </div>
      </footer>
    </div>
  </ion-modal>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch, onMounted, onUnmounted, useId } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import type { DuoDoodleStroke } from '~/types/duo'
import { newDocumentId } from '~/composables/duo/utils'
import { trackDuoEvent } from '~/composables/useDuoAnalytics'
import DuoIcon from '~/components/DuoIcon.vue'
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
const { confirm, confirmState } = useConfirm()
const containerRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const width = ref(0)
const height = ref(0)
const pixelRatio = ref(1)
const MAX_ZOOM = 5
const zoom = ref(1)
const moving = ref(false)
const boardWidth = computed(() => Math.min(width.value, height.value * DOODLE_WIDTH / DOODLE_HEIGHT) * zoom.value)
const boardHeight = computed(() => boardWidth.value * DOODLE_HEIGHT / DOODLE_WIDTH)
const viewportWidth = computed(() => Math.min(width.value, boardWidth.value))
const viewportHeight = computed(() => Math.min(height.value, boardHeight.value))
const canvasWidth = computed(() => Math.max(1, Math.round(viewportWidth.value * pixelRatio.value)))
const canvasHeight = computed(() => Math.max(1, Math.round(viewportHeight.value * pixelRatio.value)))

type Contact = { x: number; y: number }
const center = { x: 0.5, y: 0.5 }
const contacts = new Map<number, Contact>()
let drawingPointer: number | null = null
let touchStroke = false
let strokeStartTime = 0
let strokeEstablished = false
let gesture: { distance: number; zoom: number; anchor: Contact } | null = null
let renderFrame = 0

const currentTool = ref<'brush' | 'eraser'>('brush')
const brushSize = ref(6)
const eraserSize = ref(24)
const maxSize = computed(() => currentTool.value === 'eraser' ? 64 : 32)
const currentSize = computed({
  get: () => currentTool.value === 'eraser' ? eraserSize.value : brushSize.value,
  set: (size: number) => {
    if (currentTool.value === 'eraser') eraserSize.value = size
    else brushSize.value = size
  }
})
const palette = [
  { hex: '#28242c', label: 'Grafitowy' },
  { hex: '#ed4168', label: 'Malinowy' },
  { hex: '#ff9250', label: 'Pomarańczowy' },
  { hex: '#ffc533', label: 'Żółty' },
  { hex: '#22b78a', label: 'Zielony' },
  { hex: '#448bfa', label: 'Niebieski' },
  { hex: '#9860e9', label: 'Fioletowy' }
]
const currentColor = ref('#ed4168')
const customSelected = computed(() => !moving.value && currentTool.value === 'brush' &&
  !palette.some(color => color.hex === currentColor.value))

// Completed strokes are immutable. History shares their point arrays.
const strokes = shallowRef<DuoDoodleStroke[]>([])
const activeStroke = shallowRef<DuoDoodleStroke | null>(null)
const earlier = shallowRef<DuoDoodleStroke[][]>([])
const later = shallowRef<DuoDoodleStroke[][]>([])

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

const busy = computed(() => !editorReady.value || isClosing.value || !!activeStroke.value)
const canUndo = computed(() => !busy.value && (earlier.value.length > 0 || strokes.value.length > 0))
const canRedo = computed(() => !busy.value && later.value.length > 0)
const saveFailed = ref(false)
const saveStatus = computed(() => {
  if (saveFailed.value) return 'Błąd zapisu'
  if (isSavingDoodle.value) return 'Zapisywanie…'
  if (hasLocalChanges.value || activeStroke.value) return 'Zapis za chwilę'
  return savedInSession.value ? 'Zapisano' : 'Dla drugiej osoby'
})

function replaceDrawing(next: DuoDoodleStroke[]) {
  earlier.value = []
  later.value = []
  strokes.value = next
  saveFailed.value = false
  scheduleRedraw()
}

function edit(next: DuoDoodleStroke[], delay = IDLE_AUTO_SAVE_MS) {
  earlier.value = [...earlier.value.slice(-49), strokes.value]
  later.value = []
  strokes.value = next
  hasLocalChanges.value = true
  scheduleRedraw()
  scheduleAutoSave(delay)
}

function undo() {
  if (!canUndo.value) return
  later.value = [...later.value, strokes.value]
  strokes.value = earlier.value.at(-1) ?? strokes.value.slice(0, -1)
  earlier.value = earlier.value.slice(0, -1)
  afterHistoryChange()
}

function redo() {
  if (!canRedo.value) return
  earlier.value = [...earlier.value, strokes.value]
  strokes.value = later.value.at(-1)!
  later.value = later.value.slice(0, -1)
  afterHistoryChange()
}

function afterHistoryChange() {
  hasLocalChanges.value = JSON.stringify(strokes.value) !== lastSavedStrokesJson
  if (!hasLocalChanges.value) saveFailed.value = false
  scheduleRedraw()
  scheduleAutoSave(2000)
}

function handleShortcut(event: KeyboardEvent) {
  if (!props.isOpen || confirmState.value.isOpen || event.defaultPrevented) return
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return
  const key = event.key.toLowerCase()
  if (key !== 'z' && key !== 'y') return
  event.preventDefault()
  if (key === 'y' || event.shiftKey) redo()
  else undo()
}

async function handleClear() {
  if (busy.value || !strokes.value.length) return
  const drawing = strokes.value
  const accepted = await confirm({
    title: 'Wyczyścić rysunek?',
    message: 'Cały rysunek zniknie z kartki. Możesz cofnąć tę zmianę przed zamknięciem edytora.',
    confirmText: 'Wyczyść', cancelText: 'Anuluj', type: 'danger', icon: 'trash'
  })
  if (!accepted || !props.isOpen || busy.value || drawing !== strokes.value) return
  edit([], 1500)
  zoomTo(1)
  setTool('brush')
}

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
  const pending = strokes.value
  const snapshot = JSON.stringify(pending)
  if (snapshot === lastSavedStrokesJson) {
    hasLocalChanges.value = false
    return true
  }

  const share = !sharedInSession && pending.length > 0
  if (!editorAccountMatches() || !await saveDoodle(pending, editorDay, share)) return false
  sharedInSession ||= share
  lastSavedStrokesJson = snapshot
  hasLocalChanges.value = strokes.value !== pending && JSON.stringify(strokes.value) !== snapshot
  savedInSession.value = true
  return true
}

const performAutoSave = async () => {
  if (!props.isOpen || isClosing.value || activeSavePromise || !hasLocalChanges.value) return
  if (activeStroke.value) {
    scheduleAutoSave()
    return
  }

  isSavingDoodle.value = true
  const pending = strokes.value
  const saving = saveCurrentStrokes()
  activeSavePromise = saving
  try {
    saveFailed.value = !await saving
  } catch {
    saveFailed.value = true
  } finally {
    isSavingDoodle.value = false
    activeSavePromise = null
    if (props.isOpen && !isClosing.value && pending !== strokes.value && hasLocalChanges.value) {
      scheduleAutoSave()
    }
  }
}

const loadOwnStrokes = async () => {
  const pid = partnership.value?.id
  if (!props.isOpen || !pid || !editorAccountMatches() || !ownDoodleLoaded.value || hasLocalChanges.value || activeStroke.value || isSavingDoodle.value) return

  const generation = ++loadGeneration
  const day = editorDay
  const dayKey = doodleDayKey(day)
  const latest = ownDoodle.value
  try {
    // A device in another timezone may already have saved for the next local date.
    const drawing = latest?.day_key === dayKey ? latest
      : latest && latest.day_key > dayKey ? await readOwnDoodleForDay(pid, day) : null
    if (generation !== loadGeneration || !editorAccountMatches() || hasLocalChanges.value || activeStroke.value) return
    const snapshot = JSON.stringify(drawing?.strokes ?? [])
    if (snapshot !== lastSavedStrokesJson) replaceDrawing(JSON.parse(snapshot))
    lastSavedStrokesJson = snapshot
    editorLoadFailed.value = false
    editorReady.value = true
    scheduleRedraw()
  } catch {
    if (generation === loadGeneration) editorLoadFailed.value = true
  }
}

watch(() => props.isOpen, (open) => {
  resetContacts(true)
  zoomTo(1)
  if (open) {
    editorDay = today.value
    editorPartnershipId = partnership.value?.id
    editorAuthorId = currentUser.value.id
    lastSavedStrokesJson = '[]'
    replaceDrawing([])
    editorReady.value = false
    editorLoadFailed.value = false
    hasLocalChanges.value = false
    savedInSession.value = false
    sharedInSession = false
    void loadOwnStrokes()
  } else {
    backing = null
    loadGeneration++
    cancelAutoSave()
  }
})

watch([ownDoodle, ownDoodleLoaded], () => { void loadOwnStrokes() })
watch([() => partnership.value?.id, () => currentUser.value.id], () => {
  if (props.isOpen && !editorAccountMatches()) emit('close')
})

watch(containerRef, (el, _, onCleanup) => {
  if (!el) return
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    width.value = entry.contentRect.width
    height.value = entry.contentRect.height
    pixelRatio.value = Math.min(window.devicePixelRatio || 1, 3)
    clampCenter()
    scheduleRedraw()
  })
  observer.observe(el)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
watch([canvasRef, canvasWidth, canvasHeight], scheduleRedraw, { flush: 'post' })

function bumpDrawingIdleTimer() {
  if (hasLocalChanges.value && !activeStroke.value) scheduleAutoSave()
}

function setTool(tool: 'brush' | 'eraser') {
  moving.value = false
  currentTool.value = tool
  bumpDrawingIdleTimer()
}

function chooseColor(color: string) {
  // Pure white is reserved for legacy ink by the shared doodle renderer.
  currentColor.value = color === '#ffffff' ? '#fefefe' : color
  setTool('brush')
}

// Rasterize completed strokes once per edit or viewport change, including erasures.
// While drawing, only the new stroke needs to be traced on top of that snapshot.
let backing: HTMLCanvasElement | null = null
let dirty = true

function scheduleRedraw() {
  dirty = true
  requestPaint()
}

function requestPaint() {
  if (renderFrame) return
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0
    const canvas = canvasRef.value
    const ctx = canvas?.getContext('2d')
    if (!props.isOpen || !canvas || !ctx || !boardWidth.value) return
    const scale = pixelRatio.value * boardWidth.value / DOODLE_WIDTH
    const left = canvas.width / 2 - center.x * scale * DOODLE_WIDTH
    const top = canvas.height / 2 - center.y * scale * DOODLE_HEIGHT
    if (dirty || !backing) {
      backing ??= document.createElement('canvas')
      if (backing.width !== canvas.width) backing.width = canvas.width
      if (backing.height !== canvas.height) backing.height = canvas.height
      const base = backing.getContext('2d')
      if (!base) return
      base.resetTransform()
      base.clearRect(0, 0, canvas.width, canvas.height)
      base.setTransform(scale, 0, 0, scale, left, top)
      for (const stroke of strokes.value) drawDoodleStroke(base, stroke)
      dirty = false
    }
    ctx.resetTransform()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(backing, 0, 0)
    if (activeStroke.value) {
      ctx.setTransform(scale, 0, 0, scale, left, top)
      drawDoodleStroke(ctx, activeStroke.value)
      // Only show the eraser footprint on the live canvas, never in the saved strokes.
      if (activeStroke.value.isEraser) {
        const { points, width } = activeStroke.value
        ctx.beginPath()
        ctx.arc(points.at(-2)! * DOODLE_WIDTH, points.at(-1)! * DOODLE_HEIGHT,
          width * DOODLE_HEIGHT / 800, 0, Math.PI * 2)
        ctx.lineWidth = pixelRatio.value / scale
        ctx.strokeStyle = '#6d5e67'
        ctx.stroke()
      }
    }
  })
}

function clampCenter() {
  if (!boardWidth.value) return
  const dx = viewportWidth.value / boardWidth.value / 2
  const dy = viewportHeight.value / boardHeight.value / 2
  center.x = Math.max(dx, Math.min(1 - dx, center.x))
  center.y = Math.max(dy, Math.min(1 - dy, center.y))
}

function zoomTo(value: number) {
  zoom.value = Math.max(1, Math.min(MAX_ZOOM, value))
  if (zoom.value === 1) {
    moving.value = false
    center.x = center.y = 0.5
  }
  clampCenter()
  scheduleRedraw()
}

function finishStroke(discard = false) {
  const stroke = activeStroke.value
  drawingPointer = null
  activeStroke.value = null
  if (stroke && !discard) edit([...strokes.value, stroke])
  else if (stroke) {
    requestPaint()
    bumpDrawingIdleTimer()
  }
}

function resetContacts(discard = false) {
  contacts.clear()
  gesture = null
  finishStroke(discard)
}

// Contacts are relative to the fixed workspace center, even as the visible paper grows.
function contactPoint(e: PointerEvent, rect: DOMRect) {
  const x = e.clientX - rect.left - rect.width / 2
  const y = e.clientY - rect.top - rect.height / 2
  return { x, y }
}

function boardPoint(point: Contact) {
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  return [clamp(center.x + point.x / boardWidth.value), clamp(center.y + point.y / boardHeight.value)] as const
}

function gestureGeometry() {
  const [a, b] = contacts.values()
  if (!a || !b) return { x: a?.x ?? 0, y: a?.y ?? 0, distance: 1 }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
}

function startGesture() {
  const pair = gestureGeometry()
  gesture = {
    distance: pair.distance, zoom: zoom.value,
    anchor: { x: center.x + pair.x / boardWidth.value, y: center.y + pair.y / boardHeight.value }
  }
}

function handlePointerDown(e: PointerEvent) {
  if (!editorReady.value || !editorAccountMatches() || isClosing.value || editorDay !== today.value || e.button !== 0) return
  if (!boardWidth.value || (contacts.size && (e.pointerType !== 'touch' || !touchStroke))) return
  const surface = e.currentTarget as HTMLElement
  const point = contactPoint(e, surface.getBoundingClientRect())
  contacts.set(e.pointerId, point)
  surface.setPointerCapture(e.pointerId)
  if (contacts.size > 1) {
    if (contacts.size === 2) {
      finishStroke(!strokeEstablished)
      startGesture()
    }
    return
  }
  touchStroke = e.pointerType === 'touch'
  if (moving.value) {
    startGesture()
    return
  }
  if (e.target !== canvasRef.value || (currentTool.value === 'eraser' && !strokes.value.length)) return
  drawingPointer = e.pointerId
  strokeStartTime = e.timeStamp
  strokeEstablished = false
  cancelAutoSave()
  activeStroke.value = {
    id: newDocumentId('stroke-'), color: currentColor.value, width: currentSize.value,
    points: boardPoint(point), isEraser: currentTool.value === 'eraser'
  }
  requestPaint()
}

function handlePointerMove(e: PointerEvent) {
  if (!contacts.has(e.pointerId)) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  contacts.set(e.pointerId, contactPoint(e, rect))
  if (gesture) {
    const pair = gestureGeometry()
    zoomTo(gesture.zoom * pair.distance / gesture.distance)
    center.x = gesture.anchor.x - pair.x / boardWidth.value
    center.y = gesture.anchor.y - pair.y / boardHeight.value
    clampCenter()
    return
  }
  if (drawingPointer !== e.pointerId || !activeStroke.value) return
  const points = activeStroke.value.points
  const samples = e.getCoalescedEvents?.()
  for (const sample of samples?.length ? samples : [e]) {
    const [x, y] = boardPoint(contactPoint(sample, rect))
    const dx = (x - points[points.length - 2]!) * boardWidth.value
    const dy = (y - points[points.length - 1]!) * boardHeight.value
    if (dx * dx + dy * dy < 1) continue
    if (!strokeEstablished && e.timeStamp - strokeStartTime >= 120) {
      strokeEstablished = Math.hypot((x - points[0]!) * boardWidth.value, (y - points[1]!) * boardHeight.value) >= 8
    }
    points.push(x, y)
  }
  requestPaint()
}

function handlePointerUp(e: PointerEvent) {
  if (!contacts.has(e.pointerId)) return
  if (drawingPointer === e.pointerId) {
    if (e.type === 'pointerup') handlePointerMove(e)
    finishStroke()
  }
  contacts.delete(e.pointerId)
  if (contacts.size >= 2 || (contacts.size === 1 && moving.value)) startGesture()
  else gesture = null
}

const flushBeforeClosing = async () => {
  if (isClosing.value) return false
  isClosing.value = true
  try {
    resetContacts()
    cancelAutoSave()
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
  saveFailed.value = true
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
  resetContacts()
  cancelAutoSave()
  void performAutoSave()
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleDocumentVisibilityChange)
    window.addEventListener('keydown', handleShortcut)
  }
})

onUnmounted(() => {
  resetContacts(true)
  cancelAnimationFrame(renderFrame)
  cancelAutoSave()
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
    window.removeEventListener('keydown', handleShortcut)
  }
})
</script>

<style scoped>
ion-modal.duo-doodle-modal {
  --background: var(--dn-canvas);
  --border-radius: 0;
  --height: 100%;
  --width: 100%;
}

.doodle-studio {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: 100%;
  color: var(--dn-ink);
  background: radial-gradient(circle, var(--dn-line) 0.9px, transparent 1px) center / 18px 18px,
    var(--dn-canvas);
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.doodle-studio button, .custom-color {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 44px;
  min-width: 0;
  padding: 0;
  border-radius: 14px;
  color: var(--dn-ink);
  background: transparent;
  cursor: pointer;
  touch-action: manipulation;
  font-size: .875rem;
  font-weight: 800;
}

.doodle-studio ion-icon { font-size: 21px; }
.doodle-studio button:disabled { opacity: .38; cursor: default; }
.doodle-studio button:not(:disabled):active { opacity: .7; }
.doodle-studio :is(button,input):focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: 1px;
}

.doodle-header {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: calc(10px + var(--ion-safe-area-top, env(safe-area-inset-top))) max(14px, env(safe-area-inset-right))
    10px max(14px, env(safe-area-inset-left));
  background: var(--dn-bg);
  border-bottom: 1px solid var(--dn-line);
}
.doodle-header h2 { margin: 0; font-size: 1.18rem; font-weight: 900; }
.doodle-header span { font-size: .8rem; color: var(--dn-muted); font-weight: 600; }
.doodle-header button { border-radius: 24px; background: var(--dn-canvas); }
.doodle-header .doodle-save-btn, .doodle-tools button[aria-pressed="true"] {
  color: var(--dn-bg);
  background: var(--dn-ink);
}
.doodle-header .doodle-save-btn { padding: 0 18px; }

.doodle-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-width: 0;
  min-height: 0;
  gap: 12px;
  padding: 16px max(10px, env(safe-area-inset-right)) 14px max(10px, env(safe-area-inset-left));
}
.doodle-controls {
  display: flex;
  justify-content: space-between;
  justify-self: center;
  width: min(100%, 940px);
}
.doodle-controls > div {
  display: flex;
  min-width: 0;
  background: var(--dn-bg);
  border-radius: 28px;
  box-shadow: 0 2px 6px rgba(var(--dn-ink-rgb), .08);
}
.doodle-controls button { width: 44px; border-radius: 50%; }
.doodle-controls .doodle-zoom { width: 56px; font-variant-numeric: tabular-nums; }
.doodle-controls ion-icon { font-size: 19px; }
.doodle-canvas-container {
  touch-action: none;
  display: grid;
  place-items: center;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  -webkit-touch-callout: none;
}
.doodle-board {
  position: relative;
  background: var(--dn-bg);
  border-radius: 12px;
  box-shadow: 0 5px 16px rgba(var(--dn-ink-rgb), .10), 0 1px 3px rgba(var(--dn-ink-rgb), .06);
}
.doodle-touch-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
}
.doodle-touch-canvas.panning { cursor: grab; }
.doodle-touch-canvas.panning:active { cursor: grabbing; }
.doodle-canvas-hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 10px;
  pointer-events: none;
}
.doodle-canvas-hint svg { width: 106px; color: #ed6987; }
.doodle-canvas-hint p, .doodle-help {
  margin: 0;
  text-align: center;
  color: var(--dn-muted);
  font-weight: 700;
}
.doodle-canvas-hint p { font-size: .9rem; }
.doodle-help { font-size: .8rem; }
.mouse-tip { display: none; }
@media (hover: hover) and (pointer: fine) {
  .touch-tip { display: none; }
  .mouse-tip { display: inline; }
}

.doodle-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  justify-self: center;
  width: min(100%, 570px);
  background: var(--dn-bg);
  border-radius: 26px 26px 0 0;
  padding: 14px 14px max(12px, var(--ion-safe-area-bottom, env(safe-area-inset-bottom)));
  box-shadow: 0 -3px 14px rgba(var(--dn-ink-rgb), .06);
}
.doodle-tools, .doodle-colors {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
}
.doodle-tools {
  background: var(--dn-canvas);
  padding: 4px;
  border-radius: 24px;
}
.doodle-tools button { gap: 6px; border-radius: 22px; }
.doodle-tools ion-icon { font-size: 19px; }
.doodle-width {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 42px;
  align-items: center;
  gap: 8px;
  font-weight: 800;
  font-size: .86rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.doodle-width svg { width: 100%; }
.doodle-width input {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  width: 100%;
  height: 44px;
  background: linear-gradient(to right, var(--dn-ink) var(--fill), var(--dn-line) var(--fill)) center / 100% 5px no-repeat;
  touch-action: none;
  cursor: pointer;
}
.doodle-width input::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 24px;
  height: 24px;
  border: 2px solid var(--dn-ink);
  background: var(--dn-bg);
  border-radius: 50%;
}
.doodle-width input::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border: 2px solid var(--dn-ink);
  background: var(--dn-bg);
  border-radius: 50%;
}
.swatch {
  width: min(30px, 74%);
  aspect-ratio: 1;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px rgba(var(--dn-ink-rgb), .08);
}
.doodle-colors button[aria-pressed="true"] .swatch, .custom-color.selected .swatch {
  outline: 2px solid var(--dn-ink);
  outline-offset: 3px;
}
.custom-color { position: relative; }
.custom-color .swatch {
  display: grid;
  place-items: center;
  background: conic-gradient(#ff668e, #ffc533, #22b78a, #448bfa, #9860e9, #ff668e);
}
.custom-color:not(.selected) .swatch::after {
  content: '';
  width: 54%;
  aspect-ratio: 1;
  background: var(--dn-bg);
  border-radius: 50%;
}
.custom-color input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.custom-color:focus-within { outline: 2px solid var(--dn-ink); }

@media (hover: hover) {
  .doodle-controls button:enabled:hover, .doodle-tools button[aria-pressed="false"]:enabled:hover {
    background: var(--dn-accent);
  }
  .doodle-colors button:hover .swatch { transform: scale(1.06); }
}
@media (max-width: 360px), (max-height: 500px) {
  .doodle-toolbar { padding-inline: 8px; }
  .doodle-tools button { gap: 4px; font-size: .8rem; }
  .doodle-header { gap: 8px; }
  .doodle-header h2 { font-size: 1rem; }
}
@media (max-height: 580px) {
  .doodle-help { display: none; }
  .doodle-workspace { padding-block: 8px; gap: 6px; }
}
@media (max-height: 640px) {
  .doodle-controls { gap: 6px; }
}
@media (orientation: landscape) and (min-width: 580px) and (max-height: 540px) {
  .doodle-studio {
    grid-template-columns: minmax(0, 1fr) 292px;
    grid-template-rows: auto minmax(0, 1fr);
    padding-right: env(safe-area-inset-right);
    padding-bottom: env(safe-area-inset-bottom);
  }
  .doodle-header { grid-column: 1 / -1; padding-block: max(4px, env(safe-area-inset-top)) 4px; }
  .doodle-toolbar { align-self: center; border-radius: 20px; padding-block: 10px; }
  .doodle-workspace { padding-right: 12px; }
  .doodle-controls { max-width: 100%; }
}
</style>
