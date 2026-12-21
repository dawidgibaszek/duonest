import { computed } from 'vue'
import { useDuoGrammar } from './duo/useGrammar'

// Eksport narzędzi gramatycznych
export {
  useDuoGrammar,
  resolveGrammaticalGender,
  getPartnerNoun,
  getPartnerPossessive,
  getPartnerPronoun,
  conjugateVerbPast3rd,
  conjugateVerbPast2nd,
  inflectAdj,
  GENDER_OPTIONS,
  GRAMMAR_OPTIONS
} from './duo/useGrammar'
export type { GenderIdentity, GrammaticalGender } from './duo/useGrammar'

// Eksport narzędzi i funkcji pomocniczych
export {
  getCleanAccentColor,
  hexToRgba,
  normalizeMovieTitle,
  deduplicateMoviesList,
  inferToastMetadata,
  sanitizeEmail,
  normalizePairingCode,
  toRealtimeProfileSnapshot
} from './duo/utils'

// Eksport stanu reaktywnego
export {
  authUser,
  authSession,
  currentUser,
  partnerUser,
  partnership,
  shoppingItems,
  tasksList,
  eventsList,
  nudgesList,
  milestonesList,
  wishlistItems,
  moviesList,
  mealsList,
  savingsGoals,
  savingsContributions,
  ownDoodle,
  partnerDoodle,
  ownDoodleLoaded,
  partnerDoodleLoaded,
  isAuthLoading,
  authRestoreFailed,
  isLoggingOut,
  isPartnerOnline,
  partnerLastSeenAt,
  activeToastItem,
  activeGestureAnimations,
  isPaired,
  userPoints,
  partnerPoints,
  nestPoints,
  nestLevel,
  pointsToNextLevel,
  levelProgress,
  daysTogether,
  userPointsPct,
  partnerPointsPct,
  userCompletedTasksCount,
  partnerCompletedTasksCount,
  currentUserAccentColor,
  partnerUserAccentColor,
  getUserAccentColor
} from './duo/state'

// Importy podmodułów logiki biznesowej
import {
  authUser,
  authSession,
  isAuthenticated,
  currentUser,
  partnerUser,
  partnership,
  tasksList,
  eventPreview,
  nudgesList,
  wishPreview,
  moviePreview,
  mealPreview,
  ownDoodle,
  partnerDoodle,
  ownDoodleLoaded,
  partnerDoodleLoaded,
  isAuthLoading,
  authRestoreFailed,
  isLoggingOut,
  isPartnerOnline,
  partnerLastSeenAt,
  activeToastItem,
  activeGestureAnimations,
  isPaired,
  userPoints,
  partnerPoints,
  nestPoints,
  nestLevel,
  pointsToNextLevel,
  levelProgress,
  daysTogether,
  userPointsPct,
  partnerPointsPct,
  userCompletedTasksCount,
  partnerCompletedTasksCount,
  currentUserAccentColor,
  partnerUserAccentColor,
  getUserAccentColor
} from './duo/state'

import {
  getCleanAccentColor,
  hexToRgba,
  normalizePairingCode
} from './duo/utils'

import { useRealtimeSync } from './duo/useRealtimeSync'
import { requiresVerifiedEmail, useAuthSession } from './duo/useAuthSession'
import { usePairingSecurity } from './duo/usePairingSecurity'
import { useShopping } from './duo/useShopping'
import { useTasks } from './duo/useTasks'
import { useEvents } from './duo/useEvents'
import {
  useNudges,
  playGestureAnimation,
  dismissGestureAnimation,
  consumePendingPartnerGesture
} from './duo/useNudges'
import { useWishlist } from './duo/useWishlist'
import { useMovies } from './duo/useMovies'
import { useMeals } from './duo/useMeals'
import { useMilestones } from './duo/useMilestones'
import { useSavings } from './duo/useSavings'

// Password accounts need confirmation. Google and Apple verify the address via the provider.
const needsEmailVerification = computed(() => requiresVerifiedEmail(authUser.value))

/**
 * Główny composable DuoNest agregujący wszystkie podmoduły stanu i logiki aplikacji.
 */
export const useDuoState = () => {
  // 1. Podsystem synchronizacji w czasie rzeczywistym i powiadomień
  const realtime = useRealtimeSync({
    loadPartnershipAndPartner: (pId, uId) => pairingSecurity.loadPartnershipAndPartner(pId, uId),
    restoreAccount: () => {
      if (!authUser.value) return
      if (window.location.pathname !== '/') window.location.replace('/')
      else void auth.syncUserProfileWithAuth(authUser.value)
    }
  })

  // 2. Podsystem sesji i autoryzacji
  const auth = useAuthSession({
    triggerToast: realtime.triggerToast,
    startRealtime: realtime.subscribeToPartnershipRealtime,
    readPartnership: (pid, profileId, serverOnly) => pairingSecurity.readPartnership(pid, profileId, serverOnly),
    storePartnership: (nest, partner, uid) => pairingSecurity.storePartnership(nest, partner, uid)
  })

  // 3. Podsystem parowania kont i bezpieczeństwa
  const pairingSecurity = usePairingSecurity({
    triggerToast: realtime.triggerToast,
    subscribeToPartnershipRealtime: realtime.subscribeToPartnershipRealtime,
    broadcastToPartner: realtime.broadcastToPartner
  })

  // 4. Moduły domenowe
  const actions = {
    triggerToast: realtime.triggerToast,
    broadcastToPartner: realtime.broadcastToPartner
  }
  const verifiedActions = {
    ...actions,
    verifyAccess: pairingSecurity.verifyUserAndPartnershipAccess
  }
  const {
    items: shoppingItems,
    pendingIds: pendingShoppingIds,
    pendingCount: pendingShoppingCount,
    isOffline: shoppingOffline,
    ...shopping
  } = useShopping(actions)

  return {
    // Stan autoryzacji
    authUser,
    authSession,
    isAuthenticated,
    needsEmailVerification,
    isAuthLoading,
    authRestoreFailed,
    isLoggingOut,
    initializeClientState: auth.initializeClientState,
    retrySessionRestore: auth.retrySessionRestore,
    signInWithEmail: auth.signInWithEmail,
    signUpWithEmail: auth.signUpWithEmail,
    signOutUser: auth.signOutUser,
    deleteUserAccount: auth.deleteUserAccount,
    requestPasswordReset: auth.requestPasswordReset,
    completePasswordReset: auth.completePasswordReset,
    changeUserPassword: auth.changeUserPassword,
    refreshEmailVerification: auth.refreshEmailVerification,
    confirmEmailVerification: auth.confirmEmailVerification,
    resendVerificationEmail: auth.resendVerificationEmail,
    syncUserProfileWithAuth: auth.syncUserProfileWithAuth,

    // Profile i relacja
    currentUser,
    partnerUser,
    partnership,
    isPaired,
    updateMyName: pairingSecurity.updateMyName,
    updateMyProfile: pairingSecurity.updateMyProfile,
    uploadMyAvatar: pairingSecurity.uploadMyAvatar,
    removeMyAvatar: pairingSecurity.removeMyAvatar,
    updatePartnershipSettings: pairingSecurity.updatePartnershipSettings,
    pairWithCode: pairingSecurity.pairWithCode,
    disconnectPartnership: pairingSecurity.disconnectPartnership,
    clearPartnershipData: pairingSecurity.clearPartnershipData,
    subscribeToPairingChannel: pairingSecurity.subscribeToPairingChannel,
    verifyUserAndPartnershipAccess: pairingSecurity.verifyUserAndPartnershipAccess,
    normalizePairingCode,

    // Zakupy
    shoppingItems,
    pendingShoppingIds,
    pendingShoppingCount,
    shoppingOffline,
    ...shopping,

    // Zadania i Zwierzak
    tasksList,
    ...useTasks(actions),

    // Kalendarz
    eventsList: eventPreview.rows,
    ...useEvents(actions),

    // Gesty i nastrój
    nudgesList,
    activeGestureAnimations,
    playGestureAnimation,
    dismissGestureAnimation,
    consumePendingPartnerGesture,
    ...useNudges(actions),

    // Lista marzeń
    wishlistItems: wishPreview.rows,
    savingWish: wishPreview.busy,
    ...useWishlist(actions),

    // Filmy
    moviesList: moviePreview.rows,
    savingMovie: moviePreview.busy,
    ...useMovies(actions),

    // Posiłki
    mealsList: mealPreview.rows,
    savingMeal: mealPreview.busy,
    ...useMeals(actions),

    // Kamienie milowe
    ...useMilestones(verifiedActions),

    // Skarbonki
    ...useSavings(verifiedActions),

    ownDoodle,
    partnerDoodle,
    ownDoodleLoaded,
    partnerDoodleLoaded,

    // Synchronizacja, obecność i toast
    isPartnerOnline,
    partnerLastSeenAt,
    activeToastItem,
    ...realtime,

    // Poziomy, punkty i statystyki
    nestLevel,
    nestPoints,
    pointsToNextLevel,
    levelProgress,
    daysTogether,
    currentUserAccentColor,
    partnerUserAccentColor,
    getUserAccentColor,
    getCleanAccentColor,
    hexToRgba,
    userPoints,
    partnerPoints,
    userPointsPct,
    partnerPointsPct,
    userCompletedTasksCount,
    partnerCompletedTasksCount,

    // Gramatyka i formy językowe
    ...useDuoGrammar()
  }
}
