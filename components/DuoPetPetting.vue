<script setup lang="ts">
import { handLeft, heart, informationCircleOutline, playOutline, speedometerOutline, timeOutline, trophyOutline } from 'ionicons/icons'
import bombImage from '~/assets/pet-petting-bomb.svg'
import poopImage from '~/assets/pet-petting-poop.svg'
import { usePetRive } from '~/utils/petRive'
import type { MinigameMode, MinigameState } from '~/composables/useMinigame'
import type { PetSpecies } from '~/functions/src/petSpecies'
import type { PetWardrobeItem, PetWardrobeOutfit } from '~/functions/src/petWardrobe'
import {
  PETTING_BOMB_LIMIT, PETTING_HOLES, PETTING_PET_SECONDS, PETTING_POOP_SECONDS,
  PETTING_START_SECONDS, pettingRewards, pettingRewardTargets, pettingWaveIntervalMs, type PettingTargetKind
} from '~/minigames/pettingRules'
import { capturePettingHead } from '~/utils/petPettingHead'
import { MEMORY_ENTRY_ENERGY, MEMORY_INSUFFICIENT_ENERGY } from '~/minigames/memoryRules'

type Target = { id: number; hole: number; kind: PettingTargetKind }
type PettingState = MinigameState & {
  targets: Target[]
  secondsLeft: number
  score: number
  bombs: number
  personalBest: number
  coinsEarned: number
  diamondsEarned: number
  stroked: number
  lastHitId: number
  lastHitHole: number
  lastHitKind: PettingTargetKind | ''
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
  canStartGame, startGame } = useMinigame<PettingState>('petting', code => {
  if (code !== MEMORY_INSUFFICIENT_ENERGY) return false
  emit('insufficientEnergy')
  return true
})
const holes = Array.from({ length: PETTING_HOLES }, (_, hole) => hole)
const hidingTargets = ref(0)
const strokes = reactive(new Map<number, { id: number; left: boolean }>())
const finishedBoardRendered = ref(false)
// Let Vue start any final leave transitions before replacing the board with the result.
watch(() => state.value?.phase, phase => { finishedBoardRendered.value = phase === 'finished' }, { flush: 'post' })
const result = computed(() => finishedBoardRendered.value && !hidingTargets.value && !strokes.size ? state.value : undefined)
const active = computed(() => state.value?.phase === 'playing' || state.value?.phase === 'finishing' ||
  (state.value?.phase === 'finished' && !result.value))
const paused = computed(() => reconnecting.value || connectedPlayers.value !== state.value?.seats)
const selectedMode = ref<MinigameMode>('solo')
const mode = computed(() => state.value ? (state.value.seats === 1 ? 'solo' : 'duo') : selectedMode.value)
const partner = computed(() => Object.entries(state.value?.players ?? {}).find(([id]) => id !== room.value?.sessionId)?.[1])
const tempo = computed(() => pettingWaveIntervalMs(0) / pettingWaveIntervalMs(state.value?.stroked ?? 0))
const tempoFormat = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const strokeBonus = `+${PETTING_PET_SECONDS.toLocaleString('pl-PL')} s`
const resultDetail = { time: 'Czas minął.', bombs: 'Trafiono w trzy bomby.', left: 'Runda została zakończona.',
  access: 'Zmienił się dostęp do Gniazdka. Rekord nie został zapisany.', '': '' }
const reactions = reactive(new Map<number, Target>())
const slots = computed(() => holes.map(hole => ({
  hole, target: state.value?.targets?.find(entry => entry.hole === hole), feedback: reactions.get(hole)
})))
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const strokeTimers = new Map<number, ReturnType<typeof setTimeout>>()
const submitted = new Set<number>()
const roundRewards = computed(() => pettingRewards(state.value?.stroked ?? 0, true, mode.value))
const rewardTargets = computed(() => pettingRewardTargets(mode.value))
const rewardProgress = computed(() => {
  const hits = state.value?.stroked ?? 0
  const { coins, diamonds } = rewardTargets.value
  return {
    coin: (hits % coins) / coins,
    diamond: (hits % diamonds) / diamonds
  }
})
const labels = { pet: 'Pogłaszcz zwierzaka', poop: `Kupa, minus ${PETTING_POOP_SECONDS} sekund`, bomb: 'Bomba' }
const hazardImages = { bomb: bombImage, poop: poopImage }
const portraitSurface = ref<HTMLElement>()
const portrait = ref('')
const portraitFailed = ref(false)
const capturing = ref(false)
const fallbackImage = ref('')
const fallbackFailed = ref(false)
const portraitAttempt = ref(0)
const { loadPetRigManifest, petPreviewUrl } = usePetRive()
const petImage = computed(() => portrait.value || fallbackImage.value)
watch([() => props.species, portraitFailed, () => props.wardrobeLoadFailed, portraitAttempt], async ([species, failed, wardrobeFailed], _, onCleanup) => {
  if (!failed && !wardrobeFailed) return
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
  portraitFailed.value = false
  portraitAttempt.value++
  emit('refreshWardrobe')
}
const closeResult = ref<HTMLButtonElement>()

async function joinPetting(nextMode = selectedMode.value) {
  selectedMode.value = nextMode
  if (await join(nextMode, nextMode === 'duo' ? props.inviteRoomId : undefined, props.inviteOnly) === MEMORY_INSUFFICIENT_ENERGY) emit('insufficientEnergy')
}

onMounted(() => { if (props.inviteOnly) void joinPetting('duo') })
watch(() => Boolean(state.value?.starting || active.value), value => emit('inGame', value), { immediate: true })
const readyToSend = computed(() => !!petImage.value && state.value?.phase === 'waiting' &&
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
watch(() => state.value?.lastHitId, id => {
  const game = state.value
  if (!id || !game?.lastHitKind) return
  const hole = game.lastHitHole
  clearTimeout(timers.get(hole))
  reactions.set(hole, { id, hole, kind: game.lastHitKind })
  timers.set(hole, setTimeout(() => {
    reactions.delete(hole)
    timers.delete(hole)
  }, 520))
})

async function capture(status: 'loading' | 'ready' | 'error') {
  if (status === 'error') portraitFailed.value = true
  if (status !== 'ready' || portrait.value || capturing.value) return
  capturing.value = true
  try {
    await nextTick()
    const canvas = portraitSurface.value?.querySelector('canvas')
    if (!canvas) throw new Error('Missing pet canvas')
    portrait.value = capturePettingHead(canvas, props.species)
  } catch {
    portraitFailed.value = true
  } finally {
    capturing.value = false
  }
}

function hit(target: Target, event: MouseEvent) {
  if (state.value?.phase !== 'playing' || paused.value || !room.value?.connection.isOpen || submitted.has(target.id)) return
  submitted.add(target.id)
  if (target.kind === 'pet') {
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const left = event.clientX > 0 && event.clientX < bounds.left + bounds.width / 2
    clearTimeout(strokeTimers.get(target.hole))
    strokes.set(target.hole, { id: target.id, left })
    strokeTimers.set(target.hole, setTimeout(() => {
      strokes.delete(target.hole)
      strokeTimers.delete(target.hole)
    }, 420))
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
      <div class="petting-field">
        <div class="petting-stats">
          <div :class="{ 'is-low': state.secondsLeft <= 8 }">
            <ion-icon :icon="timeOutline" aria-hidden="true" />
            <span><small>Pozostało</small><strong>{{ state.secondsLeft }} s</strong></span>
          </div>
          <div>
            <ion-icon :icon="trophyOutline" aria-hidden="true" />
            <span><small>Punkty</small><strong>{{ state.score }}</strong></span>
          </div>
          <div :class="{ 'is-low': state.bombs === PETTING_BOMB_LIMIT - 1 }">
            <img :src="bombImage" alt="" />
            <span><small>Bomby</small><strong>{{ state.bombs }}/{{ PETTING_BOMB_LIMIT }}</strong></span>
          </div>
        </div>
        <div class="petting-board" role="group" aria-label="Plansza Głaskanki">
          <div v-for="{ hole, target, feedback } in slots" :key="hole" class="petting-hole">
            <div class="petting-opening" aria-hidden="true" />
            <i v-if="feedback && feedback.kind !== 'pet'" :key="`ripple-${feedback.id}`"
              class="petting-ripple" :class="{ 'is-bomb': feedback.kind === 'bomb' }" aria-hidden="true" />
            <div class="petting-rise">
              <Transition name="petting-hide" @before-leave="startHiding" @after-leave="hidingTargets--">
                <button v-if="target" :key="target.id" type="button" class="petting-target dn-button-preview"
                  :aria-label="labels[target.kind]" :disabled="paused || state.phase !== 'playing'"
                  :class="{ 'is-stroked': strokes.get(hole)?.id === target.id }"
                  @pointerdown="($event.isPrimary && $event.button === 0) && hit(target, $event)" @click="hit(target, $event)">
                  <img v-if="target.kind === 'pet'" class="petting-head" :src="petImage" alt="" draggable="false" />
                  <img v-else class="petting-hazard" :src="hazardImages[target.kind]" alt="" draggable="false" />
                </button>
              </Transition>
              <div v-if="strokes.has(hole)" :key="`stroke-${strokes.get(hole)?.id}`" class="petting-petted"
                :class="{ 'from-left': strokes.get(hole)?.left }" aria-hidden="true">
                <img class="petting-head" :src="petImage" alt="" />
                <ion-icon class="petting-hand" :icon="handLeft" />
                <ion-icon class="petting-heart" :icon="heart" />
              </div>
            </div>
            <span v-if="feedback" :key="feedback.id" class="petting-feedback"
              :class="{ 'is-penalty': feedback.kind !== 'pet' }" aria-hidden="true">
              {{ feedback.kind === 'pet' ? strokeBonus : feedback.kind === 'poop' ? `−${PETTING_POOP_SECONDS} s` : `${state.bombs}/${PETTING_BOMB_LIMIT}` }}
            </span>
          </div>
        </div>
        <div class="petting-footer">
          <div class="petting-loot" aria-label="Nagrody za tę rundę">
            <DuoPetPettingPrize currency="coin" :amount="roundRewards.coins" :progress="rewardProgress.coin" />
            <DuoPetPettingPrize currency="diamond" :amount="roundRewards.diamonds" :progress="rewardProgress.diamond" />
          </div>
          <div class="petting-pace">
            <ion-icon :icon="speedometerOutline" aria-hidden="true" />
            <span>Tempo</span><strong>×{{ tempoFormat.format(tempo) }}</strong>
          </div>
        </div>
      </div>
    </template>

    <section v-else class="pet-game-lobby petting-intro" aria-labelledby="pet-petting-lobby-title">
      <div class="pet-game-lobby-heading petting-intro-heading">
        <h2 id="pet-petting-lobby-title">Pogłaszcz, zanim się schowa</h2>
        <p>Masz {{ PETTING_START_SECONDS }} s na start. Każda sekunda gry daje punkt. Start zużywa {{ MEMORY_ENTRY_ENERGY }}% energii zwierzaka.</p>
      </div>
      <ul class="petting-rules">
        <li><img v-if="petImage" :src="petImage" alt="" /><span>Głaskanie</span><strong>{{ strokeBonus }}</strong></li>
        <li><img :src="poopImage" alt="" /><span>Kupa</span><strong>−{{ PETTING_POOP_SECONDS }} s</strong></li>
        <li><img :src="bombImage" alt="" /><span>Bomby</span><strong>{{ PETTING_BOMB_LIMIT }} kończą grę</strong></li>
      </ul>
      <p class="petting-tip"><ion-icon :icon="speedometerOutline" aria-hidden="true" /> Po każdym pogłaskaniu zwierzak chowa się trochę szybciej.</p>
      <DuoMinigameMode v-if="!state && !inviteOnly" :disabled="joining || !endpoint" @select="joinPetting" />
      <DuoMinigamePlayers v-if="state" :self="self" :partner="partner" :solo="mode === 'solo'" preparing-label="Przygotowanie zwierzaka" />
      <p v-if="state" class="petting-prize-rule">
        Moneta za każde {{ rewardTargets.coins }} pogłaskań. Po ukończeniu rundy diament za każde {{ rewardTargets.diamonds }} pogłaskań.
      </p>
      <p v-if="error" class="pet-game-status" role="status">{{ error }}</p>
      <p v-else-if="joining || reconnecting" class="pet-game-status" role="status">Łączenie…</p>
      <p v-else-if="state?.manualStart && !isHost" class="pet-game-status" role="status">Czekamy na rozpoczęcie gry</p>
      <template v-if="fallbackFailed && !petImage">
        <p class="pet-game-status" role="status">Nie udało się wczytać wyglądu zwierzaka.</p>
        <button type="button" class="dn-button-secondary" @click="retryPortrait">Spróbuj ponownie</button>
      </template>
      <button v-if="error && inviteOnly" type="button" class="dn-button-primary" :disabled="joining" @click="joinPetting()">Połącz ponownie</button>
      <button v-else-if="state?.manualStart && isHost" type="button" class="dn-button-primary petting-start" :disabled="!canStartGame" @click="startGame">
        <ion-icon :icon="playOutline" aria-hidden="true" />
        {{ state.starting ? 'Uruchamiamy grę…' : 'Rozpocznij grę' }}
      </button>
    </section>
  </div>
  <div v-if="!portrait && !portraitFailed" ref="portraitSurface" class="petting-capture" aria-hidden="true">
    <DuoPetCharacter :key="`${species}:${portraitAttempt}`" active still :species="species" :outfit="outfit" :items="items"
      :outfit-ready="wardrobeReady" @status="capture" />
  </div>
</template>

<style scoped src="~/assets/css/pet-minigame.css"></style>

<style scoped>
.petting-game {
  --pet-game-cover: url('~/assets/pet-petting-cover.webp');
  align-content: start;
  color: var(--dn-ink);
}
.petting-intro-heading { min-height: clamp(140px, 40vw, 174px); }
.petting-rules {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 10px 0;
  margin: 0;
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  background: var(--dn-bg);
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
.petting-rules li:first-child img { background: color-mix(in srgb, var(--dn-icon-mint) 18%, var(--dn-bg)); }
.petting-rules li:nth-child(2) > :first-child { background: color-mix(in srgb, var(--dn-icon-honey) 16%, var(--dn-bg)); }
.petting-rules li > span:nth-child(2) { color: var(--dn-ink-soft); }
.petting-tip, .petting-pace, .petting-start { display: flex; align-items: center; gap: 8px; }
.petting-tip { margin: 0; padding: 2px 6px; color: var(--dn-ink-soft); font-size: .84rem; }
.petting-tip ion-icon, .petting-pace ion-icon { flex: none; font-size: 20px; }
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
.petting-stats > div > span { display: grid; min-width: 0; gap: 2px; line-height: 1.1; }
.petting-stats small { color: var(--dn-ink-soft); font-size: .72rem; }
.petting-stats strong { font-size: clamp(1.05rem, 4vw, 1.35rem); }
.petting-field {
  overflow: hidden;
  border: 2px solid #aeb8a1;
  border-radius: 26px;
  background: #e5ebd9;
  box-shadow: 0 4px 14px #62472d14;
}
.petting-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(3, minmax(0, 1fr));
  width: 100%;
  aspect-ratio: 4 / 5;
  max-height: max(215px, calc(100dvh - 205px - env(safe-area-inset-bottom)));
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
.petting-target, .petting-petted {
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
.petting-target { touch-action: manipulation; }
.petting-target.is-stroked .petting-head { opacity: 0; }
.petting-target:not(.is-stroked) { z-index: 1; }
.petting-target.petting-hide-leave-active {
  z-index: 0;
  pointer-events: none;
  transform-origin: bottom center;
  transition: transform 190ms cubic-bezier(.45, .05, .85, .55);
}
.petting-hide-leave-to { transform: translateY(105%) scale(.92, .95); }
.petting-target > * { animation: petting-pop 100ms ease-out both; }
.petting-target:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -2px; }
.petting-head, .petting-target .petting-hazard {
  display: block;
  width: 88%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
  object-position: center bottom;
  pointer-events: none;
}
.petting-target .petting-hazard { width: 60%; height: 72%; }
.petting-petted { pointer-events: none; --lean: 8deg; }
.petting-petted.from-left { --lean: -8deg; }
.petting-petted.from-left .petting-hand { left: 10%; right: auto; scale: -1 1; }
.petting-petted.from-left .petting-heart { left: auto; right: 10%; }
.petting-petted .petting-head { transform-origin: 50% 90%; animation: petting-pleased 410ms ease-in-out both; }
.petting-hand, .petting-heart { position: absolute; }
.petting-hand {
  bottom: min(40cqw, 56%); right: 10%; font-size: clamp(17px, 25cqw, 30px); color: #e8c29a;
  filter: drop-shadow(0 1px 1px #725948); animation: petting-stroke 370ms ease-in-out both;
}
.petting-heart {
  top: 25%; left: 10%; font-size: clamp(13px, 14cqw, 19px); color: var(--dn-glyph-rose);
  animation: petting-love 430ms ease-out both;
}
.petting-feedback {
  position: absolute;
  z-index: 1;
  inset: 8% auto auto 50%;
  padding: 2px 6px;
  border-radius: 8px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: .8rem;
  font-weight: 850;
  white-space: nowrap;
  pointer-events: none;
  animation: petting-feedback 430ms ease-out both;
}
.petting-feedback.is-penalty { background: var(--dn-icon-coral); }
.petting-prize-rule { margin: 0; padding: 8px; color: var(--dn-ink-soft); font-size: .84rem; }
.petting-capture { position: fixed; inset: 0 auto auto -1000px; width: 208px; visibility: hidden; pointer-events: none; }
@keyframes petting-pop {
  from { transform: translateY(100%) scale(.82); }
  72% { transform: translateY(-4%) scale(1.03); }
  to { transform: translateY(0); }
}
@keyframes petting-pleased {
  0% { transform: none; }
  28% { transform: translateY(3%) rotate(var(--lean)) scale(1.04, .94); }
  52% { transform: translateY(-6%) scale(.98, 1.03); }
  72% { transform: translateY(-2%) rotate(var(--lean)); }
  100% { transform: translateY(100%); }
}
@keyframes petting-stroke {
  0% { opacity: 0; transform: translate(18%, -28%) rotate(-25deg); }
  20% { opacity: 1; }
  60% { transform: translate(-52%, 16%) rotate(-40deg); }
  100% { opacity: 0; transform: translate(-70%, -12%) rotate(-34deg); }
}
@keyframes petting-love {
  from { opacity: 0; transform: scale(.5); }
  32% { opacity: 1; }
  to { opacity: 0; transform: translate(-18%, -85%); }
}
@keyframes petting-feedback {
  0% { opacity: 0; transform: translate(-50%, 5px); }
  28%, 65% { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, -10px); }
}
@media (prefers-reduced-motion: reduce) {
  .petting-target.petting-hide-leave-active { transition: opacity 90ms linear; }
  .petting-hide-leave-to { transform: none; opacity: 0; }
  .petting-ripple { display: none; }
  .petting-target > *, .petting-petted > *, .petting-petted .petting-head, .petting-feedback { animation: none; }
  .petting-feedback { transform: translateX(-50%); }
}
</style>
