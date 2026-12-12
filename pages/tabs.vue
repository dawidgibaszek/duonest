<template>
  <ion-page class="tabs-root-page">
    <div
      ref="containerRef"
      class="tabs-touch-container"
      @scroll.passive="onContainerScroll"
    >
      <div
        ref="headerHost"
        class="tabs-header"
        :class="{ 'is-hidden': hideHeader }"
        :inert="hideHeader"
      />
      <div
        ref="trackRef"
        class="tabs-track"
        :style="{ width: `${visibleTabs.length * 100}%` }"
      >
        <div v-show="visibleTabs.includes(0)" class="tab-slide" :style="slideWidth" :inert="activeTabIndex !== 0" :class="{ 'is-active': activeTabIndex === 0 }">
          <TabNest :header-host="headerHost" :header-title="headerTitle" />
        </div>
        <div v-show="visibleTabs.includes(1)" class="tab-slide" :style="slideWidth" :inert="activeTabIndex !== 1" :class="{ 'is-active': activeTabIndex === 1 }">
          <Transition name="section-menu" :css="animateOrganization">
            <div v-show="!activeDailySubTab" class="subtab-fill-container" :inert="!!activeDailySubTab">
              <TabDaily />
            </div>
          </Transition>
          <Transition v-for="feature in dailyFeatures" :key="feature" name="section-view" :css="animateOrganization">
            <div
              v-show="activeDailySubTab === feature"
              class="subtab-fill-container section-view"
              :inert="activeDailySubTab !== feature"
            >
              <component :is="dailySections[feature]" v-if="visitedSections.has(feature)" />
            </div>
          </Transition>
        </div>
        <div v-show="visibleTabs.includes(3)" class="tab-slide" :style="slideWidth" :inert="activeTabIndex !== 3" :class="{ 'is-active': activeTabIndex === 3 }">
          <Transition name="section-menu" :css="animateLeisure">
            <div v-show="!activeLeisureSubTab" class="subtab-fill-container" :inert="!!activeLeisureSubTab">
              <TabLeisure />
            </div>
          </Transition>
          <Transition v-for="feature in leisureFeatures" :key="feature" name="section-view" :css="animateLeisure">
            <div
              v-show="activeLeisureSubTab === feature"
              class="subtab-fill-container section-view"
              :inert="activeLeisureSubTab !== feature"
            >
              <component :is="leisureSections[feature]" v-if="visitedSections.has(feature)" />
            </div>
          </Transition>
        </div>
        <div v-show="visibleTabs.includes(2)" class="tab-slide" :style="slideWidth" :inert="activeTabIndex !== 2" :class="{ 'is-active': activeTabIndex === 2 }">
          <DuoPetTab v-if="isFeatureEnabled('pet')" :active="activeTabIndex === 2" />
        </div>
      </div>
    </div>

    <div class="duo-tab-bar-wrapper">
      <nav class="duo-native-tab-bar" aria-label="Menu główne"
        :style="{ '--tab-count': visibleTabs.length, '--tab-position': tabPosition(activeTabIndex) }">
        <button
          type="button"
          id="tab-btn-nest"
          class="duo-tab-btn"
          :aria-current="activeTabIndex === 0 ? 'page' : undefined"
          @click="goToTab(0)"
        >
          <div class="tab-icon-wrap">
            <ion-icon class="dn-pastel-icon" data-tone="rose" :icon="ioniconsHome" aria-hidden="true" />
          </div>
          <span class="ion-sr-only">{{ TAB_TITLES.nest }}</span>
        </button>

        <button
          type="button"
          v-if="visibleTabs.includes(1)"
          id="tab-btn-daily"
          class="duo-tab-btn"
          :aria-current="activeTabIndex === 1 ? 'page' : undefined"
          @click="goToTab(1)"
        >
          <div class="tab-icon-wrap">
            <ion-icon class="dn-pastel-icon" data-tone="mint" :icon="ioniconsReader" aria-hidden="true" />
            <span v-if="dailyBadge > 0" class="tab-badge">
              {{ dailyBadge }}
            </span>
          </div>
          <span class="ion-sr-only">{{ TAB_TITLES.daily }}</span>
        </button>

        <button
          type="button"
          v-if="visibleTabs.includes(3)"
          id="tab-btn-leisure"
          class="duo-tab-btn"
          :aria-current="activeTabIndex === 3 ? 'page' : undefined"
          @click="goToTab(3)"
        >
          <div class="tab-icon-wrap">
            <ion-icon class="dn-pastel-icon" data-tone="lilac" :icon="ioniconsSparkles" aria-hidden="true" />
            <span v-if="leisureBadge > 0" class="tab-badge">
              {{ leisureBadge }}
            </span>
          </div>
          <span class="ion-sr-only">{{ TAB_TITLES.leisure }}</span>
        </button>

        <button
          type="button"
          v-if="visibleTabs.includes(2)"
          id="tab-btn-pet"
          class="duo-tab-btn"
          :aria-current="activeTabIndex === 2 ? 'page' : undefined"
          @click="goToTab(2)"
        >
          <div class="tab-icon-wrap">
            <ion-icon class="dn-pastel-icon" data-tone="honey" :icon="ioniconsPaw" aria-hidden="true" />
          </div>
          <span class="ion-sr-only">{{ TAB_TITLES.pet }}</span>
        </button>

      </nav>
    </div>
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, reactive, watch, type Component } from 'vue'
import { DAILY_FEATURES, LEISURE_FEATURES, featurePath, type DuoFeature } from '~/utils/duoPersonalization'
import { useDuoState } from '~/composables/useDuoState'

import TabNest from '~/pages/tabs/nest.vue'
import TabDaily from '~/pages/tabs/daily.vue'
import TabShopping from '~/pages/tabs/shopping.vue'
import TabTasks from '~/pages/tabs/tasks.vue'
import TabMeals from '~/pages/tabs/meals.vue'
import TabSavings from '~/pages/tabs/savings.vue'
import TabCalendar from '~/pages/tabs/calendar.vue'
import TabLeisure from '~/pages/tabs/leisure.vue'
import TabDrawing from '~/pages/tabs/drawing.vue'
import TabWishlist from '~/pages/tabs/wishlist.vue'
import TabMovies from '~/pages/tabs/movies.vue'
import { usePendingTasks } from '~/composables/duo/usePendingTasks'

const router = useRouter()
const route = router.currentRoute
const {
  shoppingItems,
  eventsList,
  wishlistItems,
  moviesList
} = useDuoState()

const pendingShoppingCount = computed(() => {
  return shoppingItems.value.filter(i => !i.is_completed).length
})

const pendingTasks = usePendingTasks()
const pendingTasksCount = computed(() => pendingTasks.value.length)

const todayEventsCount = computed(() => {
  const todayStr = new Date().toISOString().split('T')[0]
  return eventsList.value.filter(e => !e.is_completed && e.start_time?.startsWith(todayStr)).length
})

const pendingWishlistCount = computed(() => {
  return wishlistItems.value.filter(w => !w.is_completed).length
})

const pendingMoviesCount = computed(() => {
  return moviesList.value.filter(m => m.status === 'planned').length
})

const TABS = ['nest', 'daily', 'pet', 'leisure'] as const
const TAB_TITLES = { nest: 'Gniazdko', daily: 'Organizacja', leisure: 'Rozrywka', pet: 'Zwierzak' }
const dailySections = {
  shopping: TabShopping,
  tasks: TabTasks,
  meals: TabMeals,
  savings: TabSavings,
  calendar: TabCalendar
} satisfies Record<typeof DAILY_FEATURES[number], Component>
const leisureSections = {
  movies: TabMovies,
  wishlist: TabWishlist,
  drawing: TabDrawing
} satisfies Record<typeof LEISURE_FEATURES[number], Component>
const { isFeatureEnabled, enabledFeatures } = useDuoPersonalization()
const dailyFeatures = computed(() => DAILY_FEATURES.filter(isFeatureEnabled))
const leisureFeatures = computed(() => LEISURE_FEATURES.filter(isFeatureEnabled))
const tabPath = computed(() => route.value.path.replace(/\/$/, ''))
const dailyRouteFeature = computed(() => {
  const path = tabPath.value
  if (path === '/tabs/tasks' && route.value.query.view === 'pet') return undefined
  return DAILY_FEATURES.find(feature => featurePath(feature) === path)
})
const activeDailySubTab = computed(() => dailyFeatures.value.find(feature => feature === dailyRouteFeature.value))
const leisureRouteFeature = computed(() => LEISURE_FEATURES.find(feature => featurePath(feature) === tabPath.value))
const activeLeisureSubTab = computed(() => leisureFeatures.value.find(feature => feature === leisureRouteFeature.value))
const visitedSections = reactive(new Set<DuoFeature>())
watch([activeDailySubTab, activeLeisureSubTab], ([daily, leisure]) => {
  const section = daily ?? leisure
  if (section) visitedSections.add(section)
}, { immediate: true })

const animateOrganization = ref(false)
const animateLeisure = ref(false)
const dailyBadge = computed(() => (isFeatureEnabled('shopping') ? pendingShoppingCount.value : 0)
  + (isFeatureEnabled('tasks') ? pendingTasksCount.value : 0)
  + (isFeatureEnabled('calendar') ? todayEventsCount.value : 0))
const leisureBadge = computed(() => (isFeatureEnabled('movies') ? pendingMoviesCount.value : 0)
  + (isFeatureEnabled('wishlist') ? pendingWishlistCount.value : 0))
const visibleTabs = computed(() => [
  0, ...(dailyFeatures.value.length ? [1] : []), ...(leisureFeatures.value.length ? [3] : []),
  ...(isFeatureEnabled('pet') ? [2] : [])
])
const slideWidth = computed(() => ({ width: `${100 / visibleTabs.value.length}%` }))

function tabPosition(index: number) {
  return visibleTabs.value.indexOf(index)
}

function updateTabUrl(index: number) {
  const target = index === 2 ? featurePath('pet')
    : `/tabs/${TABS[index]}`
  // Keep query parameters when staying on the same tab.
  const currentPath = route.value.path
  const petChanged = currentPath === '/tabs/tasks' &&
    (route.value.query.view === 'pet') !== (target === featurePath('pet'))
  if (currentPath !== target.split('?')[0] || petChanged) {
    void router.replace(target)
  }
}
const activeTabIndex = ref(0)
const containerRef = ref<HTMLElement | null>(null)
const trackRef = ref<HTMLElement | null>(null)
const headerHost = ref<HTMLElement | null>(null)
let headerObserver: ResizeObserver | undefined
const inSection = computed(() => !!(activeDailySubTab.value || activeLeisureSubTab.value))
const hideHeader = computed(() => activeTabIndex.value === 2 || inSection.value)
// Keep the outgoing title until the header has left the screen.
const headerTitle = computed<string>((previous) => {
  const tab = TABS[activeTabIndex.value]
  return tab && tab !== 'pet' ? TAB_TITLES[tab] : previous ?? TAB_TITLES.nest
})

function resetHeaderDrag() {
  headerHost.value?.style.removeProperty('--header-exit')
  headerHost.value?.style.removeProperty('transition')
}

function slideTo(x: number, duration: number) {
  if (!trackRef.value) return
  // Clip the header at the moving page edge so its buttons never cover the pet controls.
  headerHost.value?.style.setProperty('--slide-duration', `${duration}ms`)
  trackRef.value.style.transition = `transform ${duration}ms var(--slide-easing)`
  trackRef.value.style.transform = `translate3d(${x}px, 0, 0)`
}

// Calculate container width safely
const getContainerWidth = () => {
  if (containerRef.value?.clientWidth) {
    return containerRef.value.clientWidth
  }
  return typeof window !== 'undefined' ? window.innerWidth : 375
}

// Update the track directly while the gesture is in progress.
let touchStartX = 0
let touchStartY = 0
let isDragging = false
let gestureDirection: 'horizontal' | 'vertical' | null = null
let isTouchIgnored = false
let currentTrackX = 0
let gestureWidth = 0
let gestureStartTrackX = 0
let rAFId: number | null = null

interface TouchSample {
  x: number
  time: number
}
let touchHistory: TouchSample[] = []

const hasHorizontalScroll = (el: HTMLElement | null): boolean => {
  let cur = el
  while (cur && cur !== containerRef.value && cur !== document.body) {
    if (cur.scrollWidth > cur.clientWidth + 6) {
      const overflowX = window.getComputedStyle(cur).overflowX
      if (overflowX === 'auto' || overflowX === 'scroll') return true
    }
    cur = cur.parentElement
  }
  return false
}

// Logarithmic rubber-band resistance curve for outer edges (iOS standard)
const applyRubberBand = (distance: number, dimension: number) => {
  const abs = Math.abs(distance)
  const resisted = (abs * 0.55 * dimension) / (dimension + 0.55 * abs)
  return distance < 0 ? -resisted : resisted
}

const onTouchStart = (e: TouchEvent) => {
  gestureDirection = null
  isTouchIgnored = false
  isDragging = false

  const touch = e.touches[0]
  if (!touch) return

  // Prevent conflict with iOS Safari native back/forward edge gestures (within 20px of edge)
  const screenWidth = typeof window !== 'undefined' ? window.innerWidth : 375
  if (touch.clientX < 20 || touch.clientX > screenWidth - 20) {
    isTouchIgnored = true
    return
  }

  const target = e.target as HTMLElement | null

  // Ignore touches on interactive, scrollable horizontal, or sliding components
  if (
    target?.closest('ion-item-sliding') ||
    target?.closest('.filter-scroll') ||
    target?.closest('.category-select-scroll') ||
    target?.closest('.category-filter-scroll') ||
    target?.closest('.quick-chips-row') ||
    target?.closest('.chips-scroll') ||
    target?.closest('.recurrence-options') ||
    target?.closest('.modal-ideas-chips') ||
    target?.closest('.calendar-card') ||
    target?.closest('.week-strip-card') ||
    target?.closest('.calendar-days-grid') ||
    target?.closest('[data-no-swipe]') ||
    target?.closest('input') ||
    target?.closest('textarea') ||
    target?.closest('select') ||
    target?.closest('ion-modal') ||
    target?.closest('ion-alert') ||
    target?.closest('ion-popover') ||
    target?.closest('ion-action-sheet') ||
    target?.closest('.duo-action-sheet-overlay') ||
    target?.closest('ion-range')
  ) {
    isTouchIgnored = true
    return
  }

  touchStartX = touch.clientX
  touchStartY = touch.clientY
  const now = performance.now()
  touchHistory = [{ x: touch.clientX, time: now }]

}

const onTouchMove = (e: TouchEvent) => {
  if (isTouchIgnored || !touchStartX) return

  const touch = e.touches[0]
  if (!touch) return

  const dx = touch.clientX - touchStartX
  const dy = touch.clientY - touchStartY
  const absDx = Math.abs(dx)
  const absDy = Math.abs(dy)

  // Disambiguation phase
  if (!gestureDirection) {
    if (absDx < 8 && absDy < 8) return

    // If vertical movement dominates -> native vertical scroll takes over
    if (absDy >= absDx) {
      gestureDirection = 'vertical'
      isTouchIgnored = true
      return
    }

    // Lock to horizontal swipe
    if (absDx > absDy * 1.25) {
      if (hasHorizontalScroll(e.target as HTMLElement | null)) {
        isTouchIgnored = true
        return
      }
      gestureDirection = 'horizontal'
      isDragging = true
      gestureWidth = getContainerWidth()
      gestureStartTrackX = -tabPosition(activeTabIndex.value) * gestureWidth
      if (trackRef.value) {
        const transform = getComputedStyle(trackRef.value).transform
        if (transform !== 'none') gestureStartTrackX = new DOMMatrixReadOnly(transform).m41
        trackRef.value.style.transition = 'none'
      }
    } else {
      gestureDirection = 'vertical'
      isTouchIgnored = true
      return
    }
  }

  if (gestureDirection === 'horizontal') {
    // Prevent vertical scroll interruption while actively swiping tabs
    if (e.cancelable) {
      e.preventDefault()
    }

    const now = performance.now()
    touchHistory.push({ x: touch.clientX, time: now })
    // Keep only samples from last 100ms for accurate release velocity calculation
    while (touchHistory.length > 1 && now - (touchHistory[0]?.time ?? now) > 100) {
      touchHistory.shift()
    }

    const width = gestureWidth
    let effectiveDx = dx

    // Damping / rubber band effect at bounds
    if ((tabPosition(activeTabIndex.value) === 0 && dx > 0) || (tabPosition(activeTabIndex.value) === visibleTabs.value.length - 1 && dx < 0)) {
      effectiveDx = applyRubberBand(dx, width)
    }

    currentTrackX = gestureStartTrackX + effectiveDx

    // Apply at most one transform per frame.
    if (rAFId === null) {
      rAFId = requestAnimationFrame(() => {
        if (trackRef.value) {
          trackRef.value.style.transform = `translate3d(${currentTrackX}px, 0, 0)`
          const petPosition = tabPosition(2)
          if (headerHost.value && petPosition > 0 && !inSection.value) {
            const progress = 1 - petPosition - currentTrackX / gestureWidth
            headerHost.value.style.transition = 'none'
            headerHost.value.style.setProperty('--header-exit', String(Math.max(0, Math.min(1, progress))))
          }
        }
        rAFId = null
      })
    }
  }
}

const onTouchEnd = (e: TouchEvent) => {
  if (rAFId !== null) {
    cancelAnimationFrame(rAFId)
    rAFId = null
  }

  if (isDragging) {
    isDragging = false
    resetHeaderDrag()
    const width = gestureWidth

    const touch = e.changedTouches[0]
    const currentTouchX = touch ? touch.clientX : (touchHistory[touchHistory.length - 1]?.x ?? touchStartX)
    const totalDx = currentTouchX - touchStartX

    // Calculate release velocity using recent touch history (last 80ms)
    const now = performance.now()
    const recentPoints = touchHistory.filter(p => now - p.time <= 80)
    let velocityX = 0
    const first = recentPoints[0]
    const last = recentPoints.at(-1)
    if (first && last) {
      const dt = last.time - first.time
      if (dt > 8) {
        velocityX = (last.x - first.x) / dt // px/ms (>0 swiping right / <0 swiping left)
      }
    }

    const position = tabPosition(activeTabIndex.value)
    const direction = Math.abs(velocityX) > 0.28 ? Math.sign(velocityX)
      : Math.abs(totalDx) > width * 0.22 ? Math.sign(totalDx) : 0
    const targetIndex = visibleTabs.value[position - direction] ?? activeTabIndex.value
    const targetX = -tabPosition(targetIndex) * width
    const isSnapBack = targetIndex === activeTabIndex.value
    const speed = Math.abs(velocityX)

    const animDuration = isSnapBack || speed > 1.2 ? 220 : speed > 0.6 ? 250 : 280

    slideTo(targetX, animDuration)

    const changed = targetIndex !== activeTabIndex.value
    activeTabIndex.value = targetIndex

    if (changed) {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try { navigator.vibrate(10) } catch {}
      }
      updateTabUrl(targetIndex)
    }
  }

  if (containerRef.value && containerRef.value.scrollLeft !== 0) {
    containerRef.value.scrollLeft = 0
  }

  touchStartX = 0
  touchStartY = 0
  gestureDirection = null
  isTouchIgnored = false
  touchHistory = []
}

const onTouchCancel = () => {
  resetHeaderDrag()
  if (rAFId !== null) {
    cancelAnimationFrame(rAFId)
    rAFId = null
  }
  isDragging = false
  const width = getContainerWidth()
  const targetX = -tabPosition(activeTabIndex.value) * width
  slideTo(targetX, 220)
  if (containerRef.value && containerRef.value.scrollLeft !== 0) {
    containerRef.value.scrollLeft = 0
  }
  touchStartX = 0
  touchStartY = 0
  gestureDirection = null
  isTouchIgnored = false
  touchHistory = []
}

const goToTab = (index: number, updateUrl = true) => {
  if (!visibleTabs.value.includes(index)) return
  const oldIndex = activeTabIndex.value
  activeTabIndex.value = index

  const width = getContainerWidth()
  const targetX = -tabPosition(index) * width
  const dist = Math.abs(tabPosition(index) - tabPosition(oldIndex))
  const duration = dist > 1 ? 300 : 260

  slideTo(targetX, duration)

  if (containerRef.value && containerRef.value.scrollLeft !== 0) {
    containerRef.value.scrollLeft = 0
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try { navigator.vibrate(12) } catch {}
  }

  if (updateUrl) updateTabUrl(index)
}

const onContainerScroll = () => {
  if (containerRef.value && containerRef.value.scrollLeft !== 0) {
    containerRef.value.scrollLeft = 0
  }
}

const handleResize = () => {
  const width = getContainerWidth()
  const targetX = -tabPosition(activeTabIndex.value) * width
  if (trackRef.value) {
    trackRef.value.style.transition = 'none'
    trackRef.value.style.transform = `translate3d(${targetX}px, 0, 0)`
  }
}

// Synchronize active tab from initial route URL
const syncTabFromRoute = (animate: boolean = false) => {
  const path = route.value.path
  let idx = 0

  if (path.includes('nest')) {
    idx = 0
  } else if (path.includes('tasks') && route.value.query.view === 'pet') {
    idx = 2
  } else if (dailyRouteFeature.value || path.includes('daily')) {
    idx = 1
  } else if (leisureRouteFeature.value || tabPath.value === '/tabs/leisure') {
    idx = 3
  }

  if (!visibleTabs.value.includes(idx)) idx = 0
  if (animate) {
    if (idx !== activeTabIndex.value) goToTab(idx, false)
    return
  }
  activeTabIndex.value = idx
  handleResize()
}

onMounted(() => {
  syncTabFromRoute(false)

  const el = containerRef.value
  if (el) {
    // Reserve the toolbar's actual height (including the safe area) only on menu pages.
    if (headerHost.value) {
      headerObserver = new ResizeObserver(([entry]) => {
        if (entry?.contentRect.height) el.style.setProperty('--tabs-header-height', `${entry.contentRect.height}px`)
      })
      headerObserver.observe(headerHost.value)
    }
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })
  }

  window.addEventListener('resize', handleResize)
  window.addEventListener('orientationchange', handleResize)
})

onUnmounted(() => {
  headerObserver?.disconnect()
  if (rAFId !== null) {
    cancelAnimationFrame(rAFId)
    rAFId = null
  }

  const el = containerRef.value
  if (el) {
    el.removeEventListener('touchstart', onTouchStart)
    el.removeEventListener('touchmove', onTouchMove)
    el.removeEventListener('touchend', onTouchEnd)
    el.removeEventListener('touchcancel', onTouchCancel)
  }

  window.removeEventListener('resize', handleResize)
  window.removeEventListener('orientationchange', handleResize)
})

watch(() => route.value.fullPath, () => syncTabFromRoute(true))
watch([() => route.value.name, activeDailySubTab], ([name, feature], [previousName, previousFeature]) => {
  animateOrganization.value = (previousName === 'tabs-daily' && !!feature)
    || (name === 'tabs-daily' && !!previousFeature)
})

watch([() => route.value.name, activeLeisureSubTab], ([name, feature], [previousName, previousFeature]) => {
  animateLeisure.value = (previousName === 'tabs-leisure' && !!feature)
    || (name === 'tabs-leisure' && !!previousFeature)
})

watch(enabledFeatures, () => {
  if (!visibleTabs.value.includes(activeTabIndex.value)) goToTab(0)
  else {
    if (activeTabIndex.value === 1 && dailyRouteFeature.value && !activeDailySubTab.value) updateTabUrl(1)
    if (activeTabIndex.value === 3 && leisureRouteFeature.value && !activeLeisureSubTab.value) updateTabUrl(3)
    handleResize()
  }
})
</script>

<style scoped>
.tabs-root-page {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
  background-color: var(--dn-canvas);
}

.tabs-touch-container {
  --slide-easing: cubic-bezier(0.25, 0.9, 0.3, 1);
  width: 100%;
  height: 100%;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  overflow: clip;
  overflow-x: clip;
  overflow-y: clip;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
}

.tabs-header {
  --header-exit: 0;
  position: absolute;
  inset: 0 0 auto;
  z-index: 2;
  transform: translate3d(0, calc(-100% * var(--header-exit)), 0);
  clip-path: inset(0 calc(100% * var(--header-exit)) 0 0);
  opacity: calc(1 - var(--header-exit));
  transition:
    transform 280ms var(--slide-easing),
    opacity 200ms ease-out,
    clip-path var(--slide-duration, 260ms) var(--slide-easing);
}

.tabs-header.is-hidden {
  --header-exit: 1;
  pointer-events: none;
  transition-duration: 210ms, 170ms, var(--slide-duration, 260ms);
}

.tab-slide :deep(.tabs-menu-page)::before {
  content: '';
  flex: 0 0 var(--tabs-header-height, calc(var(--ion-safe-area-top, 0px) + 76px));
}

.tabs-track {
  display: flex;
  height: 100%;
  position: absolute;
  top: 0;
  left: 0;
  will-change: transform;
  transform: translate3d(0, 0, 0);
}

.tab-slide {
  flex-shrink: 0;
  height: 100%;
  position: relative;
  overflow: hidden;
  contain: layout style;
}

@media (prefers-reduced-motion: reduce) {
  .tabs-track, .tabs-header { transition-duration: 0s !important; }
  .tabs-header { transform: none; }
}

.subtab-fill-container {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  height: 100%;
}

.section-view {
  z-index: 1;
  background: var(--dn-canvas);
}

.section-menu-enter-active,
.section-menu-leave-active,
.section-view-enter-active,
.section-view-leave-active {
  transition: transform 260ms cubic-bezier(0.25, 0.9, 0.3, 1);
}

.section-menu-enter-from,
.section-menu-leave-to {
  transform: translate3d(-24%, 0, 0);
}

.section-view-enter-from,
.section-view-leave-to {
  transform: translate3d(100%, 0, 0);
}

@media (prefers-reduced-motion: reduce) {
  .section-menu-enter-active,
  .section-menu-leave-active,
  .section-view-enter-active,
  .section-view-leave-active {
    transition: none;
  }
}

.tab-slide > :deep(.ion-page > ion-content),
.subtab-fill-container > :deep(.ion-page > ion-content) {
  --padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
}

.duo-tab-bar-wrapper {
  position: absolute;
  bottom: max(12px, env(safe-area-inset-bottom, 0px));
  left: max(16px, env(safe-area-inset-left, 0px));
  right: max(16px, env(safe-area-inset-right, 0px));
  z-index: 1000;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.duo-native-tab-bar {
  position: relative;
  pointer-events: auto;
  box-sizing: border-box;
  width: min(100%, 430px);
  display: flex;
  align-items: center;
  padding: 6px;
  border-radius: 999px;
  background: linear-gradient(170deg, var(--dn-canvas), var(--dn-accent));
  box-shadow: inset 0 0 0 1px #ffffffc9, inset 0 2px 3px #fff, inset 0 -1px 2px color-mix(in srgb, var(--dn-accent-ink) 13%, transparent),
    0 8px 24px rgba(var(--dn-ink-rgb), .15), 0 2px 5px rgba(var(--dn-ink-rgb), .07);
}

@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .duo-native-tab-bar {
    background: linear-gradient(170deg, color-mix(in srgb, var(--dn-canvas) 92%, transparent), color-mix(in srgb, var(--dn-accent) 88%, transparent));
    -webkit-backdrop-filter: blur(20px) saturate(165%);
    backdrop-filter: blur(20px) saturate(165%);
  }
}

.duo-native-tab-bar::before {
  content: '';
  position: absolute;
  inset-block: 6px;
  inset-inline-start: 6px;
  width: calc((100% - 12px) / var(--tab-count));
  border-radius: inherit;
  background: var(--dn-accent-deep);
  box-shadow: inset 0 1px 2px var(--dn-canvas), inset 0 0 0 1px var(--dn-accent-press), 0 2px 5px color-mix(in srgb, var(--dn-accent-ink) 12%, transparent);
  transform: translateX(calc(var(--tab-position) * 100%));
  transition: transform 260ms cubic-bezier(.22, .75, .25, 1), width 260ms ease;
  pointer-events: none;
}

.duo-tab-btn {
  --dn-button-surface: transparent;
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 50px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 999px;
  padding: 0;
  cursor: pointer;
  color: var(--dn-ink-soft);
  touch-action: manipulation;
  transition: color 180ms ease, background-color 180ms ease, transform 180ms ease;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.duo-tab-btn:active {
  --dn-button-surface: color-mix(in srgb, var(--dn-accent-deep) 65%, transparent);
  transform: scale(.95);
}

.duo-tab-btn:focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: -2px;
}

@media (prefers-reduced-motion: reduce) {
  .duo-native-tab-bar::before,
  .duo-tab-btn { transition: none; }
}

.tab-icon-wrap {
  position: relative;
  display: grid;
  place-items: center;
  font-size: 27px;
}

@media (prefers-contrast: no-preference) {
  .tab-icon-wrap { --dn-icon-lighten: 8%; }
  .duo-tab-btn[aria-current="page"] .tab-icon-wrap { --dn-icon-lighten: 14%; }
  #tab-btn-pet .tab-icon-wrap > ion-icon {
    --dn-icon-glyph: #c48413;
    --dn-icon-lighten: 0%;
    --dn-icon-contrast: 0%;
  }
}

.duo-tab-btn .ion-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.tab-badge {
  position: absolute;
  top: -5px;
  inset-inline-start: calc(100% - 2px);
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  border-radius: 999px;
  color: var(--dn-bg);
  background: var(--dn-accent-ink);
  box-shadow: 0 0 0 2px var(--dn-accent);
  line-height: 1;
}

@media (prefers-reduced-motion: reduce) {
  .duo-tab-btn,
  .duo-native-tab-bar::before {
    transition: none;
  }
  .duo-tab-btn:active { transform: none; }
}
</style>
