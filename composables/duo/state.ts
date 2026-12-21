import { ref, computed, watch } from 'vue'
import type {
  Profile,
  Partnership,
  ShoppingItem,
  TaskItem,
  EventItem,
  NudgeItem,
  NestMilestone,
  WishlistItem,
  MovieItem,
  MealItem,
  SavingsGoal,
  SavingsContribution,
  DuoDailyDoodle,
  DuoToastItem
} from '~/types/duo'
import type { MinigameName } from '~/functions/src/minigameInvite'
import { createInitialProfile, getCleanAccentColor, saveToStorage } from './utils'
import { mergePartnership } from '~/utils/partnershipSync'
import { createListPreview } from '~/utils/listPreview'

// Podstawowe profile i stan związku
export const currentUser = ref<Profile>(createInitialProfile())
export const partnerUser = ref<Profile | null>(null)
export const partnership = ref<Partnership | null>(null)

// Sesja i autentykacja
export const authUser = ref<any>(null)
export const authSession = ref<any>(null)
export const isAuthLoading = ref(true)
export const authRestoreFailed = ref(false)
export const isStateInitialized = ref(false)
export const isLoggingOut = ref(false)

export function applyPartnershipChange(id: string, changes: Partial<Partnership>) {
  const current = partnership.value
  if (!current || current.id !== id || currentUser.value.partnership_id !== id || isLoggingOut.value) return
  partnership.value = mergePartnership(current, { ...current, ...changes, id })
  saveToStorage('duonest_partnership', partnership.value)
}

export const isAuthenticated = computed(() => {
  return Boolean(authUser.value || authSession.value)
})

export const isPaired = computed(() => {
  return Boolean(partnership.value?.id && currentUser.value.partnership_id === partnership.value.id && partnerUser.value?.id)
})

// Listy domenowe
export const shoppingItems = ref<ShoppingItem[]>([])
export const shoppingCategoryState = ref<{ pairId: string; records: ReadonlyMap<string, import('~/utils/shoppingList').ShoppingCategoryRecord> }>()
export const tasksList = ref<TaskItem[]>([])
export const eventsList = ref<EventItem[]>([])
export const nudgesList = ref<NudgeItem[]>([])
export const milestonesList = ref<NestMilestone[]>([])
export const wishlistItems = ref<WishlistItem[]>([])
export const moviesList = ref<MovieItem[]>([])
export const mealsList = ref<MealItem[]>([])
export const savingsGoals = ref<SavingsGoal[]>([])
export const savingsContributions = ref<SavingsContribution[]>([])

const activePair = () => isLoggingOut.value ? undefined : partnership.value?.id
export const moviePreview = createListPreview(moviesList, activePair)
export const mealPreview = createListPreview(mealsList, activePair)
export const eventPreview = createListPreview(eventsList, activePair)
export const wishPreview = createListPreview(wishlistItems, activePair)

watch([activePair, () => authUser.value?.id, () => currentUser.value.id], () => {
  for (const preview of [moviePreview, mealPreview, eventPreview, wishPreview]) preview.clear()
}, { flush: 'sync' })

export const ownDoodle = ref<DuoDailyDoodle | null>(null)
export const partnerDoodle = ref<DuoDailyDoodle | null>(null)
export const ownDoodleLoaded = ref(false)
export const partnerDoodleLoaded = ref(false)

// Stan gestów (Nudge)
export interface ActiveGestureAnimation {
  instanceId: string
  id: string
  nudge_type: string
  message?: string | null
  created_at?: string | null
  isOwn: boolean
  senderName: string
  senderAvatarUrl?: string | null
  accentColor: string
}

export const lastNudgeSentAt = ref<number | null>(null)
export const recentNudgeTimestamps = ref<number[]>([])
export const activeGestureAnimations = ref<ActiveGestureAnimation[]>([])

// Status połączenia i obecności
export const isPartnerOnline = ref(false)
export const partnerLastSeenAt = ref<string | null>(null)
export const minigameLobbyInvites = ref<Partial<Record<MinigameName, string | null>>>({})

// Wylogowanie i rozłączenie pary usuwają te same dane po zatrzymaniu nasłuchów.
export function resetPartnershipState() {
  partnerUser.value = null
  partnership.value = null
  shoppingItems.value = []
  shoppingCategoryState.value = undefined
  tasksList.value = []
  eventsList.value = []
  nudgesList.value = []
  milestonesList.value = []
  wishlistItems.value = []
  moviesList.value = []
  mealsList.value = []
  savingsGoals.value = []
  savingsContributions.value = []
  ownDoodle.value = null
  partnerDoodle.value = null
  ownDoodleLoaded.value = false
  partnerDoodleLoaded.value = false
  partnerLastSeenAt.value = null
  activeGestureAnimations.value = []
  activeToastItem.value = null

  for (const key of [
    'partner_user', 'partnership', 'shopping', 'tasks', 'events', 'calendar_sources', 'nudges',
    'milestones', 'wishlist', 'movies', 'meals', 'savings_goals', 'savings_contributions',
    'active_doodle', 'partner_last_seen', 'pet_preview'
  ]) saveToStorage('duonest_' + key, null)
}

// Toast
export const activeToastItem = ref<DuoToastItem | null>(null)

// Zabezpieczenia brute-force i recovery
export const loginFailures = ref(0)
export const loginLockoutUntil = ref(0)
// Wyliczenia poziomu i punktów
export const userPoints = computed(() => Number(currentUser.value?.points) || 0)
export const partnerPoints = computed(() => Number(partnerUser.value?.points) || 0)
export const nestPoints = computed(() => userPoints.value + partnerPoints.value)
export const nestLevel = computed(() => Math.floor(nestPoints.value / 100) + 1)
export const pointsToNextLevel = computed(() => 100 - (nestPoints.value % 100))
export const levelProgress = computed(() => (nestPoints.value % 100) / 100)

export const daysTogether = computed(() => {
  if (!partnership.value?.anniversary_date) return 0
  const start = new Date(partnership.value.anniversary_date).getTime()
  const now = Date.now()
  const diffDays = Math.floor((now - start) / (1000 * 60 * 60 * 24))
  return Math.max(0, diffDays)
})

export const userPointsPct = computed(() => {
  const total = nestPoints.value
  if (total === 0) return 50
  return Math.round((userPoints.value / total) * 100)
})

export const partnerPointsPct = computed(() => 100 - userPointsPct.value)

export const userCompletedTasksCount = computed(() => {
  const myId = currentUser.value?.id
  if (!myId) return 0
  return tasksList.value.filter(t => t.is_completed && t.completed_by === myId).length
})

export const partnerCompletedTasksCount = computed(() => {
  const pId = partnerUser.value?.id
  if (!pId) return 0
  return tasksList.value.filter(t => t.is_completed && t.completed_by === pId).length
})

export const currentUserAccentColor = computed(() => {
  return getCleanAccentColor(currentUser.value?.avatar_color, '#0284c7')
})

export const partnerUserAccentColor = computed(() => {
  return getCleanAccentColor(partnerUser.value?.avatar_color, '#0d9488')
})

export const getUserAccentColor = (userId?: string | null): string => {
  if (!userId) return '#0284c7'
  if (userId === currentUser.value?.id) return currentUserAccentColor.value
  if (userId === partnerUser.value?.id) return partnerUserAccentColor.value
  return '#0284c7'
}
