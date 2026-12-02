<template>
  <div class="pet-memory" :style="{ '--memory-coin-duration': `${coinAnimationMs}ms` }">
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
      <dl class="pet-memory-rewards" aria-label="Nagrody Gniazdka">
        <div>
          <dt><img src="/pet-currencies/coin.webp" alt="" width="24" height="24">Monety</dt>
          <dd>{{ rewardCount(outcome.coins) }}</dd>
        </div>
        <div>
          <dt><img src="/pet-currencies/diamond.webp" alt="" width="24" height="24">Diamenty</dt>
          <dd>{{ rewardCount(outcome.diamonds) }}</dd>
        </div>
      </dl>
      <button ref="closeResult" type="button" class="dn-button-primary" @click="emit('exit')">Zamknij</button>
    </section>
    <template v-else-if="portraitsReady && (state?.phase === 'playing' || state?.phase === 'finishing' || state?.phase === 'finished')">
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
          <span v-if="card.matchNumber > 0 && card.matchNumber <= paidPairs" class="pet-memory-coin-gain" aria-hidden="true">
            <img src="/pet-currencies/coin.webp" alt="" width="24" height="24">
            +1
          </span>
        </button>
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
        <button v-if="error" type="button" class="dn-button-primary" :disabled="joining" @click="joinMemory">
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
import { formatPetCurrency } from '~/utils/petCurrencyFormat'
import { MEMORY_FALLBACK_CLOTHES } from '~/minigames/memoryWardrobe'
import { MEMORY_COINS_PER_PAIR, MEMORY_INSUFFICIENT_ENERGY } from '~/minigames/memoryRules'

type Card = { portrait: number; matched: boolean; matchNumber: number }
type MemoryState = MinigameState & {
  species: PetSpecies
  furId: string
  outfits: { accessoryIds: string[]; furId?: string }[]
  cards: Card[]
  matchedPairs: number
  coinsEarned: number
  diamondsEarned: number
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
const emit = defineEmits<{ refreshWardrobe: []; exit: []; finished: []; insufficientEnergy: [] }>()
const { room, state, joining, reconnecting, error, self, connectedPlayers, join, send } =
  useMinigame<MemoryState>('memory', (code, consented) => {
    if (code === MEMORY_INSUFFICIENT_ENERGY) emit('insufficientEnergy')
    else if (consented) emit('exit')
    else return false
    return true
  })
const { partnerDisplayName } = useDuoGrammar()
async function joinMemory() {
  if (await join('duo', props.inviteRoomId) === MEMORY_INSUFFICIENT_ENERGY) emit('insufficientEnergy')
}
onMounted(joinMemory)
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
  const lookIds = game.outfits.map(({ accessoryIds, furId }) => {
    const coat = furId ?? game.furId
    return coat ? [coat, ...accessoryIds] : accessoryIds
  })
  const itemIds = new Set(lookIds.flat())
  const items = [...itemIds].flatMap(id => {
    const item = byId.get(id)
    return item && (item.art || item.slot === 'pet_fur') ? [item] : []
  })
  if (items.length !== itemIds.size) return

  plan.value = {
    species: game.species,
    items,
    looks: lookIds.map((ids, index) => {
      const outfit: Partial<PetWardrobeOutfit> = {}
      const labels = []
      for (const id of ids) {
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
const status = computed(() => state.value?.phase !== 'playing'
  ? 'Podsumowanie rundy…' : isMyTurn.value ? 'Twój ruch' : 'Kolej drugiej osoby')
const coinAnimationMs = 1050
const paidPairs = computed(() => Math.floor((state.value?.coinsEarned ?? 0) / MEMORY_COINS_PER_PAIR))
const coinAnimating = ref(false)
watch(paidPairs, (total, previous, onCleanup) => {
  if (total <= previous) return
  coinAnimating.value = true
  const timer = setTimeout(() => { coinAnimating.value = false }, coinAnimationMs)
  onCleanup(() => {
    clearTimeout(timer)
    coinAnimating.value = false
  })
}, { flush: 'sync' })
const outcome = shallowRef<{
  won: boolean; detail: string; ownPairs: number; partnerPairs: number; coins: number; diamonds: number
}>()
const closeResult = ref<HTMLButtonElement>()

watch([state, reconnecting, coinAnimating], ([game, disconnected, animating]) => {
  const sessionId = room.value?.sessionId
  if (!game || !sessionId || outcome.value) return
  if (game.phase !== 'finished' && game.phase !== 'abandoned' && !(game.phase === 'playing' && disconnected)) return
  if (game.phase === 'finished' && animating) return

  const won = game.result === 'solved'
  outcome.value = {
    won,
    detail: won ? 'Wszystkie pary dobrane!' : game.result === 'timeout' ? 'Czas minął.' :
      disconnected ? 'Połączenie z grą zostało przerwane.' : 'Druga osoba opuściła pokój.',
    ownPairs: game.scores?.[sessionId] ?? 0,
    partnerPairs: Object.entries(game.scores ?? {}).find(([id]) => id !== sessionId)?.[1] ?? 0,
    coins: game.coinsEarned ?? 0,
    diamonds: game.diamondsEarned ?? 0
  }
  emit('finished')
  void nextTick(() => closeResult.value?.focus())
})

function pairCount(count: number) {
  if (count === 1) return '1 para'
  return `${count} ${count >= 2 && count <= 4 ? 'pary' : 'par'}`
}

function rewardCount(count: number) {
  return count ? `+${formatPetCurrency(count)}` : '0'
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
.pet-memory-rewards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
  margin: 0 0 6px;
}
.pet-memory-rewards > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 2px 6px;
  padding: 6px 8px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-cream);
  font-size: .82rem;
}
.pet-memory-rewards dt { display: flex; align-items: center; gap: 4px; }
.pet-memory-rewards dd { margin: 0; font-weight: 850; }
.pet-memory-rewards img, .pet-memory-coin-gain img { flex: none; object-fit: contain; }
.pet-memory-coin-gain {
  position: absolute;
  z-index: 3;
  inset: 40% 0 auto;
  width: max-content;
  margin-inline: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px 3px 5px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-ink);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--dn-ink) 18%, transparent);
  font-size: .85rem;
  font-weight: 850;
  pointer-events: none;
  animation: pet-memory-coin-in var(--memory-coin-duration) ease-out both;
}
@keyframes pet-memory-coin-in {
  0% { opacity: 0; transform: translateY(10px) scale(.75); }
  24% { opacity: 1; transform: translateY(-4px) scale(1.08); }
  66% { opacity: 1; transform: translateY(-12px) scale(1); }
  100% { opacity: 0; transform: translateY(-30px) scale(.92); }
}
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
.pet-memory-card-front img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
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
  .pet-memory-coin-gain { animation-name: pet-memory-coin-fade; }
}
@keyframes pet-memory-coin-fade {
  0%, 100% { opacity: 0; }
  22%, 78% { opacity: 1; }
}
.pet-memory-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.pet-memory-capture { position: fixed; inset: 0 auto auto -1000px; width: 208px; visibility: hidden; pointer-events: none; }
</style>
