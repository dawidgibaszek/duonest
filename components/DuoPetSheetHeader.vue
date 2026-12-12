<script setup lang="ts">
import { closeOutline } from 'ionicons/icons'

defineProps<{ title: string; titleId: string; closeLabel: string; closeDisabled?: boolean }>()
defineEmits<{ close: [] }>()
</script>

<template>
  <ion-header class="dn-form-sheet-header ion-no-border pet-sheet-header">
    <div class="dn-form-sheet-handle-spacer" aria-hidden="true" />
    <ion-toolbar>
      <div class="pet-sheet-heading">
        <h2 :id="titleId" class="dn-form-sheet-title">{{ title }}</h2>
        <slot />
        <button type="button" class="dn-form-sheet-close dn-button-preview" :aria-label="closeLabel" :disabled="closeDisabled" @click="$emit('close')">
          <ion-icon :icon="closeOutline" aria-hidden="true" />
        </button>
      </div>
    </ion-toolbar>
    <slot name="controls" />
  </ion-header>
</template>

<style scoped>
.pet-sheet-header { flex: none; }
.pet-sheet-heading { display: flex; align-items: center; gap: 10px; }
.pet-sheet-heading .dn-form-sheet-title {
  margin-right: auto;
  font-size: clamp(1.25rem, 6vw, 1.65rem);
  font-weight: 850;
}
.pet-sheet-heading .dn-form-sheet-close { background: var(--dn-canvas); color: var(--dn-ink); }
.pet-sheet-heading button:focus-visible { outline: 2px solid var(--dn-ink); }
</style>
