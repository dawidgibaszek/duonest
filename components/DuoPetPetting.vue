<script setup lang="ts">
import { flashOutline, heart, imageOutline, informationCircleOutline, leafOutline, playOutline, speedometerOutline, starOutline, timeOutline, trophyOutline } from 'ionicons/icons'
import bombImage from '~/assets/pet-petting-bomb.svg'
import poopImage from '~/assets/pet-petting-poop.svg'
import { usePetRive } from '~/utils/petRive'
import type { MinigameMode, MinigameState } from '~/composables/useMinigame'
import type { PetSpecies } from '~/functions/src/petSpecies'
import type { PetFurColors, PetWardrobeItem, PetWardrobeOutfit } from '~/functions/src/petWardrobe'
import {
  PETTING_BOMB_LIMIT, PETTING_HIDE_MS, PETTING_HOLES, PETTING_MAX_SECONDS, PETTING_RULES_VERSION, PETTING_START_SECONDS,
  pettingAnimationScale, pettingPlayerColor, pettingTempo, pettingTimeEffects,
  type PettingColor, type PettingTargetKind
} from '~/minigames/pettingRules'
import { capturePettingHead } from '~/utils/petPettingHead'
import { MEMORY_ENTRY_ENERGY, MEMORY_INSUFFICIENT_ENERGY } from '~/minigames/memoryRules'

type Target = { id: number; hole: number; kind: PettingTargetKind; color?: PettingColor | ''; hiding?: boolean }
type PortraitVariant = 'original' | PettingColor
type ReactionKind = PettingTargetKind | 'penalty'
type PettingState = MinigameState & {
  targets: Target[]
  secondsLeft: number
  score: number
  bombs: number
  personalBest: number
  coinsEarned: number
  diamondsEarned: number
  pickups?: boolean
  stroked: number
  lastHitId: number
  lastHitHole: number
  lastHitKind: PettingTargetKind | ''
  rulesVersion?: number
  petPenalties?: number
  lastPenaltyHole?: number
  reason: 'time' | 'bombs' | 'left' | 'access' | ''
}

const props = defineProps<{
  species: PetSpecies
  outfit: Partial<PetWardrobeOutfit>
  items: readonly PetWardrobeItem[]
  wardrobeReady: boolean
  wardrobeLoadFailed: boolean
  inviteRoomId?: string
  inviteOnly?: boolean
}>()
const emit = defineEmits<{ exit: []; finished: []; inGame: [active: boolean]; insufficientEnergy: []; refreshWardrobe: [] }>()
const { endpoint, room, state, self, joining, error, reconnecting, send, join, connectedPlayers, isHost,
  canStartGame, startGame, partnerLeftLobby, inviteActive } = useMinigame<PettingState>('petting', code => {
  if (code !== MEMORY_INSUFFICIENT_ENERGY) return false
  emit('insufficientEnergy')
  return true
}, props)
const holes = Array.from({ length: PETTING_HOLES }, (_, hole) => hole)
const hidingTargets = ref(0)
const strokes = reactive(new Map<number, Target>())
const finishedBoardRendered = ref(false)
// Let Vue start any final leave transitions before replacing the board with the result.
watch(() => state.value?.phase, phase => { finishedBoardRendered.value = phase === 'finished' }, { flush: 'post' })
const result = computed(() => finishedBoardRendered.value && !hidingTargets.value && !strokes.size ? state.value : undefined)
const active = computed(() => state.value?.phase === 'playing' || state.value?.phase === 'finishing' ||
  (state.value?.phase === 'finished' && !result.value))
const paused = computed(() => reconnecting.value || connectedPlayers.value !== state.value?.seats)
const selectedMode = ref<MinigameMode>(props.inviteOnly ? 'duo' : 'solo')
watch(partnerLeftLobby, left => { if (left) selectedMode.value = 'solo' })
const mode = computed(() => state.value ? (state.value.seats === 1 ? 'solo' : 'duo') : selectedMode.value)
const partner = computed(() => Object.entries(state.value?.players ?? {}).find(([id]) => id !== room.value?.sessionId)?.[1])
const colors = {
  mint: { label: 'Miętowy', icon: leafOutline, fur: ['#26604E', '#509582', '#7BC9A9', '#C1F1D8'] },
  lilac: { label: 'Fioletowy', icon: starOutline, fur: ['#5C3C83', '#8961B5', '#B288E0', '#E6D0FC'] }
} satisfies Record<PettingColor, { label: string; icon: string; fur: PetFurColors }>
const rulesVersion = computed(() => state.value ? (state.value.rulesVersion ?? 1) : PETTING_RULES_VERSION)
const coloredDuo = computed(() => mode.value === 'duo' && rulesVersion.value === PETTING_RULES_VERSION)
const playerColor = computed(() => {
  const session = room.value?.sessionId
  const hostSession = state.value?.hostSession
  if (coloredDuo.value && session && hostSession) {
    return pettingPlayerColor(session, hostSession)
  }
})
const tempo = computed(() => pettingTempo(state.value?.stroked ?? 0))
const animationScale = computed(() => pettingAnimationScale(state.value?.stroked ?? 0))
const boardStyle = computed(() => ({
  '--petting-motion': animationScale.value,
  '--petting-hide-duration': `${PETTING_HIDE_MS * animationScale.value}ms`
}))
const tempoFormat = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const timeEffects = computed(() => pettingTimeEffects(rulesVersion.value))
const strokeBonus = computed(() => `+${timeEffects.value.pet.toLocaleString('pl-PL')} s`)
const poopPenalty = computed(() => `−${timeEffects.value.poop} s`)
const petPenaltyDuration = computed(() => `${timeEffects.value.penalty.toLocaleString('pl-PL')} s`)
const feedbackText = computed(() => ({
  pet: state.value?.pickups ? '+1 pkt' : strokeBonus.value,
  poop: poopPenalty.value,
  penalty: `−${petPenaltyDuration.value}`,
  bomb: `${state.value?.bombs ?? 0}/${PETTING_BOMB_LIMIT}`
}))
const scoringRule = computed(() => rulesVersion.value === PETTING_RULES_VERSION
  ? 'Każde poprawne pogłaskanie daje punkt.' : 'Każda sekunda gry daje punkt.')
const resultDetail = { time: 'Czas minął.', bombs: 'Trafiono w trzy bomby.', left: 'Runda została zakończona.',
  access: 'Zmienił się dostęp do Gniazdka. Rekord nie został zapisany.', '': '' }
const reactions = reactive(new Map<number, { id: number; kind: ReactionKind }>())
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const strokeTimers = new Map<number, ReturnType<typeof setTimeout>>()
const submitted = reactive(new Set<number>())
function canStroke(target: Target) {
  return target.kind === 'pet' && (!target.color || target.color === playerColor.value)
}
const slots = computed(() => holes.map(hole => {
  // Keep the tapped sprite in place until its animation ends, independent of server latency.
  const live = state.value?.targets?.find(entry => entry.hole === hole && !(submitted.has(entry.id) && canStroke(entry)))
  const stroke = live ? undefined : strokes.get(hole)
  return { hole, target: live ?? stroke, stroke, feedback: reactions.get(hole) }
}))
function targetLabel(target: Target) {
  if (target.kind === 'coin') return 'Zbierz monetę'
  if (target.kind === 'diamond') return 'Zbierz diament'
  if (target.kind === 'bomb') return 'Bomba'
  if (target.kind === 'poop') {
    const seconds = timeEffects.value.poop
    return `Kupa, minus ${seconds} ${seconds === 3 ? 'sekundy' : 'sekund'}`
  }
  if (!target.color) return 'Pogłaszcz zwierzaka'
  return `${colors[target.color].label} zwierzak, ${target.color === playerColor.value ? 'twój kolor' : 'kolor drugiej osoby'}`
}
const itemImages = {
  bomb: bombImage, poop: poopImage,
  coin: '/pet-currencies/coin.webp', diamond: '/pet-currencies/diamond.webp'
}
const portraitSurface = ref<HTMLElement>()
const look = shallowRef<Pick<typeof props, 'species' | 'outfit' | 'items'>>()
watchEffect(() => {
  if (!look.value && props.wardrobeReady) {
    look.value = { species: props.species, outfit: { ...props.outfit }, items: props.items }
  }
})
const portraits = shallowReactive<Partial<Record<PortraitVariant, string>>>({})
const portraitErrors = reactive(new Set<PortraitVariant>())
const requiredPortraits = computed<PortraitVariant[]>(() => coloredDuo.value ? ['mint', 'lilac'] : ['original'])
const nextPortrait = computed(() => requiredPortraits.value.find(variant => !portraits[variant] && !portraitErrors.has(variant)))
const captureOutfit = computed(() => nextPortrait.value === 'original' ? look.value?.outfit ?? {} : { ...look.value?.outfit, pet_fur: null })
const captureFur = computed(() => nextPortrait.value && nextPortrait.value !== 'original' ? colors[nextPortrait.value].fur : undefined)
const fallbackImage = ref('')
const fallbackFailed = ref(false)
const portraitAttempt = ref(0)
const { loadPetRigManifest, petPreviewUrl } = usePetRive()
const petImage = computed(() => portraits.original || fallbackImage.value)
const lobbyPortrait = computed(() => coloredDuo.value
  ? (playerColor.value ? portraits[playerColor.value] : undefined)
  : petImage.value)
const portraitsReady = computed(() => coloredDuo.value ? requiredPortraits.value.every(variant => !!portraits[variant]) : !!petImage.value)
const portraitUnavailable = computed(() => coloredDuo.value
  ? requiredPortraits.value.some(variant => portraitErrors.has(variant)) || (props.wardrobeLoadFailed && !look.value)
  : fallbackFailed.value && !petImage.value)
watch([() => props.species, () => portraitErrors.has('original'), () => props.wardrobeLoadFailed, portraitAttempt], async ([species, failed, wardrobeFailed], _, onCleanup) => {
  if ((!failed && !wardrobeFailed) || portraits.original) return
  let current = true
  let source: string | undefined
  onCleanup(() => {
    current = false
    if (source) URL.revokeObjectURL(source)
    fallbackImage.value = ''
  })
  try {
    await loadPetRigManifest()
    if (!current) return
    const url = petPreviewUrl(species, true)
    if (!url) throw new Error('Missing pet preview')
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error('Pet preview unavailable')
    const bytes = await response.blob()
    if (!current) return
    source = URL.createObjectURL(bytes)
    const image = new Image()
    image.src = source
    await image.decode()
    if (current) fallbackImage.value = source
  } catch {
    if (current) fallbackFailed.value = true
  }
}, { immediate: true })

function retryPortrait() {
  fallbackFailed.value = false
  portraitErrors.clear()
  portraitAttempt.value++
  emit('refreshWardrobe')
}
const closeResult = ref<HTMLButtonElement>()

async function joinPetting(nextMode = selectedMode.value) {
  selectedMode.value = nextMode
  if (await join(nextMode) === MEMORY_INSUFFICIENT_ENERGY) emit('insufficientEnergy')
}

onMounted(() => { if (inviteActive.value) void joinPetting('duo') })
watch(() => Boolean(state.value?.starting || active.value), value => emit('inGame', value), { immediate: true })
const readyToSend = computed(() => portraitsReady.value && state.value?.phase === 'waiting' &&
  self.value?.connected && !self.value.ready && !reconnecting.value)
watch([room, readyToSend, () => state.value?.boardVersion], ([current, ready, version]) => {
  if (current && ready) send('ready', version)
})
watch(result, value => { if (value) emit('finished') })
watch(closeResult, button => button?.focus(), { flush: 'post' })
watch(() => state.value?.targets, current => {
  const live = new Set(current?.map(target => target.id))
  for (const id of submitted) if (!live.has(id)) submitted.delete(id)
})
watch(reconnecting, value => { if (value) submitted.clear() })
onBeforeUnmount(() => {
  for (const timer of timers.values()) clearTimeout(timer)
  for (const timer of strokeTimers.values()) clearTimeout(timer)
})
function showReaction(id: number, hole: number, kind: ReactionKind) {
  clearTimeout(timers.get(hole))
  reactions.set(hole, { id, kind })
  timers.set(hole, setTimeout(() => {
    reactions.delete(hole)
    timers.delete(hole)
  }, 520))
}
watch(() => state.value?.lastHitId, id => {
  const game = state.value
  if (id && game?.lastHitKind) showReaction(id, game.lastHitHole, game.lastHitKind)
})
watch(() => state.value?.petPenalties, count => {
  const hole = state.value?.lastPenaltyHole
  if (count && hole !== undefined) showReaction(count, hole, 'penalty')
})

async function capture(status: 'loading' | 'ready' | 'error') {
  const variant = nextPortrait.value
  const surface = portraitSurface.value
  const species = look.value?.species
  if (!variant || !surface || !species) return
  if (status === 'error') portraitErrors.add(variant)
  if (status !== 'ready') return
  await nextTick()
  if (variant !== nextPortrait.value || surface !== portraitSurface.value) return
  try {
    const canvas = surface.querySelector('canvas')
    if (!canvas) throw new Error('Missing pet canvas')
    portraits[variant] = capturePettingHead(canvas, species)
  } catch {
    portraitErrors.add(variant)
  }
}

function hit(target: Target) {
  if (state.value?.phase !== 'playing' || paused.value || !room.value?.connection.isOpen || submitted.has(target.id)) return
  submitted.add(target.id)
  if (canStroke(target)) {
    clearTimeout(strokeTimers.get(target.hole))
    strokes.set(target.hole, target)
    strokeTimers.set(target.hole, setTimeout(() => {
      strokes.delete(target.hole)
      strokeTimers.delete(target.hole)
    }, 420 * animationScale.value))
  }
  send('petting-hit', target.id)
}

function startHiding(element: Element) {
  const button = element as HTMLButtonElement
  button.disabled = true
  button.inert = true
  hidingTargets.value++
}
</script>

<template>
  <div class="pet-game petting-game">
    <section v-if="result" class="pet-game-result" aria-labelledby="pet-petting-result-title">
      <header class="pet-game-result-heading">
        <div class="pet-game-result-icon" :class="{ 'is-win': result.reason === 'time' }" aria-hidden="true">
          <ion-icon :icon="result.reason === 'time' ? trophyOutline : informationCircleOutline" />
        </div>
        <div>
          <h2 id="pet-petting-result-title">Wynik Głaskanki</h2>
          <p v-if="resultDetail[result.reason]">{{ resultDetail[result.reason] }}</p>
        </div>
      </header>
      <dl class="pet-game-result-stats">
        <div><dt>Punkty</dt><dd>{{ result.score }}</dd></div>
        <div v-if="mode === 'solo' && result.reason !== 'access'"><dt>Twój rekord</dt><dd>{{ result.personalBest }}</dd></div>
      </dl>
      <dl v-if="result.reason !== 'access' && result.coinsEarned !== undefined" class="pet-game-result-rewards" aria-label="Nagroda dla Gniazdka">
        <div><dt><img src="/pet-currencies/coin.webp" alt="" width="24" height="24">Monety</dt><dd>+{{ result.coinsEarned }}</dd></div>
        <div><dt><img src="/pet-currencies/diamond.webp" alt="" width="24" height="24">Diamenty</dt><dd>+{{ result.diamondsEarned }}</dd></div>
      </dl>
      <button ref="closeResult" type="button" class="dn-button-primary" @click="emit('exit')">Zamknij</button>
    </section>

    <template v-else-if="active && state">
      <DuoMinigameSettlement v-if="state.settlement === 'failed' || state.settlement === 'retrying'"
        class="is-inline" :status="state.settlement" :connected="!!self?.connected && !reconnecting"
        @retry="send('retry-settlement')" />
      <p v-else-if="reconnecting" class="pet-game-status" role="status">Przywracamy połączenie…</p>
      <p v-else-if="paused && state.phase === 'playing'" class="pet-game-status" role="status">Czekamy na powrót drugiej osoby</p>
      <div class="petting-field" :class="{ 'has-player-color': playerColor }">
        <div class="petting-stats">
          <div class="petting-clock" :class="{ 'is-low': state.secondsLeft <= 5 }">
            <ion-icon :icon="timeOutline" aria-hidden="true" />
            <span><small>Pozostało</small><strong>{{ state.secondsLeft }} s</strong></span>
            <i v-if="state.pickups" aria-hidden="true" :style="{ transform: `scaleX(${state.secondsLeft / PETTING_MAX_SECONDS})` }" />
          </div>
          <div>
            <ion-icon :icon="trophyOutline" aria-hidden="true" />
            <span><small>Punkty</small><strong :key="state.score" class="petting-score">{{ state.score }}</strong></span>
          </div>
          <div :class="{ 'is-low': state.bombs === PETTING_BOMB_LIMIT - 1 }">
            <img :src="bombImage" alt="" />
            <span><small>Bomby</small><strong>{{ state.bombs }}/{{ PETTING_BOMB_LIMIT }}</strong></span>
          </div>
        </div>
        <p v-if="playerColor" class="petting-player-color" :data-color="playerColor">
          <span class="petting-color-mark" aria-hidden="true"><ion-icon :icon="colors[playerColor].icon" /></span>
          Twój kolor <strong>{{ colors[playerColor].label.toLowerCase() }}</strong>
        </p>
        <div class="petting-board" role="group" aria-label="Plansza Głaskanki" :style="boardStyle">
          <div v-for="{ hole, target, feedback, stroke } in slots" :key="hole" class="petting-hole">
            <div class="petting-opening" aria-hidden="true" />
            <i v-if="feedback?.kind === 'poop' || feedback?.kind === 'bomb'" :key="`ripple-${feedback.id}`"
              class="petting-ripple" :class="{ 'is-bomb': feedback.kind === 'bomb' }" aria-hidden="true" />
            <div class="petting-rise">
              <Transition name="petting-hide" @before-leave="startHiding" @after-leave="hidingTargets--">
                <button v-if="target" :key="target.id" type="button" class="petting-target dn-button-preview"
                  :data-kind="target.kind" :data-color="target.color || undefined" :aria-label="targetLabel(target)" :disabled="!!stroke || paused || state.phase !== 'playing'"
                  :class="{ 'is-stroked': !!stroke, 'is-hiding': target.hiding }"
                  @pointerdown="($event.isPrimary && $event.button === 0) && hit(target)" @click="$event.detail === 0 && hit(target)">
                  <img v-if="target.kind === 'pet'" class="petting-head" :src="target.color ? portraits[target.color] : petImage" alt="" draggable="false" />
                  <img v-else class="petting-item" :src="itemImages[target.kind]" alt="" draggable="false" />
                </button>
              </Transition>
              <ion-icon v-if="stroke" :key="stroke.id" class="petting-heart" :icon="heart" aria-hidden="true" />
            </div>
            <DuoMinigameRewardGain v-if="feedback?.kind === 'coin' || feedback?.kind === 'diamond'"
              :key="feedback.id" :currency="feedback.kind" :amount="1" class="petting-gain" />
            <span v-else-if="feedback" :key="`${feedback.kind}-${feedback.id}`" class="petting-feedback"
              :class="{ 'is-penalty': feedback.kind !== 'pet' }" aria-hidden="true">
              {{ feedbackText[feedback.kind] }}
            </span>
          </div>
        </div>
        <div class="petting-footer">
          <div v-if="state.pickups" class="petting-loot" role="status" aria-label="Zebrane w tej rundzie">
            <DuoPetPettingPrize currency="coin" :amount="state.coinsEarned" />
            <DuoPetPettingPrize currency="diamond" :amount="state.diamondsEarned" />
          </div>
          <div class="petting-pace">
            <ion-icon :icon="speedometerOutline" aria-hidden="true" />
            <span>Tempo</span><strong>×{{ tempoFormat.format(tempo) }}</strong>
          </div>
        </div>
      </div>
    </template>

    <section v-else class="pet-game-lobby petting-intro" aria-labelledby="pet-petting-lobby-title">
      <DuoMinigameLobbyClosed v-if="partnerLeftLobby" heading-id="pet-petting-lobby-title" />
      <div v-else class="pet-game-lobby-heading petting-intro-heading">
        <h2 id="pet-petting-lobby-title">Pogłaszcz, zanim się schowa</h2>
        <p>Na start masz {{ PETTING_START_SECONDS }} s. {{ scoringRule }}</p>
      </div>
      <DuoMinigameMode v-if="!state && !inviteActive" :disabled="joining || !endpoint" @select="joinPetting" />
      <div v-if="playerColor" class="petting-color-guide" :data-color="playerColor">
        <span class="petting-color-mark" aria-hidden="true"><ion-icon :icon="colors[playerColor].icon" /></span>
        <p><strong>Twój kolor to {{ colors[playerColor].label.toLowerCase() }}</strong>
          <span>Głaszcz zwierzaki w swoim kolorze. Trafienie w drugi kolor skraca wspólny czas o {{ petPenaltyDuration }}.</span></p>
      </div>
      <div class="petting-guide">
        <ul class="petting-rules">
          <li>
            <span class="petting-portrait-preview">
              <img v-if="lobbyPortrait" :src="lobbyPortrait" alt="" />
              <ion-icon v-else-if="portraitUnavailable" :icon="imageOutline" aria-hidden="true" />
              <ion-spinner v-else name="crescent" role="status" aria-label="Wczytywanie wyglądu zwierzaka" />
            </span>
            <span>Głaskanie</span><strong>{{ strokeBonus }}</strong>
          </li>
          <li><img :src="poopImage" alt="" /><span>Kupa</span><strong>{{ poopPenalty }}</strong></li>
          <li><img :src="bombImage" alt="" /><span>Bomby</span><strong>{{ PETTING_BOMB_LIMIT }} kończą grę</strong></li>
        </ul>
        <p v-if="timeEffects.penalty" class="petting-tip"><ion-icon :icon="timeOutline" aria-hidden="true" /> Gdy zwierzak schowa się sam, tracisz {{ petPenaltyDuration }}.</p>
        <p class="petting-tip"><ion-icon :icon="speedometerOutline" aria-hidden="true" />
          {{ !state || state.pickups ? `Gra przyspiesza. Możesz mieć do ${PETTING_MAX_SECONDS} s zapasu.` : 'Każde pogłaskanie przyspiesza grę.' }}
        </p>
        <p v-if="!state" class="petting-tip"><ion-icon :icon="flashOutline" aria-hidden="true" /> Start zużywa {{ MEMORY_ENTRY_ENERGY }}% energii zwierzaka.</p>
        <p v-if="!state || state.pickups" class="petting-tip petting-pickup-tip">
          <span aria-hidden="true"><img :src="itemImages.coin" alt="" /><img :src="itemImages.diamond" alt="" /></span>
          Stukaj w monety i diamenty, zanim znikną z dołków.
        </p>
        <p v-else class="petting-tip" role="status">Zbieranie nagród jest niedostępne w tej wersji pokoju.</p>
      </div>
      <DuoMinigamePlayers v-if="state" :self="self" :partner="partner" :solo="mode === 'solo'" preparing-label="Przygotowanie zwierzaka" />
      <p v-if="error" class="pet-game-status" role="status">{{ error }}</p>
      <p v-else-if="joining || reconnecting" class="pet-game-status" role="status">Łączenie…</p>
      <p v-else-if="state?.manualStart && !isHost" class="pet-game-status" role="status">Czekamy na rozpoczęcie gry</p>
      <template v-if="portraitUnavailable">
        <p class="pet-game-status" role="status">Nie udało się wczytać wyglądu zwierzaka.</p>
        <button type="button" class="dn-button-secondary" @click="retryPortrait">Spróbuj ponownie</button>
      </template>
      <button v-if="error && inviteActive" type="button" class="dn-button-primary" :disabled="joining" @click="joinPetting()">Połącz ponownie</button>
      <button v-else-if="state?.manualStart && isHost" type="button" class="dn-button-primary petting-start" :disabled="!canStartGame || !portraitsReady" @click="startGame">
        <ion-icon :icon="playOutline" aria-hidden="true" />
        {{ state.starting ? 'Uruchamiamy grę…' : 'Rozpocznij grę' }}
      </button>
    </section>
  </div>
  <div v-if="nextPortrait && look" :key="`${nextPortrait}:${portraitAttempt}`" ref="portraitSurface" class="petting-capture" aria-hidden="true">
    <DuoPetCharacter active still :species="look.species" :outfit="captureOutfit" :items="look.items" :fur-colors="captureFur" @status="capture" />
  </div>
</template>

<style scoped src="~/assets/css/pet-minigame.css"></style>

<style scoped>
.petting-game {
  color: var(--dn-ink);
}
.petting-intro-heading { min-height: clamp(140px, 40vw, 174px); }
.petting-game [data-color='mint'] {
  --petting-mark: color-mix(in srgb, var(--dn-icon-mint) 48%, var(--dn-bg));
  --petting-mark-outline: var(--dn-glyph-mint);
}
.petting-game [data-color='lilac'] {
  --petting-mark: color-mix(in srgb, var(--dn-icon-lilac) 55%, var(--dn-bg));
  --petting-mark-outline: var(--dn-glyph-lilac);
}
.petting-color-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--petting-mark-outline);
  border-radius: 50%;
  background: var(--petting-mark);
  color: var(--dn-ink);
  font-size: 16px;
}
.petting-color-guide {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-bg);
}
.petting-color-guide p { display: grid; gap: 3px; margin: 0; }
.petting-color-guide p span { color: var(--dn-ink-soft); font-size: .82rem; line-height: 1.3; }
.petting-player-color {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin: 0 0 5px;
  font-size: .8rem;
}
.petting-player-color .petting-color-mark { width: 22px; height: 22px; font-size: 13px; }
.petting-guide {
  display: grid;
  gap: 8px;
  padding: 14px;
  background: var(--game-surface);
  border-radius: 22px;
  box-shadow: var(--game-shadow);
}
.petting-rules {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 0 0 10px;
  margin: 0;
  border-bottom: 1px solid var(--dn-line);
  list-style: none;
}
.petting-rules li { display: grid; justify-items: center; align-content: start; gap: 4px; padding: 2px 3px; text-align: center; font-size: .79rem; }
.petting-rules li + li { border-inline-start: 1px solid var(--dn-line); }
.petting-rules li > :first-child {
  display: grid;
  place-items: center;
  width: 52px;
  height: 48px;
  object-fit: contain;
  border-radius: 16px;
  background: var(--dn-soft);
  font-size: 1.65rem;
}
.petting-rules li img { padding: 5px; }
.petting-rules li > .petting-portrait-preview { background: color-mix(in srgb, var(--dn-icon-mint) 18%, var(--dn-bg)); }
.petting-portrait-preview img { width: 100%; height: 100%; object-fit: contain; }
.petting-portrait-preview ion-spinner { width: 22px; height: 22px; color: var(--dn-ink-soft); }
.petting-rules li:nth-child(2) > :first-child { background: color-mix(in srgb, var(--dn-icon-honey) 16%, var(--dn-bg)); }
.petting-rules li > span:nth-child(2) { color: var(--dn-ink-soft); }
.petting-tip, .petting-pace, .petting-start { display: flex; align-items: center; gap: 8px; }
.petting-tip { margin: 0; color: var(--dn-ink-soft); font-size: .84rem; line-height: 1.35; }
.petting-tip ion-icon, .petting-pace ion-icon { flex: none; font-size: 20px; }
.petting-pickup-tip { padding-top: 9px; border-top: 1px solid var(--dn-line); color: var(--dn-ink); font-weight: 750; }
.petting-pickup-tip span { display: flex; flex: none; }
.petting-pickup-tip img { width: 25px; height: 25px; object-fit: contain; }
.petting-pickup-tip img + img { margin-left: -5px; }
.petting-intro button { width: 100%; }
.petting-start { justify-content: center; min-height: 48px; }
.petting-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  padding: 8px;
}
.petting-stats > div {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(3px, 1.2vw, 8px);
  min-height: 48px;
  padding: 3px;
  border: 1px solid #ffffffc7;
  border-radius: 16px;
  background: #fffaf0f2;
  box-shadow: 0 2px 3px #7255391c;
  font-variant-numeric: tabular-nums;
}
.petting-stats ion-icon { flex: none; font-size: 20px; color: var(--dn-glyph-teal); }
.petting-stats > div:nth-child(2) ion-icon { color: var(--dn-glyph-honey); }
.petting-stats img { width: 23px; height: 28px; object-fit: contain; }
.petting-stats .is-low { color: var(--dn-glyph-coral); }
.petting-stats .is-low ion-icon { color: currentColor; }
.petting-clock { position: relative; overflow: hidden; }
.petting-clock i {
  position: absolute;
  inset: auto 0 0;
  height: 4px;
  background: var(--dn-icon-mint);
  transform-origin: left center;
}
.petting-clock.is-low i { background: var(--dn-glyph-coral); }
@media (prefers-reduced-motion: no-preference) {
  .petting-clock i { transition: transform 180ms ease-out; }
}
.petting-stats > div > span { display: grid; min-width: 0; gap: 2px; line-height: 1.1; }
.petting-stats small { color: var(--dn-ink-soft); font-size: .72rem; }
.petting-stats strong { font-size: clamp(1.05rem, 4vw, 1.35rem); }
.petting-field {
  --petting-ui-height: 205px;
  overflow: hidden;
  border: 4px solid var(--game-surface);
  border-radius: 26px;
  background: linear-gradient(#fffaf030, #fffaf05c), url('~/assets/pet-petting-meadow.webp') center / 100% 100% #ebedbe;
  box-shadow: var(--game-shadow);
}
.petting-field.has-player-color { --petting-ui-height: 232px; }
.petting-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(3, minmax(0, 1fr));
  width: 100%;
  aspect-ratio: 4 / 5;
  max-height: max(215px, calc(100dvh - var(--petting-ui-height) - env(safe-area-inset-bottom)));
  padding: 0 3% 3%;
  user-select: none;
  -webkit-user-select: none;
}
.petting-footer {
  display: flex; align-items: center; justify-content: center; gap: 8px; padding: 2px 6px 9px;
}
.petting-loot { display: flex; align-items: center; }
.petting-loot, .petting-pace {
  width: fit-content;
  min-height: 31px;
  padding: 4px 12px;
  border-radius: 99px;
  background: #fffaf0ed;
  color: var(--dn-ink);
  font-size: .79rem;
  font-weight: 700;
}
.petting-pace ion-icon { color: var(--dn-glyph-lilac); }
.petting-pace strong { margin-inline-start: auto; font-variant-numeric: tabular-nums; }
@media (orientation: landscape) and (max-height: 540px) {
  .petting-game:has(.petting-field) {
    max-width: 700px;
    padding-block: 6px max(8px, env(safe-area-inset-bottom));
  }
  .petting-field {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    align-items: center;
    padding: 8px;
    background-size: cover;
  }
  .petting-stats, .petting-footer { display: grid; grid-template-columns: 1fr; gap: 4px; padding: 0; justify-items: center; }
  .petting-stats > div { width: 100%; min-height: 37px; }
  .petting-player-color { background: var(--dn-cream); border-radius: 999px; margin: 4px 0; }
  .petting-board {
    grid-area: 1 / 2 / 4 / 3;
    justify-self: center;
    width: min(100%, 110dvh);
    max-height: calc(100dvh - 98px - env(safe-area-inset-bottom));
    padding: 0 2%;
  }
}
.petting-hole { position: relative; min-width: 0; min-height: 0; container-type: inline-size; }
.petting-hole:nth-child(3n + 2) { transform: translateY(-5%); }
.petting-opening, .petting-hole::after {
  position: absolute;
  inset: auto 3% 4%;
  aspect-ratio: 160 / 60;
  background: url('~/assets/pet-petting-burrow.svg') center / contain no-repeat;
  pointer-events: none;
}
.petting-opening { filter: drop-shadow(0 3px 2px #73593538); }
.petting-ripple {
  position: absolute; inset: auto 8% 6%; aspect-ratio: 3;
  border: 3px solid var(--dn-glyph-honey); border-radius: 50%; pointer-events: none;
  animation: petting-ripple 360ms ease-out both;
}
.petting-ripple.is-bomb { border-color: var(--dn-glyph-coral); }
@keyframes petting-ripple {
  from { transform: scale(.65); }
  to { transform: scale(1.13); opacity: 0; }
}
/* Draw the near lip in front of the sprite as it emerges. */
.petting-hole::after {
  content: '';
  clip-path: polygon(0 43%, 14% 44%, 21% 60%, 32% 67%, 50% 70%, 68% 67%, 79% 60%, 86% 44%, 100% 43%, 100% 100%, 0 100%);
}
.petting-hole:nth-child(even) .petting-opening, .petting-hole:nth-child(even)::after { transform: scaleX(-1); }
.petting-rise { position: absolute; inset: 0 0 calc(4% + 10cqw); overflow: hidden; isolation: isolate; }
.petting-target {
  position: absolute;
  inset: 0 5%;
  display: grid;
  place-items: end center;
  width: 90%;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
}
.petting-target { touch-action: manipulation; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.petting-target.is-stroked { pointer-events: none; }
.petting-target.is-hiding { animation: petting-retreat var(--petting-hide-duration) cubic-bezier(.45, .05, .85, .55) forwards; }
.petting-target.is-hiding:disabled:not(.is-stroked) { animation-play-state: paused; }
.petting-target.petting-hide-leave-active {
  z-index: 0;
  pointer-events: none;
  transform-origin: bottom center;
  transition: transform calc(190ms * var(--petting-motion)) cubic-bezier(.45, .05, .85, .55);
}
.petting-hide-leave-to { transform: translateY(105%) scale(.92, .95); }
@keyframes petting-retreat {
  to { transform: translateY(100%); visibility: hidden; }
}
.petting-target > * { transform-origin: center bottom; }
.petting-target:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -2px; }
.petting-head, .petting-target .petting-item {
  display: block;
  width: 88%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
  object-position: center bottom;
  pointer-events: none;
}
.petting-target .petting-item { width: 60%; height: 72%; }
.petting-target:is([data-kind="coin"], [data-kind="diamond"]) .petting-item {
  width: 56%;
  height: 68%;
  margin-bottom: 5%;
  filter: drop-shadow(0 3px 1px #84553045) drop-shadow(0 0 6px #fff8cc);
}
.petting-gain { --reward-gain-duration: 510ms; }
@media (prefers-reduced-motion: no-preference) {
  .petting-score { transform-origin: left center; animation: petting-bump 230ms ease-out; }
  .petting-head { animation: petting-emerge calc(155ms * var(--petting-motion)) ease-out both; }
  /* Stop rising at contact. The button carries the head down from that exact height. */
  .petting-target.is-stroked .petting-head { animation-play-state: paused; }
  .petting-target.is-stroked:not(.is-hiding) {
    transform-origin: center bottom;
    animation: petting-stroke calc(240ms * var(--petting-motion)) linear both;
  }
  .petting-target .petting-item { animation: petting-pop calc(155ms * var(--petting-motion)) ease-out both; }
  .petting-target:is([data-kind="coin"], [data-kind="diamond"]) .petting-item {
    animation: petting-pop 180ms ease-out, petting-float 600ms ease-in-out 180ms infinite;
  }
  .petting-target:disabled .petting-item { animation-play-state: paused; }
  .petting-target:active .petting-item { scale: .86; }
  @keyframes petting-float {
    50% { transform: translateY(-9%) rotate(5deg); }
  }
  @keyframes petting-bump {
    40% { transform: scale(1.2); color: var(--dn-glyph-honey); }
  }
}
.petting-heart {
  position: absolute;
  top: 26%;
  right: 4%;
  font-size: clamp(16px, 18cqw, 23px);
  color: var(--dn-glyph-rose);
  pointer-events: none;
  animation: petting-love calc(400ms * var(--petting-motion)) ease-out both;
}
.petting-feedback {
  position: absolute;
  z-index: 1;
  inset: 8% auto auto 50%;
  padding: 2px 6px;
  border-radius: 8px;
  background: #d3f5e4;
  color: #15573d;
  box-shadow: var(--game-shadow);
  font-size: .8rem;
  font-weight: 850;
  white-space: nowrap;
  pointer-events: none;
  animation: petting-feedback 430ms ease-out both;
}
.petting-feedback.is-penalty { background: #ffd2cb; color: #862316; }
.petting-capture { position: fixed; inset: 0 auto auto -1000px; width: 208px; visibility: hidden; pointer-events: none; }
@keyframes petting-pop {
  from { transform: translateY(100%) scale(.82, .72); }
  62% { transform: translateY(-4%) scale(.94, 1.04); }
  82% { transform: scale(1.04, .94); }
  to { transform: translateY(0); }
}
@keyframes petting-emerge {
  from { transform: translateY(100%) scale(.92); }
  to { transform: translateY(0); }
}
@keyframes petting-stroke {
  0% { transform: translateY(0); animation-timing-function: cubic-bezier(.22, .45, .55, .8); }
  35% { transform: translateY(12%) scale(1.05, .87); animation-timing-function: cubic-bezier(.34, .18, .64, .78); }
  100% { transform: translateY(100%) scale(.95, 1); }
}
@keyframes petting-love {
  0% { opacity: 0; transform: translateY(65%) scale(.45); }
  28% { opacity: 1; transform: scale(1.08); }
  60% { opacity: 1; transform: translateY(-25%) scale(1); }
  100% { opacity: 0; transform: translateY(-85%) scale(.8); }
}
@keyframes petting-feedback {
  0% { opacity: 0; transform: translate(-50%, 5px); }
  28%, 65% { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, -10px); }
}
@media (prefers-reduced-motion: reduce) {
  .petting-target.is-hiding { animation-name: petting-retreat-fade; }
  @keyframes petting-retreat-fade {
    to { opacity: 0; visibility: hidden; }
  }
  .petting-target.petting-hide-leave-active { transition: opacity 90ms linear; }
  .petting-hide-leave-to { transform: none; opacity: 0; }
  .petting-ripple { display: none; }
  .petting-heart, .petting-feedback { animation: none; }
  .petting-target.is-stroked:not(.is-hiding) { animation: petting-retreat-fade 120ms linear both; }
  .petting-feedback { transform: translateX(-50%); }
}
.petting-target:is(.is-hiding, .is-stroked).petting-hide-leave-active { visibility: hidden; animation: none; transition: none; }
</style>
