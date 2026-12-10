<template>
  <Teleport to="body">
    <Transition name="duo-confirm-fade">
      <div
        v-if="confirmState.isOpen"
        class="duo-confirm-overlay"
        :class="section ? ['section-page', `section-page--${section}`] : undefined"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="descId"
        @click.self="handleCancel"
      >
        <div class="duo-confirm-card" ref="cardRef">
          <!-- Icon Glow Badge -->
          <div class="duo-confirm-badge-wrap">
            <div
              class="duo-confirm-icon-badge"
              :class="[`badge-${confirmState.type}`, `badge-icon-${confirmState.icon}`]"
            >
              <!-- TRASH ICON -->
              <svg
                v-if="confirmState.icon === 'trash'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="confirm-svg"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                <line x1="10" y1="11" x2="10" y2="17" />
                <line x1="14" y1="11" x2="14" y2="17" />
              </svg>

              <!-- WARNING ICON -->
              <svg
                v-else-if="confirmState.icon === 'warning'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="confirm-svg"
              >
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>

              <!-- LOGOUT ICON -->
              <svg
                v-else-if="confirmState.icon === 'logout'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="confirm-svg"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>

              <!-- UNLINK ICON -->
              <svg
                v-else-if="confirmState.icon === 'unlink'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="confirm-svg"
              >
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                <line x1="2" y1="2" x2="22" y2="22" />
              </svg>

              <!-- HEART ICON -->
              <svg
                v-else-if="confirmState.icon === 'heart'"
                viewBox="0 0 24 24"
                fill="currentColor"
                class="confirm-svg"
              >
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
              </svg>

              <!-- INFO ICON DEFAULT -->
              <svg
                v-else
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="confirm-svg"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
            </div>
          </div>

          <!-- Header & Message -->
          <div class="duo-confirm-header">
            <h3 :id="titleId" class="duo-confirm-title">{{ confirmState.title }}</h3>
            <p :id="descId" class="duo-confirm-desc">{{ confirmState.message }}</p>
          </div>

          <!-- Item Highlight (if provided) -->
          <div v-if="confirmState.itemHighlight" class="duo-confirm-highlight">
            <span class="highlight-text">{{ confirmState.itemHighlight }}</span>
          </div>

          <!-- Action Buttons -->
          <div class="duo-confirm-actions">
            <button
              ref="cancelBtnRef"
              type="button"
              class="duo-confirm-btn duo-confirm-cancel-btn"
              @click="handleCancel"
            >
              {{ confirmState.cancelText || 'Anuluj' }}
            </button>
            <button
              ref="confirmBtnRef"
              type="button"
              class="duo-confirm-btn duo-confirm-submit-btn"
              :class="`btn-${confirmState.type}`"
              @click="handleConfirm"
            >
              {{ confirmState.confirmText || 'Potwierdź' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useConfirm } from '~/composables/useConfirm'
import { DUO_FEATURES } from '~/utils/duoPersonalization'

const { confirmState, handleConfirm, handleCancel } = useConfirm()
const route = useRouter().currentRoute
const section = computed(() => {
  const match = /^\/tabs\/([^/]+)\/?$/.exec(route.value.path)?.[1]
  if (match === 'tasks' && route.value.query.view === 'pet') return 'pet'
  return DUO_FEATURES.find(feature => feature === match)
})

const titleId = 'duo-confirm-title-' + Math.random().toString(36).substring(2, 9)
const descId = 'duo-confirm-desc-' + Math.random().toString(36).substring(2, 9)

const cardRef = ref<HTMLElement | null>(null)
const confirmBtnRef = ref<HTMLButtonElement | null>(null)
const cancelBtnRef = ref<HTMLButtonElement | null>(null)

const onKeydown = (e: KeyboardEvent) => {
  if (!confirmState.value.isOpen) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    handleCancel()
  } else if (e.key === 'Enter') {
    // If cancel button is currently focused, do not intercept Enter
    if (document.activeElement === cancelBtnRef.value) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    handleConfirm()
  }
}

watch(
  () => confirmState.value.isOpen,
  async (isOpen) => {
    if (isOpen) {
      await nextTick()
      // Default focus on confirm button for smooth keyboard accessibility
      if (confirmState.value.danger) {
        // If danger, focus cancel by default for safety, or confirm
        cancelBtnRef.value?.focus()
      } else {
        confirmBtnRef.value?.focus()
      }
    }
  }
)

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeydown)
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeydown)
  }
})
</script>

<style scoped>
/* Bottom card in the DuoNest Minimal style: serif title, stacked pill buttons */
.duo-confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000000;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 12px 12px calc(12px + env(safe-area-inset-bottom));
  background: rgba(28, 27, 25, 0.32);
  box-sizing: border-box;
}

.duo-confirm-card {
  position: relative;
  width: 100%;
  max-width: 440px;
  max-height: 88dvh;
  overflow-y: auto;
  border: 1px solid var(--dn-line);
  background: var(--dn-canvas);
  border-radius: 28px;
  padding: 16px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: 12px;
  box-sizing: border-box;
  box-shadow: 0 24px 60px -24px rgba(28, 27, 25, 0.35);
}

.duo-confirm-icon-badge {
  width: 48px;
  height: 48px;
  border-radius: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--dn-accent-deep);
  color: var(--dn-accent-ink);
}

.confirm-svg {
  width: 22px;
  height: 22px;
}

.duo-confirm-icon-badge.badge-danger {
  background: #fcefec;
  color: var(--dn-danger, #c2412d);
}

.duo-confirm-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
}

.duo-confirm-title {
  margin: 0;
  font-family: var(--ion-heading-font-family);
  font-size: 24px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
  color: var(--dn-ink, #1c1b19);
}

.duo-confirm-desc {
  margin: 0;
  font-size: 15px;
  line-height: 1.5;
  color: var(--dn-muted, #6b6e75);
}

.duo-confirm-highlight {
  grid-column: 1 / -1;
  width: 100%;
  margin-top: 0;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--dn-field, #f5f6f8);
  border: 1px solid var(--dn-field-line, #e3e6eb);
  box-sizing: border-box;
}

.highlight-text {
  font-size: 15px;
  font-weight: 500;
  color: var(--dn-ink, #1c1b19);
  word-break: break-word;
}

.duo-confirm-actions {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  width: 100%;
  margin-top: 2px;
}

.duo-confirm-btn {
  width: 100%;
  min-height: 52px;
  border-radius: 999px;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 18px;
  border: none;
  outline: none;
  cursor: pointer;
  transition: transform 0.15s ease, background 0.18s ease;
}

.duo-confirm-btn:active {
  transform: scale(0.98);
}

.duo-confirm-cancel-btn {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  border: 1px solid var(--dn-line);
}

.duo-confirm-submit-btn.btn-danger {
  --dn-button-surface: var(--dn-button-state, #fcefec);
  --dn-button-ink: var(--dn-danger);
}


.duo-confirm-btn:focus-visible {
  box-shadow: 0 0 0 3px rgba(28, 27, 25, 0.18);
}

/* ========================================================== */
/* TRANSITIONS                                                */
/* ========================================================== */
.duo-confirm-fade-enter-active {
  transition: opacity 220ms ease-out;
}

.duo-confirm-fade-leave-active {
  transition: background-color 100ms ease-out, opacity 200ms cubic-bezier(0.32, 0, 0.67, 1);
}

.duo-confirm-fade-enter-active .duo-confirm-card {
  transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
}

.duo-confirm-fade-leave-active .duo-confirm-card {
  transition: transform 200ms cubic-bezier(0.32, 0, 0.67, 1);
}

.duo-confirm-fade-enter-from { opacity: 0; }
.duo-confirm-fade-leave-to {
  opacity: 0;
  background-color: transparent;
}

.duo-confirm-fade-enter-from .duo-confirm-card,
.duo-confirm-fade-leave-to .duo-confirm-card {
  transform: translateY(12px) scale(0.98);
}

@media (prefers-reduced-motion: reduce) {
  .duo-confirm-fade-enter-active { transition: opacity 140ms ease-out; }
  .duo-confirm-fade-leave-active { transition: background-color 84ms ease-out, opacity 140ms ease-out; }
  .duo-confirm-fade-enter-from .duo-confirm-card,
  .duo-confirm-fade-leave-to .duo-confirm-card { transform: none; }
}
</style>
