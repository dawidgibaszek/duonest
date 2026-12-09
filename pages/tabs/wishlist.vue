<template>
  <ion-page class="section-page section-page--wishlist">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack to="/tabs/leisure" label="Wróć do rozrywki" />
      <ion-toolbar>
        <div class="dn-page-header">
          <div class="header-action-row">
            <h1 class="dn-header-title">Lista życzeń</h1>
            <button
              type="button"
              class="dn-header-btn dn-header-btn--icon"
              aria-label="Dodaj do listy życzeń"
              @click="openManualAddModal"
            >
              <ion-icon :icon="ioniconsAddOutline" />
            </button>
          </div>
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content ref="contentRef" :fullscreen="true" class="dn-refreshable">
      <!-- Native Pull-To-Refresh -->
      <ion-refresher slot="fixed" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>

      <main class="wishlist-main">
        <div class="wishlist-filters" role="group" aria-label="Filtruj listę życzeń">
          <button
            v-for="filter in filters"
            :key="filter.id"
            type="button"
            class="filter-pill"
            :data-filter="filter.id"
            :aria-pressed="activeFilter === filter.id"
            @click="activeFilter = filter.id"
          >
            <ion-icon :icon="filter.icon" aria-hidden="true" />
            <span class="filter-label">{{ filter.label }}</span>
            <span class="filter-badge" v-if="getFilterCount(filter.id) > 0">
              {{ getFilterCount(filter.id) }}
            </span>
          </button>
        </div>

        <!-- 1. HAS ITEMS VIEW -->
        <section v-if="filteredItems.length > 0" key="wishlist-has-items" aria-labelledby="wishlist-heading">
          <div class="wishlist-section-header">
            <h2 id="wishlist-heading">{{ getSectionTitle() }}</h2>
            <span class="count-chip">{{ filteredItems.length }}</span>
          </div>

          <TransitionGroup name="dn-list" tag="div" class="wishlist-grid">
            <article
              v-for="item in filteredItems"
              :key="item.id"
              class="wl-row"
              :class="{
                'is-completed': item.is_completed,
                'dn-completing': completingWishlistIds.has(item.id),
                'dn-item-deleting': deletingWishlistIds.has(item.id)
              }"
            >
              <button type="button" class="wl-thumb dn-button-preview" @click="openEditModal(item)" :aria-label="item.title">
                <DuoNestIcon name="wishlist" tile />
                <img v-if="item.image_url" :key="item.image_url" :src="item.image_url" alt="" loading="lazy" @error="onImageError($event)" />
              </button>

              <div class="wl-body">
                <span class="wl-target"><ion-icon :icon="getTargetIcon(item)" aria-hidden="true" />{{ getTargetLabel(item) }}</span>
                <h3 class="wl-title-heading"><button type="button" class="wl-title" @click="openEditModal(item)">{{ item.title }}</button></h3>
                <span v-if="item.site_name" class="wl-meta">{{ item.site_name }}</span>
                <span v-if="item.note" class="wl-note">{{ item.note }}</span>
                <span class="wl-tags">
                  <span v-if="item.price" class="wl-price">{{ item.price }} {{ item.currency || 'PLN' }}</span>
                  <span v-if="!item.is_visible_to_partner" class="wl-secret">
                    <ion-icon :icon="ioniconsEyeOffOutline" />Niespodzianka
                  </span>
                </span>
              </div>

              <div class="wl-side">
                <button
                  type="button"
                  class="wl-check"
                  :class="{ done: item.is_completed }"
                  :aria-label="item.is_completed ? 'Oznacz jako niekupione' : 'Oznacz jako kupione'"
                  @click="handleToggleCompleted(item.id)"
                >
                  <ion-icon :icon="ioniconsCheckmarkOutline" />
                </button>
                <button type="button" class="wl-more" :aria-label="`Opcje: ${item.title}`" @click="openWishActions(item)">
                  <ion-icon :icon="ioniconsEllipsisHorizontal" />
                </button>
              </div>
            </article>
          </TransitionGroup>
        </section>

        <!-- 2. EMPTY STATE VIEW (WHEN NO ITEMS) -->
        <div v-else key="wishlist-empty-state" class="wishlist-empty-state dn-card">
          <div class="empty-icon-wrap">
            <ion-icon :icon="ioniconsGiftOutline" />
          </div>
          <h2 class="empty-title">{{ getEmptyTitle() }}</h2>
          <p class="empty-desc">{{ getEmptyDescription() }}</p>
          <button
            v-if="activeFilter !== 'all' && uncompletedCount > 0"
            type="button"
            class="dn-button-primary empty-action-btn"
            @click="activeFilter = 'all'"
          >
            <ion-icon :icon="ioniconsSparklesOutline" />
            <span>Pokaż wszystkie marzenia ({{ uncompletedCount }})</span>
          </button>
          <button v-else type="button" class="dn-button-primary empty-action-btn" @click="openManualAddModal">
            <ion-icon :icon="ioniconsAddOutline" />
            <span>Dodaj pierwsze marzenie</span>
          </button>
        </div>
      </main>

      <DuoActionSheet
        section="wishlist"
        :is-open="wishSheet.open"
        :title="wishSheet.title"
        :subtitle="wishSheet.subtitle"
        :buttons="wishSheet.buttons"
        @dismiss="wishSheet.open = false"
      />

      <!-- Floating bottom tab bar spacer so content never gets obscured -->
      <div class="tab-bottom-spacer" style="height: 105px;" aria-hidden="true"></div>
    </ion-content>

    <!-- 3. ADD / EDIT MODAL (BOTTOM SHEET WITH DRAG HANDLE & BREAKPOINTS) -->
    <!-- ADD SHEET: paste a link or add manually (opened from the "+" in the header) -->
    <ion-modal
      :is-open="isAddSheetOpen"
      @didDismiss="onImportDismiss"
      class="dn-form-sheet-modal wishlist-sheet dn-pastel-sheet section-page section-page--wishlist"
      :expand-to-scroll="false"
      :breakpoints="[0, 0.75, 0.92]"
      :initial-breakpoint="0.75"
      :handle="true"
      data-no-swipe="true"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="wishlist" tile />
              <div class="dn-form-sheet-title-text">
                <h3 class="dn-form-sheet-title">Import z linku</h3>
              </div>
            </div>
            <button type="button" class="dn-form-sheet-close" @click="isAddSheetOpen = false" aria-label="Zamknij">
              <ion-icon :icon="ioniconsCloseOutline" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding wishlist-modal-content">
        <div class="wi-hero">
          <h4 class="wi-hero-title">Wklej link do produktu</h4>
          <p class="wi-hero-desc">Pobierzemy nazwę, cenę, sklep i zdjęcie.</p>
        </div>

        <form @submit.prevent="handleScrapeUrl" class="wi-form">
          <label class="form-label">Link</label>
          <ion-input aria-label="Link do produktu"
            v-model="urlInput" maxlength="2048"
            type="url"
            inputmode="url"
            placeholder="https://"
            class="wi-input"
            :clear-input="true"
            :disabled="isScraping"
            @keydown.enter.prevent="handleScrapeUrl"
          >
            <ion-icon slot="start" :icon="ioniconsLinkOutline" class="wi-input-icon" />
            <DuoPasteButton v-if="!urlInput && !isScraping" slot="end" @paste="applyPastedProductUrl" />
          </ion-input>

          <div v-if="scrapeError" class="wi-error">
            <ion-icon :icon="ioniconsAlertCircleOutline" />
            <span>{{ scrapeError }}</span>
          </div>

          <button type="submit" class="dn-button-primary wi-submit" :disabled="!urlInput.trim() || isScraping">
            <ion-spinner v-if="isScraping" name="crescent" class="wi-spinner" />
            <ion-icon v-else :icon="ioniconsSparklesOutline" />
            <span>{{ isScraping ? 'Pobieram dane…' : 'Pobierz dane' }}</span>
          </button>
        </form>

        <button type="button" class="dn-button-link wi-manual" @click="isAddSheetOpen = false">
          Wolę wpisać ręcznie
        </button>
      </ion-content>
    </ion-modal>

    <ion-modal
      :is-open="isModalOpen"
      @didDismiss="onItemFormDismiss"
      class="dn-form-sheet-modal wishlist-sheet dn-pastel-sheet section-page section-page--wishlist"
      :expand-to-scroll="false"
      :breakpoints="[0, 0.92, 1]"
      :initial-breakpoint="0.92"
      :handle="true"
      data-no-swipe="true"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="wishlist" tile />
              <h2 class="dn-form-sheet-title">{{ editingItemId ? 'Edytuj życzenie' : 'Dodaj życzenie' }}</h2>
            </div>
            <button type="button" class="dn-form-sheet-close" @click="closeModal" aria-label="Zamknij">
              <ion-icon :icon="ioniconsCloseOutline" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding wishlist-modal-content">
        <div class="modal-form-body">
            <button v-if="!editingItemId" type="button" class="wi-entry" @click="openImportSheet">
              <span class="wi-entry-icon">
                <ion-icon :icon="ioniconsSparklesOutline" />
              </span>
              <span class="wi-entry-text">
                <span class="wi-entry-title">Importuj z linku</span>
                <span class="wi-entry-sub">Uzupełnimy nazwę, cenę i zdjęcie za Ciebie</span>
              </span>
              <ion-icon :icon="ioniconsChevronForwardOutline" class="wi-entry-arrow" />
            </button>

            <!-- PREVIEW CARD INSIDE MODAL IF SCRAPED -->
            <div v-if="formData.image_url || formData.site_name" class="modal-scraped-preview">
              <div class="preview-thumb-box" v-if="formData.image_url">
                <img :src="formData.image_url" alt="Podgląd" @error="onPreviewImageError" />
              </div>
              <div class="preview-info-box">
                <span class="preview-store-pill" v-if="formData.site_name">
                  <ion-icon :icon="ioniconsStorefrontOutline" /> {{ formData.site_name }}
                </span>
                <span class="preview-price-tag" v-if="formData.price">
                  {{ formData.price }} {{ formData.currency || 'PLN' }}
                </span>
              </div>
            </div>

            <!-- 1. DLA KOGO JEST TO MARZENIE? -->
            <div class="form-group">
              <label class="form-label">Dla kogo jest to marzenie? *</label>
              <div class="target-choice-grid">
                <!-- Dla mnie -->
                <button
                  type="button"
                  class="target-choice-btn"
                  :class="{ active: formTarget === 'me' }"
                  @click="setFormTarget('me')"
                >
                  <ion-icon :icon="ioniconsPersonOutline" class="target-btn-icon" />
                  <div class="target-btn-texts">
                    <span class="target-btn-title">Dla mnie</span>
                    <span class="target-btn-sub">Moja osobista wishlista</span>
                  </div>
                </button>

                <!-- Dla Partnera -->
                <button
                  type="button"
                  class="target-choice-btn"
                  :class="{ active: formTarget === 'partner' }"
                  @click="setFormTarget('partner')"
                >
                  <ion-icon :icon="ioniconsGiftOutline" class="target-btn-icon" />
                  <div class="target-btn-texts">
                    <span class="target-btn-title">Dla {{ partnerDopelniacz }}</span>
                    <span class="target-btn-sub">Pomysł na prezent</span>
                  </div>
                </button>

                <!-- Wspólne -->
                <button
                  type="button"
                  class="target-choice-btn"
                  :class="{ active: formTarget === 'together' }"
                  @click="setFormTarget('together')"
                >
                  <ion-icon :icon="ioniconsPeopleOutline" class="target-btn-icon" />
                  <div class="target-btn-texts">
                    <span class="target-btn-title">Wspólne</span>
                    <span class="target-btn-sub">Do naszego gniazdka</span>
                  </div>
                </button>
              </div>
            </div>

            <!-- 2. WIDOCZNOŚĆ PREZENTU DLA PARTNERA (TYLKO JEŚLI DLA PARTNERA) -->
            <div class="form-group visibility-box-group" v-if="formTarget === 'partner'">
              <label class="form-label">Widoczność propozycji prezentu</label>
              <div class="visibility-toggle-grid">
                <button
                  type="button"
                  class="vis-choice-btn"
                  :class="{ active: formData.is_visible_to_partner }"
                  @click="formData.is_visible_to_partner = true"
                >
                  <ion-icon :icon="ioniconsEyeOutline" class="vis-icon" />
                  <div class="vis-texts">
                    <span class="vis-title">Widoczne dla {{ partnerDopelniacz.toLowerCase() }}</span>
                    <span class="vis-sub">{{ partnerTitle }} zobaczy to w liście marzeń</span>
                  </div>
                </button>

                <button
                  type="button"
                  class="vis-choice-btn surprise"
                  :class="{ active: !formData.is_visible_to_partner }"
                  @click="formData.is_visible_to_partner = false"
                >
                  <ion-icon :icon="ioniconsEyeOffOutline" class="vis-icon" />
                  <div class="vis-texts">
                    <span class="vis-title">Prezent niespodzianka</span>
                    <span class="vis-sub">Ukryte przed {{ partnerNarzednik.toLowerCase() }} (tylko Ty to widzisz!)</span>
                  </div>
                </button>
              </div>

              <p class="visibility-hint" v-if="!formData.is_visible_to_partner">
                <ion-icon :icon="ioniconsGiftOutline" aria-hidden="true" /> <strong>Idealne na urodziny, święta i rocznice!</strong> {{ partnerTitle }} nie dostanie powiadomienia i nie zobaczy tego przedmiotu w swojej aplikacji.
              </p>
            </div>

            <!-- 3. NAZWA PRZEDMIOTU (TITLE) -->
            <div class="form-group">
              <label class="form-label">Nazwa przedmiotu *</label>
              <ion-input aria-label="Nazwa przedmiotu"
                v-model="formData.title"
                maxlength="120"
                placeholder="np. Słuchawki bezprzewodowe, Ulubione perfumy..."
                class="modal-styled-input"
              />
            </div>

            <!-- 4. CENA I WALUTA -->
            <div class="form-group">
              <label class="form-label">Cena i waluta (opcjonalnie)</label>
              <div class="price-input-row">
                <ion-input aria-label="Cena"
                  v-model="formData.price"
                  type="text"
                  maxlength="20"
                  placeholder="np. 149.99"
                  class="modal-styled-input price-input-field"
                />
                <select v-model="formData.currency" class="modal-styled-select">
                  <option value="PLN">PLN zł</option>
                  <option value="EUR">EUR €</option>
                  <option value="USD">USD $</option>
                  <option value="GBP">GBP £</option>
                  <option v-if="formData.currency && !['PLN', 'EUR', 'USD', 'GBP'].includes(formData.currency)" :value="formData.currency">
                    {{ formData.currency }}
                  </option>
                </select>
              </div>
            </div>

            <!-- 5. SKLEP / MARKA -->
            <div class="form-group">
              <label class="form-label">Sklep lub marka (opcjonalnie)</label>
              <ion-input aria-label="Sklep lub marka"
                v-model="formData.site_name"
                maxlength="60"
                placeholder="np. Allegro, Amazon, Zalando, IKEA..."
                class="modal-styled-input"
              />
            </div>

            <!-- 6. LINK DO PRZEDMIOTU -->
            <div class="form-group">
              <label class="form-label">Link do przedmiotu (opcjonalnie)</label>
              <ion-input aria-label="Link do przedmiotu"
                v-model="formData.url"
                type="url"
                maxlength="500"
                placeholder="https://..."
                class="modal-styled-input"
              />
            </div>

            <!-- 7. LINK DO ZDJĘCIA -->
            <div class="form-group">
              <label class="form-label">Link do zdjęcia przedmiotu (opcjonalnie)</label>
              <ion-input aria-label="Link do zdjęcia przedmiotu"
                v-model="formData.image_url"
                type="url"
                maxlength="500"
                placeholder="https://... (adres obrazka)"
                class="modal-styled-input"
              />
            </div>

            <!-- 8. NOTATKA / ROZMIAR / WSKAZÓWKI -->
            <div class="form-group">
              <label class="form-label">Notatka (rozmiar, kolor, wersja itp.)</label>
              <ion-textarea aria-label="Notatka"
                v-model="formData.note"
                maxlength="500"
                placeholder="np. Rozmiar M, kolor czarny, wersja 128GB..."
                :rows="2"
                class="modal-styled-input modal-textarea-styled"
              />
            </div>

            <!-- MODAL ACTIONS -->
            <div class="modal-actions-footer">
              <button
                v-if="editingItemId"
                type="button"
                class="delete-item-btn"
                :disabled="isSubmitting"
                @click="handleDeleteItem(editingItemId, modalForm.title)"
              >
                <ion-icon :icon="ioniconsTrashOutline" />
                <span>Usuń</span>
              </button>

              <button
                type="button"
                class="dn-button-primary save-item-btn"
                :disabled="isSubmitting"
                @click="handleSaveFormData"
              >
                <ion-spinner v-if="isSubmitting" name="crescent" style="width: 18px; height: 18px;" />
                <ion-icon v-else :icon="ioniconsCheckmarkOutline" />
                <span>{{ editingItemId ? 'Zapisz zmiany' : 'Dodaj do wishlisty' }}</span>
              </button>
            </div>

            <!-- Extra bottom spacing for smooth mobile scrolling and keyboard -->
            <div style="height: 36px;"></div>
          </div>
        </ion-content>
      </ion-modal>
    </ion-page>
</template>

<script setup lang="ts">
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { ref, computed, onMounted, onUnmounted, nextTick, reactive } from 'vue'
import {
  openOutline as ioniconsOpenOutline,
  pencilOutline as ioniconsPencilOutline,
  trashOutline as ioniconsTrashOutline
} from 'ionicons/icons'
import DuoActionSheet, { type DuoActionSheetButton } from '~/components/DuoActionSheet.vue'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import DuoPasteButton from '~/components/DuoPasteButton.vue'
import { useDuoState } from '~/composables/useDuoState'
import type { WishlistItem } from '~/types/duo'
import { useConfirm } from '~/composables/useConfirm'
import { formatSiteName, extractTitleFromUrl } from '~/utils/wishlistParser'


// ---- Bottom action sheet for a wish row ----
const wishSheet = reactive<{ open: boolean; title: string; subtitle: string; buttons: DuoActionSheetButton[] }>({
  open: false,
  title: '',
  subtitle: '',
  buttons: []
})

const openWishActions = (item: any) => {
  wishSheet.title = item.title
  wishSheet.subtitle = [item.price ? `${item.price} ${item.currency || 'PLN'}` : '', item.site_name || ''].filter(Boolean).join(' · ')
  const buttons: DuoActionSheetButton[] = []
  if (item.url) {
    buttons.push({ text: 'Otwórz w sklepie', description: item.site_name || undefined, icon: ioniconsOpenOutline, handler: () => { openExternalUrl(item.url) } })
  }
  buttons.push({ text: 'Edytuj', icon: ioniconsPencilOutline, handler: () => { openEditModal(item) } })
  buttons.push({ text: 'Usuń', role: 'destructive', icon: ioniconsTrashOutline, handler: () => { handleDeleteItem(item.id, item.title) } })
  wishSheet.buttons = buttons
  wishSheet.open = true
}

const contentRef = ref<any>(null)

const {
  wishlistItems,
  currentUser,
  partnerUser,
  partnership,
  partnerTitle,
  partnerDopelniacz,
  partnerNarzednik,
  addWishlistItem,
  updateWishlistItem,
  deleteWishlistItem,
  toggleWishlistCompleted,
  refreshWishlist,
  triggerToast
} = useDuoState()

const { confirm } = useConfirm()

const completingWishlistIds = ref<Set<string>>(new Set())
const deletingWishlistIds = ref<Set<string>>(new Set())

// Scraper state
const urlInput = ref('')
const isScraping = ref(false)
const isSubmitting = ref(false)
const scrapeError = ref<string | null>(null)

// Partner ID helper (falls back to partnership partner1/partner2 if partner profile is still loading)
const partnerId = computed(() => {
  return partnerUser.value?.id ||
    (partnership.value?.partner1_id === currentUser.value?.id ? partnership.value?.partner2_id : partnership.value?.partner1_id) ||
    null
})

// Filters
const activeFilter = ref<'all' | 'me' | 'partner' | 'surprise' | 'together' | 'completed'>('all')

const filters = computed(() => [
  { id: 'all', label: 'Wszystkie', icon: ioniconsSparklesOutline },
  { id: 'me', label: 'Moje', icon: ioniconsPersonOutline },
  { id: 'partner', label: `Dla ${partnerDopelniacz.value}`, icon: ioniconsGiftOutline },
  { id: 'surprise', label: 'Niespodzianki', icon: ioniconsEyeOffOutline },
  { id: 'together', label: 'Wspólne', icon: ioniconsPeopleOutline },
  { id: 'completed', label: 'Kupione', icon: ioniconsCheckmarkDoneOutline }
])

// Form & Modal state
const isModalOpen = ref(false)
const isAddSheetOpen = ref(false)

const itemFormTransition = useSheetTransition(isModalOpen)
let returnToItemForm = false

const editingItemId = ref<string | null>(null)
const formTarget = ref<'me' | 'partner' | 'together'>('me')

const resolveDefaultTarget = (): 'me' | 'partner' | 'together' => {
  if (activeFilter.value === 'partner') return 'partner'
  if (activeFilter.value === 'together') return 'together'
  return 'me'
}

onMounted(async () => {
  await refreshWishlist()
})

const formData = ref({
  title: '',
  price: '',
  currency: 'PLN',
  site_name: '',
  url: '',
  image_url: '',
  note: '',
  is_visible_to_partner: true
})

// Counts
const uncompletedCount = computed(() => {
  return wishlistItems.value.filter(i => !i.is_completed).length
})

// Filtered items logic
const filteredItems = computed(() => {
  const currentUserId = currentUser.value?.id
  const pId = partnerId.value

  return wishlistItems.value.filter(item => {
    switch (activeFilter.value) {
      case 'me':
        return !item.is_completed && (
          (currentUserId && item.for_user_id === currentUserId) ||
          (item.for_user_id === 'me') ||
          (!item.for_user_id && currentUserId && item.created_by === currentUserId) ||
          (currentUserId && item.created_by === currentUserId && item.for_user_id !== pId && item.for_user_id !== 'partner' && item.for_user_id !== 'together')
        )
      case 'partner':
        return !item.is_completed && (
          (item.for_user_id === 'partner') ||
          (pId && item.for_user_id === pId) ||
          (currentUserId && item.created_by !== currentUserId && item.for_user_id !== currentUserId) ||
          (!item.for_user_id && currentUserId && item.created_by !== currentUserId) ||
          (currentUserId && item.created_by === currentUserId && item.for_user_id && item.for_user_id !== currentUserId && item.for_user_id !== 'together' && item.for_user_id !== 'me')
        )
      case 'surprise':
        return !item.is_completed && !item.is_visible_to_partner && (currentUserId ? item.created_by === currentUserId : true)
      case 'together':
        return !item.is_completed && (!item.for_user_id || item.for_user_id === 'together')
      case 'completed':
        return item.is_completed
      case 'all':
      default:
        return !item.is_completed
    }
  })
})

const getFilterCount = (filterId: string): number => {
  const currentUserId = currentUser.value?.id
  const pId = partnerId.value

  switch (filterId) {
    case 'me':
      return wishlistItems.value.filter(i => !i.is_completed && (
        (currentUserId && i.for_user_id === currentUserId) ||
        (i.for_user_id === 'me') ||
        (!i.for_user_id && currentUserId && i.created_by === currentUserId) ||
        (currentUserId && i.created_by === currentUserId && i.for_user_id !== pId && i.for_user_id !== 'partner' && i.for_user_id !== 'together')
      )).length
    case 'partner':
      return wishlistItems.value.filter(i => !i.is_completed && (
        (i.for_user_id === 'partner') ||
        (pId && i.for_user_id === pId) ||
        (currentUserId && i.created_by !== currentUserId && i.for_user_id !== currentUserId) ||
        (!i.for_user_id && currentUserId && i.created_by !== currentUserId) ||
        (currentUserId && i.created_by === currentUserId && i.for_user_id && i.for_user_id !== currentUserId && i.for_user_id !== 'together' && i.for_user_id !== 'me')
      )).length
    case 'surprise':
      return wishlistItems.value.filter(i => !i.is_completed && !i.is_visible_to_partner && (currentUserId ? i.created_by === currentUserId : true)).length
    case 'together':
      return wishlistItems.value.filter(i => !i.is_completed && (!i.for_user_id || i.for_user_id === 'together')).length
    case 'completed':
      return wishlistItems.value.filter(i => i.is_completed).length
    case 'all':
    default:
      return wishlistItems.value.filter(i => !i.is_completed).length
  }
}

const getSectionTitle = (): string => {
  switch (activeFilter.value) {
    case 'me': return 'Moje marzenia'
    case 'partner': return `Dla ${partnerDopelniacz.value}`
    case 'surprise': return 'Niespodzianki'
    case 'together': return 'Wspólne marzenia'
    case 'completed': return 'Kupione'
    case 'all':
    default:
      return 'Do zrealizowania'
  }
}

const getEmptyTitle = (): string => {
  switch (activeFilter.value) {
    case 'me': return 'Brak Twoich osobistych marzeń'
    case 'partner': return `Brak propozycji prezentów dla ${partnerDopelniacz.value.toLowerCase()}`
    case 'surprise': return 'Brak prezentów niespodzianek'
    case 'together': return 'Brak wspólnych marzeń do domu'
    case 'completed': return 'Jeszcze żadne marzenie nie zostało kupione'
    case 'all':
    default:
      return 'Lista życzeń jest pusta'
  }
}

const getEmptyDescription = (): string => {
  switch (activeFilter.value) {
    case 'surprise':
      return `Możesz dodać pomysł na prezent dla ${partnerDopelniacz.value.toLowerCase()} i zachować go jako niespodziankę.`
    case 'completed':
      return 'Kiedy kupisz marzenie ze swojej listy, zaznacz je jako spełnione!'
    default:
      return 'Dodaj pomysł ręcznie lub wklej link do produktu.'
  }
}

const applyPastedProductUrl = (url: string) => {
  if (!isAddSheetOpen.value || urlInput.value) return
  urlInput.value = url
  scrapeError.value = null
}

// Scrape URL Action
const handleScrapeUrl = async () => {
  let url = urlInput.value.trim()
  if (!url || isScraping.value) return
  if (!/^https?:\/\//i.test(url)) {
    url = 'https://' + url
  }

  isScraping.value = true
  scrapeError.value = null

  let resData: any = null
  let resNotice = ''

  try {
    const preview = await getFirebaseBridge().callApi('/api/wishlist/preview', { url })
    resData = preview.success ? preview.data : preview.fallback
    resNotice = preview.notice || ''
  } catch {
    // Fall back to details inferred from the URL when the store cannot be fetched.
  }

  // 2. Resilient Client-Side Parser Fallback
  // If server endpoints failed, timed out, or got blocked by bot protections on cloud IPs
  if (!resData || !resData.title) {
    try {
      const parsedUrl = new URL(url)
      const siteName = formatSiteName(parsedUrl.hostname)
      const slugTitle = extractTitleFromUrl(parsedUrl)
      if (slugTitle) {
        resData = {
          title: slugTitle,
          price: resData?.price || '',
          currency: resData?.currency || 'PLN',
          site_name: resData?.site_name || siteName,
          url: url,
          image_url: resData?.image_url || ''
        }
        resNotice = `Rozpoznano przedmiot z ${siteName || 'linku'}! Uzupełnij cenę i sprawdź szczegóły.`
      }
    } catch (_) {}
  }

  if (!isAddSheetOpen.value) {
    isScraping.value = false
    return
  }

  // 3. Pre-fill form & open modal
  if (resData && (resData.title || resData.site_name)) {
    formData.value = {
      title: resData.title || '',
      price: resData.price || '',
      currency: resData.currency || 'PLN',
      site_name: resData.site_name || '',
      url: resData.url || url,
      image_url: resData.image_url || '',
      note: formData.value.note,
      is_visible_to_partner: formData.value.is_visible_to_partner
    }
    isAddSheetOpen.value = false
    urlInput.value = ''
    triggerToast(resNotice || 'Pobrano dane')
  } else {
    // Pure manual fallback
    let fallbackSite = ''
    try {
      fallbackSite = formatSiteName(new URL(url).hostname)
    } catch (_) {}

    formData.value = {
      title: '',
      price: '',
      currency: 'PLN',
      site_name: fallbackSite,
      url: url,
      image_url: '',
      note: formData.value.note,
      is_visible_to_partner: formData.value.is_visible_to_partner
    }
    isAddSheetOpen.value = false
    urlInput.value = ''
    scrapeError.value = 'Wpisz szczegóły przedmiotu ręcznie.'
    triggerToast('Wpisz dane ręcznie')
  }

  isScraping.value = false
}

const onItemFormDismiss = () => {
  editingItemId.value = null
  itemFormTransition.didDismiss()
}

const onImportDismiss = () => {
  isAddSheetOpen.value = false
  if (!returnToItemForm) return
  returnToItemForm = false
  isModalOpen.value = true
}

const openImportSheet = () => {
  itemFormTransition.closeThen(() => {
    scrapeError.value = null
    returnToItemForm = true
    isAddSheetOpen.value = true
  })
}

// Open manual add modal (backup when no link)
const openManualAddModal = () => {
  isAddSheetOpen.value = false
  editingItemId.value = null
  formTarget.value = resolveDefaultTarget()
  formData.value = {
    title: '',
    price: '',
    currency: 'PLN',
    site_name: '',
    url: '',
    image_url: '',
    note: '',
    is_visible_to_partner: true
  }
  scrapeError.value = null
  isModalOpen.value = true
}

// Open edit modal for existing item
const openEditModal = (item: WishlistItem) => {
  editingItemId.value = item.id
  const currentUserId = currentUser.value?.id
  const pId = partnerId.value

  if (item.for_user_id === currentUserId || item.for_user_id === 'me') {
    formTarget.value = 'me'
  } else if (item.for_user_id === 'partner' || (pId && item.for_user_id === pId) || (!item.for_user_id && currentUserId && item.created_by !== currentUserId)) {
    formTarget.value = 'partner'
  } else {
    formTarget.value = 'together'
  }

  formData.value = {
    title: item.title,
    price: item.price || '',
    currency: item.currency || 'PLN',
    site_name: item.site_name || '',
    url: item.url || '',
    image_url: item.image_url || '',
    note: item.note || '',
    is_visible_to_partner: item.is_visible_to_partner !== false
  }
  isModalOpen.value = true
}

const closeModal = () => {
  isModalOpen.value = false
  editingItemId.value = null
}

const setFormTarget = (target: 'me' | 'partner' | 'together') => {
  formTarget.value = target
  if (target !== 'partner') {
    formData.value.is_visible_to_partner = true
  }
}

// Save form data (Add or Update)
const handleSaveFormData = async () => {
  if (isSubmitting.value) return
  const cleanTitle = formData.value.title.trim().slice(0, 120)
  if (!cleanTitle) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(40)
    }
    triggerToast('Wpisz nazwę', { type: 'warning' })
    return
  }

  isSubmitting.value = true
  try {
    const currentUserId = currentUser.value?.id || 'local_user'
    const pId = partnerId.value

    let forUserId: string | null = null
    if (formTarget.value === 'me') {
      forUserId = currentUserId
    } else if (formTarget.value === 'partner') {
      forUserId = pId || 'partner'
    } else {
      forUserId = null
    }

    const isVisible = formTarget.value === 'partner' ? formData.value.is_visible_to_partner : true
    const isSurprise = !isVisible

    let cleanPrice: string | null = null
    if (formData.value.price && formData.value.price.trim()) {
      const rawP = formData.value.price.trim().replace(/\s+/g, '').replace(',', '.')
      const parsed = parseFloat(rawP)
      if (!isNaN(parsed) && parsed >= 0) {
        cleanPrice = parsed.toFixed(2).replace(/\.00$/, '')
      }
    }

    const cleanSite = formData.value.site_name ? formData.value.site_name.trim().slice(0, 60) : null
    const cleanUrl = formData.value.url ? formData.value.url.trim().slice(0, 500) : null
    const cleanImageUrl = formData.value.image_url ? formData.value.image_url.trim().slice(0, 500) : null
    const cleanNote = formData.value.note ? formData.value.note.trim().slice(0, 500) : null

    if (editingItemId.value) {
      // Update existing item
      const saved = await updateWishlistItem(editingItemId.value, {
        title: cleanTitle,
        price: cleanPrice,
        currency: formData.value.currency || 'PLN',
        site_name: cleanSite,
        url: cleanUrl,
        image_url: cleanImageUrl,
        note: cleanNote,
        for_user_id: forUserId,
        is_visible_to_partner: isVisible
      })
      if (!saved) return
    } else {
      // Add new item
      const saved = await addWishlistItem({
        title: cleanTitle,
        price: cleanPrice,
        currency: formData.value.currency || 'PLN',
        site_name: cleanSite,
        url: cleanUrl,
        image_url: cleanImageUrl,
        note: cleanNote,
        for_user_id: forUserId,
        is_visible_to_partner: isVisible
      })
      if (!saved) return

      // Immediately switch active filter tab so the newly added item is guaranteed to be in view!
      if (isSurprise) {
        activeFilter.value = 'surprise'
      } else {
        activeFilter.value = 'all'
      }
    }

    closeModal()

    // Ensure DOM reflow and WebKit layer invalidation on iOS PWA standalone
    await nextTick()
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('resize'))
    }
  } finally {
    isSubmitting.value = false
  }
}

// Toggle completed / bought
const handleToggleCompleted = async (id: string) => {
  const item = wishlistItems.value.find(i => i.id === id)
  const willBeCompleted = item ? !item.is_completed : false
  if (willBeCompleted) {
    completingWishlistIds.value.add(id)
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([20, 40, 20])
    }
    setTimeout(() => {
      completingWishlistIds.value.delete(id)
    }, 450)
  }
  await toggleWishlistCompleted(id)
}

// Delete item
const handleDeleteItem = async (id: string, title?: string) => {
  const itemTitle = title || wishlistItems.value.find(i => i.id === id)?.title || ''
  const confirmed = await confirm({
    title: 'Usuń marzenie',
    message: itemTitle ? `Czy na pewno chcesz usunąć marzenie "${itemTitle}" z Waszej listy marzeń?` : 'Czy na pewno chcesz usunąć to marzenie z Waszej listy marzeń?',
    itemHighlight: itemTitle,
    confirmText: 'Usuń marzenie',
    cancelText: 'Anuluj',
    type: 'danger',
    icon: 'trash'
  })
  if (!confirmed) return

  if (deletingWishlistIds.value.has(id)) return
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate([10, 30, 10])
  }
  deletingWishlistIds.value.add(id)
  setTimeout(async () => {
    try {
      await deleteWishlistItem(id)
      if (isModalOpen.value && editingItemId.value === id) {
        closeModal()
      }
      await nextTick()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('resize'))
      }
    } finally {
      deletingWishlistIds.value.delete(id)
    }
  }, 240)
}

// Open external URL in browser
const openExternalUrl = (url: string) => {
  if (!url) return
  let finalUrl = url.trim()
  if (!/^https?:\/\//i.test(finalUrl)) {
    finalUrl = 'https://' + finalUrl
  }
  if (typeof window !== 'undefined') {
    window.open(finalUrl, '_blank', 'noopener,noreferrer')
  }
}

// Image fallback handler
const onImageError = (e: Event) => {
  const target = e.target as HTMLElement
  if (target) {
    target.style.display = 'none'
  }
}

const onPreviewImageError = (e: Event) => {
  const target = e.target as HTMLElement
  if (target) {
    target.style.display = 'none'
  }
}

// Pull to refresh handler
const handleRefresh = async (event: any) => {
  try {
    await refreshWishlist()
  } finally {
    event?.target?.complete()
  }
}

// Target badge helpers
const getTargetLabel = (item: WishlistItem): string => {
  const currentUserId = currentUser.value?.id
  const pId = partnerId.value
  if (item.for_user_id === 'me' || (currentUserId && item.for_user_id === currentUserId)) return 'Dla mnie'
  if (item.for_user_id === 'partner' || (pId && item.for_user_id === pId)) return `Dla ${partnerDopelniacz.value}`
  if (!item.for_user_id && currentUserId && item.created_by !== currentUserId) return `Dla ${partnerDopelniacz.value}`
  return 'Wspólne'
}

const getTargetIcon = (item: WishlistItem) => {
  const currentUserId = currentUser.value?.id
  if (item.for_user_id === 'me' || (currentUserId && item.for_user_id === currentUserId)) return ioniconsPersonOutline
  if (item.for_user_id === 'together' || (!item.for_user_id && (!currentUserId || item.created_by === currentUserId))) return ioniconsPeopleOutline
  return ioniconsGiftOutline
}

</script>

<style scoped>
/* MAIN TABS TOOLBAR & PILLS (Rozrywka: Filmy & Seriale | Wishlista) */

/* PAGE HEADER */

/* ADD WISH / SCRAPER CARD */
.add-wish-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.scraper-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.scraper-icon-wrap {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #f2f3f5;
  color: #1c1b19;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
}

.scraper-text {
  display: flex;
  flex-direction: column;
}

.scraper-title {
  font-size: 13.5px;
  font-weight: 700;
  color: #1c1b19;
}

.scraper-desc {
  font-size: 11.5px;
  color: #737373;
}

.scraper-input-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.scraper-ion-input {
  flex: 1;
  background: #f8f9fb;
  --background: var(--dn-field);
  --padding-start: 12px;
  --padding-end: 8px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  font-size: 16px;
  color: #1c1b19;
  min-height: 42px;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.scraper-ion-input:focus-within {
  border-color: var(--dn-ink);
  box-shadow: 0 0 0 3px rgba(28, 27, 25, 0.06);
}

.scrape-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 16px;
  height: 42px;
  border-radius: 12px;
  font-size: 13.5px;
  font-weight: 700;
  white-space: nowrap;
  background: #1c1b19;
  color: #ffffff;
  border: none;
  cursor: pointer;
  box-shadow: none;
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.scrape-action-btn:active {
  transform: scale(0.96);
}

.scrape-action-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-spinner {
  width: 16px;
  height: 16px;
}

.scraper-error-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  padding: 8px 12px;
  background: #f2f3f5;
  border: 1px solid #e8e9eb;
  border-radius: 10px;
  color: #c2412d;
  font-size: 12px;
  font-weight: 600;
}

.manual-add-row {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #f2f3f5;
  display: flex;
  justify-content: flex-end;
}

.manual-add-btn {
  background: none;
  border: none;
  color: #1c1b19;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 6px;
  border-radius: 6px;
  transition: background 0.15s ease;
}

.manual-add-btn:hover {
  background: #f6f7f9;
}

/* FILTER CHIPS */
.dn-page-header,.wishlist-main {
  max-width: 880px;
  margin-inline: auto;
  padding-inline: clamp(12px, 4vw, 24px);
}
.dn-page-header h1 { margin: 0; font-size: clamp(25px, 7vw, 32px); }
.dn-page-header .dn-header-btn { width: 44px; min-height: 44px; border-radius: 50%; flex: none; }
.wishlist-main { padding-block: 12px 20px; }
.wishlist-filters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-bottom: 14px;
  padding: 5px;
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  background: var(--dn-bg);
}
@media (min-width: 560px) {
  .wishlist-filters { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
.filter-pill {
  --filter-tone: var(--dn-icon-rose);
  --dn-button-surface: var(--dn-button-state, transparent);
  position: relative;
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 4px;
  min-width: 0;
  min-height: 60px;
  padding: 5px 4px;
  border-radius: 16px;
  font-size: clamp(10px, 2.9vw, 12px);
  font-weight: 700;
}
.filter-pill[data-filter="me"] { --filter-tone: var(--dn-icon-sky); }
.filter-pill[data-filter="surprise"] { --filter-tone: var(--dn-icon-lilac); }
.filter-pill[data-filter="together"] { --filter-tone: var(--dn-icon-honey); }
.filter-pill[data-filter="completed"] { --filter-tone: var(--dn-icon-mint); }
.filter-pill > ion-icon {
  box-sizing: content-box;
  padding: 6px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--filter-tone) var(--dn-tint-share), var(--dn-bg));
  color: color-mix(in srgb, var(--filter-tone) 58%, var(--dn-ink));
  font-size: 17px;
}
.filter-label { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.filter-badge {
  position: absolute;
  inset: 5px 5px auto auto;
  min-width: 16px;
  padding: 1px 3px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.wishlist-section-header { display: flex; align-items: center; gap: 8px; margin: 0 2px 10px; }
.wishlist-section-header h2 { margin: 0; font-size: 17px; font-weight: 750; overflow-wrap: anywhere; }

/* EMPTY STATE */
.wishlist-empty-state {
  margin: 0;
  padding: 24px 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  background: var(--dn-bg);
  border-radius: 28px;
  border: 1px solid var(--dn-line);
}

.empty-icon-wrap {
  width: 58px;
  height: 58px;
  border-radius: 20px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 12px;
}

.empty-title {
  font-size: 16px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0 0 6px;
}

.empty-desc {
  font-size: 13px;
  color: #737373;
  margin: 0 0 16px;
  max-width: 290px;
  line-height: 1.4;
}

.empty-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 10px 20px;
  border-radius: 999px;
  font-size: 13.5px;
  font-weight: 700;
  background: #1c1b19;
  color: #ffffff;
  border: none;
  cursor: pointer;
  box-shadow: none;
}

/* WISHLIST GRID & CARDS */
.wishlist-card {
  background: #ffffff;
  border-radius: 18px;
  padding: 14px 16px;
  border: 1px solid var(--dn-line);
  box-shadow: none;
  transition: transform 0.15s ease, box-shadow 0.15s ease, opacity 0.2s ease;
  position: relative;
  min-width: 0;
  overflow: hidden;
}

.wishlist-card.is-completed {
  opacity: 0.65;
  background: #f8f9fb;
  border-color: #e5e6e8;
}

.wishlist-card.is-surprise {
  border-left: 4px solid #1c1b19;
  background: linear-gradient(to right, #f8f9fb 0%, #ffffff 15%);
}

/* CARD META ROW */
.card-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  gap: 6px;
}

.badges-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.meta-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
}

.surprise-badge {
  background: #f2f3f5;
  color: #1c1b19;
  border: 1px solid #e5e6e8;
}

.completed-badge {
  background: #f2f3f5;
  color: #6f6f6f;
  border: 1px solid #e7e8ea;
}

.store-badge {
  background: #f2f3f5;
  color: #545454;
  border: 1px solid #e5e6e8;
}

/* CARD MAIN CONTENT */
.card-main-content {
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.card-thumb-wrap {
  width: 76px;
  height: 76px;
  border-radius: 12px;
  background: #f2f3f5;
  overflow: hidden;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #e5e6e8;
}

.card-thumb-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.card-thumb-wrap.placeholder {
  color: #d4d4d4;
  font-size: 32px;
}

.card-info-col {
  flex: 1;
  min-width: 0;
}

.card-item-title {
  font-size: 15px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0 0 4px;
  line-height: 1.3;
  word-break: break-word;
}

.strike-title {
  text-decoration: line-through;
  color: #a2a2a2;
}

.card-price-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin-bottom: 4px;
}

.price-val {
  font-size: 16px;
  font-weight: 700;
  color: #1c1b19;
}

.currency-val {
  font-size: 12px;
  font-weight: 700;
  color: #737373;
}

.card-note-text {
  font-size: 12px;
  color: #545454;
  background: #f8f9fb;
  padding: 4px 8px;
  border-radius: 8px;
  margin: 4px 0 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  word-break: break-word;
  overflow-wrap: break-word;
  min-width: 0;
  max-width: 100%;
}

.surprise-explainer-note {
  font-size: 11px;
  color: #737373;
  margin: 6px 0 0;
  font-weight: 600;
}

/* CARD ACTIONS BAR */
.card-actions-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #f2f3f5;
}

.card-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 700;
  padding: 6px 10px;
  border: 1px solid #e5e6e8;
  background: #ffffff;
  color: #545454;
  cursor: pointer;
  transition: all 0.15s ease;
}

.card-btn:active {
  transform: scale(0.95);
}

.link-btn {
  color: #1c1b19;
  background: #f2f3f5;
  border-color: #e5e6e8;
}

.complete-btn {
  color: #585858;
  background: #f8f9fb;
  border-color: #e7e8ea;
}

.complete-btn.is-completed {
  background: #f2f3f5;
  color: #6f6f6f;
}

.edit-btn, .delete-btn {
  padding: 6px 8px;
  font-size: 14px;
}

.edit-btn:hover {
  background: #f8f9fb;
  color: #1c1b19;
}

.delete-btn {
  color: #c2412d;
}

.delete-btn:hover {
  background: #f3f4f6;
}

/* WISHLIST SHEET MODAL (DRAGGABLE BOTTOM SHEET) */
ion-modal.wishlist-sheet {
  --border-radius: 28px 28px 0 0;
  --background: var(--dn-canvas);
  --box-shadow: 0 -12px 40px color-mix(in srgb, var(--dn-ink) 13%, transparent);
}
@media (min-width: 768px) {
  ion-modal.wishlist-sheet { --border-radius: 28px; }
}
.wishlist-sheet .dn-form-sheet-title-row > .nest-icon { font-size: 21px; }
.wishlist-modal-content {
  --background: var(--dn-canvas);
  --padding-top: 12px;
  --padding-bottom: 28px;
  --padding-start: clamp(12px, 4vw, 20px);
  --padding-end: clamp(12px, 4vw, 20px);
}

.modal-form-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.modal-scraped-preview {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 20px;
}

.preview-thumb-box {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  overflow: hidden;
  background: #ffffff;
  border: 1px solid #e5e6e8;
}

.preview-thumb-box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.preview-info-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.preview-store-pill {
  font-size: 11px;
  font-weight: 700;
  color: #1c1b19;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.preview-price-tag {
  font-size: 13.5px;
  font-weight: 700;
  color: #1c1b19;
}

/* TARGET CHOICE GRID */
.target-choice-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.target-choice-btn {
  background: #f8f9fb;
  border: 1px solid #e5e6e8;
  border-radius: 12px;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  cursor: pointer;
  transition: all 0.15s ease;
  color: #1c1b19;
}

.target-btn-icon {
  font-size: 20px;
  margin-bottom: 4px;
  color: #737373;
}

.target-btn-title {
  font-size: 12px;
  font-weight: 700;
  display: block;
}

.target-choice-btn.active {
  background: var(--dn-accent);
  border-color: var(--dn-accent-deep);
  color: var(--dn-accent-ink);
}

.target-choice-btn.active .target-btn-icon {
  color: var(--dn-accent-ink);
}

.target-btn-sub {
  font-size: 9.5px;
  color: #a2a2a2;
  display: block;
  margin-top: 2px;
}

/* VISIBILITY CHOICE TOGGLE */
.visibility-box-group {
  background: #f2f3f5;
  border: 1px solid #e8e9eb;
  border-radius: 14px;
  padding: 12px;
}

.visibility-toggle-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 4px;
}

.vis-choice-btn {
  background: #ffffff;
  border: 1px solid #e5e6e8;
  border-radius: 10px;
  padding: 8px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  text-align: left;
  cursor: pointer;
  transition: all 0.15s ease;
}

.vis-choice-btn.active {
  border-color: var(--dn-accent-deep);
  background: var(--dn-accent);
}

.vis-choice-btn.surprise.active {
  border-color: var(--dn-accent-deep);
  background: var(--dn-accent);
  box-shadow: none;
}

.vis-icon {
  font-size: 18px;
  color: #737373;
  flex-shrink: 0;
  margin-top: 2px;
}

.vis-choice-btn.surprise.active .vis-icon {
  color: #1c1b19;
}

.vis-texts {
  display: flex;
  flex-direction: column;
}

.vis-title {
  font-size: 12px;
  font-weight: 700;
  color: #1c1b19;
}

.vis-sub {
  font-size: 10px;
  color: #737373;
  margin-top: 2px;
  line-height: 1.2;
}

.visibility-hint {
  font-size: 11px;
  color: #737373;
  margin: 8px 0 0;
  line-height: 1.3;
}

.visibility-hint ion-icon {
  vertical-align: -0.125em;
}

/* INPUT STYLES */
.modal-styled-input {
  background: var(--dn-field);
  --background: var(--dn-field);
  --padding-start: 12px;
  --padding-end: 12px;
  border-radius: 14px;
  border: 1px solid var(--dn-field-line);
  font-size: 16px;
  color: #1c1b19;
  min-height: 52px;
}

.modal-styled-input:focus-within {
  border-color: var(--dn-accent-ink);
  box-shadow: 0 0 0 2px var(--dn-accent-deep);
}

.modal-textarea-styled {
  --padding-top: 10px;
  border-radius: 12px;
}

.price-input-row {
  display: flex;
  gap: 8px;
}

.price-input-field {
  flex: 1;
}

.modal-styled-select {
  width: 90px;
  background: var(--dn-field);
  border: 1px solid var(--dn-field-line);
  border-radius: 12px;
  font-size: 13px;
  font-weight: 700;
  color: #1c1b19;
  padding: 0 8px;
  outline: none;
}

.modal-styled-select:focus {
  border-color: #1c1b19;
}

/* MODAL ACTIONS */
.modal-actions-footer {
  display: flex;
  gap: 10px;
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px solid #f2f3f5;
}

.delete-item-btn {
  background: #f3f4f6;
  border: 1px solid #fcefec;
  color: #c2412d;
  font-size: 13px;
  font-weight: 700;
  padding: 10px 14px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.save-item-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 12px 20px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 700;
  border: none;
  cursor: pointer;
}

.save-item-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* ===== Beige accent: empty states ===== */
.empty-icon-wrap {
  background: var(--dn-cream) !important;
  color: var(--dn-cream-ink) !important;
  border: none !important;
}

/* =========================================================
   WISHLIST – compact rows (wl-*)
   ========================================================= */
.wishlist-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(8px, 2.7vw, 14px);
}
@media (min-width: 680px) {
  .wishlist-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.wl-row {
  display: grid;
  grid-template-rows: auto 1fr auto;
  gap: 9px;
  min-width: 0;
  padding: clamp(8px, 2.7vw, 12px);
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  background: var(--dn-bg);
}
.wl-thumb {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 4 / 3;
  padding: 0;
  overflow: hidden;
  border-radius: 16px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 24px;
  cursor: pointer;
}
.wl-thumb img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: var(--dn-bg);
}
.wl-body { display: grid; gap: 5px; align-content: start; min-width: 0; }
.wl-title-heading { margin: 0; min-width: 0; }
.wl-title {
  --dn-button-surface: var(--dn-button-state, transparent);
  display: block;
  max-width: 100%;
  padding: 1px 0;
  border-radius: 4px;
  color: var(--dn-ink);
  font-size: 15px;
  font-weight: 750;
  line-height: 1.25;
  text-align: start;
  overflow-wrap: anywhere;
}
.wl-row.is-completed .wl-title { --dn-button-ink: var(--dn-muted); }
.wl-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dn-muted); font-size: 12px; }
.wl-target,.wl-secret {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  width: fit-content;
  max-width: 100%;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 11px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.wl-target ion-icon,.wl-secret ion-icon { flex: none; }
.wl-note {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--dn-muted);
  font-size: 12px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.wl-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.wl-tags:empty { display: none; }
.wl-price { color: var(--dn-ink); font-size: 14px; font-weight: 750; overflow-wrap: anywhere; }
.wl-secret { background: var(--dn-soft); color: var(--dn-muted); }
.wl-side {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--dn-line);
}
.wl-check,.wl-more {
  --dn-button-surface: var(--dn-button-state, var(--dn-accent));
  --dn-button-ink: var(--dn-accent-ink);
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  font-size: 18px;
}
.wl-check.done { --dn-button-state: var(--dn-accent-deep); border-color: var(--dn-accent-ink); }
.wl-more { --dn-button-surface: var(--dn-button-state, var(--dn-bg)); }

.wi-entry {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
  padding: 12px 14px 12px 12px;
  border: none;
  border-radius: 20px;
  background: var(--dn-cream);
  font-family: inherit;
  text-align: left;
  color: var(--dn-ink);
  cursor: pointer;
}

.wi-entry-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: #ffffff;
  color: var(--dn-cream-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 21px;
  flex-shrink: 0;
}

.wi-entry-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wi-entry-title {
  font-size: 15px;
  font-weight: 600;
}

.wi-entry-sub {
  font-size: 12.5px;
  color: var(--dn-cream-ink);
}

.wi-entry-arrow {
  font-size: 16px;
  color: var(--dn-cream-ink);
  flex-shrink: 0;
}

.wi-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 22px 18px 20px;
  border-radius: 24px;
  background: var(--dn-cream);
  text-align: center;
}

.wi-hero-title {
  margin: 0;
  font-family: var(--dn-serif);
  font-size: 22px;
  font-weight: 600;
  color: var(--dn-ink);
}

.wi-hero-desc {
  margin: 6px 0 0;
  max-width: 300px;
  font-size: 14px;
  line-height: 1.45;
  color: var(--dn-cream-ink);
}

.wi-form {
  margin-top: 22px;
}

.wi-input {
  --background: var(--dn-field);
  --padding-start: 14px;
  --padding-end: 12px;
  --placeholder-color: var(--dn-faint);
  --placeholder-opacity: 1;
  --color: var(--dn-ink);
  min-height: 52px;
  border: 1px solid var(--dn-field-line);
  border-radius: 16px;
  font-size: 15.5px;
}

.wi-input-icon {
  margin-right: 8px;
  font-size: 18px;
  color: var(--dn-muted);
}

.wi-error {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  background: #fbefec;
  color: var(--dn-danger);
  font-size: 13.5px;
  line-height: 1.4;
}

.wi-error ion-icon {
  font-size: 17px;
  flex-shrink: 0;
}

.wi-submit {
  width: 100%;
  margin-top: 16px;
}

.wi-submit:disabled {
  opacity: 0.4;
}

.wi-spinner {
  width: 18px;
  height: 18px;
  color: currentColor;
}

.wi-manual {
  --dn-button-surface: transparent;
  display: block;
  margin: 14px auto 0;
  padding: 8px 12px;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--dn-muted);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
</style>
