<template>
  <ion-modal :is-open="isOpen" class="dn-form-sheet-modal dn-pastel-sheet" :breakpoints="[0, 0.92, 1]"
    :initial-breakpoint="0.92" :can-dismiss="canDismiss" aria-labelledby="nest-layout-title" @didDismiss="emit('close')">
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <DuoNestIcon name="summary" tile />
            <h2 id="nest-layout-title" class="dn-form-sheet-title">Układ Gniazdka</h2>
          </div>
          <button type="button" class="dn-form-sheet-close" aria-label="Zamknij" :disabled="saving" @click="emit('close')">
            <ion-icon :icon="ioniconsCloseOutline" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      <div class="layout-editor" data-no-swipe>
        <p class="layout-description">Przeciągnij karty, żeby zmienić kolejność. Usunięcie karty nie usuwa jej danych.</p>
        <p class="layout-description layout-pairing-hint">
          <span class="layout-pairing">{{ pairingLabel }}</span>&nbsp;– oznaczone karty mogą pojawić się w jednym rzędzie, gdy ustawisz je kolejno.
        </p>

        <ion-reorder-group :disabled="saving" @ionReorderEnd="onReorder">
          <div v-for="(card, index) in draft" :key="card" class="layout-row">
            <DuoNestIcon :name="card" tile />
            <span class="layout-label">
              {{ NEST_CARD_DETAILS[card].label }}
              <span v-if="NEST_CARD_DETAILS[card].compact" class="layout-pairing">{{ pairingLabel }}</span>
            </span>
            <div class="layout-actions">
              <button type="button" :disabled="saving || index === 0"
                :aria-label="`Przesuń wyżej: ${NEST_CARD_DETAILS[card].label}`" @click="move(index, index - 1)">
                <ion-icon :icon="ioniconsChevronUpOutline" />
              </button>
              <button type="button" :disabled="saving || index === draft.length - 1"
                :aria-label="`Przesuń niżej: ${NEST_CARD_DETAILS[card].label}`" @click="move(index, index + 1)">
                <ion-icon :icon="ioniconsChevronDownOutline" />
              </button>
              <button type="button" :disabled="saving"
                :aria-label="`Usuń kartę: ${NEST_CARD_DETAILS[card].label}`" @click="draft = draft.filter(id => id !== card)">
                <ion-icon :icon="ioniconsRemoveCircleOutline" />
              </button>
              <ion-reorder aria-hidden="true" />
            </div>
          </div>
        </ion-reorder-group>
        <p v-if="draft.length === 0" class="layout-description">Układ jest pusty.</p>

        <DuoNestDisclosure v-if="available.length" v-model:expanded="showCatalog" class="layout-picker"
          trigger-class="layout-picker-trigger dn-local-button-colors" :disabled="saving">
          <template #summary>
            <span class="layout-picker-icon"><ion-icon :icon="ioniconsAddOutline" aria-hidden="true" /></span>
            <span>Dodaj kartę</span>
          </template>
          <div class="layout-catalog">
            <button v-for="card in available" :key="card" type="button" class="layout-row layout-option" :disabled="saving"
              @click="draft = [...draft, card]">
              <DuoNestIcon :name="card" tile />
              <span class="layout-label">
                {{ NEST_CARD_DETAILS[card].label }}
                <small>{{ NEST_CARD_DETAILS[card].description }}</small>
                <span v-if="NEST_CARD_DETAILS[card].compact" class="layout-pairing">{{ pairingLabel }}</span>
              </span>
              <span class="layout-picker-icon"><ion-icon :icon="ioniconsAddOutline" aria-hidden="true" /></span>
            </button>
          </div>
        </DuoNestDisclosure>

        <p v-if="error" class="layout-error" role="alert">{{ error }}</p>
        <button type="button" class="dn-button-primary layout-button" :disabled="saving" @click="save">
          {{ saving ? 'Zapisywanie…' : 'Gotowe' }}
        </button>
        <button type="button" class="dn-button-secondary layout-button layout-reset" :disabled="saving" @click="draft = [...DEFAULT_NEST_CARDS]">
          Przywróć układ domyślny
        </button>
      </div>
    </ion-content>
  </ion-modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ReorderEndCustomEvent } from '@ionic/core'
import { DEFAULT_NEST_CARDS, NEST_CARDS, type NestCard } from '~/utils/duoPersonalization'
import { NEST_CARD_DETAILS } from '~/utils/duoPersonalizationUi'
import { translateAppError } from '~/utils/errorTranslator'

const props = defineProps<{ isOpen: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { nestCards } = useDuoPersonalization()
const { updateMyProfile } = useDuoState()
const draft = ref<NestCard[]>([])
const available = computed(() => NEST_CARDS.filter(card => !draft.value.includes(card)))
const pairingLabel = 'Wspólny rząd'
const showCatalog = ref(false)
const saving = ref(false)
const error = ref('')
const canDismiss = () => !saving.value

watch(() => props.isOpen, (open) => {
  if (!open) return
  draft.value = [...nestCards.value]
  showCatalog.value = false
  error.value = ''
})

function move(from: number, to: number) {
  const card = draft.value[from]
  if (!card || from === to || to < 0 || to >= draft.value.length) return
  const next = [...draft.value]
  next.splice(from, 1)
  next.splice(to, 0, card)
  draft.value = next
}

async function onReorder(event: ReorderEndCustomEvent) {
  const { from, to, complete } = event.detail
  await complete(false)
  move(from, to)
}

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    if (!await updateMyProfile({ nest_cards: draft.value })) return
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
.layout-editor, .layout-catalog { display: grid; gap: 8px; }
.layout-description { margin: 0; color: var(--dn-muted); font-size: 14px; line-height: 1.4; }
.layout-pairing-hint { margin-bottom: 4px; }
.layout-row {
  display: flex; align-items: center; gap: 9px; min-height: 50px; padding: 6px 8px;
  border: 1px solid var(--dn-line); border-radius: 13px; background: var(--dn-bg); text-align: left;
}
ion-reorder-group .layout-row + .layout-row { margin-top: 6px; }
.layout-label { flex: 1; min-width: 0; font-weight: 600; font-size: 13px; color: var(--dn-ink); }
.layout-label small { display: block; color: var(--dn-muted); font-weight: 400; }
.layout-pairing {
  display: table;
  margin-top: 3px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--dn-soft);
  color: var(--dn-ink);
  font-size: 10px;
  font-weight: 600;
}
.layout-pairing-hint .layout-pairing { display: inline-block; margin-top: 0; }
.layout-picker {
  margin-top: 4px;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  background: var(--dn-accent);
}
.layout-picker :deep(.layout-picker-trigger) {
  gap: 10px;
  min-height: 50px;
  padding: 8px 12px;
  border-radius: 17px;
  color: var(--dn-ink);
  font-size: 14px;
  font-weight: 700;
}
.layout-picker :deep(.layout-picker-trigger:focus-visible) { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
.layout-picker-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--dn-bg);
  color: var(--dn-accent-ink);
  font-size: 16px;
}
.layout-catalog { padding: 0 8px 8px; }
.layout-option { --dn-button-surface: var(--dn-bg); width: 100%; }
.layout-option:active { --dn-button-surface: var(--dn-accent-deep); }
.layout-option .layout-picker-icon { background: var(--dn-accent); }
.layout-actions { display: flex; align-items: center; }
.layout-actions button, .layout-actions ion-reorder {
  width: clamp(30px, 9vw, 40px); height: 38px; display: grid; place-items: center; padding: 0;
  background: transparent; color: var(--dn-ink); font-size: 16px;
}
.layout-actions button { --dn-button-surface: transparent; }
.layout-actions button:disabled { opacity: .35; }
.layout-button { width: 100%; margin-top: 4px; }
.layout-reset {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  border: 1px solid var(--dn-line);
}
.layout-error { margin: 0; color: var(--dn-danger); }
</style>
