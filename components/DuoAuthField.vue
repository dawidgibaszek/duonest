<template>
  <div class="dn-field" :class="{ 'dn-field--disabled': disabled, 'dn-field--icon': icon }">
    <label v-if="icon" class="dn-field-label-row" :for="inputId">
      <span class="dn-field-label">{{ label }}</span>
      <span v-if="hint" class="dn-field-hint">{{ hint }}</span>
    </label>
    <div class="dn-field-box" @click.self="inputEl?.focus()">
      <ion-icon v-if="icon" :icon="icon" class="dn-field-icon" aria-hidden="true" />
      <span class="dn-field-main">
        <label v-if="!icon" class="dn-field-label-row" :for="inputId">
          <span class="dn-field-label">{{ label }}</span>
          <span v-if="hint" class="dn-field-hint">{{ hint }}</span>
        </label>
        <input
          :id="inputId"
          ref="inputEl"
          v-model="model"
          :type="resolvedType"
          :disabled="disabled"
          class="dn-field-input"
          v-bind="$attrs"
        />
      </span>

      <button
        v-if="isPassword"
        type="button"
        class="dn-field-action"
        :aria-label="revealed ? 'Ukryj hasło' : 'Pokaż hasło'"
        @click="revealed = !revealed"
      >
        <ion-icon :class="{ 'dn-pastel-icon': !icon }" data-tone="lilac" :icon="revealed ? eyeOffOutline : eyeOutline" />
      </button>
      <button
        v-else-if="clearable && model && !disabled"
        type="button"
        class="dn-field-action dn-input-clear"
        aria-label="Wyczyść"
        @click="clear"
      >
        <ion-icon :class="{ 'dn-pastel-icon': !icon }" :icon="closeCircleOutline" />
      </button>

      <slot name="trailing" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, useId } from 'vue'
import { eyeOutline, eyeOffOutline, closeCircleOutline } from 'ionicons/icons'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  label: string
  icon?: string
  hint?: string
  type?: string
  clearable?: boolean
  disabled?: boolean
  id?: string
}>(), {
  type: 'text',
  clearable: true,
  disabled: false
})

const [model, modifiers] = defineModel<string>({
  default: '',
  set(value) {
    return modifiers.trim && typeof value === 'string' ? value.trim() : value
  }
})

const generatedId = useId()
const inputId = computed(() => props.id || `dn-field-${generatedId}`)
const inputEl = ref<HTMLInputElement | null>(null)
const revealed = ref(false)

const isPassword = computed(() => props.type === 'password')
const resolvedType = computed(() => (isPassword.value && revealed.value ? 'text' : props.type))

const clear = () => {
  model.value = ''
  inputEl.value?.focus()
}
</script>

<style scoped>
.dn-field-box {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 58px;
  padding: 7px 8px 7px 12px;
  background: var(--dn-auth-field);
  border: 1px solid var(--dn-auth-field-line);
  border-radius: 16px;
  cursor: text;
  transition: border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
}

.dn-field-box:focus-within {
  border-color: var(--dn-accent-ink);
  box-shadow: 0 0 0 3px var(--dn-accent);
}

.dn-field--disabled .dn-field-box {
  opacity: 0.6;
  cursor: not-allowed;
}

.dn-field-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dn-field-label-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  cursor: text;
}

.dn-field-label {
  font-size: 12px;
  font-weight: 650;
  line-height: 1.3;
  color: var(--dn-auth-muted);
}

.dn-field-hint {
  font-size: 12px;
  line-height: 1.3;
  color: var(--dn-auth-faint);
}

.dn-field-hint::before {
  content: '·';
  margin-right: 8px;
}

.dn-field-input {
  width: 100%;
  height: 24px;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  font: inherit;
  font-size: 16px;
  font-weight: 500;
  color: var(--dn-auth-ink);
  user-select: text;
  -webkit-user-select: text;
}

.dn-field-input::placeholder {
  color: var(--dn-auth-faint);
  font-weight: 400;
}

.dn-field-action {
  --dn-button-surface: transparent;
  --dn-button-ink: var(--dn-muted);
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--dn-muted);
  font-size: 20px;
  cursor: pointer;
  transition: color 0.15s ease;
}

.dn-field-action:not(.dn-input-clear):active {
  --dn-button-surface: var(--dn-accent);
}

.dn-field--icon .dn-field-label-row { margin-bottom: 7px; }
.dn-field--icon .dn-field-label {
  color: var(--dn-auth-ink);
  font-size: 15px;
  font-weight: 700;
}
.dn-field--icon .dn-field-box {
  min-height: 48px;
  padding: 1px 3px 1px 12px;
  gap: 10px;
  border-color: var(--auth-stroke);
  border-radius: 10px;
  box-shadow: 0 2px 3px rgba(var(--dn-ink-rgb), .035);
}
.dn-field--icon .dn-field-box:focus-within {
  border-color: var(--dn-auth-ink);
  box-shadow: 0 0 0 3px var(--auth-stroke);
}
.dn-field-icon {
  flex: none;
  font-size: 19px;
  color: var(--dn-auth-muted);
  pointer-events: none;
}
.dn-field--icon .dn-field-input { height: 44px; }
.dn-field--icon .dn-field-action {
  --dn-button-ink: var(--dn-auth-muted);
  width: 44px;
  height: 44px;
}
</style>
