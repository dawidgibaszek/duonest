<template>
  <div class="pet-memory">
    <section v-if="outcome" class="pet-memory-result" aria-labelledby="pet-memory-result-title">
      <div class="pet-memory-result-icon" :class="{ 'is-win': outcome.won }" aria-hidden="true">
        <ion-icon :icon="outcome.won ? trophyOutline : timeOutline" />
      </div>
      <h2 id="pet-memory-result-title">{{ outcome.won ? 'Wygrana!' : 'Przegrana' }}</h2>
      <p>{{ outcome.detail }}</p>
      <dl class="pet-memory-scores" aria-label="Znalezione pary">
        <div><dt>Ty</dt><dd>{{ pairCount(outcome.ownPairs) }}</dd></div>
        <div><dt>{{ partnerDisplayName }}</dt><dd>{{ pairCount(outcome.partnerPairs) }}</dd></div>
      </dl>
      <button ref="closeResult" type="button" class="dn-button-primary" @click="emit('exit')">Zamknij</button>
    </section>
    <template v-else-if="state?.phase === 'playing' && portraitsReady">
      <div class="pet-memory-stats">
        <div><ion-icon :icon="timeOutline" aria-hidden="true" /> <span aria-label="Pozostały czas">{{ time }}</span></div>
        <div><ion-icon :icon="copyOutline" aria-hidden="true" /> <span>{{ state.matchedPairs }} z {{ state.outfits.length }} par</span></div>
      </div>
      <p class="pet-memory-status" role="status">{{ status }}</p>
      <div class="pet-memory-grid" aria-label="Plansza pamięciówki">
        <button
          v-for="(card, index) in state.cards" :key="index" type="button" class="pet-memory-card dn-button-preview"
          :class="{ 'is-face-up': card.portrait >= 0, 'is-matched': card.matched }"
          :aria-label="cardLabel(card, index)"
          :aria-disabled="!canFlip(card)"
          @click="flip(index, card)"
        >
          <span class="pet-memory-card-flip" aria-hidden="true">
            <span class="pet-memory-card-back"><ion-icon :icon="pawOutline" /></span>
            <span class="pet-memory-card-front">
              <Transition name="pet-memory-portrait">
                <img v-if="card.portrait >= 0" :src="portraits[card.portrait]" alt="" draggable="false" />
              </Transition>
            </span>
          </span>
          <ion-icon v-if="card.matched" class="pet-memory-match" :icon="checkmarkOutline" aria-hidden="true" />
        </button>
      </div>
      <div class="pet-memory-actions">
        <button type="button" class="dn-button-secondary" @click="emit('exit')">Opuść pokój</button>
      </div>
    </template>
    <section v-else class="pet-memory-lobby" aria-labelledby="pet-memory-lobby-title">
      <div class="pet-memory-lobby-art" aria-hidden="true" />
      <div class="pet-memory-lobby-heading" role="status">
        <h2 id="pet-memory-lobby-title">{{ lobbyTitle }}</h2>
        <p>{{ lobbyDetail }}</p>
      </div>
      <ul class="pet-memory-players" aria-label="Gotowość graczy">
        <li v-for="({ label, player, remote }) in players" :key="label" :class="{ 'is-ready': player?.ready && player.connected }">
          <div class="pet-memory-player-icon" aria-hidden="true">
            <ion-icon :icon="player?.ready && player.connected ? checkmarkOutline : personOutline" />
          </div>
          <strong>{{ label }}</strong>
          <span>
            {{ !player?.connected ? (remote ? 'Czeka na dołączenie' : 'Łączenie…') : player.ready ? 'Gotowość' : 'Przygotowuje karty' }}
          </span>
        </li>
      </ul>
      <div v-if="error || wardrobeMissing || localClothesError || portraitError" class="pet-memory-actions">
        <button v-if="error" type="button" class="dn-button-primary" :disabled="joining" @click="join('duo', props.inviteRoomId)">
          Połącz ponownie
        </button>
        <button v-else type="button" class="dn-button-secondary" @click="retry">Przygotuj karty ponownie</button>
      </div>
    </section>
  </div>

  <div v-if="!outcome && look && plan" :key="renderAttempt" ref="surface" class="pet-memory-capture" aria-hidden="true">
    <DuoPetCharacter active still :species="plan.species" :outfit="look.outfit" :items="plan.items" @status="capture" />
  </div>
</template>

<script setup lang="ts">
import { checkmarkOutline, copyOutline, pawOutline, personOutline, timeOutline, trophyOutline } from 'ionicons/icons'
import { useDuoGrammar } from '~/composables/duo/useGrammar'
import type { MinigameState } from '~/composables/useMinigame'
import type { PetSpecies } from '~/functions/src/petSpecies'
import type { PetWardrobeItem, PetWardrobeOutfit } from '~/functions/src/petWardrobe'
import { capturePetWidgetMotion } from '~/utils/petWidgetMotion'
import { MEMORY_FALLBACK_CLOTHES } from '~/minigames/memoryWardrobe'

type Card = { portrait: number; matched: boolean }
type MemoryState = MinigameState & {
  species: PetSpecies
  furId: string
  outfits: { accessoryIds: string[] }[]
  cards: Card[]
  matchedPairs: number
  secondsLeft: number
  scores: Record<string, number>
  activeSession: string
  turn: number
  revealing: boolean
  result: '' | 'solved' | 'timeout'
}
type Look = { outfit: Partial<PetWardrobeOutfit>; label: string }

const props = defineProps<{
  items: readonly PetWardrobeItem[]
  wardrobeReady: boolean
  wardrobeLoadFailed: boolean
  inviteRoomId?: string
}>()
const emit = defineEmits<{ refreshWardrobe: []; exit: []; finished: [] }>()
const { room, state, joining, reconnecting, error, self, connectedPlayers, join, send } =
  useMinigame<MemoryState>('memory')
const { partnerDisplayName } = useDuoGrammar()
onMounted(() => { void join('duo', props.inviteRoomId) })
const plan = shallowRef<{ species: PetSpecies; items: readonly PetWardrobeItem[]; looks: Look[] }>()
const portraits = ref<string[]>([])
const localClothes = shallowRef<PetWardrobeItem[]>([])
const localClothesError = ref(false)
const surface = ref<HTMLElement>()
const portraitError = ref(false)
const renderAttempt = ref(0)
const look = computed(() => plan.value?.looks[portraits.value.length])
const portraitsReady = computed(() => Boolean(plan.value && portraits.value.length === plan.value.looks.length))
const requestedClothes = computed(() => {
  const ids = new Set(state.value?.outfits?.flatMap(outfit => outfit.accessoryIds))
  return MEMORY_FALLBACK_CLOTHES.filter(item => ids.has(item.id) && !localClothes.value.some(local => local.id === item.id))
})
const wardrobeMissing = computed(() => Boolean(state.value?.outfits?.length && !plan.value && !requestedClothes.value.length &&
  (props.wardrobeReady || props.wardrobeLoadFailed)))
const clothesAssets = import.meta.glob<string>('../assets/wardrobe/{fern_cardigan,honey_dungarees,picnic_apron,oat_cable,night_pyjamas,sailor_top,berry_pinafore,patchwork_waistcoat,meadow_cape,cocoa_jacket}.png', {
  query: '?inline', import: 'default'
})
const clothesAttempt = ref(0)
let capturing = false

watch(room, () => {
  plan.value = undefined
  portraits.value = []
  portraitError.value = false
  renderAttempt.value++
}, { flush: 'sync' })

watch([() => requestedClothes.value.map(item => item.id).join(','), clothesAttempt], async ([key], _, onCleanup) => {
  localClothesError.value = false
  if (!key) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const items = await Promise.all(requestedClothes.value.map(async ({ assetId, id, label, x, y, width }): Promise<PetWardrobeItem> => {
      const load = clothesAssets[`../assets/wardrobe/${assetId}.png`]
      const dataUrl = await load?.()
      const image = dataUrl?.split(',')[1]
      if (!image) throw new Error('Missing bundled clothes')
      return { id, label, slot: 'clothes', rarity: 'ordinary', active: true, builtIn: true, art: { x, y, width, image, strokes: [] } }
    }))
    if (current) localClothes.value = [...localClothes.value, ...items]
  } catch {
    if (current) localClothesError.value = true
  }
})

watchEffect(() => {
  const game = state.value
  if (plan.value || !game?.species || !game.outfits?.length) return
  const byId = new Map([...props.items, ...localClothes.value].map(item => [item.id, item]))
  const accessories = new Set(game.outfits.flatMap(outfit => outfit.accessoryIds))
  const fur = game.furId ? byId.get(game.furId) : undefined
  const items = [...accessories].flatMap(id => {
    const item = byId.get(id)
    return item?.art ? [item] : []
  })
  if (items.length !== accessories.size || (game.furId && !fur)) return

  plan.value = {
    species: game.species,
    items: fur ? [fur, ...items] : items,
    looks: game.outfits.map(({ accessoryIds }, index) => {
      const outfit: Partial<PetWardrobeOutfit> = fur ? { pet_fur: fur.id } : {}
      const labels = []
      for (const id of accessoryIds) {
        const item = byId.get(id)
        if (!item) continue
        outfit[item.slot] = item.id
        labels.push(item.label)
      }
      return { label: `Strój ${index + 1}, ${labels.join(', ')}`, outfit }
    })
  }
})

watch([look, renderAttempt], ([current], _, onCleanup) => {
  if (!current) return
  const deadline = setTimeout(() => { portraitError.value = true }, 22_000)
  onCleanup(() => clearTimeout(deadline))
})

async function capture(status: 'loading' | 'ready' | 'error') {
  if (status === 'error') portraitError.value = true
  if (status !== 'ready' || portraitError.value || capturing) return
  const currentLook = look.value
  const attempt = renderAttempt.value
  const current = () => look.value === currentLook && renderAttempt.value === attempt
  capturing = true
  try {
    await nextTick()
    const canvas = surface.value?.querySelector('canvas')
    if (!canvas || !current()) return
    const [image] = await capturePetWidgetMotion(canvas, undefined, () => undefined, current, true)
    if (!current()) return
    if (!image) throw new Error('Empty pet portrait')
    portraits.value.push(`data:image/png;base64,${image}`)
  } catch {
    if (current()) portraitError.value = true
  } finally {
    capturing = false
  }
}

watch([portraitsReady, self, reconnecting], ([ready, player, reconnect]) => {
  if (ready && player && !player.ready && !reconnect && state.value?.phase === 'waiting') send('ready')
})

function retry() {
  if (localClothesError.value) clothesAttempt.value++
  if (wardrobeMissing.value) emit('refreshWardrobe')
  if (portraitError.value) {
    portraitError.value = false
    renderAttempt.value++
  }
}

const isMyTurn = computed(() => Boolean(room.value && state.value?.activeSession === room.value.sessionId))
const status = computed(() => isMyTurn.value ? 'Twój ruch' : 'Kolej drugiej osoby')
const outcome = shallowRef<{ won: boolean; detail: string; ownPairs: number; partnerPairs: number }>()
const closeResult = ref<HTMLButtonElement>()

watch([state, reconnecting], ([game, disconnected]) => {
  const sessionId = room.value?.sessionId
  if (!game || !sessionId || outcome.value) return
  if (game.phase !== 'finished' && game.phase !== 'abandoned' && !(game.phase === 'playing' && disconnected)) return

  const won = game.result === 'solved'
  outcome.value = {
    won,
    detail: won ? 'Wszystkie pary dobrane!' : game.result === 'timeout' ? 'Czas minął.' :
      disconnected ? 'Połączenie z grą zostało przerwane.' : 'Druga osoba opuściła pokój.',
    ownPairs: game.scores?.[sessionId] ?? 0,
    partnerPairs: Object.entries(game.scores ?? {}).find(([id]) => id !== sessionId)?.[1] ?? 0
  }
  emit('finished')
  void nextTick(() => closeResult.value?.focus())
})

function pairCount(count: number) {
  if (count === 1) return '1 para'
  return `${count} ${count >= 2 && count <= 4 ? 'pary' : 'par'}`
}

const partner = computed(() => Object.entries(state.value?.players ?? {})
  .find(([sessionId]) => sessionId !== room.value?.sessionId)?.[1])
const players = computed(() => [
  { label: 'Ty', player: self.value, remote: false },
  { label: 'Druga osoba', player: partner.value, remote: true }
])
const lobbyTitle = computed(() => {
  if (error.value) return 'Nie udało się połączyć'
  if (reconnecting.value) return 'Przywracamy połączenie'
  if (!state.value) return 'Łączymy z pokojem'
  return partner.value?.connected ? 'Przygotowujemy planszę' : 'Czekamy na drugą osobę'
})
const lobbyDetail = computed(() => {
  if (error.value) return error.value
  if (localClothesError.value) return 'Nie udało się wczytać ubranek.'
  if (wardrobeMissing.value) return 'Nie udało się wczytać akcesoriów.'
  if (portraitError.value) return 'Nie udało się przygotować kart.'
  if (state.value && !partner.value?.connected) return 'Druga osoba może dołączyć z Salonu gier na swoim urządzeniu.'
  return 'Runda zacznie się, gdy oba urządzenia przygotują karty.'
})

const time = computed(() => {
  const seconds = state.value?.secondsLeft ?? 0
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

function canFlip(card: Card) {
  return state.value?.phase === 'playing' && connectedPlayers.value === state.value.seats &&
    isMyTurn.value && !reconnecting.value && !state.value.revealing && card.portrait < 0
}

function flip(index: number, card: Card) {
  if (state.value && canFlip(card)) send('flip', { index, turn: state.value.turn })
}

function cardLabel(card: Card, index: number) {
  if (card.portrait < 0) return `Karta ${index + 1}, zakryta`
  const label = plan.value?.looks[card.portrait]?.label ?? `Karta ${index + 1}`
  return card.matched ? `${label}, dobrana para` : label
}

</script>

<style scoped>
.pet-memory {
  display: grid;
  gap: 12px;
  max-width: 470px;
  margin-inline: auto;
  padding: 14px 16px max(16px, env(safe-area-inset-bottom));
}
.pet-memory-lobby { display: grid; gap: 18px; margin-block-start: clamp(14px, 5vh, 36px); }
.pet-memory-lobby-art {
  aspect-ratio: 2.45;
  border: 1px solid var(--dn-line);
  border-radius: 26px;
  background: #fdedf4 url('~/assets/pet-memory-cover.webp') 90% center / cover no-repeat;
}
.pet-memory-lobby-heading { display: grid; gap: 6px; padding-inline: 8px; text-align: center; }
.pet-memory-lobby-heading h2 { margin: 0; font-size: clamp(1.35rem, 5.2vw, 1.65rem); font-weight: 850; }
.pet-memory-lobby-heading p { margin: 0; color: var(--dn-ink-soft); }
.pet-memory-result {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 4px 2px 0;
  text-align: center;
}
.pet-memory-result h2 { margin: 0; font-size: 1.4rem; font-weight: 850; }
.pet-memory-result p { margin: 0; color: var(--dn-ink-soft); }
.pet-memory-result-icon {
  display: grid; place-items: center; width: 48px; height: 48px;
  border-radius: 16px; background: var(--dn-soft); color: var(--dn-ink); font-size: 25px;
}
.pet-memory-result-icon.is-win { background: color-mix(in srgb, var(--dn-icon-mint) 25%, var(--dn-bg)); }
.pet-memory-scores {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;
  width: 100%; margin: 6px 0;
}
.pet-memory-scores > div {
  display: grid; gap: 3px; padding: 9px 5px;
  border: 1px solid var(--dn-line); border-radius: 14px; background: var(--dn-bg);
}
.pet-memory-scores dt { overflow-wrap: anywhere; color: var(--dn-ink-soft); font-size: .82rem; }
.pet-memory-scores dd { margin: 0; font-weight: 800; }
.pet-memory-result .dn-button-primary { width: 100%; }
.pet-memory-players {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
  margin: 0; padding: 0; list-style: none;
}
.pet-memory-players li {
  display: grid; align-content: start; justify-items: center; gap: 4px; padding: 13px 8px;
  border: 1px solid var(--dn-line); border-radius: 18px; background: var(--dn-bg); text-align: center;
}
.pet-memory-players li > span { color: var(--dn-ink-soft); font-size: .79rem; }
.pet-memory-player-icon {
  display: grid; place-items: center; width: 36px; height: 36px; margin-bottom: 3px;
  border-radius: 100%; background: var(--dn-soft); color: var(--dn-ink-soft); font-size: 18px;
}
.pet-memory-players .is-ready .pet-memory-player-icon {
  background: color-mix(in srgb, var(--dn-icon-mint) 26%, var(--dn-bg));
}
.pet-memory-status { margin: 0; }
.pet-memory-status { text-align: center; color: var(--dn-ink-soft); }
.pet-memory-stats { display: flex; justify-content: space-between; gap: 8px; font-variant-numeric: tabular-nums; }
.pet-memory-stats > div {
  display: flex; align-items: center; gap: 7px; padding: 7px 12px;
  border: 1px solid var(--dn-line); border-radius: 999px; background: var(--dn-bg); font-weight: 800;
}
.pet-memory-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: clamp(5px, 1.8vw, 9px); }
.pet-memory-card {
  position: relative; aspect-ratio: 1; padding: 0;
  border: 0; border-radius: clamp(8px, 3.2vw, 15px);
  background: transparent; color: var(--dn-ink-soft);
  font-size: clamp(18px, 5vw, 26px); perspective: 420px;
}
.pet-memory-card:not([aria-disabled="true"]) { cursor: pointer; }
.pet-memory-card:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.pet-memory-card-flip, .pet-memory-card-back, .pet-memory-card-front {
  position: absolute; inset: 0; border-radius: inherit;
}
.pet-memory-card-flip { transform-style: preserve-3d; transition: transform 340ms cubic-bezier(.27, .67, .33, 1); }
.pet-memory-card.is-face-up .pet-memory-card-flip { transform: rotateY(180deg); }
.pet-memory-card-back, .pet-memory-card-front {
  display: grid; place-items: center; overflow: hidden;
  -webkit-backface-visibility: hidden;
  backface-visibility: hidden;
}
.pet-memory-card-back {
  border: 1px solid var(--dn-soft-press);
  background: linear-gradient(145deg, var(--dn-soft), var(--dn-accent));
}
.pet-memory-card-front { transform: rotateY(180deg); border: 1px solid var(--dn-line); background: var(--dn-bg); }
.pet-memory-card.is-matched .pet-memory-card-front { background: color-mix(in srgb, var(--dn-icon-mint) 19%, var(--dn-bg)); }
.pet-memory-card img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.pet-memory-portrait-leave-active { transition: opacity 10ms linear 185ms; }
.pet-memory-portrait-leave-to { opacity: 0; }
.pet-memory-match {
  position: absolute; inset: 3px 3px auto auto; padding: 2px;
  border-radius: 999px; background: var(--dn-bg); color: var(--dn-ink); font-size: 13px;
  animation: pet-memory-match-in 240ms 160ms both;
}
@keyframes pet-memory-match-in {
  from { transform: scale(.65); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .pet-memory-card-flip, .pet-memory-portrait-leave-active { transition: none; }
  .pet-memory-match { animation: none; }
}
.pet-memory-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.pet-memory-capture { position: fixed; inset: 0 auto auto -1000px; width: 208px; visibility: hidden; pointer-events: none; }
</style>
