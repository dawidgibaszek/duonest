<template>
  <ion-modal :is-open="isOpen" class="dn-form-sheet-modal dn-pastel-sheet dn-settings feature-settings-modal" :breakpoints="[0, 1]"
    :initial-breakpoint="1" :can-dismiss="canDismiss" aria-labelledby="feature-settings-title" @didDismiss="emit('close')">
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <h2 id="feature-settings-title" class="dn-form-sheet-title">Twoje zakładki</h2>
          <button type="button" class="dn-form-sheet-close" aria-label="Zamknij" :disabled="saving" @click="emit('close')">
            <ion-icon :icon="ioniconsCloseOutline" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      <div class="dn-sheet-section">
        <p class="feature-help">Ukryte zakładki znikną tylko z Twojego menu. Wspólne dane zostaną w Gniazdku.</p>
        <DuoFeaturePicker v-model="draft" :disabled="saving" />
      </div>
    </ion-content>
    <ion-footer class="feature-footer ion-no-border">
      <p v-if="error" class="feature-error" role="alert">{{ error }}</p>
      <button class="dn-button-primary feature-save" type="button" :disabled="saving" @click="save">
        {{ saving ? 'Zapisywanie…' : 'Zapisz zakładki' }}
      </button>
    </ion-footer>
  </ion-modal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { featureSelectionUpdate, type DuoFeature } from '~/utils/duoPersonalization'
import { translateAppError } from '~/utils/errorTranslator'

const props = defineProps<{ isOpen: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { enabledFeatures } = useDuoPersonalization()
const { updateMyProfile } = useDuoState()
const draft = ref<DuoFeature[]>([])
const saving = ref(false)
const error = ref('')
const canDismiss = () => !saving.value

watch(() => props.isOpen, (open) => {
  if (!open) return
  draft.value = [...enabledFeatures.value]
  error.value = ''
})

async function save() {
  saving.value = true
  error.value = ''
  try {
    if (!await updateMyProfile(featureSelectionUpdate(draft.value))) return
  } catch (err) {
    error.value = translateAppError(err)
    return
  } finally {
    saving.value = false
  }
  emit('close')
}
</script>

<style scoped>
.feature-settings-modal {
  --height: min(720px, 90dvh);
  --dn-sheet-chrome: var(--dn-canvas);
}
.feature-settings-modal .dn-form-sheet-heading {
  background: transparent;
  border: none;
  padding: 4px 0;
}
.feature-settings-modal .dn-form-sheet-title { font-weight: 750; letter-spacing: -.035em; }
.feature-settings-modal .dn-form-sheet-close { border: 1px solid var(--dn-line); }
.feature-help { margin: 0 0 16px; color: var(--dn-muted); font-size: 14px; }
.feature-footer {
  padding: 10px 16px max(10px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--dn-line);
  background: var(--dn-bg);
}
.feature-save { width: 100%; margin: 0; }
.feature-error { margin: 0 0 8px; color: var(--dn-danger); }
</style>
