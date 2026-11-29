<template>
  <ion-page class="section-page section-page--pet">
    <ion-header class="ion-no-border" :translucent="true">
      <ion-toolbar>
        <div class="dn-page-header">
          <div class="header-action-row">
            <h1 class="dn-header-title">Zwierzak</h1>
            <div class="briar-header-actions">
              <button type="button" class="dn-header-btn dn-header-btn--soft briar-wardrobe-button" aria-haspopup="dialog" @click="wardrobeOpen = true">
                <ion-icon :icon="shirtOutline" aria-hidden="true" />
                Garderoba
              </button>
              <button type="button" class="dn-header-btn briar-edit-button" aria-label="Edytuj zwierzaka" aria-haspopup="dialog" @click="openEditor">
                <ion-icon :icon="pencilOutline" aria-hidden="true" />
                <span>Edytuj</span>
              </button>
            </div>
          </div>
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content :fullscreen="true" class="briar-content">
      <main class="briar-view">
        <section class="dn-card briar-home" aria-labelledby="briar-name"
          @pointerdown="startRoomSwipe" @pointerup="finishRoomSwipe" @pointercancel="cancelRoomSwipe">
          <div class="briar-identity">
            <div class="briar-name">
              <DuoNestIcon name="pet" tile />
              <h2 id="briar-name" :title="displayName">{{ displayName }}</h2>
            </div>
            <span v-if="stats" class="dn-pill briar-mood">
              <ion-icon class="dn-pastel-icon" data-tone="mint" :icon="leafOutline" aria-hidden="true" />
              {{ getPetMood(stats) }}
            </span>
          </div>
          <div
            class="briar-stage"
            role="group"
            aria-label="Scena zwierzaka"
            aria-describedby="briar-room-help"
            :data-room="room.id"
            data-no-swipe
            tabindex="0"
            @keydown.left.prevent="changeRoom(-1)"
            @keydown.right.prevent="changeRoom(1)"
          >
            <img v-if="active" :key="room.id" :src="room.image" class="briar-scenery" alt="" decoding="async" draggable="false" />
            <div class="briar-character">
              <button
                type="button"
                class="briar-pet dn-button-preview"
                :aria-label="`Pogłaszcz zwierzaka: ${displayName}`"
                :disabled="status !== 'ready'"
                @click="petBunny"
              >
                <DuoPetCharacter
                  ref="character"
                  class="briar-animation"
                  :active="active"
                  :outfit="outfit"
                  :items="items"
                  @status="status = $event"
                />
              </button>
            </div>
            <div v-if="status !== 'ready'" class="briar-status" role="status">
              <div v-if="status === 'loading'" class="briar-loading">
                <ion-spinner name="crescent" aria-hidden="true" />
                Wczytywanie zwierzaka
              </div>
              <span v-else>Nie udało się wczytać animacji zwierzaka.</span>
            </div>
          </div>
          <span id="briar-room-help" hidden>Przesuń w lewo lub w prawo albo użyj strzałek, aby zmienić pokój.</span>

          <div class="briar-room-picker" role="group" aria-label="Wybór pokoju">
            <button
              v-for="(option, index) in rooms"
              :key="option.id"
              type="button"
              class="briar-room-option"
              :aria-pressed="roomIndex === index"
              @click="roomIndex = index"
            >
              <span class="briar-room-thumb" aria-hidden="true">
                <img v-if="active" :src="option.image" alt="" loading="lazy" decoding="async" />
              </span>
              <span>{{ option.label }}</span>
            </button>
          </div>

          <section class="briar-room" aria-labelledby="briar-current-room" data-no-swipe>
            <h3 id="briar-current-room" aria-live="polite">{{ room.label }}</h3>
            <div class="briar-room-actions">
              <button
                v-for="kind in room.actions"
                :key="kind"
                type="button"
                class="dn-button-secondary"
                :disabled="!stats || !!busyAction || !!retryRequest || displayPercent(stats[PET_ACTIONS[kind].need]) >= PET_LIMITS.full"
                :aria-busy="busyAction === kind"
                @click="care(kind, $event)"
              >
                <ion-spinner v-if="busyAction === kind" name="crescent" aria-hidden="true" />
                <ion-icon v-else class="dn-pastel-icon" :data-tone="careOptions[kind].tone"
                  :icon="careOptions[kind].icon" aria-hidden="true" />
                {{ careOptions[kind].label }}
              </button>
            </div>
            <p v-if="actionError" class="briar-action-error" role="alert">{{ actionError }}</p>
            <button v-if="retryRequest && !busyAction" type="button" class="dn-button-secondary briar-action-retry" @click="care(retryRequest.kind, $event)">
              Ponów akcję
            </button>
          </section>
        </section>

        <section class="dn-card briar-stats" aria-labelledby="briar-stats-title" :aria-busy="loading">
          <h2 id="briar-stats-title">Statystyki</h2>
          <ul v-if="stats" class="briar-stats-grid" role="list">
            <li v-for="stat in statOptions" :key="stat.id" class="briar-stat" :data-tone="stat.tone" :class="{ 'is-neglected': isNeglected(stat.id, stats[stat.id]) }">
              <div class="briar-stat-top">
                <span class="briar-stat-icon" aria-hidden="true">
                  <ion-icon class="dn-pastel-icon" :data-tone="stat.tone" :icon="stat.icon" />
                </span>
                <span class="briar-stat-value" aria-hidden="true">{{ displayPercent(stats[stat.id]) }}%</span>
              </div>
              <span class="briar-stat-label">{{ stat.label }}</span>
              <div
                class="briar-stat-track"
                role="meter"
                :aria-label="stat.label"
                :aria-valuemin="stat.id === 'health' ? PET_LIMITS.healthMin : 0"
                :aria-valuemax="PET_LIMITS.full"
                :aria-valuenow="displayPercent(stats[stat.id])"
              >
                <span :style="{ width: `${displayPercent(stats[stat.id])}%` }" />
              </div>
            </li>
          </ul>
          <p v-else-if="!syncError" class="briar-stats-message" role="status">Wczytywanie statystyk…</p>
          <template v-if="syncError">
            <p class="briar-stats-message is-error" role="alert">Nie udało się pobrać aktualnego stanu zwierzaka.</p>
            <button type="button" class="dn-button-secondary briar-stats-retry" @click="refresh">Odśwież</button>
          </template>
        </section>
      </main>
    </ion-content>

    <ion-modal
      :is-open="wardrobeOpen"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--pet bunny-wardrobe"
      :breakpoints="[0, 1]"
      :initial-breakpoint="1"
      aria-labelledby="bunny-wardrobe-title"
      @didDismiss="wardrobeOpen = false"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="pet" tile />
              <h2 id="bunny-wardrobe-title" class="dn-form-sheet-title">Garderoba</h2>
            </div>
            <button type="button" class="dn-form-sheet-close" aria-label="Zamknij" @click="wardrobeOpen = false">
              <ion-icon :icon="closeOutline" aria-hidden="true" />
            </button>
          </div>
        </ion-toolbar>
        <div class="bunny-wardrobe-categories" role="group" aria-label="Kategorie ubioru">
          <button
            v-for="(category, field) in wardrobeCategories"
            :key="field"
            type="button"
            class="dn-button-secondary"
            :aria-pressed="wardrobeCategory === field"
            @click="selectWardrobeCategory(field)"
          >
            {{ category }}
          </button>
        </div>
      </ion-header>
      <div :key="wardrobeCategory" class="bunny-wardrobe-scroll ion-content-scroll-host">
        <div v-if="wardrobeItems.length || (!wardrobeLoading && !wardrobeLoadFailed)" class="bunny-wardrobe-items">
          <details v-for="section in wardrobeSections" :key="section.label" class="bunny-wardrobe-section">
            <summary class="bunny-wardrobe-section-summary">
              <span>{{ section.label }}</span>
              <span class="bunny-wardrobe-section-count">{{ section.items.length }}</span>
              <ion-icon :icon="chevronDownOutline" aria-hidden="true" />
            </summary>
            <div v-if="section.items.length" class="bunny-wardrobe-items bunny-wardrobe-section-items">
              <button
                v-for="item in section.items"
                :key="item.id"
                type="button"
                class="bunny-wardrobe-item dn-local-button-colors"
                :data-pet-rarity="item.rarity"
                :aria-pressed="selectedWardrobeItem === item.id"
                :aria-busy="savingWardrobeItem === item.id"
                :disabled="!partnership || !item.active || !ownedIds.has(item.id) || Boolean(savingWardrobeItem)"
                @click="equip(item)"
              >
                <DuoPetItemArt v-if="item.art" :art="item.art" class="bunny-wardrobe-thumbnail" aria-hidden="true" />
                <img v-else-if="item.previewPath" :src="assetUrl(item.previewPath)"
                  class="bunny-wardrobe-thumbnail" alt="" width="64" height="48" loading="lazy" />
                <span v-else class="bunny-wardrobe-thumbnail" aria-hidden="true"><ion-icon :icon="shirtOutline" /></span>
                <span class="bunny-wardrobe-item-name">
                  <span class="bunny-wardrobe-item-label">{{ item.label }}</span>
                  <DuoPetRarityBadge :rarity="item.rarity" />
                </span>
                <span class="bunny-wardrobe-item-action">
                  <ion-icon v-if="!ownedIds.has(item.id)" :icon="lockClosedOutline" aria-hidden="true" />
                  {{ wardrobeItemAction(item) }}
                </span>
              </button>
            </div>
            <p v-else class="bunny-wardrobe-empty bunny-wardrobe-section-items">Brak elementów w tej sekcji.</p>
          </details>
        </div>
        <p v-if="wardrobeLoading" class="bunny-wardrobe-empty" role="status">Wczytywanie garderoby…</p>
        <div v-if="wardrobeLoadFailed" class="bunny-wardrobe-empty">
          <p role="alert">Nie udało się wczytać garderoby.</p>
          <button type="button" class="dn-button-secondary" @click="refreshWardrobe">Spróbuj ponownie</button>
        </div>
        <p v-if="wardrobeSaveFailed" class="bunny-wardrobe-error" role="alert">Nie udało się zapisać wyglądu. Spróbuj ponownie.</p>
      </div>
    </ion-modal>

    <ion-modal
      :is-open="editorOpen"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--pet bunny-editor"
      :breakpoints="[0, 1]"
      :initial-breakpoint="1"
      :can-dismiss="canDismissEditor"
      aria-labelledby="bunny-editor-title"
      @didDismiss="editorOpen = false"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="pet" tile />
              <h2 id="bunny-editor-title" class="dn-form-sheet-title">Edytuj zwierzaka</h2>
            </div>
            <button type="button" class="dn-form-sheet-close" aria-label="Zamknij" :disabled="savingName" @click="editorOpen = false">
              <ion-icon :icon="closeOutline" aria-hidden="true" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>
      <ion-content class="ion-padding">
        <form class="bunny-name-form dn-sheet-section" @submit.prevent="saveName">
          <label for="bunny-name">Imię zwierzaka</label>
          <input
            id="bunny-name"
            v-model="draftName"
            type="text"
            maxlength="40"
            autocapitalize="words"
            enterkeyhint="done"
            :disabled="savingName"
          />
          <p v-if="nameSaveFailed" class="bunny-name-error" role="alert">Nie udało się zapisać imienia. Spróbuj ponownie.</p>
          <button class="dn-button-primary" type="submit" :disabled="savingName || !draftName.trim()">
            {{ savingName ? 'Zapisywanie…' : 'Zapisz imię' }}
          </button>
        </form>
      </ion-content>
    </ion-modal>
  </ion-page>
</template>

<script setup lang="ts">
import { chevronDownOutline, closeOutline, flashOutline, gameControllerOutline, happyOutline, heartOutline, leafOutline, lockClosedOutline, moonOutline, pawOutline, pencilOutline, restaurantOutline, shirtOutline, sparklesOutline, waterOutline } from 'ionicons/icons'
import { useDuoState } from '~/composables/useDuoState'
import { useDuoPetCare } from '~/composables/useDuoPetCare'
import { useDuoPetWardrobe } from '~/composables/useDuoPetWardrobe'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import DuoPetItemArt from '~/components/DuoPetItemArt.vue'
import { loadFromStorage, saveToStorage } from '~/composables/duo/utils'
import { getPetMood, PET_ACTIONS, PET_LIMITS, type PetActionType, type PetStats } from '~/functions/src/petCare'
import { PET_WARDROBE_SLOTS, type PetWardrobeItem, type PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

const props = defineProps<{ active: boolean }>()
const assetUrl = usePetWardrobeAssetUrl()
const { authUser, partnership, updatePartnershipSettings, triggerToast } = useDuoState()
const petName = computed(() => partnership.value?.pet_name?.trim() || '')
const displayName = computed(() => petName.value || 'Królik')
const wardrobeCategories = PET_WARDROBE_SLOTS
const defaultWardrobeCategory = 'pet_fur'
const wardrobeCategory = ref<PetWardrobeSlot>(defaultWardrobeCategory)
const wardrobeCategoryKey = computed(() => authUser.value?.id ? `duonest_wardrobe_category_${authUser.value.id}` : null)
watch(wardrobeCategoryKey, (key) => {
  const saved = key ? loadFromStorage<unknown>(key, null) : null
  wardrobeCategory.value = typeof saved === 'string' && Object.prototype.hasOwnProperty.call(wardrobeCategories, saved)
    ? saved as PetWardrobeSlot
    : defaultWardrobeCategory
}, { immediate: true })

const wardrobeOpen = ref(false)
const {
  items, outfit, ownedIds, loading: wardrobeLoading, loadFailed: wardrobeLoadFailed,
  saveFailed: wardrobeSaveFailed, saving: savingWardrobeItem, refresh: refreshWardrobe, equip
} = useDuoPetWardrobe(computed(() => props.active), wardrobeOpen)
const wardrobeItems = computed(() => items.value
  .filter(item => item.slot === wardrobeCategory.value && (item.active || ownedIds.value.has(item.id))))
const wardrobeSections = computed(() => [
  { label: 'Posiadane', items: wardrobeItems.value.filter(item => ownedIds.value.has(item.id)) },
  { label: 'Nieposiadane', items: wardrobeItems.value.filter(item => !ownedIds.value.has(item.id)) }
])
const selectedWardrobeItem = computed(() => outfit.value[wardrobeCategory.value])

const statOptions = [
  { id: 'hunger', label: 'Najedzenie', icon: restaurantOutline, tone: 'peach' },
  { id: 'hydration', label: 'Nawodnienie', icon: waterOutline, tone: 'sky' },
  { id: 'hygiene', label: 'Higiena', icon: sparklesOutline, tone: 'mint' },
  { id: 'happiness', label: 'Szczęście', icon: happyOutline, tone: 'lilac' },
  { id: 'energy', label: 'Energia', icon: flashOutline, tone: 'periwinkle' },
  { id: 'health', label: 'Zdrowie', icon: heartOutline, tone: 'rose' }
] as const

const rooms = [
  { id: 'dining-room', label: 'Jadalnia', image: '/pet-rooms/dining-room.webp', actions: ['feed', 'hydrate'] },
  { id: 'bathroom', label: 'Łazienka', image: '/pet-rooms/bathroom.webp', actions: ['clean'] },
  { id: 'game-room', label: 'Salon gier', image: '/pet-rooms/game-room.webp', actions: ['play'] },
  { id: 'bedroom', label: 'Sypialnia', image: '/pet-rooms/bedroom.webp', actions: ['rest'] }
] as const

const careOptions = {
  feed: { label: 'Nakarm', icon: restaurantOutline, animation: 'feed', tone: 'peach' },
  hydrate: { label: 'Daj pić', icon: waterOutline, animation: 'drink', tone: 'sky' },
  clean: { label: 'Umyj', icon: sparklesOutline, animation: 'wash', tone: 'mint' },
  play: { label: 'Pobaw się', icon: gameControllerOutline, animation: 'play', tone: 'lilac' },
  rest: { label: 'Odpoczynek', icon: moonOutline, animation: 'sleep', tone: 'lilac' }
} satisfies Record<PetActionType, { label: string; icon: string; animation: string; tone: string }>

const { stats, loading, syncError, actionError, busyAction, retryRequest, refresh, performCare } = useDuoPetCare(computed(() => props.active))

const roomIndex = ref(0)
const room = computed(() => rooms[roomIndex.value])
const character = ref<InstanceType<typeof DuoPetCharacter> | null>(null)
const status = ref<'loading' | 'ready' | 'error'>('loading')
const editorOpen = ref(false)
const draftName = ref('')
const savingName = ref(false)
const nameSaveFailed = ref(false)
let roomSwipe: { pointerId: number; x: number; y: number } | undefined
let swipedRoom = false

const canDismissEditor = () => !savingName.value

function changeRoom(step: number) {
  roomIndex.value = (roomIndex.value + step + rooms.length) % rooms.length
}

function startRoomSwipe(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  if (!(event.target instanceof Element) || !event.target.closest('.briar-stage, .briar-room')) return
  swipedRoom = false
  roomSwipe = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  event.target.setPointerCapture(event.pointerId)
}

function finishRoomSwipe(event: PointerEvent) {
  if (roomSwipe?.pointerId !== event.pointerId) return
  const dx = event.clientX - roomSwipe.x
  const dy = event.clientY - roomSwipe.y
  roomSwipe = undefined
  if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.25) return

  swipedRoom = true
  changeRoom(dx > 0 ? -1 : 1)
}

function cancelRoomSwipe(event: PointerEvent) {
  if (roomSwipe?.pointerId === event.pointerId) roomSwipe = undefined
}

function petBunny(event: MouseEvent) {
  if (swipedRoom && event.detail > 0) return
  character.value?.trigger('pet')
}

async function care(kind: PetActionType, event: MouseEvent) {
  if (swipedRoom && event.detail > 0) return

  const result = await performCare(kind)
  if (!result || result.gained <= 0 || !props.active) return

  if ('vibrate' in navigator) navigator.vibrate(15)
  character.value?.trigger(careOptions[kind].animation)
}

function displayPercent(value: number) {
  return Math.round(value)
}

function isNeglected(id: keyof PetStats, value: number) {
  return value <= (id === 'health' ? PET_LIMITS.sick : PET_LIMITS.needsCare)
}

function selectWardrobeCategory(field: PetWardrobeSlot) {
  wardrobeCategory.value = field
  const key = wardrobeCategoryKey.value
  if (key) saveToStorage(key, field)
}

function wardrobeItemAction(item: PetWardrobeItem) {
  if (!item.active) return 'Archiwalny'
  if (!ownedIds.value.has(item.id)) return 'Zablokowany'
  if (savingWardrobeItem.value === item.id) return 'Zapisywanie…'
  return selectedWardrobeItem.value === item.id ? 'Zdejmij' : 'Załóż'
}

function openEditor() {
  draftName.value = petName.value
  nameSaveFailed.value = false
  editorOpen.value = true
}

async function saveName() {
  const name = draftName.value.trim().slice(0, 40)
  if (!name || savingName.value) return

  savingName.value = true
  nameSaveFailed.value = false
  try {
    if (await updatePartnershipSettings({ pet_name: name })) {
      editorOpen.value = false
      triggerToast('Zmieniono imię pupila', { type: 'love' })
    } else {
      nameSaveFailed.value = true
    }
  } catch {
    nameSaveFailed.value = true
  } finally {
    savingName.value = false
  }
}
</script>

<style scoped>
.dn-page-header {
  max-width: 720px;
  margin-inline: auto;
  padding-inline: clamp(12px, 4vw, 24px);
}
.dn-header-title { margin: 0; font-size: clamp(26px, 7vw, 34px); }
.briar-header-actions {
  display: flex;
  gap: 6px;
}
.briar-header-actions button { min-height: 44px; border-radius: 999px; }

@media (max-width: 420px) {
  .briar-wardrobe-button {
    padding-inline: 11px;
  }

  .briar-edit-button {
    width: 44px;
    padding: 0;
  }

  .briar-edit-button span {
    display: none;
  }
}

@media (max-width: 360px) {
  .dn-page-header {
    padding-inline: 12px;
  }

  .header-action-row {
    gap: 8px;
  }
}

.briar-content {
  --background: var(--dn-canvas);
  --padding-bottom: calc(105px + env(safe-area-inset-bottom, 0px));
}

.briar-view {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  width: min(100%, 720px);
  margin-inline: auto;
  padding: 10px clamp(12px, 4vw, 24px) 20px;
}

.briar-home,.briar-stats {
  margin: 0;
  padding: clamp(10px, 3vw, 16px);
  border-radius: 28px;
}
.briar-home { display: grid; gap: 12px; }
.briar-identity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  flex-wrap: wrap;
  padding: 1px 2px;
}
.briar-name {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 130px;
  min-width: 0;
}
.briar-name h2 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--dn-ink);
  font: 700 clamp(21px, 6vw, 30px) / 1.15 var(--dn-serif);
  letter-spacing: -.025em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.briar-name .nest-icon,
.section-page--pet .dn-form-sheet-title-row > .nest-icon {
  font-size: 20px;
}
.briar-mood {
  margin: 0;
  max-width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--dn-line);
  color: var(--dn-accent-ink);
  background: var(--dn-accent);
  font-size: 11px;
  font-weight: 700;
}
.briar-mood ion-icon { flex: none; font-size: 14px; }

.briar-stage {
  position: relative;
  isolation: isolate;
  aspect-ratio: 3 / 2;
  min-height: 164px;
  overflow: hidden;
  touch-action: pan-y;
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  background: var(--dn-accent);
}
.briar-stage:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: 2px;
}
.briar-scenery {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  animation: briar-room-appear 220ms ease-out both;
}
@keyframes briar-room-appear {
  from { opacity: .45; }
  to { opacity: 1; }
}
.briar-character {
  position: absolute;
  inset: auto 0 -3% 0;
  width: min(70%, 390px);
  margin-inline: auto;
}
.briar-pet {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 20px;
  background: transparent;
}
.briar-pet:not(:disabled) { cursor: pointer; }
.briar-pet:disabled { pointer-events: none; }
.briar-pet:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: -4px;
}
.briar-animation {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  pointer-events: none;
}
.briar-status {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 12px;
  pointer-events: none;
  color: var(--dn-accent-ink);
  text-align: center;
}
.briar-status > span,.briar-loading {
  padding: 8px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  font-size: 13px;
  font-weight: 700;
}
.briar-loading { display: flex; align-items: center; gap: 7px; }
.briar-loading ion-spinner { --color: var(--dn-accent-ink); width: 16px; height: 16px; }

.briar-room-picker {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(3px, 1.4vw, 8px);
}
.briar-room-option {
  --dn-button-surface: var(--dn-button-state, var(--dn-canvas));
  display: grid;
  grid-template-rows: auto 1fr;
  place-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px 4px 6px;
  border: 1px solid var(--dn-line);
  border-radius: 15px;
  font-size: clamp(10px, 3vw, 13px);
  font-weight: 700;
  line-height: 1.2;
}
.briar-room-option[aria-pressed="true"] {
  --dn-button-surface: var(--dn-accent-deep);
  border-color: var(--dn-accent-ink);
}
.briar-room-thumb {
  display: block;
  width: 100%;
  aspect-ratio: 2 / 1;
  overflow: hidden;
  border-radius: 10px;
  background: var(--dn-accent);
}
.briar-room-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.briar-room {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--dn-line);
  border-radius: 19px;
  background: var(--dn-canvas);
  touch-action: pan-y;
}
.briar-room h3 {
  margin: 0;
  color: var(--dn-ink);
  font-size: 16px;
  font-weight: 800;
}
.briar-room-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.briar-room-actions button,.briar-action-retry {
  --dn-button-ink: var(--dn-accent-ink);
  min-height: 44px;
  margin: 0;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  font-weight: 700;
}
.briar-room-actions button { flex: 1 1 96px; }
.briar-room-actions button:disabled { opacity: .6; }
.briar-room-actions ion-icon,.briar-room-actions ion-spinner {
  width: 17px;
  height: 17px;
  --color: var(--dn-accent-ink);
}
.briar-action-error { margin: 0; color: var(--dn-danger); font-size: 13px; }
.briar-action-retry { justify-self: start; }

@media (prefers-reduced-motion: reduce) {
  .briar-scenery { animation: none; }
}

.briar-stats h2 {
  margin: 0 0 12px;
  color: var(--dn-ink);
  font: 650 22px / 1.2 var(--dn-serif);
  letter-spacing: -0.025em;
}

.briar-stats-message {
  margin: 10px 0 0;
  color: var(--dn-muted);
  font-size: 13px;
}

.briar-stats-message.is-error {
  color: var(--dn-danger);
}

.briar-stats-retry {
  margin-top: 8px;
}

.briar-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
@media (min-width: 540px) {
  .briar-stats-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (min-width: 820px) {
  .dn-page-header { max-width: 960px; }
  .briar-view {
    width: min(100%, 960px);
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
    align-items: start;
  }
  .briar-stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.briar-stat {
  --stat-tone: var(--dn-icon-rose);
  display: grid;
  gap: 6px;
  padding: 10px 11px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: color-mix(in srgb, var(--stat-tone) 9%, var(--dn-bg));
}
.briar-stat[data-tone="peach"] { --stat-tone: var(--dn-icon-peach); }
.briar-stat[data-tone="sky"] { --stat-tone: var(--dn-icon-sky); }
.briar-stat[data-tone="mint"] { --stat-tone: var(--dn-icon-mint); }
.briar-stat[data-tone="lilac"] { --stat-tone: var(--dn-icon-lilac); }
.briar-stat[data-tone="periwinkle"] { --stat-tone: var(--dn-icon-periwinkle); }

.briar-stat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.briar-stat-icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--stat-tone) 19%, var(--dn-bg));
  color: var(--dn-cream-ink);
  font-size: 17px;
}

.briar-stat-value {
  color: var(--dn-cream-ink);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.briar-stat-label {
  color: var(--dn-ink);
  font-size: 13px;
  font-weight: 700;
}

.briar-stat-track {
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--stat-tone) 19%, var(--dn-bg));
}

.briar-stat-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: color-mix(in srgb, var(--stat-tone) 74%, var(--dn-ink));
  transition: width 240ms ease-out;
}

.briar-stat.is-neglected {
  border-color: color-mix(in srgb, var(--dn-danger) 24%, var(--dn-cream-deep));
}

.briar-stat.is-neglected .briar-stat-value {
  color: var(--dn-danger);
}

.briar-stat.is-neglected .briar-stat-track span {
  background: color-mix(in srgb, var(--dn-danger) 76%, var(--dn-cream-ink));
}

@media (prefers-reduced-motion: reduce) {
  .briar-stat-track span {
    transition: none;
  }
}

.bunny-editor {
  --height: min(320px, 100%);
}

.bunny-wardrobe {
  --height: auto;
  --max-height: calc(100dvh - max(12px, env(safe-area-inset-top, 0px)));
}

.bunny-wardrobe :deep(.ion-delegate-host) {
  position: relative;
  max-height: var(--max-height);
}

.bunny-wardrobe .dn-form-sheet-header {
  flex: none;
}

.bunny-wardrobe-scroll {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding: 4px 20px calc(16px + env(safe-area-inset-bottom, 0px));
}

.bunny-wardrobe-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 12px 20px;
}

.bunny-wardrobe-categories button {
  --dn-button-surface: var(--dn-button-state, var(--dn-canvas));
  min-height: 44px;
  padding-inline: 12px;
}

.bunny-wardrobe-items {
  display: grid;
  gap: 8px;
}

.bunny-wardrobe-section {
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
  color: var(--dn-ink);
}

.bunny-wardrobe-section-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 8px 14px;
  border-radius: inherit;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  list-style: none;
}

.bunny-wardrobe-section-summary::-webkit-details-marker {
  display: none;
}

.bunny-wardrobe-section-summary:focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: -2px;
}

.bunny-wardrobe-section-summary ion-icon {
  font-size: 16px;
}

.bunny-wardrobe-section[open] .bunny-wardrobe-section-summary ion-icon {
  transform: rotate(180deg);
}

.bunny-wardrobe-section-count {
  min-width: 28px;
  padding: 3px 9px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-field);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.bunny-wardrobe-section .bunny-wardrobe-section-items {
  margin: 0;
  padding: 0 8px 8px;
}

.bunny-wardrobe-item {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 54px;
  padding: 8px 16px 8px 8px;
  border: 1px solid var(--pet-rarity-border, var(--dn-line));
  border-radius: 16px;
  background: var(--pet-rarity-card, var(--dn-field));
  color: var(--dn-ink);
  font-size: 15px;
  font-weight: 700;
  text-align: left;
  cursor: pointer;
}

.bunny-wardrobe-item[aria-pressed='true'] {
  outline: 2px solid var(--pet-rarity-ink, var(--dn-ink));
  outline-offset: -2px;
}

.bunny-wardrobe-item:focus-visible {
  outline: 2px solid var(--pet-rarity-ink, var(--dn-ink));
  outline-offset: 2px;
}

.bunny-wardrobe-item:disabled {
  cursor: default;
}

.bunny-wardrobe-thumbnail {
  display: grid;
  place-items: center;
  width: 64px;
  height: 48px;
  padding: 3px;
  border-radius: 10px;
  background: var(--dn-bg);
  object-fit: contain;
}

.bunny-wardrobe-item-name {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  overflow-wrap: anywhere;
}

.bunny-wardrobe-item-label {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.bunny-wardrobe-item-action {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--pet-rarity-ink, var(--dn-ink));
  font-size: 13px;
  text-align: right;
}

.bunny-wardrobe-empty,
.bunny-wardrobe-error {
  margin: 10px 0 0;
  color: var(--dn-muted);
  font-size: 13px;
}

.bunny-wardrobe-error {
  color: var(--dn-danger);
}

.bunny-name-form {
  display: grid;
  gap: 10px;
  color: var(--dn-ink);
}

.bunny-name-form label {
  font-size: 14px;
  font-weight: 700;
}

.bunny-name-form input {
  width: 100%;
  min-height: 48px;
  padding: 0 14px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  background: var(--dn-field);
  color: inherit;
  font: inherit;
}

.bunny-name-form input:focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: 2px;
}

.bunny-name-form .dn-button-primary {
  margin-top: 6px;
}

.bunny-name-error {
  margin: 0;
  color: var(--dn-danger);
  font-size: 13px;
}

@media (min-width: 680px) {
  .briar-view {
    grid-template-columns: 1.12fr 1fr;
    gap: 24px;
    padding-top: 18px;
  }

  .briar-character {
    width: min(100%, 400px);
  }

  .briar-stats {
    align-self: start;
  }
}
</style>
