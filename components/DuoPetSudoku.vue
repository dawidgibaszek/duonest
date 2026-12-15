<template>
  <div class="pet-game pet-sudoku" :style="colorStyles">
    <section v-if="outcome" class="pet-game-result" aria-labelledby="pet-sudoku-result-title">
      <header class="pet-game-result-heading">
        <div class="pet-game-result-icon" :class="{ 'is-win': outcome.kind === 'finished' }" aria-hidden="true">
          <ion-icon :icon="resultCopy[outcome.kind].icon" />
        </div>
        <div>
          <h2 id="pet-sudoku-result-title">{{ resultCopy[outcome.kind].title }}</h2>
          <p>{{ outcome.detail || resultCopy[outcome.kind].detail }}</p>
        </div>
      </header>
      <dl v-if="outcome.kind === 'finished'" class="pet-game-result-stats">
        <div><dt>Czas rozwiązania</dt><dd>{{ formatTime(outcome.seconds) }}</dd></div>
        <div v-if="outcome.penalty"><dt>Kara za pomyłki</dt><dd>+{{ outcome.penalty }} s</dd></div>
      </dl>
      <dl class="pet-game-result-rewards" aria-label="Nagrody">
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

    <DuoMinigameSettlement v-else-if="recoveringResult || (state?.settlement && !boardVisible)" :status="state?.settlement || 'pending'"
      :connected="!!self?.connected && !reconnecting" @retry="send('retry-settlement')" />
    <template v-else-if="boardVisible && state">
      <div class="pet-game-stats pet-sudoku-stats">
        <div role="timer" :aria-label="`Czas rozwiązania: ${formatTime(state.elapsedSeconds)}. Doliczone sekundy: ${state.penaltySeconds}.`">
          <ion-icon :icon="timeOutline" aria-hidden="true" /> {{ formatTime(state.elapsedSeconds) }}
          <span v-if="state.penaltySeconds" class="pet-sudoku-penalty" aria-hidden="true">+{{ state.penaltySeconds }} s</span>
        </div>
        <div :aria-label="`Wolne pola: ${state.remaining}`">
          <ion-icon :icon="gridOutline" aria-hidden="true" /> {{ state.remaining }}
        </div>
        <div :aria-label="`Zdobyte monety: ${state.coinsEarned}`">
          <img src="/pet-currencies/coin.webp" alt="" width="20" height="20"> {{ rewardCount(state.coinsEarned) }}
        </div>
      </div>
      <DuoMinigameSettlement v-if="state.settlement === 'failed' || state.settlement === 'retrying'"
        class="is-inline" :status="state.settlement" :connected="!!self?.connected && !reconnecting"
        @retry="send('retry-settlement')" />
      <p v-else class="pet-game-status pet-sudoku-status" role="status">{{ difficulty === 'easy' ? 'Łatwy' : 'Trudny' }} · {{ status }}</p>
      <div ref="board" class="pet-sudoku-board dn-local-button-colors"
        role="grid" aria-label="Plansza sudoku" @keydown="handleBoardKey">
        <div v-for="row in 9" :key="row" class="pet-sudoku-row" role="row">
          <div
            v-for="index in rows[row - 1]" :key="index" class="pet-sudoku-square" role="gridcell"
            :aria-selected="selected === index"
          >
            <button
              type="button" class="pet-sudoku-cell" :data-index="index"
              :class="{
                'is-given': state.givens[index] !== '0',
                'is-last': state.lastIndex === index,
                'is-match': digits.isMatch(index),
                'is-shaded': digits.isShaded(index),
                'is-selected': selected === index,
                'is-partner-selected': partnerSelection === index,
                'is-invalid': invalidIndex === index
              }"
              :data-bonus="bonusOwner(index)"
              :tabindex="(selected ?? 0) === index ? 0 : -1"
              :aria-label="cellLabel(index, state)"
              @focus="selectCell(index)"
              @click="selectCell(index)"
            >
              {{ state.cells[index] || '' }}
              <span v-if="bonusOwner(index)" class="pet-sudoku-mark" aria-hidden="true"></span>
            </button>
          </div>
        </div>
      </div>
      <div class="pet-sudoku-keypad dn-local-button-colors" role="group" aria-label="Cyfry">
        <button
          v-for="digit in 9" :key="digit" type="button" class="pet-sudoku-digit"
          :disabled="digits.counts[digit] === 9"
          :aria-disabled="!canPlace || digits.counts[digit] === 9" @click="place(digit)"
        >{{ digit }}</button>
      </div>
    </template>

    <section v-else class="pet-game-lobby" aria-labelledby="pet-sudoku-lobby-title">
      <DuoMinigameLobbyClosed v-if="partnerLeftLobby" heading-id="pet-sudoku-lobby-title" />
      <div v-else class="pet-game-lobby-heading" role="status">
        <h2 id="pet-sudoku-lobby-title">{{ lobbyTitle }}</h2>
        <p v-if="error || !endpoint">{{ error || 'Spróbuj później.' }}</p>
        <p v-else-if="hasBonuses">Masz {{ sudokuBonusCellsPerPlayer }} pola w swoim kolorze. Za każde, które wypełnisz, dostaniecie dodatkową monetę.</p>
        <p v-else-if="state && mode === 'duo'">Oboje możecie wpisywać cyfry na wspólnej planszy.</p>
        <p v-else-if="!state && !joining && !inviteActive">Uzupełnij planszę cyframi od 1 do 9.</p>
      </div>
      <DuoMinigameMode v-if="!state && !inviteActive" :disabled="joining || !endpoint" @select="join" />
      <DuoMinigamePlayers v-if="state" :self="self" :partner="partner" :solo="mode === 'solo'" preparing-label="Przygotowanie planszy"
        :class="{ 'has-colors': hasBonuses }" />
      <DuoSudokuColorPicker v-if="hasBonuses && selfColor" :color="selfColor" :partner-color="partnerColor"
        :disabled="!self?.connected || reconnecting || state?.starting || state?.phase !== 'waiting'" @change="send('color', $event)" />
      <DuoMinigameDifficulty v-if="state?.difficulty" :difficulty="difficulty" :editable="canChangeDifficulty"
        :mode="mode" reward-unit="za kwadrat" every-second-unit="za 2 kwadraty" @change="send('difficulty', $event)" />
      <div v-if="state?.manualStart && isHost" class="pet-game-actions">
        <button type="button" class="dn-button-primary" :disabled="!canStartGame" @click="startGame">
          {{ state.starting ? 'Rozpoczynamy…' : 'Rozpocznij grę' }}
        </button>
      </div>
      <div v-if="error && (inviteActive || state)" class="pet-game-actions">
        <button type="button" class="dn-button-primary" :disabled="joining" @click="join()">Spróbuj ponownie</button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { closeCircleOutline, gridOutline, timeOutline, trophyOutline } from 'ionicons/icons'
import { interruptedGameDetail, type MinigameState } from '~/composables/useMinigame'
import { sudokuBonusCellsPerPlayer, sudokuBonusCoins, sudokuDigitHints, type SudokuColor } from '~/minigames/sudokuRules'
import DuoSudokuColorPicker from '~/components/DuoSudokuColorPicker.vue'

type SudokuState = MinigameState & {
  cells: number[]
  selections?: Record<string, number>
  playerColors?: Record<string, SudokuColor>
  bonusCells?: Record<string, SudokuColor>
  givens: string
  remaining: number
  activeSession: string
  turn: number
  lastIndex: number
  elapsedSeconds: number
  penaltySeconds: number
  coinsEarned: number
  diamondsReward: number
}

type Move = { index: number; turn: number; requestId: number }
type MoveReply = Pick<Move, 'index' | 'turn'> & { requestId?: number }
const resultCopy = {
  finished: { icon: trophyOutline, title: 'Sudoku rozwiązane!', detail: 'Cała plansza jest uzupełniona.' },
  abandoned: { icon: closeCircleOutline, title: 'Gra przerwana', detail: 'Druga osoba opuściła pokój.' }
}

const props = defineProps<{ inviteRoomId?: string; inviteOnly?: boolean }>()
const emit = defineEmits<{ finished: []; exit: []; inGame: [active: boolean]; insufficientEnergy: [] }>()
const { endpoint, room, state, mode, joining, reconnecting, roundStarted, error, self, partner, partnerId, connectedPlayers, isHost, lobbyReady,
  canChangeDifficulty, canStartGame, startGame, join, send, recoveringResult, recoveredResult, recoverPreviousResult, acknowledgeResult,
  partnerLeftLobby, inviteActive } =
  useMinigame<SudokuState>('sudoku', props, {
    onInsufficientEnergy: () => emit('insufficientEnergy'),
    onRoomClosed: consented => {
      if (!consented || outcome.value) return false
      emit('exit')
      return true
    }
  })

const rows = Array.from({ length: 9 }, (_, row) => Array.from({ length: 9 }, (_, column) => row * 9 + column))
const board = ref<HTMLElement>()
const selected = ref<number>()
const pending = ref<Move[]>([])
const pendingTimers = new Map<number, ReturnType<typeof setTimeout>>()
const moveFeedback = ref('')
let nextRequestId = 0
const invalidIndex = ref(-1)
const closeResult = ref<HTMLButtonElement>()
const outcome = shallowRef<{ kind: keyof typeof resultCopy; coins: number; diamonds: number; seconds: number; penalty: number; detail?: string }>()
const difficulty = computed(() => state.value?.difficulty ?? 'hard')
const boardReady = computed(() => state.value?.cells?.length === 81 && state.value.givens?.length === 81)
const boardVisible = computed(() => roundStarted.value && boardReady.value &&
  (state.value?.phase === 'playing' || state.value?.phase === 'finishing'))
const partnerSelection = computed(() => {
  const id = partnerId.value
  return id && partner.value?.connected ? state.value?.selections?.[id] : undefined
})
const pendingCells = computed(() => new Set(pending.value.map(move => move.index)))

const selfColor = computed(() => room.value && state.value?.playerColors?.[room.value.sessionId])
const partnerColor = computed(() => partnerId.value ? state.value?.playerColors?.[partnerId.value] : undefined)
const hasBonuses = computed(() => mode.value === 'duo' && !!selfColor.value && (!partner.value || !!partnerColor.value))
const colorStyles = computed(() => {
  if (!hasBonuses.value) return
  return {
    '--sudoku-self-tone': `var(--dn-icon-${selfColor.value})`,
    '--sudoku-peer-tone': partnerColor.value ? `var(--dn-icon-${partnerColor.value})` : undefined
  }
})

function bonusOwner(index: number) {
  const game = state.value
  if (!game || game.cells[index]) return
  const color = game.bonusCells?.[index]
  if (!color) return
  return color === selfColor.value ? 'self' : 'partner'
}

const digits = computed(() => sudokuDigitHints(state.value?.cells ?? [], selected.value))

function removePending(requestId: number) {
  clearTimeout(pendingTimers.get(requestId))
  pendingTimers.delete(requestId)
  pending.value = pending.value.filter(move => move.requestId !== requestId)
}

function clearPending() {
  for (const timer of pendingTimers.values()) clearTimeout(timer)
  pendingTimers.clear()
  pending.value = []
}

onMounted(() => inviteActive.value ? join('duo') : recoverPreviousResult())
watch(() => Boolean(state.value?.starting || state.value?.phase === 'playing' || state.value?.phase === 'finishing'),
  active => emit('inGame', active), { immediate: true })

const readyToSend = computed(() => boardReady.value && state.value?.phase === 'waiting' &&
  self.value?.connected && !self.value.ready && !reconnecting.value)
watch([room, readyToSend, () => state.value?.boardVersion], ([current, ready, version]) => {
  if (current && ready) send('ready', version)
}, { immediate: true })

watch(room, (current, _, onCleanup) => {
  clearPending()
  moveFeedback.value = ''
  invalidIndex.value = -1
  selected.value = undefined
  if (!current) return

  function matchesPending(reply: MoveReply) {
    return pending.value.find(move => reply.requestId !== undefined
      ? move.requestId === reply.requestId
      : move.index === reply.index && move.turn === reply.turn)
  }
  const stopInvalid = current.onMessage<MoveReply>('invalid-move', reply => {
    const move = matchesPending(reply)
    if (!move) return
    removePending(move.requestId)
    invalidIndex.value = reply.index
  })
  const stopRejected = current.onMessage<MoveReply>('place-rejected', reply => {
    const move = matchesPending(reply)
    if (!move) return
    removePending(move.requestId)
    moveFeedback.value = 'Ruch nie został zapisany. Spróbuj ponownie.'
  })
  onCleanup(() => {
    stopInvalid()
    stopRejected()
  })
}, { flush: 'sync' })

watch([selected, () => state.value?.phase, reconnecting], ([index, phase, offline]) => {
  if (index !== undefined && phase === 'playing' && !offline && state.value?.selections) send('select', index)
})

const paused = computed(() => reconnecting.value || connectedPlayers.value !== state.value?.seats)
const selectedCellOpen = computed(() => {
  const index = selected.value
  return index !== undefined && state.value?.cells[index] === 0 && state.value.givens[index] === '0'
})
const canPlace = computed(() => state.value?.phase === 'playing' && !paused.value && selectedCellOpen.value &&
  !pendingCells.value.has(selected.value ?? -1))

watch(paused, isPaused => {
  if (isPaused) clearPending()
  invalidIndex.value = -1
  moveFeedback.value = ''
})

watch(() => state.value?.cells, (cells, previous) => {
  if (!cells) return
  for (const move of [...pending.value]) {
    if (cells[move.index] !== 0) removePending(move.requestId)
  }
  // Snapshots also arrive for the timer and the other player's selection.
  // Advance only when a previously empty selection has just been filled.
  if (selected.value !== undefined && (selectedCellOpen.value || previous?.[selected.value])) return
  const empty = cells.indexOf(0)
  if (empty >= 0) selected.value = empty
})

function presentOutcome(result: NonNullable<typeof outcome.value>) {
  if (outcome.value) return
  outcome.value = result
  emit('finished')
}

defineExpose({ acknowledgeResult })

watch(recoveredResult, result => {
  if (!result) return
  presentOutcome({
    kind: result.kind, coins: result.coins, diamonds: result.diamonds,
    seconds: result.seconds ?? 0, penalty: result.penalty ?? 0,
    detail: result.kind === 'abandoned' ? interruptedGameDetail(result.reason, result.energyRefunded, result.mode) : undefined
  })
})

watch(state, game => {
  if (!game || (game.phase !== 'finished' && !(game.phase === 'abandoned' && game.endedReason !== ''))) return
  presentOutcome({
    kind: game.phase, coins: game.coinsEarned, diamonds: game.diamondsReward,
    seconds: game.elapsedSeconds, penalty: game.penaltySeconds,
    detail: game.phase === 'abandoned' ? interruptedGameDetail(game.endedReason, false, mode.value) : undefined
  })
}, { flush: 'sync' })
watch(closeResult, button => button?.focus(), { flush: 'post' })

const lobbyTitle = computed(() => {
  if (!endpoint) return 'Sudoku niedostępne'
  if (error.value) return 'Nie udało się połączyć'
  if (reconnecting.value) return 'Przywracamy połączenie…'
  if (!state.value) return joining.value || inviteActive.value ? 'Łączymy z pokojem…' : 'Wybierz tryb gry'
  if (state.value.starting) return 'Rozpoczynamy grę…'
  if (state.value.manualStart && lobbyReady.value) return isHost.value ? 'Wszystko gotowe' : 'Czekamy na rozpoczęcie gry'
  if (mode.value === 'solo') return 'Szykujemy planszę…'
  if (partner.value && !partner.value.connected) return 'Czekamy na powrót drugiej osoby'
  return partner.value?.connected ? 'Szykujemy planszę…' : 'Czekamy na drugą osobę'
})

const status = computed(() => {
  if (state.value?.phase === 'finishing') return state.value.remaining === 0 ? 'Plansza uzupełniona' : 'Runda zakończona'
  if (reconnecting.value) return 'Przywracamy połączenie…'
  if (paused.value) return mode.value === 'solo' ? 'Przywracamy połączenie…' : 'Czekamy na powrót drugiej osoby'
  if (pending.value.length) return 'Sprawdzamy wpisy. Możesz rozwiązywać dalej.'
  if (moveFeedback.value) return moveFeedback.value
  if (invalidIndex.value >= 0) return 'Błędna cyfra. Doliczono 5 sekund.'
  const bonus = selected.value === undefined ? undefined : bonusOwner(selected.value)
  if (bonus === 'self') return `Twój kolor · +${sudokuBonusCoins} moneta za wpis`
  if (bonus === 'partner') return 'Kolor drugiej osoby · wpis bez premii'
  return selectedCellOpen.value ? 'Wpisz cyfrę' : 'Wybierz puste pole'
})

function rewardCount(count: number) {
  return count ? `+${count}` : '0'
}

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function cellLabel(index: number, game: SudokuState) {
  const row = Math.floor(index / 9) + 1
  const column = index % 9 + 1
  const content = game.cells[index] || 'puste'
  const given = game.givens[index] !== '0' ? ', pole początkowe' : ''
  const peer = partnerSelection.value === index ? ', zaznaczenie drugiej osoby' : ''
  const bonus = bonusOwner(index)
  const reward = bonus === 'self' ? ', twój kolor, dodatkowa moneta' : bonus === 'partner' ? ', kolor drugiej osoby' : ''
  return `Wiersz ${row}, kolumna ${column}, ${content}${given}${peer}${reward}`
}

function selectCell(index: number) {
  if (selected.value !== index) {
    invalidIndex.value = -1
    moveFeedback.value = ''
  }
  selected.value = index
}

function place(value: number) {
  const index = selected.value
  if (index === undefined || !canPlace.value || digits.value.counts[value] === 9 || !state.value || !room.value?.connection.isOpen) return
  const move = { index, turn: state.value.turn, requestId: ++nextRequestId }
  invalidIndex.value = -1
  moveFeedback.value = ''
  pending.value = [...pending.value, move]
  pendingTimers.set(move.requestId, setTimeout(() => {
    if (!pending.value.some(pendingMove => pendingMove.requestId === move.requestId)) return
    removePending(move.requestId)
    moveFeedback.value = 'Ruch nie został zapisany. Spróbuj ponownie.'
  }, 2000))
  send('place', { ...move, value })
}

function handleBoardKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (/^[1-9]$/.test(event.key)) {
    event.preventDefault()
    place(Number(event.key))
    return
  }

  let index = selected.value ?? 0
  const row = Math.floor(index / 9)
  const column = index % 9
  switch (event.key) {
    case 'ArrowLeft': if (column > 0) index--; break
    case 'ArrowRight': if (column < 8) index++; break
    case 'ArrowUp': if (row > 0) index -= 9; break
    case 'ArrowDown': if (row < 8) index += 9; break
    default: return
  }
  event.preventDefault()
  board.value?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)?.focus()
}
</script>

<style scoped src="~/assets/css/pet-minigame.css"></style>

<style scoped>
.pet-game-stats img { flex: none; object-fit: contain; }
.pet-sudoku {
  --sudoku-self-tone: var(--dn-icon-lilac);
  --sudoku-peer-tone: var(--dn-icon-mint);
  --sudoku-self: color-mix(in srgb, var(--sudoku-self-tone) 40%, var(--dn-ink));
  --sudoku-peer: color-mix(in srgb, var(--sudoku-peer-tone) 40%, var(--dn-ink));
  --sudoku-self-fill: color-mix(in srgb, var(--sudoku-self-tone) 32%, var(--dn-bg));
  --sudoku-peer-fill: color-mix(in srgb, var(--sudoku-peer-tone) 32%, var(--dn-bg));
}
.has-colors :deep([data-player='self']) { background: var(--sudoku-self-fill); }
.has-colors :deep([data-player='partner']) { background: var(--sudoku-peer-fill); }
.pet-sudoku-stats { flex-wrap: wrap; }
.pet-sudoku-penalty {
  padding: 1px 5px;
  border-radius: 6px;
  background: #ffe0db;
  color: #992e25;
  font-size: .73rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pet-sudoku-board {
  --sudoku-group-gap: 4px;
  display: grid;
  gap: 1px;
  padding: 6px;
  border: 4px solid var(--game-surface);
  border-radius: 20px;
  background: #a8c9bb;
  box-shadow: var(--game-shadow);
}
.pet-sudoku-row {
  display: grid;
  grid-template-columns:
    repeat(3, minmax(0, 1fr)) var(--sudoku-group-gap)
    repeat(3, minmax(0, 1fr)) var(--sudoku-group-gap)
    repeat(3, minmax(0, 1fr));
  gap: 1px;
}
.pet-sudoku-row:is(:nth-child(4), :nth-child(7)) {
  margin-block-start: calc(var(--sudoku-group-gap) + 1px);
}
.pet-sudoku-square:nth-child(4) { grid-column-start: 5; }
.pet-sudoku-square:nth-child(7) { grid-column-start: 9; }
.pet-sudoku-square { overflow: hidden; }
.pet-sudoku-row:nth-child(3n + 1) .pet-sudoku-square:nth-child(3n + 1) { border-start-start-radius: 8px; }
.pet-sudoku-row:nth-child(3n + 1) .pet-sudoku-square:nth-child(3n) { border-start-end-radius: 8px; }
.pet-sudoku-row:nth-child(3n) .pet-sudoku-square:nth-child(3n + 1) { border-end-start-radius: 8px; }
.pet-sudoku-row:nth-child(3n) .pet-sudoku-square:nth-child(3n) { border-end-end-radius: 8px; }
.pet-sudoku-mark {
  width: 56%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: color-mix(in srgb, var(--sudoku-self-tone) 80%, var(--dn-ink));
  opacity: .3;
}
[data-bonus='partner'] .pet-sudoku-mark {
  width: 44%;
  border-radius: 14%;
  background: color-mix(in srgb, var(--sudoku-peer-tone) 80%, var(--dn-ink));
  transform: rotate(45deg);
}
.pet-sudoku-cell, .pet-sudoku-digit {
  display: grid;
  place-items: center;
  padding: 0;
  color: var(--dn-ink);
  font-size: clamp(1rem, 4vw, 1.25rem);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  touch-action: manipulation;
}
.pet-sudoku-cell {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border: 0;
  background: var(--dn-bg);
  cursor: pointer;
}
.pet-sudoku-cell.is-given {
  background: var(--dn-cream);
  color: var(--dn-ink);
  font-weight: 850;
}
.pet-sudoku-cell.is-last {
  background: #d3f5e4;
}
.pet-sudoku-cell.is-partner-selected { background: var(--sudoku-peer-fill); }
.pet-sudoku-cell[data-bonus='self'] { background: color-mix(in srgb, var(--sudoku-self-tone) 24%, var(--dn-bg)); }
.pet-sudoku-cell[data-bonus='partner'] { background: color-mix(in srgb, var(--sudoku-peer-tone) 24%, var(--dn-bg)); }
.pet-sudoku-cell.is-shaded { background: color-mix(in srgb, var(--dn-ink) 12%, var(--dn-cream)); }
.pet-sudoku-cell.is-match { background: color-mix(in srgb, var(--sudoku-self-tone) 54%, var(--dn-bg)); }
.pet-sudoku-cell.is-selected { background: var(--sudoku-self-fill); }
.pet-sudoku-cell.is-invalid { background: #ffc9c1; }
.pet-sudoku-cell.is-selected::before, .pet-sudoku-cell.is-partner-selected::after {
  content: '';
  position: absolute;
  inset: 1px;
  border: 2px solid var(--sudoku-self);
  border-radius: 6px;
  pointer-events: none;
}
.pet-sudoku-cell.is-partner-selected::after { border: 2px dashed var(--sudoku-peer); }
.pet-sudoku-cell.is-selected.is-partner-selected::after { inset: 4px; border-width: 1px; }
.pet-sudoku-cell:focus-visible, .pet-sudoku-digit:focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: -1px;
}
.pet-sudoku-keypad {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  gap: clamp(3px, 1vw, 6px);
}
.pet-sudoku-digit {
  min-height: 46px;
  border: 1px solid white;
  border-radius: 12px;
  font-weight: 850;
  background: var(--game-surface);
  box-shadow: 0 3px 0 #80558847;
}
.pet-sudoku-digit[aria-disabled='false'] {
  background: var(--sudoku-self-fill);
  cursor: pointer;
}
.pet-sudoku-digit[aria-disabled='false']:active {
  transform: translateY(2px);
  box-shadow: none;
}
.pet-sudoku-digit[aria-disabled='true'] { color: var(--dn-ink-soft); }
.pet-sudoku-digit:disabled { visibility: hidden; }
@media (max-height: 680px) {
  .pet-sudoku:has(.pet-sudoku-board) { gap: 7px; padding-block: 8px max(10px, env(safe-area-inset-bottom)); }
}
@media (orientation: landscape) and (max-height: 680px) {
  .pet-sudoku:has(.pet-sudoku-board) {
    max-width: 760px;
    grid-template-columns: minmax(0, clamp(230px, 100dvh - 80px - env(safe-area-inset-bottom), 420px)) minmax(210px, 268px);
    justify-content: center;
    column-gap: 16px;
  }
  .pet-sudoku-board { grid-area: 1 / 1 / 4 / 2; align-self: center; }
  .pet-sudoku-cell { font-size: clamp(14px, 4.5vh, 20px); }
  .pet-sudoku-stats { align-self: end; font-size: .85rem; padding: 7px 10px; }
  .pet-sudoku-keypad { grid-template-columns: repeat(3, 1fr); align-self: start; }
  .pet-sudoku-digit { min-height: clamp(34px, 11vh, 54px); }
  .pet-sudoku-status { align-self: center; }
}
</style>
