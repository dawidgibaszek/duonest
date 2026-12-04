<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { footstepsOutline, glassesOutline, handLeftOutline, handRightOutline, happyOutline, pawOutline, personOutline, ribbonOutline, shirtOutline, sparklesOutline } from 'ionicons/icons'
import DuoPetItemThumbnail from '~/components/DuoPetItemThumbnail.vue'
import {
  PET_RARITIES, PET_WARDROBE_ACCOUNT_STATUSES, PET_WARDROBE_DEFAULT_PRICE, PET_WARDROBE_LIMITS, PET_WARDROBE_SLOTS,
  petWardrobePrice, readPetFurColors,
  type PetFurColors, type PetWardrobeAccountFilters, type PetWardrobeArt, type PetWardrobeBulkGrantResult, type PetWardrobePair,
  type PetWardrobeGrantAction, type PetWardrobeGrantSnapshot, type PetWardrobeItem, type PetWardrobeSlot
} from '~/functions/src/petWardrobe'
import { editPetWardrobeArt, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'
import { usePetRive } from '~/utils/petRive'
import { DEFAULT_PET_SPECIES, listPetSpecies, type PetSpecies } from '~/functions/src/petSpecies'

const props = defineProps<{
  active: boolean
  refreshId: number
  request: <T>(path: string, options?: RequestInit) => Promise<T>
}>()
const emit = defineEmits<{ expired: [error: unknown] }>()
const assetUrl = usePetWardrobeAssetUrl()
const { loadPetRigManifest, readPetFurPalette } = usePetRive()

const items = ref<PetWardrobeItem[]>([])
const catalogSlots = Object.keys(PET_WARDROBE_SLOTS) as PetWardrobeSlot[]
const expandedSlots = reactive<Record<PetWardrobeSlot, boolean>>({
  pet_fur: true, pet_headwear: false, pet_eyewear: false, pet_face: false, pet_expression: false, pet_neckwear: false, clothes: false,
  pet_left_shoe: false, pet_right_shoe: false, pet_left_held_item: false, pet_right_held_item: false
})
const slotIcons = {
  pet_fur: pawOutline, pet_headwear: sparklesOutline, pet_eyewear: glassesOutline,
  pet_neckwear: ribbonOutline, clothes: shirtOutline, pet_face: personOutline, pet_expression: happyOutline,
  pet_left_shoe: footstepsOutline, pet_right_shoe: footstepsOutline,
  pet_left_held_item: handLeftOutline, pet_right_held_item: handRightOutline
} satisfies Record<PetWardrobeSlot, string>
const catalogBySlot = computed(() => {
  const groups = Object.fromEntries(catalogSlots.map(slot => [slot, []])) as Record<PetWardrobeSlot, PetWardrobeItem[]>
  for (const item of items.value) groups[item.slot]?.push(item)
  return groups
})
const loaded = ref(false)
const loading = ref(false)
const draftLoading = ref(false)
const saving = ref(false)
const importing = ref(false)
const catalogError = ref('')
const catalogMessage = ref('')
const draft = ref<PetWardrobeItem>()
const furColors = ref<PetFurColors | null>(null)
const furColorFields = [
  { index: 0, label: 'Kontur' }, { index: 1, label: 'Cień' },
  { index: 2, label: 'Kolor główny' }, { index: 3, label: 'Jasne partie' }
] as const
let savedFurColors = ''
let legacyFurColors: PetFurColors | undefined
let savedLegacyFurTone: PetWardrobeItem['furTone']
const speciesOptions = listPetSpecies()
const previewSpecies = ref<PetSpecies>(DEFAULT_PET_SPECIES)
const variantSpecies = ['cat', 'dog'] as const
let savedVariants: Partial<Record<'cat' | 'dog', string>> = {}
const editArt = computed({
  get() {
    const item = draft.value
    const species = previewSpecies.value
    return item?.slot === 'pet_fur' && species !== 'rabbit' ? item.furArt?.[species] : item?.art
  },
  set(value: PetWardrobeArt | undefined) {
    const item = draft.value
    if (!item || !value) return
    const species = previewSpecies.value
    if (item.slot === 'pet_fur' && species !== 'rabbit') (item.furArt ??= {})[species] = value
    else item.art = value
  }
})
function hasDrawing(art?: PetWardrobeArt) {
  return !!(art?.image || art?.strokes.length)
}
const shopVisible = computed({
  get: () => draft.value?.shopVisible ?? (draft.value?.rarity !== 'beta'),
  set: (value: boolean) => { if (draft.value) draft.value.shopVisible = value }
})
const shopPurchasable = computed({
  get: () => draft.value?.shopPurchasable ?? (draft.value?.rarity !== 'beta'),
  set: (value: boolean) => { if (draft.value) draft.value.shopPurchasable = value }
})
type Removal = Pick<PetWardrobeItem, 'id' | 'label'>
const pendingRemovals = ref<Removal[]>([])
const removalTarget = ref<Removal>()
const cancelRemoval = ref<HTMLButtonElement>()
const preview = ref<{ trigger(name: string): void } | null>(null)
const previewStatus = ref<'loading' | 'ready' | 'error'>('loading')
const previewItems = computed(() => draft.value ? [{ ...draft.value, active: true, furPalettePath: undefined }] : [])
const previewOutfit = computed(() => draft.value ? { [draft.value.slot]: draft.value.id } : {})
const animations = { pet: 'Głaskanie', feed: 'Jedzenie', drink: 'Picie', wash: 'Mycie', play: 'Zabawa', sleep: 'Spanie' }

const recipient = ref<{ pair: PetWardrobePair } & PetWardrobeGrantSnapshot>()
const recipientTitle = ref<HTMLElement>()
const wardrobePane = ref<'grants' | 'catalog'>('grants')
const grantAction = ref<PetWardrobeGrantAction>('grant')
const selectedItems = ref<string[]>([])
const grantBusy = ref(false)
const grantError = ref('')
const grantMessage = ref('')
const bulkExpanded = ref(false)
const bulkConfirmButton = ref<HTMLButtonElement>()
const selectedBulkItems = ref<string[]>([])
const bulkItem = computed(() => items.value.find(item => item.id === selectedBulkItems.value[0]))
const accountFilters = ref<PetWardrobeAccountFilters>({ q: '', status: 'all' })
const pendingAccountFilters = ref(false)
const bulkRequest = ref<{
  item: Removal
  action: PetWardrobeGrantAction
  cursor: string | null
  changed: number
  started: boolean
  filters: PetWardrobeAccountFilters
}>()
const bulkBusy = ref(false)
const bulkError = ref('')
const bulkMessage = ref('')
const grantControlsBusy = computed(() => grantBusy.value || bulkBusy.value || saving.value)
const ownedIds = computed(() => new Set(recipient.value?.ownedIds))
const pickerItems = computed(() => items.value.filter(item => grantAction.value === 'grant'
  ? item.active && !ownedIds.value.has(item.id)
  : ownedIds.value.has(item.id)))
watch(pickerItems, available => {
  const ids = new Set(available.map(item => item.id))
  selectedItems.value = selectedItems.value.filter(id => ids.has(id))
})
const isExisting = computed(() => items.value.some(item => item.id === draft.value?.id))
const canSave = computed(() => {
  const item = draft.value
  return !!item?.label.trim() && item.priceDiamonds === petWardrobePrice(item.priceDiamonds) &&
    (!!item.furTone || !!furColors.value || hasDrawing(item.art) || Object.values(item.furArt ?? {}).some(hasDrawing))
})

function defaultArt(slot: PetWardrobeSlot): PetWardrobeArt {
  const placement: Record<PetWardrobeSlot, Pick<PetWardrobeArt, 'x' | 'y' | 'width'>> = {
    pet_fur: { x: 0, y: 0, width: 1 },
    pet_headwear: { x: 0.33, y: 0.24, width: 0.34 },
    pet_eyewear: { x: 0.34, y: 0.43, width: 0.32 },
    pet_face: { x: 0.37, y: 0.51, width: 0.26 },
    pet_expression: { x: 0.33, y: 0.48, width: 0.34 },
    pet_neckwear: { x: 0.35, y: 0.60, width: 0.30 },
    clothes: { x: 0.30, y: 0.53, width: 0.40 },
    pet_left_shoe: { x: 0.30, y: 0.75, width: 0.15 },
    pet_right_shoe: { x: 0.55, y: 0.75, width: 0.15 },
    pet_left_held_item: { x: 0.25, y: 0.62, width: 0.15 },
    pet_right_held_item: { x: 0.60, y: 0.62, width: 0.15 }
  }
  return { ...placement[slot], strokes: [] }
}

function errorText(error: unknown, fallback: string) {
  const status = (error as { status?: number })?.status
  if (status === 401 || status === 403) emit('expired', error)
  if (status === 409) return 'Dane zostały zmienione. Odśwież panel i spróbuj ponownie.'
  if (status === 400) return 'Sprawdź dane w formularzu i spróbuj ponownie.'
  return fallback
}

function copyItem(item: PetWardrobeItem): PetWardrobeItem {
  item = { ...item, priceDiamonds: petWardrobePrice(item.priceDiamonds) }
  if (item.slot === 'pet_fur') item.furArt = {
    cat: item.furArt?.cat ?? defaultArt('pet_fur'), dog: item.furArt?.dog ?? defaultArt('pet_fur')
  }
  savedVariants = Object.fromEntries(variantSpecies.map(id => [id, JSON.stringify(item.furArt?.[id])]))
  const { art } = item
  if (!art) return item.slot === 'pet_fur' ? { ...item, art: defaultArt(item.slot) } : { ...item }
  return {
    ...item,
    art: { ...art, strokes: art.strokes.map(stroke => ({ ...stroke, points: [...stroke.points] })) }
  }
}

async function setDraft(item?: PetWardrobeItem) {
  if (draftLoading.value || (item && item.id === draft.value?.id)) return
  catalogMessage.value = ''
  catalogError.value = ''
  let colors: PetFurColors | null = null
  let legacyColors: PetFurColors | undefined
  if (item) {
    const art = item.art
    const palettePath = item.furPalettePath
    const legacyTone = item.furTone
    if (art?.drawingPath || art?.imagePath || art?.gifPath || item.furArt || palettePath || legacyTone) {
      draftLoading.value = true
      try {
        const furArt = { ...item.furArt }
        const [loadedArt, palette, legacy] = await Promise.all([
          art && editPetWardrobeArt(art, assetUrl),
          palettePath ? readPetFurPalette(palettePath).then(colors => [...colors] as PetFurColors) : null,
          legacyTone ? loadPetRigManifest().then(manifest => manifest.legacyStops?.[legacyTone]).catch(() => undefined) : undefined,
          ...variantSpecies.map(async id => {
            if (furArt[id]) furArt[id] = await editPetWardrobeArt(furArt[id], assetUrl)
          })
        ] as const)
        colors = palette
        legacyColors = legacy
        item = { ...item, furArt, art: loadedArt }
      } catch {
        catalogError.value = 'Nie udało się wczytać wyglądu przedmiotu. Spróbuj ponownie.'
        return
      } finally {
        draftLoading.value = false
      }
    }
    draft.value = copyItem(item)
  } else {
    savedVariants = {}
    draft.value = {
      id: 'item_' + crypto.randomUUID().replace(/-/g, ''),
      label: '', rarity: 'ordinary', slot: 'pet_headwear', active: true, builtIn: false,
      priceDiamonds: PET_WARDROBE_DEFAULT_PRICE,
      art: defaultArt('pet_headwear')
    }
  }
  furColors.value = colors
  legacyFurColors = legacyColors
  savedLegacyFurTone = item?.furTone
  savedFurColors = JSON.stringify(colors)
  removalTarget.value = undefined
  previewStatus.value = 'loading'
}

function setCustomFur(event: Event) {
  furColors.value = (event.target as HTMLInputElement).checked
    ? legacyFurColors ? [...legacyFurColors] : ['#635247', '#A88B73', '#CEB299', '#F4E3CC']
    : null
}

function setSlot(event: Event) {
  const target = event.target as HTMLSelectElement
  const current = draft.value
  if (!current || isExisting.value || !Object.hasOwn(PET_WARDROBE_SLOTS, target.value)) return
  const slot = target.value as PetWardrobeSlot
  current.slot = slot
  current.furArt = slot === 'pet_fur' ? { cat: defaultArt(slot), dog: defaultArt(slot) } : undefined
  if (slot !== 'pet_fur') {
    current.furTone = undefined
    furColors.value = null
  }
  const placement = defaultArt(slot)
  const { x, y, width } = placement
  current.art = { ...placement, ...current.art, x, y, width }
}

async function loadItems() {
  if (loading.value || saving.value) return
  loading.value = true
  catalogError.value = ''
  try {
    const response = await props.request<{ items: PetWardrobeItem[]; pendingRemovals?: Removal[] }>('/pet-wardrobe?assets=storage&rendering=catalog')
    items.value = response.items
    pendingRemovals.value = response.pendingRemovals ?? []
    loaded.value = true
  } catch (error) {
    catalogError.value = errorText(error, 'Nie udało się pobrać katalogu garderoby.')
  } finally {
    loading.value = false
  }
}

function putJson(body: object): RequestInit {
  return { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

async function save() {
  const item = draft.value
  if (!item || loading.value || draftLoading.value || saving.value || bulkBusy.value || importing.value || removalTarget.value || !canSave.value) return
  saving.value = true
  catalogMessage.value = ''
  catalogError.value = ''
  try {
    const { label, slot, rarity, active, furTone, priceDiamonds, shopVisible, shopPurchasable } = item
    const palette = readPetFurColors(furColors.value) ?? null
    const art = item.art?.image || item.art?.strokes.length ? item.art : undefined
    const furArt = slot === 'pet_fur' ? Object.fromEntries(variantSpecies
      .filter(id => JSON.stringify(item.furArt?.[id]) !== savedVariants[id])
      .map(id => [id, hasDrawing(item.furArt?.[id]) ? item.furArt?.[id] : null])) : undefined
    const { item: saved } = await props.request<{ item: PetWardrobeItem }>(`/pet-wardrobe/items/${item.id}?assets=storage&rendering=catalog`,
      putJson({ label, slot, rarity, active, priceDiamonds, shopVisible, shopPurchasable, art, furArt,
        ...(slot === 'pet_fur' && furTone !== savedLegacyFurTone ? { furTone: furTone ?? null } : {}),
        ...(slot === 'pet_fur' && JSON.stringify(palette) !== savedFurColors ? { furColors: palette } : {}) }))
    items.value = isExisting.value ? items.value.map(row => row.id === saved.id ? saved : row) : [...items.value, saved]
    expandedSlots[saved.slot] = true
    draft.value = copyItem({ ...saved, furArt: item.furArt, ...(art ? { art } : {}) })
    savedFurColors = JSON.stringify(palette)
    savedLegacyFurTone = saved.furTone
    if (!saved.furTone) legacyFurColors = undefined
    catalogMessage.value = 'Zapisano przedmiot.'
  } catch (error) {
    catalogError.value = errorText(error, 'Nie udało się zapisać przedmiotu.')
  } finally {
    saving.value = false
  }
}

async function removeItem() {
  const target = removalTarget.value
  if (!target || grantControlsBusy.value || loading.value || importing.value) return
  saving.value = true
  catalogError.value = ''
  catalogMessage.value = ''
  try {
    await props.request<void>(`/pet-wardrobe/items/${target.id}`, { method: 'DELETE' })
    items.value = items.value.filter(item => item.id !== target.id)
    pendingRemovals.value = pendingRemovals.value.filter(item => item.id !== target.id)
    if (draft.value?.id === target.id) draft.value = undefined
    if (recipient.value) recipient.value.ownedIds = recipient.value.ownedIds.filter(id => id !== target.id)
    if (selectedBulkItems.value.includes(target.id)) selectedBulkItems.value = []
    removalTarget.value = undefined
    catalogMessage.value = 'Usunięto przedmiot z katalogu i garderób Gniazdek.'
  } catch (error) {
    catalogError.value = errorText(error, 'Nie udało się dokończyć usuwania. Spróbuj ponownie.')
  } finally {
    saving.value = false
  }
}

async function confirmRemoval(item: Removal) {
  removalTarget.value = { id: item.id, label: item.label }
  await nextTick()
  cancelRemoval.value?.focus()
}

async function findRecipient(pair: PetWardrobePair) {
  if (grantControlsBusy.value) return
  grantBusy.value = true
  recipient.value = undefined
  grantAction.value = 'grant'
  selectedItems.value = []
  grantError.value = ''
  grantMessage.value = ''
  try {
    const params = new URLSearchParams({ pairId: pair.id })
    const grants = await props.request<PetWardrobeGrantSnapshot>(`/pet-wardrobe/grants?${params}`)
    recipient.value = { pair, ...grants }
    await nextTick()
    recipientTitle.value?.focus()
  } catch (error) {
    grantError.value = applyGrantError(error, 'Nie udało się pobrać uprawnień.')
  } finally {
    grantBusy.value = false
  }
}

function applyGrantError(error: unknown, fallback: string) {
  return (error as { status?: number })?.status === 404
    ? 'Gniazdko lub przedmiot jest niedostępny. Odśwież panel i spróbuj ponownie.'
    : errorText(error, fallback)
}

function selectGrantAction(action: PetWardrobeGrantAction) {
  if (grantAction.value === action) return
  grantAction.value = action
  selectedItems.value = []
  grantError.value = ''
  grantMessage.value = ''
}

async function changeSelectedGrants() {
  if (!recipient.value?.partnership || grantControlsBusy.value || !selectedItems.value.length) return
  grantBusy.value = true
  grantError.value = ''
  grantMessage.value = ''
  const { pair, partnership } = recipient.value
  const action = grantAction.value
  const itemIds = [...selectedItems.value]
  let changed = 0
  try {
    for (const itemId of itemIds) {
      const grants = await props.request<PetWardrobeGrantSnapshot>('/pet-wardrobe/grants',
        putJson({ pairId: pair.id, partnershipId: partnership.id, itemId, action }))
      recipient.value = { pair, ...grants }
      selectedItems.value = selectedItems.value.filter(id => id !== itemId)
      changed++
    }
  } catch (error) {
    grantError.value = applyGrantError(error, 'Operacja została przerwana. Spróbuj ponownie z pozostałymi przedmiotami.')
  } finally {
    if (changed) grantMessage.value = action === 'grant' ? `Nadane przedmioty · ${changed}` : `Odebrane przedmioty · ${changed}`
    grantBusy.value = false
  }
}

async function prepareBulkGrant(action: PetWardrobeGrantAction) {
  const item = bulkItem.value
  if (!item || grantControlsBusy.value || bulkRequest.value || pendingAccountFilters.value ||
    (action === 'grant' && !item.active)) return
  bulkError.value = ''
  bulkMessage.value = ''
  bulkRequest.value = {
    item: { id: item.id, label: item.label }, action, cursor: null, changed: 0, started: false,
    filters: { ...accountFilters.value }
  }
  await nextTick()
  bulkConfirmButton.value?.focus()
}

async function changeAllGrants() {
  const request = bulkRequest.value
  if (!request || grantControlsBusy.value) return
  const { item, action } = request
  bulkBusy.value = true
  request.started = true
  bulkError.value = ''
  try {
    while (true) {
      const page = await props.request<PetWardrobeBulkGrantResult>('/pet-wardrobe/grants/filtered', putJson({
        action, itemId: item.id, cursor: request.cursor, filters: request.filters
      }))
      request.changed += page.changed
      request.cursor = page.nextCursor
      if (page.done) break
    }
    if (recipient.value?.partnership) {
      const { pair } = recipient.value
      const params = new URLSearchParams({ pairId: pair.id })
      try {
        const grants = await props.request<PetWardrobeGrantSnapshot>(`/pet-wardrobe/grants?${params}`)
        recipient.value = { pair, ...grants }
      } catch (error) {
        recipient.value = undefined
        grantError.value = applyGrantError(error, 'Wybierz ponownie parę, aby odświeżyć jej garderobę.')
      }
    }
    bulkMessage.value = action === 'grant'
      ? `„${item.label}” · nowe nadania dla Gniazdek: ${request.changed}.`
      : `„${item.label}” · liczba Gniazdek, którym odebrano przedmiot: ${request.changed}.`
    bulkRequest.value = undefined
  } catch (error) {
    bulkError.value = applyGrantError(error, 'Operacja została przerwana. Możesz ją wznowić.')
  } finally {
    bulkBusy.value = false
  }
}

watch([() => props.active, () => props.refreshId], ([active]) => {
  if (!active) previewStatus.value = 'loading'
  if (active) void loadItems()
}, { immediate: true })
</script>

<template>
  <section class="wardrobe-admin" aria-labelledby="admin-wardrobe-title">
    <header class="wardrobe-admin-header">
      <h2 id="admin-wardrobe-title">Garderoba zwierzaka</h2>
      <button v-if="loaded && wardrobePane === 'catalog'" class="dn-button-primary" type="button" :disabled="saving || draftLoading || items.length >= PET_WARDROBE_LIMITS.maxItems"
        @click="setDraft()">Dodaj przedmiot</button>
    </header>
    <p v-if="catalogError" class="wardrobe-admin-error" role="alert">{{ catalogError }}</p>
    <p v-if="catalogMessage" class="wardrobe-admin-note" role="status">{{ catalogMessage }}</p>
    <p v-if="draftLoading" class="wardrobe-admin-note" role="status">Wczytywanie grafiki przedmiotu…</p>
    <p v-if="loading && !loaded" class="wardrobe-admin-note" role="status">Wczytywanie katalogu…</p>
    <button v-else-if="!loaded" class="dn-button-secondary" type="button" @click="loadItems">Spróbuj ponownie</button>
    <template v-else>
      <div class="wardrobe-admin-switch" role="group" aria-label="Widok garderoby">
        <button class="dn-button-secondary" type="button" :aria-pressed="wardrobePane === 'grants'"
          :disabled="grantControlsBusy || importing || draftLoading" @click="wardrobePane = 'grants'">Garderoby Gniazdek</button>
        <button class="dn-button-secondary" type="button" :aria-pressed="wardrobePane === 'catalog'"
          :disabled="grantControlsBusy || importing || draftLoading" @click="wardrobePane = 'catalog'">Katalog i edytor</button>
      </div>
      <div v-show="wardrobePane === 'catalog'" class="wardrobe-admin-catalog-pane">
        <div class="wardrobe-admin-groups" role="group" aria-label="Kategorie garderoby">
          <DuoNestDisclosure v-for="slot in catalogSlots" :key="slot" v-model:expanded="expandedSlots[slot]"
            class="wardrobe-admin-group" trigger-class="wardrobe-admin-group-trigger dn-local-button-colors">
            <template #summary>
              <ion-icon class="wardrobe-admin-group-icon" :icon="slotIcons[slot]" aria-hidden="true" />
              <span>{{ PET_WARDROBE_SLOTS[slot] }}</span>
              <span class="wardrobe-admin-group-count" :aria-label="'Liczba przedmiotów: ' + catalogBySlot[slot].length">
                {{ catalogBySlot[slot].length }}
              </span>
            </template>
            <div v-if="catalogBySlot[slot].length" class="wardrobe-admin-catalog">
              <button v-for="item in catalogBySlot[slot]" :key="item.id" class="wardrobe-admin-item dn-local-button-colors" type="button"
                :data-pet-rarity="item.rarity" :aria-pressed="draft?.id === item.id" :disabled="saving || draftLoading"
                @click="setDraft(item)">
                <span class="wardrobe-admin-thumb">
                  <DuoPetItemThumbnail v-if="item.slot === 'pet_fur' && wardrobePane === 'catalog'" :item="item" :species="previewSpecies" :active="active" />
                  <DuoPetItemArt v-else-if="item.art" :art="item.art" />
                  <img v-else-if="item.previewPath" :src="assetUrl(item.previewPath)" alt="">
                </span>
                <span class="wardrobe-admin-item-info">
                  <span class="wardrobe-admin-item-title">
                    <strong>{{ item.label }}</strong>
                    <DuoPetRarityBadge :rarity="item.rarity" />
                  </span>
                  <small v-if="!item.active">Wycofany</small>
                </span>
              </button>
            </div>
            <p v-else class="wardrobe-admin-group-empty">Brak przedmiotów.</p>
          </DuoNestDisclosure>
        </div>

        <div v-for="item in pendingRemovals" :key="item.id" class="wardrobe-admin-removal">
          <span>Oczekuje na dokończenie usuwania · {{ item.label }}</span>
          <button class="dn-button-secondary" type="button" :disabled="saving"
            @click="confirmRemoval(item)">Dokończ usuwanie</button>
        </div>

        <form v-if="draft" :key="draft.id" class="wardrobe-admin-edit dn-local-button-colors"
          aria-labelledby="wardrobe-editor-title" @submit.prevent="save">
          <header class="wardrobe-editor-header">
            <h3 id="wardrobe-editor-title">{{ isExisting ? 'Edycja przedmiotu' : 'Nowy przedmiot' }}</h3>
          </header>
          <fieldset :disabled="saving || draftLoading">
            <div class="wardrobe-admin-fields">
              <label>Nazwa
                <input v-model.trim="draft.label" type="text" required :maxlength="PET_WARDROBE_LIMITS.maxLabelLength">
              </label>
              <label>Kategoria
                <select :value="draft.slot" :disabled="isExisting" @change="setSlot">
                  <option v-for="(label, slot) in PET_WARDROBE_SLOTS" :key="slot" :value="slot">{{ label }}</option>
                </select>
              </label>
              <label>
                <span class="wardrobe-admin-rarity-label">
                  Rzadkość <DuoPetRarityBadge :rarity="draft.rarity" aria-hidden="true" />
                </span>
                <select v-model="draft.rarity" :data-pet-rarity="draft.rarity">
                  <option v-for="(rarity, key) in PET_RARITIES" :key="key" :value="key">{{ rarity.label }}</option>
                </select>
              </label>
              <label>Cena w diamentach
                <input v-model.number="draft.priceDiamonds" type="number" min="0" step="1" required>
              </label>
              <label>Gatunek w podglądzie
                <select v-model="previewSpecies" :disabled="importing || saving" @change="previewStatus = 'loading'">
                  <option v-for="option in speciesOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
                </select>
              </label>
              <div v-if="draft.slot === 'pet_fur'" class="wardrobe-fur-colors">
                <label class="wardrobe-admin-toggle">
                  <span>Własna paleta dla wszystkich gatunków</span>
                  <input type="checkbox" role="switch" :checked="!!furColors" @change="setCustomFur">
                </label>
                <div v-if="furColors" class="wardrobe-fur-color-fields" role="group" aria-label="Kolory sierści">
                  <label v-for="{ index, label } in furColorFields" :key="index">
                    {{ label }}
                    <input v-model="furColors[index]" type="color">
                  </label>
                </div>
                <button v-else-if="draft.furTone" type="button" class="dn-button-secondary" @click="draft.furTone = undefined">
                  Przywróć naturalny kolor
                </button>
              </div>
              <div class="wardrobe-admin-toggles">
                <label class="wardrobe-admin-toggle">
                  <span>Przedmiot aktywny</span>
                  <input v-model="draft.active" type="checkbox" role="switch">
                </label>
                <label class="wardrobe-admin-toggle">
                  <span>Widoczny w sklepie</span>
                  <input v-model="shopVisible" type="checkbox" role="switch">
                </label>
                <label class="wardrobe-admin-toggle">
                  <span>Można kupić</span>
                  <input v-model="shopPurchasable" type="checkbox" role="switch">
                </label>
              </div>
            </div>
            <div class="wardrobe-admin-studio">
              <div v-if="editArt" class="wardrobe-admin-workbench">
                <h3>{{ draft.slot === 'pet_fur' ? 'Wzór sierści dla wybranego gatunku' : 'Grafika przedmiotu' }}</h3>
                <DuoAdminPetDrawing :key="draft.id + previewSpecies" v-model="editArt" :species="previewSpecies" v-model:importing="importing" :disabled="saving"
                  :fur-guide="active && draft.slot === 'pet_fur'" />
              </div>
              <div class="wardrobe-admin-preview">
                <h3>Podgląd na zwierzaku</h3>
                <div class="wardrobe-admin-stage">
                  <DuoPetCharacter v-if="active" ref="preview" :key="previewSpecies" :species="previewSpecies" :active="active" :outfit="previewOutfit" :items="previewItems"
                    :fur-colors="furColors ?? undefined"
                    @status="previewStatus = $event" />
                  <p v-if="previewStatus !== 'ready'" role="status">{{ previewStatus === 'error'
                    ? 'Podgląd jest niedostępny.' : 'Wczytywanie animacji…' }}</p>
                </div>
                <div class="wardrobe-editor-animations" role="group" aria-label="Animacje podglądu">
                  <button v-for="(label, animation) in animations" :key="animation" class="dn-button-secondary" type="button"
                    :disabled="previewStatus !== 'ready'" @click="preview?.trigger(animation)">{{ label }}</button>
                </div>
                <div v-if="editArt" class="wardrobe-editor-placement" role="group" aria-labelledby="wardrobe-placement-title">
                  <h4 id="wardrobe-placement-title">Położenie i rozmiar</h4>
                  <label>Poziom
                    <input v-model.number="editArt.x" type="range" min="0" max="1" step="0.005">
                  </label>
                  <label>Pion
                    <input v-model.number="editArt.y" type="range" min="0" max="1" step="0.005">
                  </label>
                  <label>Rozmiar
                    <input v-model.number="editArt.width" type="range" :min="PET_WARDROBE_LIMITS.minArtWidth"
                      :max="PET_WARDROBE_LIMITS.maxArtWidth" step="0.005">
                  </label>
                </div>
              </div>
            </div>
            <div class="wardrobe-admin-actions wardrobe-admin-edit-actions">
              <button class="dn-button-primary" type="submit" :disabled="loading || importing || bulkBusy || !!removalTarget || !canSave">
                {{ saving ? 'Zapisywanie…' : 'Zapisz przedmiot' }}
              </button>
              <button class="dn-button-secondary" type="button" @click="draft = undefined; removalTarget = undefined">Zamknij edycję</button>
              <button v-if="isExisting" class="dn-button-secondary wardrobe-admin-delete" type="button"
                @click="confirmRemoval(draft)">Usuń przedmiot</button>
            </div>
          </fieldset>
        </form>

        <form v-if="removalTarget" class="wardrobe-admin-removal" @submit.prevent="removeItem">
          <p>Usunąć „{{ removalTarget.label }}” z katalogu i garderób Gniazdek?</p>
          <div class="wardrobe-admin-actions">
            <button ref="cancelRemoval" class="dn-button-secondary" type="button" :disabled="saving"
              @click="removalTarget = undefined">Anuluj</button>
            <button class="dn-button-secondary wardrobe-admin-delete" type="submit" :disabled="grantControlsBusy || loading || importing">
              {{ saving ? 'Usuwanie…' : 'Potwierdź usunięcie' }}
            </button>
          </div>
        </form>
      </div>

      <section v-show="wardrobePane === 'grants'" class="wardrobe-admin-grants" aria-labelledby="admin-wardrobe-grants">
        <h3 id="admin-wardrobe-grants">Wybierz Gniazdko</h3>
        <DuoAdminWardrobePairs v-model:filters="accountFilters" :active="active && wardrobePane === 'grants'"
          :refresh-id="refreshId" :request="request" :disabled="grantControlsBusy" :filters-disabled="!!bulkRequest"
          :selected-pair-id="recipient?.pair.id"
          @select="findRecipient" @expired="emit('expired', $event)" @pending-filters="pendingAccountFilters = $event" />
        <p v-if="grantBusy && !recipient" class="wardrobe-admin-note" role="status">Wczytywanie garderoby Gniazdka…</p>
        <p v-if="grantError && !recipient" class="wardrobe-admin-error" role="alert">{{ grantError }}</p>
        <div v-if="recipient" class="wardrobe-admin-recipient">
          <div class="wardrobe-admin-recipient-heading">
            <h3 ref="recipientTitle" tabindex="-1">
              {{ recipient.partnership?.name || recipient.pair.name || 'Gniazdko' }}
            </h3>
            <p class="wardrobe-admin-note">{{ recipient.pair.members.map(member => member.name || member.email).filter(Boolean).join(' · ') }}</p>
          </div>
          <template v-if="recipient.partnership">
            <div class="wardrobe-admin-switch" role="group" aria-label="Operacja na garderobie Gniazdka">
              <button class="dn-button-secondary" type="button" :aria-pressed="grantAction === 'grant'"
                :disabled="grantControlsBusy" @click="selectGrantAction('grant')">Nadaj przedmioty</button>
              <button class="dn-button-secondary" type="button" :aria-pressed="grantAction === 'revoke'"
                :disabled="grantControlsBusy" @click="selectGrantAction('revoke')">Odbierz przedmioty</button>
            </div>
            <p v-if="grantError" class="wardrobe-admin-error" role="alert">{{ grantError }}</p>
            <p v-if="grantMessage" class="wardrobe-admin-note" role="status">{{ grantMessage }}</p>
            <DuoAdminWardrobeItemPicker :key="recipient.pair.id + grantAction" v-model="selectedItems"
              :items="pickerItems" :disabled="grantControlsBusy"
              :empty="grantAction === 'grant' ? 'Brak przedmiotów do nadania.' : 'Brak przedmiotów do odebrania.'">
              <template #actions>
                <div class="wardrobe-admin-actions">
                  <button v-if="selectedItems.length && !grantBusy" class="dn-button-secondary" type="button"
                    :disabled="grantControlsBusy" @click="selectedItems = []">Wyczyść wybór</button>
                  <button class="dn-button-primary" type="button" :disabled="grantControlsBusy || !selectedItems.length"
                    @click="changeSelectedGrants">
                    {{ grantBusy ? 'Przetwarzanie…' : grantAction === 'grant' ? 'Nadaj' : 'Odbierz' }}
                    <span v-if="!grantBusy">({{ selectedItems.length }})</span>
                  </button>
                </div>
              </template>
            </DuoAdminWardrobeItemPicker>
          </template>
          <p v-else class="wardrobe-admin-note">Garderoba tego Gniazdka jest niedostępna.</p>
        </div>
        <DuoNestDisclosure v-model:expanded="bulkExpanded" label="Operacje na wielu Gniazdkach"
          class="wardrobe-admin-group" trigger-class="wardrobe-admin-group-trigger dn-local-button-colors" :disabled="!!bulkRequest">
          <div v-if="bulkExpanded" class="wardrobe-admin-bulk">
            <DuoAdminWardrobeItemPicker v-show="!bulkRequest" v-model="selectedBulkItems" :items="items" single
              :disabled="grantControlsBusy || !!bulkRequest" empty="Brak przedmiotów w katalogu.">
              <template #actions>
                <div class="wardrobe-admin-actions">
                  <button class="dn-button-secondary" type="button"
                    :disabled="grantControlsBusy || !!bulkRequest || !bulkItem?.active || pendingAccountFilters"
                    @click="prepareBulkGrant('grant')">Nadaj według filtrów</button>
                  <button class="dn-button-secondary wardrobe-admin-delete" type="button"
                  :disabled="grantControlsBusy || !!bulkRequest || !bulkItem || pendingAccountFilters"
                  @click="prepareBulkGrant('revoke')">Odbierz według filtrów</button>
                </div>
              </template>
            </DuoAdminWardrobeItemPicker>
            <p v-if="pendingAccountFilters" class="wardrobe-admin-note">Zastosuj zmienione filtry w tabeli przed wykonaniem operacji.</p>
            <p v-else class="wardrobe-admin-note">
              Zakres operacji · {{ PET_WARDROBE_ACCOUNT_STATUSES[accountFilters.status] }}<span v-if="accountFilters.q"> · „{{ accountFilters.q }}”</span>
            </p>
            <form v-if="bulkRequest" class="wardrobe-admin-removal" @submit.prevent="changeAllGrants">
              <div v-if="!bulkRequest.started" class="wardrobe-admin-bulk-confirmation">
                <p>
                  {{ bulkRequest.action === 'grant' ? 'Nadać' : 'Odebrać' }} „{{ bulkRequest.item.label }}” parom pasującym do filtrów?
                </p>
                <p v-if="bulkRequest.action === 'revoke'" class="wardrobe-admin-note">Przedmiot zostanie też zdjęty z królików tych par.</p>
                <p class="wardrobe-admin-note">
                  {{ PET_WARDROBE_ACCOUNT_STATUSES[bulkRequest.filters.status] }}<span v-if="bulkRequest.filters.q"> · „{{ bulkRequest.filters.q }}”</span>
                </p>
              </div>
              <p v-else class="wardrobe-admin-note" role="status">Liczba Gniazdek objętych zmianą: {{ bulkRequest.changed }}.</p>
              <div class="wardrobe-admin-actions">
                <button class="dn-button-secondary" type="button" :disabled="bulkBusy"
                  @click="bulkRequest = undefined; bulkError = ''">{{ bulkRequest.started ? 'Zamknij' : 'Anuluj' }}</button>
                <button ref="bulkConfirmButton" class="dn-button-primary" type="submit" :disabled="grantControlsBusy">
                  {{ bulkBusy ? 'Przetwarzanie…' : bulkRequest.started ? 'Wznów' : 'Potwierdź' }}
                </button>
              </div>
            </form>
            <p v-if="bulkError" class="wardrobe-admin-error" role="alert">{{ bulkError }}</p>
            <p v-if="bulkMessage" class="wardrobe-admin-note" role="status">{{ bulkMessage }}</p>
          </div>
        </DuoNestDisclosure>
      </section>
    </template>
  </section>
</template>

<style scoped>
.wardrobe-admin { display: grid; gap: 20px; min-width: 0; }
.wardrobe-admin-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.wardrobe-admin h2, .wardrobe-admin h3 { font-family: var(--dn-serif); color: var(--dn-ink); margin: 0; }
.wardrobe-admin h2 { font-size: clamp(24px, 4vw, 32px); }
.wardrobe-admin h3 { font-size: 20px; overflow-wrap: anywhere; }
.wardrobe-admin-groups { display: grid; gap: 8px; min-width: 0; }
.wardrobe-admin-group {
  min-width: 0; border: 1px solid var(--dn-line); border-radius: 14px; background: var(--dn-bg);
}
.wardrobe-admin-group :deep(.wardrobe-admin-group-trigger) {
  min-height: 49px; padding: 8px 12px; border-radius: 13px; font-weight: 700; color: var(--dn-ink);
}
.wardrobe-admin-group[data-expanded="true"] :deep(.wardrobe-admin-group-trigger) { background: var(--dn-canvas); }
.wardrobe-admin-group :deep(.wardrobe-admin-group-trigger:focus-visible) {
  outline: 2px solid var(--dn-ink); outline-offset: 2px;
}
.wardrobe-admin-group-icon { flex: 0 0 auto; font-size: 18px; color: var(--dn-accent-ink); }
.wardrobe-admin-group-count {
  min-width: 23px; padding: 2px 6px; border-radius: 999px; background: var(--dn-cream);
  color: var(--dn-ink-soft); font-size: .75rem; text-align: center;
}
.wardrobe-admin-group-empty { margin: 0; padding: 12px; color: var(--dn-muted); font-size: .88rem; }
.wardrobe-admin-catalog {
  display: grid; gap: 10px; padding: 10px 12px 12px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 195px), 1fr));
}
.wardrobe-admin-item {
  display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 82px; padding: 10px;
  border-radius: 14px; border: 1px solid var(--pet-rarity-border, var(--dn-line));
  background: var(--pet-rarity-card, var(--dn-field)); color: var(--dn-ink);
  text-align: left; font: inherit; cursor: pointer;
}
.wardrobe-admin-item[aria-pressed="true"], .wardrobe-admin-item:focus-visible {
  outline: 2px solid var(--pet-rarity-ink, var(--dn-ink)); outline-offset: 1px;
}
.wardrobe-admin-item-info { min-width: 0; }
.wardrobe-admin-item-title, .wardrobe-admin-rarity-label { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 7px; }
.wardrobe-admin-item-title { min-width: 0; overflow-wrap: anywhere; }
.wardrobe-admin-item-title strong { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.wardrobe-admin-item small { display: block; margin-top: 3px; color: var(--dn-ink); opacity: .78; }
.wardrobe-admin-thumb {
  display: grid; place-items: center; width: 50px; height: 50px; padding: 4px; flex: 0 0 auto;
  border-radius: 10px; background: rgb(255 255 255 / .6);
}
.wardrobe-admin-thumb > * { width: 100%; height: 100%; object-fit: contain; }
.wardrobe-admin-catalog-pane { display: grid; gap: 20px; min-width: 0; }
.wardrobe-admin-switch { display: flex; flex-wrap: wrap; gap: 8px; }
.wardrobe-admin-switch button { min-height: 44px; border: 1px solid var(--dn-line); background: var(--dn-bg); }
.wardrobe-admin-switch button[aria-pressed="true"] { border-color: var(--dn-ink); background: var(--dn-cream); }
.wardrobe-admin-grants, .wardrobe-admin-edit fieldset, .wardrobe-admin-preview, .wardrobe-admin-workbench, .wardrobe-admin-recipient {
  display: grid; align-content: start; gap: 14px; min-width: 0;
}
.wardrobe-admin-edit {
  --wardrobe-editor-padding: clamp(12px, 2vw, 20px);
  min-width: 0;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  background: var(--dn-canvas);
}
.wardrobe-admin-edit .dn-button-primary { background: var(--dn-ink); color: var(--dn-bg); }
.wardrobe-admin-edit .dn-button-secondary { border: 1px solid var(--dn-line); background: var(--dn-bg); }
.wardrobe-admin-edit .dn-button-secondary:not(:disabled):hover { background: var(--dn-canvas); }
.wardrobe-admin-edit .dn-button-secondary:disabled { opacity: .5; }
.wardrobe-editor-header {
  padding: 14px var(--wardrobe-editor-padding);
  border-bottom: 1px solid var(--dn-line);
  background: var(--dn-cream);
  border-radius: 17px 17px 0 0;
}
.wardrobe-editor-header h3 { font-size: 24px; }
.wardrobe-admin-edit fieldset { padding: 0; margin: 0; border: 0; gap: 0; }
.wardrobe-admin-fields, .wardrobe-admin-studio {
  display: grid;
  gap: 14px;
  padding: var(--wardrobe-editor-padding);
}
.wardrobe-admin-fields {
  grid-template-columns: minmax(0, 2fr) repeat(3, minmax(0, 1fr));
  align-items: end;
  background: white;
  border-bottom: 1px solid var(--dn-line);
}
.wardrobe-admin-studio { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); align-items: start; }
.wardrobe-admin-workbench, .wardrobe-admin-preview { background: white; }
.wardrobe-admin-preview { position: sticky; top: 12px; }
.wardrobe-admin-preview:only-child { grid-column: 1 / -1; }
.wardrobe-admin-workbench, .wardrobe-admin-preview, .wardrobe-admin-recipient {
  padding: 14px; border: 1px solid var(--dn-line); border-radius: 16px;
}
.wardrobe-admin-bulk {
  display: grid; gap: 10px; min-width: 0; padding: 14px;
  border-top: 1px solid var(--dn-line);
}
.wardrobe-admin-bulk :is(p, .wardrobe-admin-bulk-confirmation) { overflow-wrap: anywhere; }
.wardrobe-admin-bulk-confirmation { display: grid; gap: 5px; min-width: 0; }
.wardrobe-admin-recipient h3:focus { outline-offset: 3px; }
.wardrobe-admin-recipient-heading { display: grid; gap: 4px; overflow-wrap: anywhere; }
.wardrobe-admin-fields label { display: grid; gap: 5px; font-weight: 700; font-size: .86rem; }
.wardrobe-admin-toggles { display: flex; flex-wrap: wrap; gap: 8px; grid-column: 1 / -1; }
.wardrobe-fur-colors { display: grid; gap: 8px; grid-column: 1 / -1; }
.wardrobe-fur-color-fields { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); }
.wardrobe-admin-fields .wardrobe-admin-toggle {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-height: 44px; padding: 6px 10px; border: 1px solid var(--dn-line); border-radius: 10px;
}
.wardrobe-admin-toggle input { width: 18px; height: 18px; margin: 0; accent-color: var(--dn-ink); }
.wardrobe-admin-fields input:not([type="checkbox"]), .wardrobe-admin-fields select { width: 100%; min-height: 44px; padding: 7px 10px; border: 1px solid var(--dn-line); border-radius: 10px; background: var(--dn-field); color: var(--dn-ink); font: inherit; }
.wardrobe-admin select[data-pet-rarity] {
  background: var(--pet-rarity-card, var(--dn-field)); border-color: var(--pet-rarity-border, var(--dn-line));
}
.wardrobe-admin-edit :is(input, select, button):focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.wardrobe-admin-edit select:disabled { color: var(--dn-ink); opacity: .64; }
.wardrobe-admin-stage {
  position: relative; width: 100%; max-width: 340px; justify-self: center; aspect-ratio: 1;
  border: 1px solid var(--dn-line); background: var(--dn-canvas); border-radius: 12px; overflow: hidden;
}
.wardrobe-admin-stage > :first-child { width: 100%; height: 100%; }
.wardrobe-admin-stage p { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; }
.wardrobe-editor-animations { display: flex; flex-wrap: wrap; gap: 6px; }
.wardrobe-editor-animations button { min-height: 40px; padding: 6px 10px; border-radius: 999px; font-size: .82rem; }
.wardrobe-editor-placement { display: grid; gap: 2px; padding-top: 12px; border-top: 1px solid var(--dn-line); }
.wardrobe-editor-placement h4 { margin: 0 0 4px; font-size: .93rem; }
.wardrobe-editor-placement label {
  display: grid; align-items: center; grid-template-columns: 70px minmax(0, 1fr); gap: 8px;
  font-size: .86rem; font-weight: 600;
}
.wardrobe-editor-placement input { width: 100%; min-height: 36px; margin: 0; accent-color: var(--dn-ink); }
.wardrobe-admin-actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.wardrobe-admin-actions button { min-height: 44px; }
.wardrobe-admin-edit-actions {
  padding: 12px var(--wardrobe-editor-padding);
  border-top: 1px solid var(--dn-line); border-radius: 0 0 17px 17px; background: white;
}
.wardrobe-admin-edit-actions .wardrobe-admin-delete { margin-inline-start: auto; }
.wardrobe-admin-note, .wardrobe-admin-error { margin: 0; font-size: .88rem; }
.wardrobe-admin > .wardrobe-admin-note[role="status"], .wardrobe-admin > .wardrobe-admin-error {
  padding: 10px 12px; border: 1px solid var(--dn-line); border-radius: 10px; background: var(--dn-field);
}
.wardrobe-admin-error { color: var(--dn-danger); }
.wardrobe-admin-delete { color: var(--dn-danger); }
.wardrobe-admin-removal {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
  padding: 10px 12px; border: 1px solid var(--dn-line); border-radius: 12px; background: var(--dn-field);
}
.wardrobe-admin-removal p { margin: 0; }
@media (max-width: 780px) {
  .wardrobe-admin-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 670px) {
  .wardrobe-admin-studio { grid-template-columns: minmax(0, 1fr); }
  .wardrobe-admin-preview { position: static; }
  .wardrobe-admin-edit-actions .wardrobe-admin-delete { margin-inline-start: 0; }
}
@media (max-width: 470px) {
  .wardrobe-admin-fields > :first-child, .wardrobe-admin-fields .wardrobe-admin-toggle { grid-column: 1 / -1; }
  .wardrobe-admin-edit-actions > button:first-child { flex-basis: 100%; }
}
</style>
