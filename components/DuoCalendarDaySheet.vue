<template>
  <slot v-if="!asSheet" />
  <ion-modal v-else ref="modal" :is-open="open" class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--calendar day-sheet"
    :aria-label="label" :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false" :handle="true"
    data-no-swipe="true" @didDismiss="emit('close')">
    <ion-content>
      <div class="planner dn-local-button-colors">
        <button type="button" class="dismiss" aria-label="Zamknij plany dnia" @click="dismiss">
          <ion-icon :icon="closeOutline" />
        </button>
        <slot />
      </div>
    </ion-content>
  </ion-modal>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { closeOutline } from 'ionicons/icons'

const props = defineProps<{ asSheet: boolean; open: boolean; label: string }>()
const emit = defineEmits<{ close: [] }>()
const modal = ref<{ $el: HTMLIonModalElement }>()
async function dismiss() {
  if (props.open) await modal.value?.$el.dismiss()
}
defineExpose({ dismiss })
</script>

<style scoped>
.day-sheet { --height: min(520px, 67%); }
.planner { position: relative; padding: 22px 12px calc(18px + var(--ion-safe-area-bottom, 0px)); }
.planner .dismiss {
  position: absolute; right: 20px; top: 33px; width: 42px; height: 42px; border-radius: 50%;
  display: grid; place-items: center; color: var(--dn-accent-ink); background: var(--dn-canvas); font-size: 22px;
}
.planner :deep(.day-header) { padding-right: 44px; }
</style>
