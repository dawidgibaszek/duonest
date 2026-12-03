<template>
  <div class="pet-game pet-memory-game" :class="{ 'has-portraits': difficulty === 'hard', 'has-board': boardVisible }"
    :style="{ '--reward-gain-duration': `${coinAnimationMs}ms`, '--memory-columns': (state?.cardCount ?? DEFAULT_MEMORY_CARD_COUNT) / 4 }">
    <section v-if="outcome" class="pet-game-result" aria-labelledby="pet-memory-result-title">
      <div class="pet-game-result-icon" :class="{ 'is-win': outcome.won }" aria-hidden="true">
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
      <button ref="closeResult" type="button" class="dn-button-primary" @click="closeGameResult">Zamknij</button>
    </section>
    <DuoMinigameSettlement v-else-if="recoveringResult || (state?.settlement && !boardVisible)" :status="state?.settlement || 'pending'"
      :connected="!!self?.connected && !reconnecting" @retry="send('retry-settlement')" />
    <template v-else-if="boardVisible && state">
      <div class="pet-game-stats">
        <div><ion-icon :icon="timeOutline" aria-hidden="true" /> <span aria-label="Pozostały czas">{{ time }}</span></div>
        <div><ion-icon :icon="copyOutline" aria-hidden="true" /> <span>{{ state.matchedPairs }} z {{ state.outfits.length }} par</span></div>
      </div>
      <DuoMinigameSettlement v-if="state.settlement === 'failed' || state.settlement === 'retrying'"
        class="is-inline" :status="state.settlement" :connected="!!self?.connected && !reconnecting"
        @retry="send('retry-settlement')" />
      <p v-else class="pet-game-status" role="status">{{ difficulty === 'easy' ? 'Łatwy' : 'Trudny' }} · {{ status }}</p>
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
          <DuoMinigameRewardGain v-if="coinAnimation && card.matchNumber >= coinAnimation.first && card.matchNumber <= coinAnimation.last &&
            index === state.cards.findIndex(other => other.matchNumber === card.matchNumber)"
            class="pet-memory-coin-gain" currency="coin" :amount="coinsPerPair" />
        </button>
      </div>
    </template>
    <section v-else class="pet-game-lobby" aria-labelledby="pet-memory-lobby-title">
      <div class="pet-game-lobby-heading" role="status">
        <h2 id="pet-memory-lobby-title">{{ lobbyTitle }}</h2>
        <p v-if="lobbyDetail">{{ lobbyDetail }}</p>
      </div>
      <DuoMinigamePlayers :self="self" :partner="partner" preparing-label="Przygotowanie kart" />
      <DuoMinigameDifficulty v-if="state?.difficulty" :difficulty="difficulty" :editable="canChangeDifficulty && !state.refreshingBoard"
        :diamond-range="diamondRange" reward-unit="za parę" @change="send('difficulty', $event)">
        <fieldset v-if="state.cardCount" class="game-choice">
          <legend>Liczba kart</legend>
          <div>
            <button v-for="count in MEMORY_CARD_COUNTS" :key="count" type="button" class="dn-button-preview"
              :aria-pressed="state.cardCount === count" :disabled="!state.manualStart || !canChangeDifficulty || state.refreshingBoard"
              @click="send('card-count', count)">
              {{ count }}
            </button>
          </div>
        </fieldset>
      </DuoMinigameDifficulty>
      <div v-if="state?.manualStart && isHost" class="pet-game-actions">
        <button type="button" class="dn-button-primary" :disabled="!canStartGame || state.refreshingBoard" @click="startGame">
          {{ state.starting ? 'Rozpoczynamy…' : 'Rozpocznij grę' }}
        </button>
      </div>
      <div v-if="error || wardrobeMissing || localClothesError || portraitError || boardRefreshFailed" class="pet-game-actions">
        <button v-if="error" type="button" class="dn-button-primary" :disabled="joining" @click="joinMemory()">
          Połącz ponownie
        </button>
        <button v-else type="button" class="dn-button-secondary" :disabled="state?.refreshingBoard || reconnecting" @click="retry">
          Przygotuj karty ponownie
        </button>
      </div>
    </section>
  </div>

  <div v-if="!outcome && look && plan" :key="renderAttempt" ref="surface" class="pet-memory-capture" aria-hidden="true">
    <DuoPetCharacter active still :species="plan.species" :outfit="look.outfit" :items="plan.items" @status="capture" />
  </div>
</template>

<script setup lang="ts">
import { checkmarkOutline, copyOutline, pawOutline, timeOutline, trophyOutline } from 'ionicons/icons'
import { useDuoGrammar } from '~/composables/duo/useGrammar'
import { interruptedGameDetail, type MinigameState } from '~/composables/useMinigame'
import type { PetSpecies } from '~/functions/src/petSpecies'
import { hasPetWardrobeArt, PET_WARDROBE_BASE_FUR_ID, type PetWardrobeItem, type PetWardrobeOutfit } from '~/functions/src/petWardrobe'
import { capturePetWidgetMotion } from '~/utils/petWidgetMotion'
import { formatPetCurrency } from '~/utils/petCurrencyFormat'
import { preparePetWardrobeTexture, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'
import { gameDifficultyRewards } from '~/minigames/difficulty'
import { MEMORY_FALLBACK_CLOTHES } from '~/minigames/memoryWardrobe'
import { DEFAULT_MEMORY_CARD_COUNT, MEMORY_CARD_COUNTS, MEMORY_INSUFFICIENT_ENERGY, memoryDiamondRange } from '~/minigames/memoryRules'

type Card = { portrait: number; matched: boolean; matchNumber: number }
type MemoryState = MinigameState & {
  species: PetSpecies
  furId: string
  outfits: { accessoryIds: string[]; furId?: string }[]
  cards: Card[]
  cardCount?: number
  refreshingBoard?: boolean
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
type Look = { outfit: Partial<PetWardrobeOutfit>; label: string; accessory?: PetWardrobeItem }

const props = defineProps<{
  items: readonly PetWardrobeItem[]
  wardrobeReady: boolean
  wardrobeLoadFailed: boolean
  inviteRoomId?: string
  inviteOnly?: boolean
}>()
const emit = defineEmits<{ refreshWardrobe: []; exit: []; finished: []; inGame: [active: boolean]; insufficientEnergy: [] }>()
const { room, state, joining, reconnecting, roundStarted, error, self, connectedPlayers, isHost, lobbyReady,
  canChangeDifficulty, canStartGame, startGame, join, send, recoveringResult, recoveredResult, acknowledgeResult, partnerLeftLobby } =
  useMinigame<MemoryState>('memory', (code, consented) => {
    if (code === MEMORY_INSUFFICIENT_ENERGY) emit('insufficientEnergy')
    else if (consented) emit('exit')
    else return false
    return true
  })
const { partnerDisplayName } = useDuoGrammar()
const assetUrl = usePetWardrobeAssetUrl()
async function joinMemory(roomId?: string) {
  if (await join('duo', props.inviteOnly ? props.inviteRoomId : roomId, props.inviteOnly) === MEMORY_INSUFFICIENT_ENERGY) emit('insufficientEnergy')
}
onMounted(() => joinMemory(props.inviteRoomId))
const plan = shallowRef<{ species: PetSpecies; items: readonly PetWardrobeItem[]; looks: Look[] }>()
const portraits = ref<string[]>([])
const localClothes = shallowRef<PetWardrobeItem[]>([])
const localClothesError = ref(false)
const surface = ref<HTMLElement>()
const portraitError = ref(false)
const boardRefreshFailed = ref(false)
const renderAttempt = ref(0)
const difficulty = computed(() => state.value?.difficulty ?? 'hard')
const diamondRange = computed(() => memoryDiamondRange(difficulty.value, state.value?.cardCount ?? DEFAULT_MEMORY_CARD_COUNT))
const look = computed(() => difficulty.value === 'hard' ? plan.value?.looks[portraits.value.length] : undefined)
const portraitsReady = computed(() => Boolean(plan.value && portraits.value.length === plan.value.looks.length))
const requestedClothes = computed(() => {
  const ids = new Set(state.value?.outfits?.flatMap(outfit => outfit.accessoryIds))
  return MEMORY_FALLBACK_CLOTHES.filter(item => ids.has(item.id) && !localClothes.value.some(local => local.id === item.id))
})
const wardrobeMissing = computed(() => Boolean(state.value?.outfits?.length && !plan.value && !requestedClothes.value.length &&
  (props.wardrobeReady || props.wardrobeLoadFailed)))
const clothesAssets = import.meta.glob<string>('../assets/wardrobe/{yuletide_knit,fern_cardigan,honey_dungarees,picnic_apron,oat_cable,night_pyjamas,sailor_top,berry_pinafore,patchwork_waistcoat,meadow_cape,cocoa_jacket}.png', {
  query: '?inline', import: 'default'
})
const clothesAttempt = ref(0)
let capturingAttempt: number | undefined

// Compare the room and board version, even when a new snapshot has the same version.
watch([() => room.value, () => state.value?.boardVersion], () => {
  plan.value = undefined
  portraits.value = []
  portraitError.value = false
  boardRefreshFailed.value = false
  renderAttempt.value++
}, { flush: 'sync' })

watch(room, (current, _, onCleanup) => {
  if (current) onCleanup(current.onMessage('refresh-board-failed', () => { boardRefreshFailed.value = true }))
})

watch(() => Boolean(state.value?.starting || state.value?.phase === 'playing' || state.value?.phase === 'finishing'),
  active => emit('inGame', active), { immediate: true })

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
    const coat = difficulty.value === 'hard' ? (furId ?? game.furId) : ''
    return coat && coat !== PET_WARDROBE_BASE_FUR_ID ? [coat, ...accessoryIds] : accessoryIds
  })
  const itemIds = new Set(lookIds.flat())
  const items = [...itemIds].flatMap(id => {
    const item = byId.get(id)
    return item && (difficulty.value === 'easy' ? hasPetWardrobeArt(item.art) : item.art || item.slot === 'pet_fur') ? [item] : []
  })
  if (items.length !== itemIds.size) return

  plan.value = {
    species: game.species,
    items,
    looks: lookIds.map((ids, index) => {
      if (difficulty.value === 'easy') {
        const accessory = byId.get(ids[0]!)!
        return { label: accessory.label, outfit: {}, accessory }
      }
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

watch([plan, renderAttempt], async ([current], _, onCleanup) => {
  if (!current || difficulty.value !== 'easy') return
  let active = true
  const urls: string[] = []
  onCleanup(() => {
    active = false
    urls.forEach(url => URL.revokeObjectURL(url))
  })
  try {
    const textures = await Promise.all(current.looks.map(({ accessory }) => {
      const art = accessory?.art
      if (!art) throw new Error('Missing accessory art')
      return preparePetWardrobeTexture(`memory-accessory:${JSON.stringify(art)}`,
        { ...art, x: 0, y: 0, width: 1, torsoPlacement: undefined }, assetUrl)
    }))
    if (!active) return
    for (const texture of textures) urls.push(URL.createObjectURL(new Blob([new Uint8Array(texture)], { type: 'image/png' })))
    await Promise.all(urls.map(url => {
      const image = new Image()
      image.src = url
      return image.decode()
    }))
    if (active) portraits.value = [...urls]
  } catch {
    if (active) portraitError.value = true
  }
})

watch([look, renderAttempt], ([current], _, onCleanup) => {
  if (!current) return
  const deadline = setTimeout(() => { portraitError.value = true }, 22_000)
  onCleanup(() => clearTimeout(deadline))
})

async function capture(status: 'loading' | 'ready' | 'error') {
  if (status === 'error') portraitError.value = true
  if (status !== 'ready' || portraitError.value || capturingAttempt === renderAttempt.value) return
  const currentLook = look.value
  const attempt = renderAttempt.value
  const current = () => look.value === currentLook && renderAttempt.value === attempt
  capturingAttempt = attempt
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
    if (capturingAttempt === attempt) capturingAttempt = undefined
  }
}

watch([portraitsReady, self, reconnecting, () => state.value?.boardVersion], ([ready, player, reconnect, version]) => {
  if (ready && player?.connected && !player.ready && !reconnect && state.value?.phase === 'waiting') send('ready', version)
})

function retry() {
  const refreshBoard = wardrobeMissing.value || portraitError.value || boardRefreshFailed.value
  boardRefreshFailed.value = false
  if (localClothesError.value) clothesAttempt.value++
  if (refreshBoard) {
    emit('refreshWardrobe')
    if (state.value?.refreshingBoard !== undefined) send('refresh-board', state.value.boardVersion)
  }
  if (portraitError.value) {
    portraitError.value = false
    renderAttempt.value++
  }
}

const isMyTurn = computed(() => Boolean(room.value && state.value?.activeSession === room.value.sessionId))
const status = computed(() => {
  const game = state.value
  if (!game) return ''
  if (game.phase !== 'playing') {
    if (game.result === 'solved') return 'Wszystkie pary dobrane!'
    return game.result === 'timeout' ? 'Czas minął.' : 'Runda zakończona'
  }
  if (reconnecting.value) return 'Przywracamy połączenie…'
  if (connectedPlayers.value !== game.seats) return 'Czekamy na powrót drugiej osoby'
  return isMyTurn.value ? 'Twój ruch' : 'Kolej drugiej osoby'
})
const coinAnimationMs = 1050
const coinsPerPair = computed(() => gameDifficultyRewards[difficulty.value].coins)
const paidPairs = computed(() => Math.floor((state.value?.coinsEarned ?? 0) / coinsPerPair.value))
const outcome = shallowRef<{
  won: boolean; detail: string; ownPairs: number; partnerPairs: number; coins: number; diamonds: number
}>()
const boardVisible = computed(() => !outcome.value && !recoveringResult.value && roundStarted.value &&
  portraitsReady.value && ['playing', 'finishing', 'finished'].includes(state.value?.phase ?? ''))
const coinAnimation = shallowRef<{ first: number; last: number }>()
watch(paidPairs, (total, previous, onCleanup) => {
  if (total <= previous || !boardVisible.value) return
  coinAnimation.value = { first: previous + 1, last: total }
  const timer = setTimeout(() => { coinAnimation.value = undefined }, coinAnimationMs)
  onCleanup(() => {
    clearTimeout(timer)
    coinAnimation.value = undefined
  })
}, { flush: 'sync' })
const closeResult = ref<HTMLButtonElement>()

function presentOutcome(result: NonNullable<typeof outcome.value>) {
  if (outcome.value) return
  outcome.value = result
  emit('finished')
  void nextTick(() => closeResult.value?.focus())
}

function closeGameResult() {
  acknowledgeResult()
  emit('exit')
}

defineExpose({ acknowledgeResult })

watch(recoveredResult, result => {
  if (!result) return
  presentOutcome({
    won: result.gameResult === 'solved',
    detail: result.gameResult === 'solved' ? 'Wszystkie pary dobrane!' : result.gameResult === 'timeout' ? 'Czas minął.' :
      interruptedGameDetail(result.reason, result.energyRefunded),
    ownPairs: result.ownPairs, partnerPairs: result.partnerPairs, coins: result.coins, diamonds: result.diamonds
  })
})

watch([state, coinAnimation], ([game, animation]) => {
  const sessionId = room.value?.sessionId
  if (!game || !sessionId || outcome.value) return
  if (game.phase !== 'finished' && !(game.phase === 'abandoned' && game.endedReason !== '')) return
  if (game.phase === 'finished' && animation) return

  const won = game.result === 'solved'
  presentOutcome({
    won,
    detail: won ? 'Wszystkie pary dobrane!' : game.result === 'timeout' ? 'Czas minął.' :
      interruptedGameDetail(game.endedReason),
    ownPairs: game.scores?.[sessionId] ?? 0,
    partnerPairs: Object.entries(game.scores ?? {}).find(([id]) => id !== sessionId)?.[1] ?? 0,
    coins: game.coinsEarned ?? 0,
    diamonds: game.diamondsEarned ?? 0
  })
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
const lobbyTitle = computed(() => {
  if (partnerLeftLobby.value) return 'Poczekalnia została zamknięta'
  if (error.value) return 'Nie udało się połączyć'
  if (reconnecting.value) return 'Przywracamy połączenie'
  if (!state.value) return 'Łączymy z pokojem'
  if (state.value.starting) return 'Rozpoczynamy grę…'
  if (state.value.refreshingBoard) return 'Odświeżamy planszę…'
  if (state.value.manualStart && lobbyReady.value) return isHost.value ? 'Wszystko gotowe' : 'Czekamy na rozpoczęcie gry'
  if (partner.value && !partner.value.connected) return 'Czekamy na powrót drugiej osoby'
  return partner.value?.connected ? 'Przygotowujemy planszę' : 'Czekamy na drugą osobę'
})
const lobbyDetail = computed(() => {
  if (error.value) return error.value
  if (boardRefreshFailed.value) return 'Nie udało się odświeżyć planszy.'
  if (localClothesError.value) return 'Nie udało się wczytać ubranek.'
  if (wardrobeMissing.value) return 'Nie udało się wczytać akcesoriów.'
  if (portraitError.value) return 'Nie udało się przygotować kart.'
  if (state.value && !partner.value) return 'Druga osoba może dołączyć z Salonu gier na swoim urządzeniu.'
  if (state.value && !state.value.manualStart) return 'Runda zacznie się, gdy oba urządzenia przygotują karty.'
  return ''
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

<style scoped src="~/assets/css/pet-minigame.css"></style>

<style scoped>
.pet-game-lobby-heading { --pet-game-cover: url('~/assets/pet-memory-cover.webp'); }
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
.pet-memory-rewards img { flex: none; object-fit: contain; }
.pet-memory-game { max-width: 580px; }
.pet-memory-game.has-board {
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto auto minmax(0, 1fr);
  gap: 8px;
  padding-block: 10px max(8px, env(safe-area-inset-bottom));
  padding-inline: max(7px, env(safe-area-inset-left)) max(7px, env(safe-area-inset-right));
}
.pet-memory-grid {
  display: grid;
  grid-template-columns: repeat(var(--memory-columns), minmax(0, 1fr));
  grid-auto-rows: minmax(44px, 1fr);
  gap: clamp(6px, 1.6vw, 10px);
  min-height: 0;
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  background: color-mix(in srgb, var(--dn-soft) 40%, var(--dn-bg));
}
.pet-memory-card {
  position: relative; min-width: 0; min-height: 0; padding: 0;
  border: 0; border-radius: clamp(10px, 3.2vw, 16px);
  background: transparent; color: var(--dn-ink-soft);
  font-size: clamp(18px, 5vw, 26px); perspective: 420px;
}
.pet-memory-card:not([aria-disabled="true"]) { cursor: pointer; }
.pet-memory-card:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.pet-memory-card-flip, .pet-memory-card-back, .pet-memory-card-front {
  position: absolute; inset: 0; border-radius: inherit;
}
.pet-memory-card-back, .pet-memory-card-front {
  display: grid; place-items: center; overflow: hidden;
  box-shadow: 0 2px 3px color-mix(in srgb, var(--dn-ink) 18%, transparent);
  transition: transform 340ms cubic-bezier(.27, .67, .33, 1);
  -webkit-backface-visibility: hidden;
  backface-visibility: hidden;
}
.pet-memory-card-back {
  border: 1px solid color-mix(in srgb, var(--dn-glyph-lilac) 26%, var(--dn-line));
  background: linear-gradient(145deg, var(--dn-soft), var(--dn-cream));
  color: var(--dn-glyph-lilac);
}
.pet-memory-card-back::before {
  content: '';
  position: absolute;
  inset: 5px;
  border: 1px solid color-mix(in srgb, var(--dn-glyph-lilac) 20%, var(--dn-bg));
  border-radius: calc(clamp(10px, 3.2vw, 16px) - 5px);
}
.pet-memory-card-back ion-icon {
  padding: .38em;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  background: color-mix(in srgb, var(--dn-bg) 70%, transparent);
}
.pet-memory-card:not([aria-disabled="true"]):active .pet-memory-card-back {
  background: color-mix(in srgb, var(--dn-icon-lilac) 36%, var(--dn-soft));
}
.pet-memory-card-front {
  transform: rotateY(-180deg);
  border: 1px solid var(--dn-line);
  background: radial-gradient(circle at 50% 45%, var(--dn-bg), color-mix(in srgb, var(--dn-cream) 45%, var(--dn-bg)));
}
.pet-memory-card.is-face-up .pet-memory-card-back { transform: rotateY(180deg); }
.pet-memory-card.is-face-up .pet-memory-card-front { transform: rotateY(0deg); }
.pet-memory-card.is-matched .pet-memory-card-front {
  border-color: var(--dn-icon-mint);
  background: color-mix(in srgb, var(--dn-icon-mint) 24%, var(--dn-bg));
}
.pet-memory-card-front img {
  display: block;
  width: min(72%, 88px);
  height: auto;
  max-height: 72%;
  aspect-ratio: 1;
  object-fit: contain;
  pointer-events: none;
}
.has-portraits .pet-memory-card-front img { width: 100%; height: 100%; max-height: none; scale: 1.1; }
.pet-memory-portrait-leave-active { transition: opacity 10ms linear 185ms; }
.pet-memory-portrait-leave-to { opacity: 0; }
.pet-memory-match {
  position: absolute; inset: 3px 3px auto auto; padding: 3px;
  border-radius: 999px; background: var(--dn-icon-mint); color: var(--dn-ink); font-size: 13px;
  animation: pet-memory-match-in 240ms 160ms both;
}
@keyframes pet-memory-match-in {
  from { transform: scale(.65); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
@media (orientation: landscape) and (max-height: 540px) {
  .pet-memory-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) {
  .pet-memory-card-back, .pet-memory-card-front, .pet-memory-portrait-leave-active { transition: none; }
  .pet-memory-match { animation: none; }
}
.pet-memory-capture { position: fixed; inset: 0 auto auto -1000px; width: 208px; visibility: hidden; pointer-events: none; }
</style>
