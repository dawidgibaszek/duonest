<template>
  <Teleport to="body">
    <Transition name="duo-sheet-fade">
      <div
        v-if="isOpen"
        class="duo-action-sheet-overlay"
        :class="[{ 'sheet-dragging': dragging }, section && ['section-page', `section-page--${section}`, 'dn-pastel-actions']]"
        :style="{ '--sheet-drag-progress': dragStartHeight ? dragOffset / dragStartHeight : 0 }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="(title || header) ? titleId : undefined"
        @click.self="handleOverlayClick"
      >
        <div
          class="duo-action-sheet-card"
          :class="{ 'sheet-plain-buttons': plainButtons, 'sheet-expanded': expanded }"
          :style="{ '--sheet-drag-offset': dragOffset + 'px', '--sheet-drag-height': dragHeight ? dragHeight + 'px' : undefined }"
          ref="cardRef"
          @pointerdown="startDrag"
          @pointermove="moveDrag"
          @pointerup="finishDrag"
          @pointercancel="resetDrag"
          @lostpointercapture="resetDrag"
        >
          <!-- Pull Handle -->
          <div class="sheet-handle" aria-hidden="true"><div class="sheet-handle-pill"></div></div>

          <!-- Header -->
          <div v-if="title || header || subtitle || subHeader" class="sheet-header-box">
            <h4 v-if="title || header" :id="titleId" class="sheet-title">
              {{ title || header }}
            </h4>
            <p v-if="subtitle || subHeader" class="sheet-subtitle">
              {{ subtitle || subHeader }}
            </p>
          </div>

          <!-- Action Buttons Stack -->
          <div class="sheet-buttons-list">
            <button
              v-for="(btn, idx) in nonCancelButtons"
              :key="idx"
              type="button"
              class="sheet-action-item"
              :class="{
                'is-destructive': btn.role === 'destructive' || btn.danger,
                'has-icon': !!btn.icon
              }"
              @click="handleActionClick(btn)"
            >
              <!-- Icon Container -->
              <div v-if="btn.icon" class="action-icon-badge">
                <ion-icon
                  v-if="typeof btn.icon === 'string' || (typeof btn.icon === 'object' && btn.icon !== null)"
                  :icon="btn.icon"
                />
                <component v-else :is="btn.icon" />
              </div>

              <!-- Label and description -->
              <div class="action-text-col">
                <span class="action-text-title">{{ btn.text }}</span>
                <span v-if="btn.description || btn.subtext" class="action-text-sub">
                  {{ btn.description || btn.subtext }}
                </span>
              </div>

              <!-- Trailing chevron for standard items -->
              <div v-if="btn.role !== 'destructive' && !btn.danger" class="action-trailing-arrow">
                <ion-icon :icon="ioniconsChevronForwardOutline" />
              </div>
            </button>
          </div>

          <!-- Cancel Button -->
          <div class="sheet-cancel-container">
            <button
              type="button"
              class="sheet-cancel-btn"
              @click="handleCancelClick"
            >
              <ion-icon :icon="cancelBtnItem?.icon || ioniconsCloseOutline" class="cancel-icon" />
              <span>{{ cancelBtnItem?.text || cancelText || 'Anuluj' }}</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import type { DuoFeature } from '~/utils/duoPersonalization'
import {
  chevronForwardOutline as ioniconsChevronForwardOutline,
  closeOutline as ioniconsCloseOutline
} from 'ionicons/icons'

export interface DuoActionSheetButton {
  text: string
  role?: 'destructive' | 'cancel' | string
  icon?: any
  danger?: boolean
  description?: string
  subtext?: string
  handler?: () => boolean | void | Promise<boolean | void>
  data?: any
}

const props = withDefaults(
  defineProps<{
    isOpen: boolean
    title?: string
    header?: string
    subtitle?: string
    subHeader?: string
    buttons?: DuoActionSheetButton[]
    actions?: DuoActionSheetButton[]
    cancelText?: string
    plainButtons?: boolean
    section?: DuoFeature
  }>(),
  {
    title: '',
    header: '',
    subtitle: '',
    subHeader: '',
    cancelText: 'Anuluj'
  }
)

const emit = defineEmits<{
  (e: 'update:isOpen', value: boolean): void
  (e: 'dismiss'): void
  (e: 'didDismiss'): void
  (e: 'select', button: DuoActionSheetButton): void
  (e: 'cancel'): void
}>()

const titleId = 'duo-action-sheet-title-' + Math.random().toString(36).substring(2, 9)
const cardRef = ref<HTMLElement | null>(null)

const allButtons = computed<DuoActionSheetButton[]>(() => {
  return props.buttons || props.actions || []
})

const nonCancelButtons = computed(() => {
  return allButtons.value.filter(b => b.role !== 'cancel')
})

const cancelBtnItem = computed(() => {
  return allButtons.value.find(b => b.role === 'cancel')
})

const close = () => {
  emit('update:isOpen', false)
  emit('dismiss')
  emit('didDismiss')
}

const handleOverlayClick = () => {
  handleCancelClick()
}

const handleActionClick = (btn: DuoActionSheetButton) => {
  emit('select', btn)
  close()
  if (btn.handler) {
    try {
      btn.handler()
    } catch (err) {
      console.error('[DuoActionSheet] Handler error:', err)
    }
  }
}

const handleCancelClick = () => {
  emit('cancel')
  close()
  if (cancelBtnItem.value?.handler) {
    try {
      cancelBtnItem.value.handler()
    } catch (err) {
      console.error('[DuoActionSheet] Cancel handler error:', err)
    }
  }
}

// Keyboard ESC handling
const onKeyDown = (e: KeyboardEvent) => {
  if (!props.isOpen) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    handleCancelClick()
  }
}

const expanded = ref(false)
const dragging = ref(false)
const dragOffset = ref(0)
const dragHeight = ref(0)
let dragPointer: number | null = null
let dragStartY = 0
let dragStartHeight = 0

function startDrag(event: PointerEvent) {
  const card = cardRef.value
  const target = event.target as Element | null
  if (!card || event.button !== 0 || !event.isPrimary || dragPointer !== null ||
    !target?.closest('.sheet-handle, .sheet-header-box')) return
  dragPointer = event.pointerId
  dragStartY = event.clientY
  dragStartHeight = card.offsetHeight
  dragging.value = true
  card.setPointerCapture(event.pointerId)
}

function moveDrag(event: PointerEvent) {
  if (event.pointerId !== dragPointer) return
  const offset = event.clientY - dragStartY
  dragOffset.value = Math.min(dragStartHeight, Math.max(0, offset))
  dragHeight.value = offset < 0 && !expanded.value ? dragStartHeight - offset : 0
}

function resetDrag(event?: PointerEvent) {
  if (event && event.pointerId !== dragPointer) return
  dragPointer = null
  dragging.value = false
  dragOffset.value = 0
  dragHeight.value = 0
}

function finishDrag(event: PointerEvent) {
  if (event.pointerId !== dragPointer) return
  const distance = event.clientY - dragStartY
  if (distance > 55) {
    dragging.value = false
    dragOffset.value = Math.min(dragStartHeight, Math.max(distance, dragOffset.value))
    dragHeight.value = 0
    dragPointer = null
    handleCancelClick()
    return
  }
  if (distance < -55) expanded.value = true
  resetDrag()
}

watch(
  () => props.isOpen,
  (val) => {
    if (val) {
      resetDrag()
      expanded.value = false
    }
  }
)

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown)
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeyDown)
  }
})
</script>

<style scoped>
/* OVERLAY & BACKDROP */
.duo-action-sheet-overlay {
  position: fixed;
  inset: 0;
  z-index: 60000;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  background-color: rgba(28, 27, 25, calc(0.32 * (1 - var(--sheet-drag-progress, 0))));
  padding: 0;
  box-sizing: border-box;
  touch-action: manipulation;
  transition: background-color 180ms ease-out;
}

/* SHEET CARD */
.duo-action-sheet-card {
  --sheet-expanded-height: calc(100dvh - max(12px, env(safe-area-inset-top, 0px)));
  position: relative;
  width: 100%;
  max-width: 480px;
  background: #ffffff;
  border-radius: 28px 28px 0 0;
  padding: 10px 20px max(20px, env(safe-area-inset-bottom)) 20px;
  box-shadow: none;
  border-top: none;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  max-height: 85vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  translate: 0 var(--sheet-drag-offset, 0px);
  transition: translate 180ms ease-out;
}

.sheet-dragging {
  transition: none;
}

.sheet-dragging .duo-action-sheet-card {
  height: var(--sheet-drag-height, auto);
  max-height: var(--sheet-expanded-height);
  transition: none;
}

.duo-action-sheet-card.sheet-expanded {
  height: var(--sheet-expanded-height);
  max-height: none;
}

.sheet-expanded .sheet-cancel-container { margin-top: auto; padding-top: 18px; }

/* TOP HANDLE PILL */
.sheet-handle {
  display: grid;
  justify-items: center;
  min-height: 23px;
  flex: none;
}

.sheet-handle,
.sheet-header-box {
  touch-action: none;
  cursor: grab;
  user-select: none;
}

.sheet-dragging :is(.sheet-handle, .sheet-header-box) { cursor: grabbing; }

.sheet-handle-pill {
  width: 36px;
  height: 5px;
  background: #d9dce1;
  border-radius: 9999px;
}

/* HEADER BOX */
.sheet-header-box {
  text-align: left;
  padding: 0 4px 14px;
}

.sheet-title {
  margin: 0;
  font-family: var(--ion-heading-font-family);
  font-size: 24px;
  font-weight: 600;
  color: var(--dn-ink, #1c1b19);
  letter-spacing: -0.01em;
  line-height: 1.2;
  word-break: break-word;
}

.sheet-subtitle {
  margin: 6px 0 0 0;
  font-size: 14px;
  color: var(--dn-muted, #6b6e75);
  font-weight: 400;
  line-height: 1.45;
}

/* BUTTONS LIST */
.sheet-buttons-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
}

.sheet-action-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 60px;
  padding: 8px 4px;
  border-radius: 0;
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--dn-line, #eceef1);
  cursor: pointer;
  transition: opacity 0.16s ease;
  text-align: left;
  outline: none;
  font-family: inherit;
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}

.sheet-action-item:hover {
  background: transparent;
}

.sheet-action-item:active {
  opacity: 0.6;
}

/* ICON BADGE */
.action-icon-badge {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--dn-soft, #f2f3f5);
  color: var(--dn-ink, #1c1b19);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 19px;
  flex-shrink: 0;
}

.sheet-action-item:hover .action-icon-badge {
  background: #e5e6e8;
}

/* TEXT CONTENT */
.action-text-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.action-text-title {
  font-size: 16px;
  font-weight: 500;
  color: #1c1b19;
  line-height: 1.3;
  letter-spacing: -0.2px;
}

.action-text-sub {
  font-size: 11.5px;
  color: #737373;
  margin-top: 2px;
  line-height: 1.3;
}

/* TRAILING ARROW */
.action-trailing-arrow {
  color: #a2a2a2;
  font-size: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-left: auto;
  opacity: 0.65;
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.sheet-action-item:hover .action-trailing-arrow {
  opacity: 1;
  transform: translateX(2px);
}

/* DESTRUCTIVE / DANGER ITEM */
.sheet-action-item.is-destructive {
  background: transparent;
}

.sheet-action-item.is-destructive .action-icon-badge {
  background: #fcefec;
  color: var(--dn-danger, #c2412d);
}

.sheet-action-item.is-destructive .action-text-title {
  color: #c2412d;
}

.sheet-action-item.is-destructive:hover {
  background: transparent;
}

.sheet-action-item.is-destructive:active {
  opacity: 0.6;
}

/* CANCEL BUTTON */
.sheet-cancel-container {
  margin-top: 18px;
  width: 100%;
}

.sheet-cancel-btn {
  width: 100%;
  min-height: 52px;
  border-radius: 999px;
  background: var(--dn-soft, #f2f3f5);
  border: none;
  color: var(--dn-ink, #1c1b19);
  font-size: 15px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  font-family: inherit;
  outline: none;
  -webkit-tap-highlight-color: transparent;
}

.sheet-cancel-btn .cancel-icon {
  display: none;
}

.sheet-cancel-btn:hover {
  background: var(--dn-soft-press, #e6e8eb);
}

.sheet-cancel-btn:active {
  transform: scale(0.98);
  background: var(--dn-soft-press, #e6e8eb);
}

.sheet-plain-buttons :is(.sheet-action-item, .sheet-cancel-btn) {
  --dn-button-surface: transparent;
}

.sheet-plain-buttons .sheet-cancel-btn {
  border: 1px solid var(--dn-line);
}

.dn-pastel-actions .duo-action-sheet-card {
  background: var(--dn-canvas);
}

.dn-pastel-actions .sheet-buttons-list {
  gap: 6px;
}

.dn-pastel-actions .sheet-action-item {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  gap: 10px;
  padding: 7px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
}

.dn-pastel-actions .sheet-action-item:not(.is-destructive) .action-icon-badge {
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
}

.dn-pastel-actions .sheet-cancel-btn {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  --dn-button-ink: var(--dn-accent-ink);
  border: 1px solid var(--dn-line);
}

/* TRANSITIONS */
.duo-sheet-fade-enter-active {
  transition: opacity 280ms ease-out;
}

.duo-sheet-fade-leave-active {
  --sheet-dismiss-motion: 220ms cubic-bezier(0.32, 0, 0.67, 1);
  transition: background-color var(--sheet-dismiss-motion);
}

.duo-sheet-fade-enter-from { opacity: 0; }
.duo-sheet-fade-leave-to {
  background-color: transparent;
}

.duo-sheet-fade-enter-active .duo-action-sheet-card {
  transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1);
}

.duo-sheet-fade-leave-active .duo-action-sheet-card {
  transition: transform var(--sheet-dismiss-motion), opacity var(--sheet-dismiss-motion);
}

.duo-sheet-fade-enter-from .duo-action-sheet-card {
  transform: translateY(100%);
}

.duo-sheet-fade-leave-to .duo-action-sheet-card {
  transform: translateY(calc(100% - var(--sheet-drag-offset, 0px)));
}

/* DESKTOP RESPONSIVENESS */
@media (min-width: 640px) {
  .duo-action-sheet-overlay {
    justify-content: center;
    padding: 20px;
  }

  .duo-action-sheet-card {
    --sheet-expanded-height: calc(100dvh - 40px);
    border-radius: 24px;
    max-width: 440px;
    border: 1px solid rgba(229, 230, 232, 0.9);
    padding: 18px 20px 20px 20px;
  }

  .duo-sheet-fade-enter-from .duo-action-sheet-card,
  .duo-sheet-fade-leave-to .duo-action-sheet-card {
    transform: translateY(8px) scale(0.97);
  }

  .duo-sheet-fade-leave-to .duo-action-sheet-card { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .duo-action-sheet-overlay,
  .duo-action-sheet-card { transition: none; }
  .duo-sheet-fade-enter-active { transition: opacity 140ms ease-out; }
  .duo-sheet-fade-leave-active {
    --sheet-dismiss-motion: 140ms ease-out;
    transition: background-color var(--sheet-dismiss-motion);
  }
  .duo-sheet-fade-enter-active .duo-action-sheet-card { transition: none; }
  .duo-sheet-fade-leave-active .duo-action-sheet-card { transition: opacity var(--sheet-dismiss-motion); }
  .duo-sheet-fade-enter-from .duo-action-sheet-card,
  .duo-sheet-fade-leave-to .duo-action-sheet-card { transform: none; }
  .duo-sheet-fade-leave-to .duo-action-sheet-card { opacity: 0; }
}
</style>
