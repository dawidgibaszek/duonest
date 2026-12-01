<template>
  <ion-page class="section-page section-page--shopping">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack />
    </ion-header>

    <ion-content class="shopping-content">
      <!-- Native Pull-To-Refresh -->
      <ion-refresher slot="fixed" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>

      <main class="shopping-page">
        <header class="shopping-overview">
          <div class="shopping-overview-copy">
            <DuoNestIcon name="shopping" tile class="shopping-hero-icon" />
            <h1>Zakupy</h1>
            <p>Wspólna lista zakupów</p>
          </div>
          <div
            class="shopping-progress"
            role="progressbar"
            aria-label="Kupione produkty"
            :aria-valuetext="`${boughtCount} z ${shoppingItems.length} kupionych`"
            :aria-valuenow="boughtPercent"
            :style="{ '--shopping-progress': boughtPercent + '%' }"
          >
            <span aria-hidden="true"><strong>{{ boughtCount }}/{{ shoppingItems.length }}</strong>Kupione</span>
          </div>
          <button type="button" class="dn-button-primary shopping-add" @click="isAddSheetOpen = true">
            <ion-icon :icon="ioniconsAddOutline" aria-hidden="true" />
            Dodaj produkt
          </button>
        </header>

        <div class="shopping-controls" data-no-swipe>
          <div class="shopping-search-row">
            <ion-icon :icon="ioniconsSearchOutline" aria-hidden="true" />
            <input
              v-model="searchQuery"
              type="search"
              placeholder="Szukaj produktów..."
              aria-label="Szukaj produktów na liście zakupów"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="search-clear-btn dn-input-clear"
              aria-label="Wyczyść wyszukiwanie"
              @click="searchQuery = ''"
            >
              <ion-icon :icon="ioniconsCloseOutline" />
            </button>
          </div>
          <div class="category-select-scroll" role="group" aria-label="Filtr kategorii">
            <button
              v-for="cat in categories"
              :key="cat.key"
              type="button"
              class="cat-chip"
              :aria-pressed="activeFilter === cat.name"
              @click="activeFilter = cat.name"
            >
              <DuoIcon :name="'cat-' + cat.key" :size="15" aria-hidden="true" />
              {{ cat.name }}
            </button>
          </div>
        </div>

        <!-- ACTIVE SHOPPING LIST WITH SWIPE TO COMPLETE & DELETE -->
        <div class="shopping-list-wrapper" v-if="filteredActiveItems.length > 0">
          <h2 class="items-section-header">Do kupienia <span class="shopping-count">{{ filteredActiveItems.length }}</span></h2>
          <TransitionGroup name="dn-list" tag="div" class="shopping-transition-container">
            <ion-item-sliding
              v-for="item in filteredActiveItems"
              :key="item.id"
              :class="{
                'dn-completing': completingItemIds.has(item.id),
                'dn-just-added': justAddedItemId === item.id
              }"
            >
              <!-- Swipe RIGHT gesture (side="start"): Mark as bought -->
              <ion-item-options side="start" @ionSwipe="handleSwipeComplete(item.id)">
                <ion-item-option color="success" :expandable="true" @click="handleSwipeComplete(item.id)">
                  <ion-icon slot="icon-only" :icon="ioniconsCheckmarkDoneOutline" />
                </ion-item-option>
              </ion-item-options>

              <ion-item class="shopping-item" :class="{ completed: item.is_completed }" lines="none">
                <!-- Custom Interactive Animated Checkbox -->
                <button
                  slot="start"
                  type="button"
                    class="dn-checkbox-btn dn-local-button-colors"
                  :class="{ checked: item.is_completed || completingItemIds.has(item.id) }"
                  :aria-label="item.is_completed ? 'Odznacz produkt' : 'Oznacz jako kupione'"
                  @click.stop="animatedToggleShoppingItem(item.id, item.is_completed)"
                >
                  <ion-icon
                    :icon="ioniconsCheckmarkOutline"
                    class="dn-check-icon"
                    :class="{ 'dn-check-pop': completingItemIds.has(item.id) }"
                  />
                </button>

                <div class="shopping-item-content" @click="openEditItem(item)">
                  <div class="item-title-row">
                    <span
                      class="item-title"
                      :class="{
                        strike: item.is_completed,
                        'dn-strike-animated': completingItemIds.has(item.id)
                      }"
                    >
                      {{ item.title }}
                    </span>
                    <span class="item-qty-tag" v-if="item.quantity">
                      {{ /^\d+$/.test(item.quantity) ? `×${item.quantity}` : item.quantity }}
                    </span>
                  </div>
                  <div class="item-meta">
                    <span class="item-category-tag" :data-tone="getCategory(item.category).tone">
                      <DuoIcon :name="'cat-' + getCategory(item.category).key" :size="13" aria-hidden="true" />
                      <span>{{ item.category }}</span>
                    </span>
                    <span
                      class="item-author-badge"
                      v-if="item.added_by"
                    >
                      {{ item.added_by === currentUser?.id ? 'Ty' : (partnerDisplayName) }}
                    </span>
                  </div>
                </div>

                <div slot="end" class="item-actions-cluster">
                  <button
                    type="button"
                    class="item-action-btn edit-btn"
                    :aria-label="`Edytuj ${item.title}`"
                    @click.stop="openEditItem(item)"
                  >
                    <ion-icon :icon="ioniconsCreateOutline" />
                  </button>
                  <button
                    type="button"
                    class="item-action-btn delete-btn"
                    :aria-label="`Usuń ${item.title}`"
                    @click.stop="animatedDeleteShoppingItem(item.id)"
                  >
                    <ion-icon :icon="ioniconsTrashOutline" />
                  </button>
                </div>
              </ion-item>

              <!-- Swipe LEFT gesture (side="end"): Delete -->
              <ion-item-options side="end" @ionSwipe="handleSwipeDelete(item.id)">
                <ion-item-option color="danger" :expandable="true" @click="handleSwipeDelete(item.id)">
                  <ion-icon slot="icon-only" :icon="ioniconsTrashOutline" />
                </ion-item-option>
              </ion-item-options>
            </ion-item-sliding>
          </TransitionGroup>
        </div>

        <div class="empty-state" v-else-if="filteredCompletedItems.length === 0">
          <DuoNestIcon name="shopping" tile class="shopping-hero-icon" />
          <h2>{{ hasFilters ? 'Brak pasujących produktów' : 'Lista zakupów jest pusta' }}</h2>
          <p>{{ hasFilters ? 'Zmień kategorię lub wpisz inną nazwę.' : 'Dodaj pierwszy produkt do wspólnej listy.' }}</p>
        </div>

        <!-- COMPLETED SECTION -->
        <DuoNestDisclosure v-if="filteredCompletedItems.length > 0" class="completed-wrapper">
          <template #summary>
            <span class="shopping-icon" data-tone="mint">
              <ion-icon :icon="ioniconsCheckmarkDoneOutline" aria-hidden="true" />
            </span>
            Kupione <span class="shopping-count">{{ filteredCompletedItems.length }}</span>
          </template>
          <div class="completed-list-wrapper">
            <button type="button" class="clear-btn" @click="handleClearCompleted">
              Usuń widoczne
            </button>
            <TransitionGroup name="dn-list" tag="div" class="shopping-transition-container">
              <ion-item-sliding
                v-for="item in filteredCompletedItems"
                :key="item.id"
              >
                <!-- Swipe RIGHT gesture (side="start"): Restore to active -->
                <ion-item-options side="start" @ionSwipe="handleSwipeRestore(item.id)">
                  <ion-item-option color="primary" :expandable="true" @click="handleSwipeRestore(item.id)">
                    <ion-icon slot="icon-only" :icon="ioniconsArrowUndoOutline" />
                  </ion-item-option>
                </ion-item-options>

                <ion-item class="shopping-item completed" lines="none">
                  <button
                    slot="start"
                    type="button"
                    class="dn-checkbox-btn dn-local-button-colors checked"
                    aria-label="Przywróć produkt do listy"
                    @click.stop="animatedToggleShoppingItem(item.id, true)"
                  >
                    <ion-icon :icon="ioniconsCheckmarkOutline" class="dn-check-icon" />
                  </button>

                  <div class="shopping-item-content" @click="animatedToggleShoppingItem(item.id, true)">
                    <div class="item-title-row">
                      <span class="item-title strike">{{ item.title }}</span>
                      <span class="item-qty-tag strike" v-if="item.quantity">{{ /^\d+$/.test(item.quantity) ? `×${item.quantity}` : item.quantity }}</span>
                    </div>
                  </div>

                  <div slot="end" class="item-actions-cluster">
                    <button
                      type="button"
                      class="item-action-btn delete-btn"
                      :aria-label="`Usuń ${item.title}`"
                      @click.stop="animatedDeleteShoppingItem(item.id)"
                    >
                      <ion-icon :icon="ioniconsTrashOutline" />
                    </button>
                  </div>
                </ion-item>

                <!-- Swipe LEFT gesture (side="end"): Delete -->
                <ion-item-options side="end" @ionSwipe="handleSwipeDelete(item.id)">
                  <ion-item-option color="danger" :expandable="true" @click="handleSwipeDelete(item.id)">
                    <ion-icon slot="icon-only" :icon="ioniconsTrashOutline" />
                  </ion-item-option>
                </ion-item-options>
              </ion-item-sliding>
            </TransitionGroup>
          </div>
        </DuoNestDisclosure>
      </main>
    </ion-content>

    <!-- ADD ITEM SHEET (opened from the "+" in the header) -->
    <ion-modal
      :is-open="isAddSheetOpen"
      @didDismiss="isAddSheetOpen = false"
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
                <h3 class="dn-form-sheet-title">Nowy produkt</h3>
                <span class="dn-form-sheet-subtitle">Możesz dodać kilka produktów pod rząd</span>
              </div>
            </div>
            <button type="button" class="dn-form-sheet-close" @click="isAddSheetOpen = false" aria-label="Zamknij">
              <ion-icon :icon="ioniconsCloseOutline" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding shopping-add-content">
        <form @submit.prevent="handleAddItem" class="add-item-form">
          <div class="input-row">
            <ion-input label="Nazwa produktu"
              label-placement="stacked"
              v-model="newItemTitle"
              maxlength="100"
              placeholder="np. Mleko"
              class="custom-ion-input"
              :clear-input="true"
            />
            <ion-input label="Ilość"
              label-placement="stacked"
              v-model="newItemQty"
              type="text"
              maxlength="30"
              placeholder="np. 2 l"
              class="custom-ion-input"
            />
          </div>

          <div class="category-select-scroll" role="group" aria-label="Kategoria produktu">
            <button
              type="button"
              v-for="cat in categories.slice(1)"
              :key="cat.name"
              class="cat-chip"
              :aria-pressed="selectedCategory === cat.name"
              @click="selectedCategory = cat.name"
            >
              <DuoIcon :name="'cat-' + cat.key" :size="14" aria-hidden="true" />
              <span>{{ cat.name }}</span>
            </button>
          </div>

          <div class="smart-quick-row" v-if="quickQtyPresets.length > 0">
            <span class="quick-label">Szybkie ilości</span>
            <div class="quick-pills">
              <button
                v-for="preset in quickQtyPresets"
                :key="preset"
                type="button"
                class="quick-pill"
                @click="newItemQty = preset"
              >
                {{ preset }}
              </button>
            </div>
          </div>

          <div class="smart-quick-row" v-if="recentShoppingSuggestions.length > 0">
            <span class="quick-label">Ostatnio kupowane</span>
            <div class="quick-pills">
              <button
                v-for="suggestion in recentShoppingSuggestions"
                :key="`${suggestion.title}-${suggestion.category}`"
                type="button"
                class="quick-pill subtle"
                @click="applyRecentSuggestion(suggestion)"
              >
                {{ suggestion.title }}
              </button>
            </div>
          </div>

          <button type="submit" class="dn-button-primary add-btn" :disabled="isSubmitting">
            <ion-spinner v-if="isSubmitting" name="crescent" style="width: 18px; height: 18px;" />
            <ion-icon v-else :icon="ioniconsAddOutline" />
            <span>Dodaj do koszyka</span>
          </button>
        </form>
      </ion-content>
    </ion-modal>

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
                v-for="cat in categories.slice(1)"
                :key="cat.name"
                type="button"
                class="cat-chip"
                :aria-pressed="editItemCategory === cat.name"
                @click="editItemCategory = cat.name"
              >
                <DuoIcon :name="'cat-' + cat.key" :size="14" aria-hidden="true" />
                <span>{{ cat.name }}</span>
              </button>
            </div>
          </div>

          <button type="submit" class="dn-button-primary add-btn" :disabled="isUpdatingItem">
            <ion-spinner v-if="isUpdatingItem" name="crescent" style="width: 18px; height: 18px;" />
            <ion-icon v-else :icon="ioniconsCheckmarkOutline" />
            <span>Zapisz zmiany</span>
          </button>
        </form>
      </ion-content>
    </ion-modal>
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import type { ShoppingItem } from '~/types/duo'
import { useConfirm } from '~/composables/useConfirm'
import DuoIcon from '~/components/DuoIcon.vue'

const {
  shoppingItems,
  currentUser,
  partnerDisplayName,
  addShoppingItem,
  updateShoppingItem,
  toggleShoppingItem,
  deleteShoppingItem,
  clearCompletedShopping,
  initFirebaseSync,
  triggerToast
} = useDuoState()

const { confirm } = useConfirm()

const newItemTitle = ref('')
const newItemQty = ref('')
const selectedCategory = ref('Spożywcze')
const activeFilter = ref('Wszystkie')
const searchQuery = ref('')
const isEditModalOpen = ref(false)
const isAddSheetOpen = ref(false)
const isUpdatingItem = ref(false)
const editingItemId = ref<string | null>(null)
const editItemTitle = ref('')
const editItemQuantity = ref('')
const editItemCategory = ref('Spożywcze')
const quickQtyPresets = ['1', '2', '3', '500 g', '1 l', '1 opak.']
const recentShoppingSuggestions = ref<Array<{ title: string, category: string }>>([])

const loadRecentShoppingSuggestions = () => {
  if (typeof window === 'undefined') return

  try {
    const raw = localStorage.getItem('duonest_recent_shopping')
    if (!raw) {
      recentShoppingSuggestions.value = []
      return
    }

    const parsed = JSON.parse(raw)
    recentShoppingSuggestions.value = Array.isArray(parsed)
      ? parsed.filter(item => item && typeof item.title === 'string' && typeof item.category === 'string').slice(0, 6)
      : []
  } catch (_) {
    recentShoppingSuggestions.value = []
  }
}

const saveRecentShoppingSuggestion = (title: string, category: string) => {
  if (typeof window === 'undefined') return

  const cleanTitle = title.trim().replace(/\s+/g, ' ')
  if (!cleanTitle) return

  const next = [{ title: cleanTitle, category: category || 'Spożywcze' }]
    .concat((recentShoppingSuggestions.value || []).filter(item => !(item.title.toLocaleLowerCase('pl-PL') === cleanTitle.toLocaleLowerCase('pl-PL') && item.category === category)))
    .slice(0, 6)

  recentShoppingSuggestions.value = next
  localStorage.setItem('duonest_recent_shopping', JSON.stringify(next))
}

const applyRecentSuggestion = (suggestion: { title: string, category: string }) => {
  newItemTitle.value = suggestion.title
  selectedCategory.value = suggestion.category
  if (!newItemQty.value.trim()) {
    const defaultQty = suggestion.title.toLowerCase().includes('mleko') ? '1 l' : suggestion.title.toLowerCase().includes('chleb') ? '1 bochenek' : ''
    if (defaultQty) {
      newItemQty.value = defaultQty
    }
  }
}

onMounted(async () => {
  loadRecentShoppingSuggestions()
  try {
    await initFirebaseSync()
  } catch (_) {}
})

const otherCategory = { name: 'Inne', key: 'other', tone: 'peach' }
const categories = [
  { name: 'Wszystkie', key: 'all', tone: 'rose' },
  { name: 'Spożywcze', key: 'groceries', tone: 'mint' },
  { name: 'Dom & Chemia', key: 'home', tone: 'lilac' },
  { name: 'Kosmetyki', key: 'cosmetics', tone: 'rose' },
  { name: 'Przekąski', key: 'snacks', tone: 'honey' },
  { name: 'Napoje', key: 'drinks', tone: 'sky' },
  otherCategory
]

const completingItemIds = ref<Set<string>>(new Set())
const hasFilters = computed(() => Boolean(searchQuery.value.trim()) || activeFilter.value !== 'Wszystkie')
const boughtCount = computed(() => shoppingItems.value.filter(item => item.is_completed).length)
const boughtPercent = computed(() => shoppingItems.value.length ? Math.round(boughtCount.value / shoppingItems.value.length * 100) : 0)

const filteredActiveItems = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase()
  return shoppingItems.value.filter(item => {
    if (item.is_completed && !completingItemIds.value.has(item.id)) return false
    if (activeFilter.value === 'Wszystkie') return true
    return item.category === activeFilter.value
  }).filter(item => matchesSearch(item, query))
})

const filteredCompletedItems = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase()
  return shoppingItems.value.filter(item => {
    if (!item.is_completed || completingItemIds.value.has(item.id)) return false
    if (activeFilter.value !== 'Wszystkie' && item.category !== activeFilter.value) return false
    return matchesSearch(item, query)
  })
})

const matchesSearch = (item: ShoppingItem, query: string) => {
  if (!query) return true
  return `${item.title} ${item.category} ${item.quantity || ''}`.toLocaleLowerCase().includes(query)
}

const isSubmitting = ref(false)
const justAddedItemId = ref<string | null>(null)

const getCategory = (name: string) => categories.find(category => category.name === name) ?? otherCategory

const animatedToggleShoppingItem = (id: string, currentlyCompleted?: boolean) => {
  if (completingItemIds.value.has(id)) return

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(currentlyCompleted ? 15 : 30)
  }
  completingItemIds.value.add(id)
  toggleShoppingItem(id)
  setTimeout(() => {
    completingItemIds.value.delete(id)
  }, 320)
}

const animatedDeleteShoppingItem = (id: string) => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate([15, 30, 15])
  }
  deleteShoppingItem(id)
}

const handleAddItem = async () => {
  if (isSubmitting.value) return
  const cleanTitle = newItemTitle.value.trim().slice(0, 100)
  if (!cleanTitle) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([20, 30, 20])
    }
    triggerToast('Wpisz nazwę produktu przed dodaniem do koszyka', { type: 'warning' })
    return
  }

  isSubmitting.value = true
  try {
    const cleanQty = newItemQty.value.trim().slice(0, 30)
    const addedId = await addShoppingItem(cleanTitle, selectedCategory.value, cleanQty)
    if (!addedId) return
    saveRecentShoppingSuggestion(cleanTitle, selectedCategory.value)
    newItemTitle.value = ''
    newItemQty.value = ''

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([15, 25])
    }

    if (addedId) {
      justAddedItemId.value = addedId
      setTimeout(() => {
        if (justAddedItemId.value === addedId) {
          justAddedItemId.value = null
        }
      }, 2200)
    }

    triggerToast(`Dodano "${cleanTitle}" do listy zakupów`, { type: 'shopping' })
  } finally {
    isSubmitting.value = false
  }
}

const openEditItem = (item: ShoppingItem) => {
  editingItemId.value = item.id
  editItemTitle.value = item.title
  editItemQuantity.value = item.quantity || ''
  editItemCategory.value = item.category
  isEditModalOpen.value = true
}

const closeEditModal = () => {
  isEditModalOpen.value = false
}

const handleUpdateItem = async () => {
  if (!editingItemId.value || isUpdatingItem.value) return
  const cleanTitle = editItemTitle.value.trim()
  if (!cleanTitle) {
    triggerToast('Wpisz nazwę produktu przed zapisaniem zmian', { type: 'warning' })
    return
  }

  isUpdatingItem.value = true
  try {
    const saved = await updateShoppingItem(editingItemId.value, {
      title: cleanTitle,
      quantity: editItemQuantity.value.trim() || null,
      category: editItemCategory.value
    })
    if (saved) {
      triggerToast('Zaktualizowano produkt', { type: 'shopping' })
      closeEditModal()
    }
  } finally {
    isUpdatingItem.value = false
  }
}

const handleSwipeComplete = (id: string) => {
  animatedToggleShoppingItem(id, false)
}

const handleSwipeRestore = (id: string) => {
  animatedToggleShoppingItem(id, true)
}

const handleSwipeDelete = (id: string) => {
  animatedDeleteShoppingItem(id)
}

const handleClearCompleted = async () => {
  const count = filteredCompletedItems.value.length
  if (count === 0) return
  const confirmed = await confirm({
    title: 'Wyczyść kupione produkty',
    message: `Czy na pewno chcesz usunąć ${count} widocznych kupionych produktów z listy zakupów?`,
    confirmText: 'Usuń widoczne',
    cancelText: 'Anuluj',
    type: 'danger',
    icon: 'trash'
  })
  if (confirmed) {
    clearCompletedShopping(filteredCompletedItems.value.map(item => item.id))
  }
}

const handleRefresh = async (event: any) => {
  try {
    await initFirebaseSync()
  } catch (_) {}
  finally {
    event.target.complete()
  }
}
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
  background: linear-gradient(135deg, var(--dn-accent-deep), var(--dn-canvas));
  border: 1px solid var(--dn-accent-deep);
  border-radius: 30px 30px 22px 30px;
}

.shopping-hero-icon {
  font-size: 23px;
  background: var(--dn-bg);
}

.shopping-overview h1 {
  margin: 7px 0 3px;
  font: 600 clamp(32px, 8vw, 42px)/1.02 var(--dn-serif);
  letter-spacing: -0.035em;
}

.shopping-overview p {
  margin: 0;
  color: var(--dn-muted);
  font-size: 13px;
}

.shopping-progress {
  display: grid;
  place-items: center;
  width: clamp(83px, 25vw, 104px);
  aspect-ratio: 1;
  padding: 6px;
  border-radius: 50%;
  background: conic-gradient(var(--dn-icon-sky) var(--shopping-progress), var(--dn-accent-deep) 0);
}

.shopping-progress > span {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 2px;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: var(--dn-bg);
  color: var(--dn-muted);
  font-size: 11px;
}

.shopping-progress strong {
  color: var(--dn-ink);
  font-size: clamp(15px, 4vw, 21px);
  font-variant-numeric: tabular-nums;
}

.shopping-add {
  grid-column: 1 / -1;
  justify-self: start;
  margin: 0;
}

.shopping-controls { display: grid; gap: 9px; min-width: 0; }

.shopping-search-row {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 48px;
  padding-inline: 14px 5px;
  border: 1px solid var(--dn-field-line);
  border-radius: 999px;
  background: var(--dn-bg);
  color: var(--dn-muted);
}

.shopping-search-row > ion-icon { flex: none; font-size: 19px; }
.shopping-search-row input {
  flex: 1;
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
.shopping-search-row input::-webkit-search-cancel-button { display: none; }

.search-clear-btn,
.item-action-btn {
  --dn-button-ink: var(--dn-muted);
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 44px;
  padding: 0;
  border-radius: 14px;
  background: transparent;
  color: var(--dn-muted);
  font-size: 18px;
  cursor: pointer;
}
.item-action-btn { --dn-button-surface: var(--dn-button-state, transparent); }
.item-action-btn:active { background: var(--dn-accent); }
.delete-btn:active { --dn-button-ink: var(--dn-danger); }

.category-select-scroll {
  display: flex;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
  padding: 3px 3px 10px;
  scrollbar-width: thin;
  scrollbar-color: var(--dn-accent-press) transparent;
}

.cat-chip,
.quick-pill {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 5px 11px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.cat-chip[aria-pressed="true"],
.quick-pill:active {
  border-color: var(--dn-accent-press);
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
}

[data-tone="mint"] { --shopping-tone: var(--dn-icon-mint); }
[data-tone="lilac"] { --shopping-tone: var(--dn-icon-lilac); }
[data-tone="honey"] { --shopping-tone: var(--dn-icon-honey); }
[data-tone="sky"] { --shopping-tone: var(--dn-icon-sky); }
[data-tone="peach"] { --shopping-tone: var(--dn-icon-peach); }
.item-category-tag,
.shopping-icon { --shopping-tint: color-mix(in srgb, var(--shopping-tone, var(--dn-icon-rose)) var(--dn-tint-share), var(--dn-bg)); }
.cat-chip > .duo-icon,
.shopping-search-row > ion-icon {
  color: var(--dn-accent-ink);
}

.item-category-tag > .duo-icon,
.shopping-icon > ion-icon {
  color: color-mix(in srgb, var(--shopping-tone, var(--dn-icon-rose)) 68%, var(--dn-ink));
}
.shopping-icon {
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 12px;
  background: var(--shopping-tint);
}

.items-section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px 4px;
  font-size: 18px;
  font-weight: 750;
  letter-spacing: -0.02em;
}
.shopping-count {
  display: inline-grid;
  place-items: center;
  min-width: 24px;
  min-height: 24px;
  padding-inline: 6px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 12px;
  font-weight: 700;
}

.shopping-list-wrapper,
.completed-list-wrapper { min-width: 0; }

.shopping-transition-container {
  position: relative;
  display: grid;
  gap: 7px;
}
.shopping-transition-container ion-item-sliding {
  width: 100%;
  border: 1px solid var(--dn-line);
  border-radius: 19px;
  overflow: hidden;
}
.shopping-item {
  --background: var(--dn-bg);
  --padding-start: 5px;
  --inner-padding-end: 5px;
  --min-height: 65px;
}
.shopping-item.completed { --background: var(--dn-canvas); }

.dn-checkbox-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-inline: 0 2px;
  padding: 0;
  border-radius: 50%;
  background: transparent;
  color: transparent;
  cursor: pointer;
}
.dn-check-icon {
  width: 22px;
  height: 22px;
  box-sizing: border-box;
  padding: 2px;
  border: 1.5px solid var(--dn-accent-press);
  border-radius: 50%;
  background: var(--dn-canvas);
}
.dn-checkbox-btn.checked .dn-check-icon {
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
}

.shopping-item-content {
  flex: 1;
  min-width: 0;
  cursor: pointer;
  padding-block: 10px;
}
.item-title-row,
.item-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 7px;
  min-width: 0;
}
.item-title {
  min-width: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.item-title.strike {
  color: var(--dn-muted);
  text-decoration: line-through;
}
.item-qty-tag {
  max-width: 100%;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--dn-soft);
  color: var(--dn-ink-soft);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.item-meta { margin-top: 4px; }
.item-category-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  border-radius: 7px;
  background: var(--shopping-tint);
  color: var(--dn-ink-soft);
  font-size: 11px;
  font-weight: 600;
}
.item-author-badge {
  color: var(--dn-muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.item-actions-cluster {
  display: flex;
  flex: none;
  margin-inline: 2px 0;
}

.completed-wrapper {
  padding-inline: 10px;
  border: 1px solid var(--dn-line);
  border-radius: 22px;
  background: var(--dn-bg);
}
.completed-wrapper :deep(.nest-disclosure-trigger) {
  min-height: 54px;
  padding-inline: 0 4px;
  font-size: 15px;
  font-weight: 700;
}
.completed-list-wrapper { padding-bottom: 10px; }
.clear-btn {
  display: block;
  margin: 0 0 6px auto;
  min-height: 38px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.empty-state {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 26px 16px;
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  background: var(--dn-bg);
  text-align: center;
}
.empty-state .shopping-hero-icon { background: color-mix(in srgb, var(--dn-icon-sky) var(--dn-tint-share), var(--dn-bg)); }
.empty-state h2 { margin: 2px 0 0; font-size: 17px; }
.empty-state p { margin: 0; color: var(--dn-muted); font-size: 13px; }

.shopping-sheet-icon { font-size: 21px; }
.shopping-add-content,
.shopping-edit-content { --background: var(--dn-canvas); }
.add-item-form,
.shopping-edit-form { display: grid; gap: 14px; }
.input-row {
  display: grid;
  grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr);
  gap: 8px;
}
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
.smart-quick-row {
  display: grid;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
}
.quick-label { color: var(--dn-muted); font-size: 13px; font-weight: 650; }
.quick-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.quick-pill { --dn-button-surface: var(--dn-button-state, var(--dn-canvas)); min-height: 34px; }
.add-btn { width: 100%; margin: 0; }

button:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 1px; }

@media (prefers-reduced-motion: no-preference) {
  .dn-completing,
  .dn-check-pop { animation-duration: 0.32s; }
}
</style>
