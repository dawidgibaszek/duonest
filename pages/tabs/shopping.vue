<template>
  <ion-page class="section-page section-page--shopping">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack />
    </ion-header>

    <ion-content class="shopping-content dn-refreshable">
      <!-- Native Pull-To-Refresh -->
      <ion-refresher slot="fixed" :disabled="Boolean(drag)" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>

      <main class="shopping-page">
        <header class="shopping-overview">
          <div>
            <DuoNestIcon name="shopping" tile class="shopping-hero-icon" />
            <h1>Zakupy</h1>
            <p>Wspólna lista zakupów</p>
          </div>
          <div class="shopping-tally">
            <strong>{{ remainingCount }}</strong>
            <span>Do kupienia</span>
          </div>
        </header>

        <div class="shopping-quick" data-no-swipe>
          <form class="shopping-quick-form" @submit.prevent="handleQuickAdd">
            <div class="shopping-quick-field">
              <input ref="quickInput" v-model="quickEntry" type="text" enterkeyhint="done" maxlength="135"
                aria-label="Dodaj produkt" placeholder="Dodaj np. mleko 2 l" autocomplete="off" />
              <button type="submit" class="shopping-quick-submit dn-local-button-colors"
                aria-label="Dodaj do listy" :disabled="!quickEntry.trim()">
                <ion-icon :icon="ioniconsAddOutline" aria-hidden="true" />
              </button>
            </div>
            <button type="button" class="shopping-filter dn-local-button-colors" :aria-expanded="showFilters"
              :aria-label="showFilters ? 'Ukryj wyszukiwanie i filtry' : 'Szukaj i filtruj produkty'"
              @click="toggleFilters">
              <ion-icon :icon="ioniconsSearchOutline" aria-hidden="true" />
              <span v-if="hasFilters" class="shopping-filter-dot" aria-hidden="true" />
            </button>
          </form>
          <p v-if="shoppingOffline || pendingShoppingCount" class="shopping-sync" role="status">
            <ion-icon :icon="shoppingOffline ? ioniconsCloudOfflineOutline : ioniconsSyncOutline" aria-hidden="true" />
            <span v-if="shoppingOffline">Bez połączenia<span v-if="pendingShoppingCount"> · zmiany w kolejce: {{ pendingShoppingCount }}</span></span>
            <span v-else>Synchronizowanie zmian: {{ pendingShoppingCount }}</span>
          </p>
          <div v-if="undo" class="shopping-undo">
            <span role="status">Kupione: {{ undo.title }}</span>
            <button type="button" class="dn-local-button-colors" @click="undoPurchase">Cofnij</button>
          </div>
          <span class="shopping-announcement" role="status">{{ quickAnnouncement }}</span>
        </div>

        <div class="shopping-list-actions" data-no-swipe>
          <button type="button" class="cat-chip shopping-new-category" :aria-expanded="showNewCategory"
            @click="toggleNewCategory">
            <ion-icon :icon="showNewCategory ? ioniconsCloseOutline : ioniconsAddOutline" aria-hidden="true" />
            {{ showNewCategory ? 'Anuluj' : 'Kategoria' }}
          </button>
          <form v-if="showNewCategory" class="shopping-category-form" @submit.prevent="saveNewCategory">
            <input ref="categoryInput" v-model="categoryDraft" aria-label="Nazwa kategorii"
              placeholder="Nazwa kategorii" maxlength="60" enterkeyhint="done" />
            <button type="submit" class="cat-chip" :disabled="!categoryDraft.trim()">Dodaj</button>
          </form>
        </div>

        <div v-if="showFilters || hasFilters" class="shopping-controls" data-no-swipe>
          <div v-if="showFilters" class="shopping-search-row">
            <ion-icon :icon="ioniconsSearchOutline" aria-hidden="true" />
            <input ref="searchInput" v-model="searchQuery" type="search" placeholder="Szukaj na liście"
              aria-label="Szukaj na liście zakupów" />
            <button v-if="searchQuery" type="button" class="search-clear-btn dn-input-clear"
              aria-label="Wyczyść wyszukiwanie" @click="searchQuery = ''">
              <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
            </button>
          </div>
          <div v-if="showFilters" class="category-select-scroll" role="group" aria-label="Filtr kategorii">
            <button v-for="name in filterOptions" :key="name" type="button" class="cat-chip"
              :aria-pressed="activeFilter === name" @click="activeFilter = name">{{ shoppingCategoryLabel(name) }}</button>
          </div>
          <button v-else type="button" class="cat-chip" @click="clearFilters">Wyczyść filtry</button>
        </div>

        <p id="shopping-drag-instructions" class="shopping-announcement">
          Przeciągnij uchwyt lub użyj strzałek w górę i w dół.
        </p>
        <div v-if="activeSections.length" ref="activeList" data-shopping-list>
          <TransitionGroup name="shopping-sections" tag="div" class="shopping-active-list">
          <section v-for="section in activeSections" :key="section.name" class="shopping-section"
            :class="sectionDragClasses(section.name)" :data-shopping-category="section.name">
            <header class="shopping-section-header">
              <form v-if="editingCategory === section.name" class="shopping-category-form" data-no-swipe
                @submit.prevent="saveCategoryName" @keydown.esc.stop.prevent="closeCategoryRename">
                <input v-model="renameDraft" data-shopping-category-name aria-label="Nowa nazwa kategorii"
                  maxlength="60" enterkeyhint="done" />
                <button type="submit" class="shopping-category-action dn-local-button-colors" aria-label="Zapisz nazwę"
                  :disabled="!renameDraft.trim()">
                  <ion-icon :icon="ioniconsCheckmarkOutline" aria-hidden="true" />
                </button>
                <button type="button" class="shopping-category-action dn-local-button-colors" aria-label="Anuluj zmianę nazwy"
                  @click="closeCategoryRename">
                  <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
                </button>
              </form>
              <template v-else>
                <h2 class="items-section-header">
                  {{ section.label }} <span class="shopping-count">{{ section.items.length }}</span>
                </h2>
                <div class="shopping-category-actions">
                  <button type="button" class="shopping-category-action dn-local-button-colors" data-no-swipe
                    data-shopping-category-rename :aria-label="`Zmień nazwę kategorii: ${section.label}`"
                    @click="startCategoryRename(section.name, section.label)">
                    <ion-icon :icon="ioniconsPencilOutline" aria-hidden="true" />
                  </button>
                  <button v-if="section.name !== uncategorizedShopping" type="button"
                    class="shopping-category-action shopping-remove-category dn-local-button-colors" data-no-swipe
                    :aria-label="`Usuń kategorię: ${section.label}`" @click="removeCategory(section.name)">
                    <ion-icon :icon="ioniconsTrashOutline" aria-hidden="true" />
                  </button>
                  <DuoShoppingGrip :label="section.label" data-shopping-category-grip
                    @pointerdown="startDrag($event, { kind: 'category', id: section.name, label: section.label })"
                    @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag"
                    @keydown="keyboardCategoryMove($event, section.name)" />
                </div>
              </template>
            </header>
            <TransitionGroup v-if="section.items.length" name="dn-list" tag="div" class="shopping-section-list"
              @before-leave="setLeavingShoppingRow($event, true)" @leave-cancelled="setLeavingShoppingRow($event, false)">
              <DuoShoppingRow v-for="item in section.items" :key="item.id" :item="item"
                :data-shopping-item="item.id" :class="itemDragClasses(item.id)"
                :pending="pendingShoppingIds.has(item.id)" @toggle="changePurchased(item)" @edit="openEditItem(item)"
                @remove="removeItem(item.id)">
                <template #grip>
                  <DuoShoppingGrip slot="end" :label="item.title" data-shopping-item-grip
                    @pointerdown="startDrag($event, { kind: 'item', id: item.id, label: item.title })"
                    @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag"
                    @keydown="keyboardItemMove($event, item.id, section.name)" />
                </template>
              </DuoShoppingRow>
            </TransitionGroup>
            <p v-else class="shopping-empty-category">Przenieś tutaj produkt</p>
          </section>
          </TransitionGroup>
        </div>

        <Teleport to="body">
          <div v-if="drag?.active" class="shopping-drag-preview section-page section-page--shopping" aria-hidden="true"
            :style="{ top: `${drag.y}px`, right: `max(8px, calc(100vw - ${drag.x}px + 24px))` }">{{ drag.label }}</div>
        </Teleport>

        <DuoListLoading v-if="!shoppingOffline && !shoppingItems.length && !listReady('shopping')" section="shopping" />
        <div v-else-if="!activeSections.length && !filteredCompletedItems.length" class="empty-state">
          <DuoNestIcon name="shopping" tile class="shopping-hero-icon" />
          <h2>{{ hasFilters ? 'Brak pasujących produktów' : 'Lista zakupów jest pusta' }}</h2>
          <p>{{ hasFilters ? 'Zmień kategorię lub wpisz inną nazwę.' : 'Dodaj pierwszy produkt w polu powyżej.' }}</p>
          <button v-if="hasFilters" type="button" class="cat-chip" @click="clearFilters">Wyczyść filtry</button>
        </div>

        <DuoNestDisclosure v-if="filteredCompletedItems.length" class="completed-wrapper">
          <template #summary>
            <ion-icon :icon="ioniconsCheckmarkDoneOutline" aria-hidden="true" />
            Kupione <span class="shopping-count">{{ filteredCompletedItems.length }}</span>
          </template>
          <button type="button" class="clear-btn dn-local-button-colors" @click="handleClearCompleted">
            {{ hasFilters ? 'Usuń widoczne' : 'Wyczyść kupione' }}
          </button>
          <div class="shopping-section-list">
            <DuoShoppingRow v-for="item in filteredCompletedItems" :key="item.id" :item="item"
              :pending="pendingShoppingIds.has(item.id)" @toggle="changePurchased(item)" @edit="openEditItem(item)"
              @remove="removeItem(item.id)" />
          </div>
        </DuoNestDisclosure>
      </main>
    </ion-content>

    <ion-modal
      :is-open="isEditModalOpen"
      @didDismiss="closeEditModal"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--shopping"
      :expand-to-scroll="false"
      :breakpoints="[0, 0.72, 0.92, 1]"
      :initial-breakpoint="0.72"
      :handle="true"
      data-no-swipe="true"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="shopping" tile class="shopping-sheet-icon" />
              <div class="dn-form-sheet-title-text">
                <h3 class="dn-form-sheet-title">Edytuj produkt</h3>
                <span class="dn-form-sheet-subtitle">Zmień nazwę, ilość lub kategorię</span>
              </div>
            </div>
            <button type="button" class="dn-form-sheet-close" @click="closeEditModal" aria-label="Zamknij">
              <ion-icon :icon="ioniconsCloseOutline" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding shopping-edit-content">
        <form class="shopping-edit-form" @submit.prevent="handleUpdateItem">
          <div class="form-group">
            <label class="form-label" for="shopping-edit-title">Nazwa produktu</label>
            <ion-input aria-label="Nazwa produktu"
              id="shopping-edit-title"
              v-model="editItemTitle"
              maxlength="100"
              class="custom-ion-input"
              :clear-input="true"
            />
          </div>

          <div class="form-group">
            <label class="form-label" for="shopping-edit-quantity">Ilość</label>
            <ion-input aria-label="Ilość"
              id="shopping-edit-quantity"
              v-model="editItemQuantity"
              maxlength="30"
              placeholder="np. 2 l, 500 g, 1 opak."
              class="custom-ion-input"
              :clear-input="true"
            />
          </div>

          <div class="form-group">
            <span class="form-label">Kategoria</span>
            <div class="category-select-scroll" role="group" aria-label="Kategoria produktu">
              <button
                v-for="cat in categories"
                :key="cat.name"
                type="button"
                class="cat-chip"
                :aria-pressed="editItemCategory === cat.name"
                @click="editItemCategory = cat.name; editCategoryChosen = true"
              >
                <DuoIcon :name="'cat-' + cat.key" :size="14" aria-hidden="true" />
                <span>{{ shoppingCategoryLabel(cat.name) }}</span>
              </button>
            </div>
          </div>

          <button type="submit" class="dn-button-primary shopping-save dn-local-button-colors" :disabled="isUpdatingItem">
            <ion-spinner v-if="isUpdatingItem" name="crescent" style="width: 18px; height: 18px;" />
            <ion-icon v-else :icon="ioniconsCheckmarkOutline" />
            <span>Zapisz zmiany</span>
          </button>
          <button type="button" class="shopping-remove-product dn-local-button-colors" @click="removeEditedItem">
            Usuń produkt
          </button>
        </form>
      </ion-content>
    </ion-modal>
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onUnmounted, watch } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import { ionRefresh } from '~/utils/ionRefresh'
import type { ShoppingItem } from '~/types/duo'
import { useConfirm } from '~/composables/useConfirm'
import { compareShoppingPosition, normalizeShoppingText, parseShoppingEntry, shoppingDepartments, uncategorizedShopping } from '~/utils/shoppingList'
import { useShoppingDrag, type ShoppingDrop } from '~/composables/useShoppingDrag'
import DuoIcon from '~/components/DuoIcon.vue'

const {
  shoppingItems, pendingShoppingCount, pendingShoppingIds, shoppingOffline, addShoppingItem, updateShoppingItem,
  toggleShoppingItem, deleteShoppingItem, clearCompletedShopping, initFirebaseSync, listReady, triggerToast, suggestedShoppingCategory,
  shoppingCategories, definedShoppingCategories, shoppingCategoryLabel, addShoppingCategory, renameShoppingCategory,
  deleteShoppingCategory, moveShoppingCategory, moveShoppingItem
} = useDuoState()

const { confirm } = useConfirm()
const categories = computed(() => shoppingCategories.value.map(name =>
  shoppingDepartments.find(category => category.name === name) ?? { name, key: 'other', tone: 'sky' }))
const quickEntry = ref('')
const quickInput = ref<HTMLInputElement>()
const quickAnnouncement = ref('')
const showFilters = ref(false)
const searchInput = ref<HTMLInputElement>()
const searchQuery = ref('')
const activeFilter = ref('Wszystkie')
const activeList = ref<HTMLElement>()
const categoryInput = ref<HTMLInputElement>()
const showNewCategory = ref(false)
const categoryDraft = ref('')
const editingCategory = ref<string>()
const renameDraft = ref('')
const isEditModalOpen = ref(false)
const editingItemId = ref<string | null>(null)
const editItemTitle = ref('')
const editItemQuantity = ref('')
const editItemCategory = ref<string>(uncategorizedShopping)
const editCategoryChosen = ref(false)
const isUpdatingItem = ref(false)
const undo = ref<{ id: string; title: string; update?: string }>()
let undoTimer: ReturnType<typeof setTimeout> | undefined

onUnmounted(() => clearTimeout(undoTimer))

const departmentFor = (item: ShoppingItem) => item.category || uncategorizedShopping
const hasFilters = computed(() => Boolean(searchQuery.value.trim()) || activeFilter.value !== 'Wszystkie')
const remainingCount = computed(() => shoppingItems.value.filter(item => !item.is_completed).length)
const filterOptions = computed(() => {
  const names = new Set([...shoppingItems.value.map(departmentFor), ...definedShoppingCategories.value])
  if (activeFilter.value !== 'Wszystkie') names.add(activeFilter.value)
  return ['Wszystkie', ...shoppingCategories.value.filter(name => names.delete(name)), ...names]
})

const visibleItems = computed(() => {
  const search = normalizeShoppingText(searchQuery.value)
  return shoppingItems.value.filter(item => {
    const department = departmentFor(item)
    return (activeFilter.value === 'Wszystkie' || activeFilter.value === department) &&
      (!search || normalizeShoppingText(`${item.title} ${shoppingCategoryLabel(department)} ${item.quantity || ''}`).includes(search))
  })
})
const activeSections = computed(() => {
  const sections = new Map<string, ShoppingItem[]>()
  for (const item of visibleItems.value) {
    if (item.is_completed) continue
    const name = departmentFor(item)
    const group = sections.get(name)
    if (group) group.push(item)
    else sections.set(name, [item])
  }
  return shoppingCategories.value.flatMap(name => {
    const items = sections.get(name)
    const showEmpty = !searchQuery.value.trim() && (activeFilter.value === name ||
      activeFilter.value === 'Wszystkie' && definedShoppingCategories.value.includes(name))
    return items || showEmpty ? [{ name, label: shoppingCategoryLabel(name), items: items?.sort(compareShoppingPosition) ?? [] }] : []
  })
})
const filteredCompletedItems = computed(() => visibleItems.value.filter(item => item.is_completed))

const toggleNewCategory = async () => {
  showNewCategory.value = !showNewCategory.value
  if (showNewCategory.value) {
    await nextTick()
    categoryInput.value?.focus()
  }
}

const saveNewCategory = () => {
  if (!addShoppingCategory(categoryDraft.value)) return
  categoryDraft.value = ''
  showNewCategory.value = false
  clearFilters()
}

watch(shoppingCategories, names => {
  if (!names.includes(activeFilter.value)) activeFilter.value = 'Wszystkie'
  if (!names.includes(editItemCategory.value)) {
    editItemCategory.value = uncategorizedShopping
    editCategoryChosen.value = false
  }
})

const removeCategory = async (category: string) => {
  if (!await confirm({
    title: 'Usunąć kategorię?', itemHighlight: shoppingCategoryLabel(category),
    message: `Wszystkie produkty, również kupione, trafią do „${shoppingCategoryLabel(uncategorizedShopping)}”.`,
    type: 'danger', confirmText: 'Usuń'
  })) return
  if (deleteShoppingCategory(category)) triggerToast('Usunięto kategorię', { type: 'shopping' })
}

const startCategoryRename = async (category: string, label: string) => {
  editingCategory.value = category
  renameDraft.value = label
  await nextTick()
  const field = activeList.value?.querySelector<HTMLInputElement>('[data-shopping-category-name]')
  field?.focus()
  field?.select()
}

const closeCategoryRename = () => {
  const category = editingCategory.value
  editingCategory.value = undefined
  renameDraft.value = ''
  if (category) void nextTick(() => activeList.value?.querySelector<HTMLElement>(
    `[data-shopping-category="${CSS.escape(category)}"] [data-shopping-category-rename]`)?.focus())
}

const saveCategoryName = () => {
  if (editingCategory.value && renameShoppingCategory(editingCategory.value, renameDraft.value)) closeCategoryRename()
}

function dropItem(id: string, drop: ShoppingDrop) {
  const first = activeSections.value.find(section => section.name === drop.category)?.items[0]
  return moveShoppingItem(id, drop.category, drop.item ?? first?.id, drop.after)
}

const { drag, start: startDrag, move: moveDrag, end: endDrag, cancel: cancelDrag } = useShoppingDrag((source, drop) => {
  if (source.kind === 'category') moveShoppingCategory(source.id, drop.category, drop.after)
  else dropItem(source.id, drop)
})

const sectionDragClasses = (name: string) => {
  const current = drag.value
  const target = current?.active && current.drop?.category === name && !current.drop.item
  return {
    'shopping-drag-source': current?.active && current.kind === 'category' && current.id === name,
    'shopping-drop-before': target && !current.drop?.after,
    'shopping-drop-after': target && current.drop?.after
  }
}

const itemDragClasses = (id: string) => {
  const current = drag.value
  const target = current?.active && current.drop?.item === id
  return {
    'shopping-drag-source': current?.active && current.kind === 'item' && current.id === id,
    'shopping-drop-before': target && !current.drop?.after,
    'shopping-drop-after': target && current.drop?.after
  }
}

const setLeavingShoppingRow = (element: Element, leaving: boolean) => {
  element.toggleAttribute('inert', leaving)
  if (leaving) element.setAttribute('aria-hidden', 'true')
  else element.removeAttribute('aria-hidden')
}

const keyboardDirection = (event: KeyboardEvent) => {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return 0
  event.preventDefault()
  return event.key === 'ArrowUp' ? -1 : 1
}

const keyboardCategoryMove = (event: KeyboardEvent, name: string) => {
  const direction = keyboardDirection(event)
  if (!direction) return
  const index = activeSections.value.findIndex(section => section.name === name)
  const target = activeSections.value[index + direction]
  if (!target || !moveShoppingCategory(name, target.name, direction > 0)) return
  void nextTick(() => activeList.value?.querySelector<HTMLElement>(
    `[data-shopping-category="${CSS.escape(name)}"] [data-shopping-category-grip]`)?.focus())
}

const keyboardItemMove = (event: KeyboardEvent, id: string, name: string) => {
  const direction = keyboardDirection(event)
  if (!direction) return
  const sectionIndex = activeSections.value.findIndex(section => section.name === name)
  const section = activeSections.value[sectionIndex]
  const itemIndex = section?.items.findIndex(item => item.id === id) ?? -1
  const neighbor = section?.items[itemIndex + direction]
  const nextSection = activeSections.value[sectionIndex + direction]
  const edgeItem = direction > 0 ? nextSection?.items[0] : nextSection?.items.at(-1)
  const moved = neighbor ? moveShoppingItem(id, name, neighbor.id, direction > 0)
    : nextSection && moveShoppingItem(id, nextSection.name, edgeItem?.id, direction < 0)
  if (moved) void nextTick(() => activeList.value?.querySelector<HTMLElement>(
    `[data-shopping-item="${CSS.escape(id)}"]:not([inert]) [data-shopping-item-grip]`)?.focus())
}

const toggleFilters = async () => {
  showFilters.value = !showFilters.value
  if (showFilters.value) {
    await nextTick()
    searchInput.value?.focus({ preventScroll: true })
  }
}
const clearFilters = () => {
  searchQuery.value = ''
  activeFilter.value = 'Wszystkie'
}

const handleQuickAdd = () => {
  const { title, quantity } = parseShoppingEntry(quickEntry.value)
  if (!title) return
  const department = suggestedShoppingCategory(title)
  if (!addShoppingItem(title, quantity)) return
  if (activeFilter.value !== 'Wszystkie' && activeFilter.value !== department) activeFilter.value = 'Wszystkie'
  if (searchQuery.value && !normalizeShoppingText(`${title} ${shoppingCategoryLabel(department)} ${quantity}`).includes(normalizeShoppingText(searchQuery.value))) {
    searchQuery.value = ''
  }
  quickAnnouncement.value = `Dodano ${title}`
  quickEntry.value = ''
  quickInput.value?.focus({ preventScroll: true })
}

const openEditItem = (item: ShoppingItem) => {
  editingItemId.value = item.id
  editItemTitle.value = item.title
  editItemQuantity.value = item.quantity || ''
  editItemCategory.value = departmentFor(item)
  editCategoryChosen.value = false
  isEditModalOpen.value = true
}
const closeEditModal = () => { isEditModalOpen.value = false }

const handleUpdateItem = () => {
  const id = editingItemId.value
  if (!id || isUpdatingItem.value) return
  const cleanTitle = editItemTitle.value.trim().slice(0, 100)
  if (!cleanTitle) {
    triggerToast('Wpisz nazwę produktu', { type: 'warning' })
    return
  }
  isUpdatingItem.value = true
  try {
    if (updateShoppingItem(id, {
      title: cleanTitle, quantity: editItemQuantity.value.trim().slice(0, 30) || null, category: editItemCategory.value
    }, editCategoryChosen.value)) closeEditModal()
  } finally {
    isUpdatingItem.value = false
  }
}

const changePurchased = (item: ShoppingItem) => {
  if (!toggleShoppingItem(item.id, !item.is_completed)) return
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(15)
  if (item.is_completed) {
    if (undo.value?.id === item.id) undo.value = undefined
    return
  }
  clearTimeout(undoTimer)
  undo.value = { id: item.id, title: item.title, update: shoppingItems.value.find(row => row.id === item.id)?.updated_at }
  undoTimer = setTimeout(() => { undo.value = undefined }, 7000)
}
const undoPurchase = () => {
  if (undo.value) toggleShoppingItem(undo.value.id, false, undo.value.update)
  clearTimeout(undoTimer)
  undo.value = undefined
}
const removeItem = (id: string) => {
  if (!deleteShoppingItem(id)) return
  if (undo.value?.id === id) undo.value = undefined
  triggerToast('Usunięto produkt', { type: 'shopping' })
}
const removeEditedItem = async () => {
  const id = editingItemId.value
  if (!id || !await confirm({
    title: 'Usunąć produkt?', message: 'Produkt zniknie ze wspólnej listy zakupów.', itemHighlight: editItemTitle.value,
    type: 'danger', confirmText: 'Usuń'
  })) return
  removeItem(id)
  closeEditModal()
}
const handleClearCompleted = async () => {
  const ids = filteredCompletedItems.value.map(item => item.id)
  if (!ids.length || !await confirm({
    title: 'Wyczyścić kupione produkty?',
    message: `Z listy zniknie ${ids.length} wybranych pozycji.`, type: 'danger', confirmText: 'Usuń'
  })) return
  if (clearCompletedShopping(ids)) {
    if (undo.value && ids.includes(undo.value.id)) undo.value = undefined
    triggerToast('Usunięto wybrane produkty', { type: 'shopping' })
  }
}
const handleRefresh = ionRefresh(async () => {
  if (!shoppingOffline.value) await initFirebaseSync('shopping')
})
</script>

<style scoped>
.shopping-content { --background: var(--dn-canvas); }

.shopping-page {
  display: grid;
  gap: 18px;
  max-width: 640px;
  margin-inline: auto;
  padding: 14px clamp(12px, 4vw, 24px) 18px;
}
.shopping-overview {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: clamp(16px, 5vw, 24px);
  border: 1px solid var(--dn-line);
  border-radius: 30px 30px 22px 30px;
  background: linear-gradient(135deg, var(--dn-section-tile), var(--dn-bg));
}
.shopping-overview h1 {
  margin: 7px 0 3px;
  color: var(--dn-ink);
  font: 600 clamp(32px, 8vw, 42px)/1.02 var(--dn-serif);
  letter-spacing: -0.035em;
}
.shopping-overview p {
  margin: 0;
  color: var(--dn-muted);
  font-size: 13px;
}
.shopping-overview .shopping-hero-icon { background: var(--dn-bg); }
.shopping-tally {
  display: grid;
  justify-items: center;
  gap: 4px;
  min-width: 80px;
  padding: 12px 8px;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  background: var(--dn-bg);
  color: var(--dn-muted);
  font-size: 12px;
}
.shopping-tally strong {
  color: var(--dn-ink);
  font-size: 27px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.shopping-filter,
.shopping-quick-submit {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 19px;
  cursor: pointer;
}
.shopping-filter[aria-expanded="true"] { background: var(--dn-accent); }
.shopping-filter-dot {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dn-accent-ink);
}
.shopping-quick {
  position: sticky;
  z-index: 3;
  top: 0;
  display: grid;
  gap: 6px;
  min-width: 0;
  padding-block: 4px 8px;
  background: var(--dn-canvas);
}
ion-app[data-dn-keyboard] .shopping-quick:not(:focus-within) {
  position: static;
}
.shopping-quick-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px;
  align-items: center;
  gap: 8px;
}
.shopping-announcement {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.shopping-quick-field,
.shopping-search-row {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 52px;
  padding-inline: 12px 4px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  background: var(--dn-bg);
  color: var(--dn-ink-soft);
}
.shopping-search-row { gap: 8px; }
.shopping-quick-field input,
.shopping-search-row input {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--dn-ink);
  font: inherit;
  font-size: 16px;
}
.shopping-quick-submit {
  border: 0;
  background: var(--dn-accent-ink);
  color: var(--dn-bg);
}
.shopping-quick-submit:disabled { background: var(--dn-accent); color: var(--dn-accent-ink); cursor: default; }
.shopping-quick-field:focus-within,
.shopping-search-row:focus-within,
.custom-ion-input:focus-within { border-color: var(--dn-accent-ink); }
.shopping-search-row input::-webkit-search-cancel-button { display: none; }
.shopping-sync {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 2px;
  color: var(--dn-ink-soft);
  font-size: 12px;
  font-weight: 650;
}
.shopping-undo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 6px 0 12px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.shopping-undo button,
.shopping-remove-product {
  min-height: 44px;
  padding: 0 8px;
  border-radius: 8px;
  background: transparent;
  color: var(--dn-accent-ink);
  font: inherit;
  font-weight: 750;
  cursor: pointer;
}
.shopping-remove-product { color: var(--dn-danger); }

.shopping-controls { display: grid; gap: 6px; min-width: 0; justify-items: start; }
.shopping-search-row { width: 100%; }
.search-clear-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 10px;
  font-size: 17px;
  cursor: pointer;
}
.category-select-scroll {
  display: flex;
  gap: 6px;
  width: 100%;
  min-width: 0;
  overflow-x: auto;
  padding: 3px 3px 7px;
}
.cat-chip {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 5px 11px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
}
.cat-chip[aria-pressed="true"] { border-color: var(--dn-accent-ink); }
.cat-chip > .duo-icon { color: var(--dn-accent-ink); }
.shopping-list-actions { display: grid; justify-items: start; gap: 8px; min-width: 0; }
.shopping-category-form { display: flex; width: 100%; gap: 6px; }
.shopping-category-form input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--dn-field-line);
  border-radius: 12px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font: inherit;
  font-size: 16px;
}
.shopping-new-category, .shopping-category-form > button { min-height: 44px; }
.shopping-active-list { display: grid; gap: 12px; min-width: 0; }
.shopping-section-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.shopping-category-actions { display: flex; flex: none; align-items: center; }
.shopping-category-action {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--dn-accent-ink);
  font-size: 17px;
  cursor: pointer;
}
.shopping-category-action[type='submit'] { background: var(--dn-accent); }
.shopping-remove-category { color: var(--dn-danger); }
.shopping-category-action:disabled { opacity: 0.5; cursor: default; }
.items-section-header {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 0 3px;
  min-width: 0;
  color: var(--dn-ink);
  font-size: 16px;
  font-weight: 750;
  overflow-wrap: anywhere;
}
.shopping-count {
  min-width: 22px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.shopping-section-list {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--dn-line);
  border-radius: 15px;
  background: var(--dn-bg);
}
.shopping-empty-category {
  margin: 0;
  padding: 10px 12px;
  border: 1px dashed var(--dn-field-line);
  border-radius: 12px;
  color: var(--dn-ink-soft);
  font-size: 13px;
}
.shopping-section, .shopping-drop-before, .shopping-drop-after { position: relative; }
.shopping-drag-source { opacity: 0.48; }
.shopping-drop-before::after, .shopping-drop-after::after {
  position: absolute;
  z-index: 3;
  inset-inline: 5px;
  height: 3px;
  border-radius: 2px;
  background: var(--dn-accent-ink);
  pointer-events: none;
  content: '';
}
.shopping-drop-before::after { top: 0; }
.shopping-drop-after::after { bottom: 0; }
.shopping-drag-preview {
  position: fixed;
  z-index: 1100;
  transform: translateY(-50%);
  max-width: min(60vw, 300px);
  padding: 8px 12px;
  overflow: hidden;
  border: 1px solid var(--dn-accent-ink);
  border-radius: 10px;
  box-shadow: 0 6px 16px color-mix(in srgb, var(--dn-accent-ink) 18%, transparent);
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
.completed-wrapper {
  padding: 0 10px;
  border: 1px solid var(--dn-line);
  border-radius: 15px;
  background: var(--dn-bg);
}
.completed-wrapper :deep(.nest-disclosure-trigger) {
  min-height: 48px;
  color: var(--dn-ink);
  font-size: 15px;
  font-weight: 700;
}
.completed-wrapper .shopping-section-list { margin-bottom: 10px; }
.clear-btn {
  display: block;
  min-height: 44px;
  margin-inline-start: auto;
  padding: 0 8px;
  background: transparent;
  color: var(--dn-ink-soft);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.empty-state {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 24px 12px;
  text-align: center;
}
.shopping-hero-icon { font-size: 24px; }
.empty-state h2 { margin: 2px 0 0; font-size: 17px; }
.empty-state p { margin: 0; color: var(--dn-ink-soft); font-size: 13px; }

.shopping-sheet-icon { font-size: 21px; }
.shopping-edit-content { --background: var(--dn-canvas); }
.shopping-edit-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.shopping-edit-form .form-group { min-width: 0; }
.shopping-edit-form .category-select-scroll { box-sizing: border-box; }
.shopping-save { background: var(--dn-ink); color: var(--dn-bg); }
.custom-ion-input {
  --background: var(--dn-bg);
  --padding-start: 12px;
  --padding-end: 10px;
  min-width: 0;
  min-height: 48px;
  border: 1px solid var(--dn-field-line);
  border-radius: 15px;
  overflow: hidden;
  font-size: 16px;
}
.shopping-search-row:focus-within,
.custom-ion-input:focus-within {
  border-color: var(--dn-accent-ink);
  box-shadow: 0 0 0 2px var(--dn-accent);
}
button:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 1px; }

@media (prefers-reduced-motion: no-preference) {
  .shopping-section,
  :deep(.shopping-list-row:not(.dn-list-move, .dn-list-enter-active, .dn-list-leave-active)) { transition: opacity 0.16s ease; }
  .shopping-sections-move { transition: transform 0.24s cubic-bezier(0.2, 0.75, 0.3, 1), opacity 0.16s ease; }
  .shopping-drag-preview { animation: shopping-lift 0.16s cubic-bezier(0.2, 0.75, 0.3, 1); }
  .dn-completing,
  .dn-check-pop { animation-duration: 0.32s; }
}
@keyframes shopping-lift {
  from { opacity: 0; transform: translateY(-50%) scale(0.94); }
  to { opacity: 1; transform: translateY(-50%) scale(1); }
}
</style>
