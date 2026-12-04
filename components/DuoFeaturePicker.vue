<template>
  <div class="feature-picker" :class="{ 'feature-picker--detailed': showDescriptions }"
    role="group" aria-label="Widoczne zakładki" data-no-swipe>
    <button
      v-for="id in DUO_FEATURES"
      :key="id"
      type="button"
      class="feature-choice"
      :aria-label="showDescriptions ? FEATURE_DETAILS[id].label : undefined"
      :aria-describedby="showDescriptions ? `${descriptionId}-${id}` : undefined"
      :aria-pressed="model.includes(id)"
      :disabled="disabled"
      @click="toggle(id)"
    >
      <DuoNestIcon :name="id" tile class="feature-icon" />
      <span class="feature-copy">
        <span>{{ FEATURE_DETAILS[id].label }}</span>
        <span v-if="showDescriptions" :id="`${descriptionId}-${id}`" class="feature-description">{{ FEATURE_DETAILS[id].description }}</span>
      </span>
      <ion-icon :icon="model.includes(id) ? ioniconsCheckmarkCircleOutline : ioniconsEllipseOutline" class="feature-mark" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { DUO_FEATURES, type DuoFeature } from '~/utils/duoPersonalization'
import { FEATURE_DETAILS } from '~/utils/duoPersonalizationUi'

defineProps<{ disabled?: boolean; showDescriptions?: boolean }>()
const model = defineModel<DuoFeature[]>({ required: true })
const descriptionId = useId()

function toggle(id: DuoFeature) {
  model.value = model.value.includes(id) ? model.value.filter(feature => feature !== id) : [...model.value, id]
}
</script>

<style scoped>
.feature-picker {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 144px), 1fr));
}
.feature-picker--detailed { grid-template-columns: minmax(0, 1fr); }
.feature-choice {
  --dn-button-surface: var(--dn-button-state, var(--dn-field));
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) 17px;
  align-items: center;
  gap: 8px;
  min-height: 52px;
  padding: 8px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.25;
  text-align: start;
  cursor: pointer;
}
.feature-choice[aria-pressed="true"] {
  --dn-button-surface: var(--dn-canvas);
  border-color: var(--dn-accent-press);
}
.feature-choice[aria-pressed="true"]:not(:focus-visible) { outline: none; }
.feature-choice:not(:disabled):active { --dn-button-surface: var(--dn-accent-press); }
.feature-choice:disabled { opacity: .45; cursor: default; }
.feature-copy { overflow-wrap: anywhere; }
.feature-picker--detailed .feature-choice {
  min-height: 64px;
  padding: 10px 12px;
  gap: 10px;
}
.feature-picker--detailed .feature-copy {
  display: grid;
  gap: 3px;
  font-size: 14px;
}
.feature-description {
  color: var(--dn-muted);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}
.feature-choice .feature-icon {
  width: 34px; height: 34px; border-radius: 10px; font-size: 18px;
}
.feature-mark { color: var(--dn-muted); font-size: 17px; }
.feature-choice[aria-pressed="true"] .feature-mark { color: var(--dn-glyph-rose); }
</style>
