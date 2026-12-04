import { computed } from 'vue'
import { currentUser, isPaired } from '~/composables/duo/state'
import { DEFAULT_NEST_CARDS, NEST_CARDS, normalizeSelection, readFeatureSelection, type DuoFeature } from '~/utils/duoPersonalization'

const enabledFeatures = computed(() => readFeatureSelection(currentUser.value.enabled_features, currentUser.value.show_drawing_archive))
const nestCards = computed(() => normalizeSelection(currentUser.value.nest_cards, NEST_CARDS, DEFAULT_NEST_CARDS))
const onboardingStage = computed(() => currentUser.value.onboarding_stage ?? 'profile')
export const needsPairingOnboarding = computed(() => isPaired.value && (
  onboardingStage.value !== 'complete' ||
  currentUser.value.onboarding_partnership_id !== currentUser.value.partnership_id
))

export function useDuoPersonalization() {
  return {
    enabledFeatures,
    nestCards,
    onboardingStage,
    needsPairingOnboarding,
    isFeatureEnabled: (feature: DuoFeature) => enabledFeatures.value.includes(feature)
  }
}
