<script setup lang="ts">
import { closeOutline, restaurantOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { PET_FOOD_STATS, type PetFridge } from '~/functions/src/petFood'
import { PET_SPECIES, resolvePetSpecies, type PetSpecies } from '~/functions/src/petSpecies'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ partnershipId?: string; species: PetSpecies }>()
const emit = defineEmits<{ select: [item: PetFridge['items'][number]] }>()
const catalog = shallowRef<PetFridge>()
const error = ref(false)
const attempt = ref(0)

watch([open, () => props.partnershipId, () => props.species, attempt], async ([shown, id], _, onCleanup) => {
  catalog.value = undefined
  error.value = false
  if (!shown || !id) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const result = await getFirebaseBridge().callApi<PetFridge>('/api/duo/mutate', { action: 'pet/fridge', id })
    if (current) catalog.value = result
  } catch {
    if (current) error.value = true
  }
})
</script>

<template>
  <ion-modal :is-open="open" class="dn-form-sheet-modal dn-pastel-sheet pet-fridge"
    :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false"
    aria-labelledby="pet-fridge-title" @didDismiss="open = false">
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true" />
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <DuoNestIcon name="pet" tile />
            <h2 id="pet-fridge-title" class="dn-form-sheet-title">Lodówka</h2>
          </div>
          <button type="button" class="dn-form-sheet-close" aria-label="Zamknij lodówkę" @click="open = false">
            <ion-icon :icon="closeOutline" aria-hidden="true" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="fridge-content">
        <p v-if="error" role="alert">Nie udało się otworzyć katalogu jedzenia.</p>
        <button v-if="error" type="button" class="dn-button-secondary" @click="attempt++">Spróbuj ponownie</button>
        <p v-else-if="!catalog" role="status">Wczytywanie jedzenia…</p>
        <p v-else-if="!catalog.items.length">Lodówka jest pusta.</p>
        <template v-else>
          <div class="fridge-items">
            <button v-for="item in catalog.items" :key="item.id" class="fridge-item dn-button-preview" type="button"
              :disabled="!Object.keys(item.effects).length" @click="emit('select', item)">
              <img v-if="item.image" :src="item.image" alt="" loading="lazy">
              <ion-icon v-else :icon="restaurantOutline" aria-hidden="true" />
              <strong>{{ item.label }}</strong>
              <template v-if="Object.keys(item.effects).length">
                <span v-for="(delta, stat) in item.effects" :key="stat" class="fridge-effect">
                  {{ PET_FOOD_STATS[stat] }} <b>{{ delta > 0 ? '+' : '' }}{{ delta }}</b>
                </span>
              </template>
              <span v-else class="fridge-effect">Brak efektów dla tego zwierzaka</span>
            </button>
          </div>
        </template>
      </div>
    </ion-content>
  </ion-modal>
</template>

<style scoped>
.pet-fridge { --height: min(560px, 90dvh); }
.fridge-content { padding: 14px 16px calc(20px + env(safe-area-inset-bottom)); }
.fridge-content p { margin: 0 0 12px; }
.fridge-items { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(125px, 100%), 1fr)); gap: 8px; }
.fridge-item {
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 7px;
  border: 1px solid var(--dn-line); border-radius: 14px; background: var(--dn-cream); color: var(--dn-cream-ink);
  overflow-wrap: anywhere;
}
.fridge-item:not(:disabled) { cursor: pointer; }
.fridge-item:disabled { opacity: .7; }
.fridge-item img, .fridge-item ion-icon { width: 50px; height: 50px; object-fit: contain; }
.fridge-effect { font-size: .8rem; }
</style>
