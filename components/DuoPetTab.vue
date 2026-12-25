<template>
  <ion-page class="section-page section-page--pet">
    <ion-content :scroll-y="false" class="briar-content">
      <main class="briar-view dn-local-button-colors" @keydown.esc="statsOpen = false">
        <header class="briar-hud">
          <div class="briar-identity">
            <div class="briar-name">
              <h1 id="briar-name" :title="displayName">{{ displayName }}</h1>
              <button type="button" class="briar-edit-button" aria-label="Edytuj zwierzaka"
                aria-haspopup="dialog" :disabled="!partnership" @click="openEditor">
                <ion-icon :icon="pencilOutline" aria-hidden="true" />
              </button>
              <span v-if="stats" class="briar-mood">
                <ion-icon :icon="sleeping ? moonOutline : leafOutline" aria-hidden="true" />
                {{ petStatus.label }}
              </span>
            </div>
            <div class="briar-wallet" role="group" aria-label="Saldo walut">
              <span class="briar-balance" role="img" :aria-label="`Monety: ${formatPetCurrencyFull(wallet.coins)}`"
                :title="formatPetCurrencyFull(wallet.coins)">
                <img src="/pet-currencies/coin.webp" alt="" width="22" height="22">
                {{ formatPetCurrency(wallet.coins) }}
              </span>
              <span class="briar-balance" role="img" :aria-label="`Diamenty: ${formatPetCurrencyFull(wallet.diamonds)}`"
                :title="formatPetCurrencyFull(wallet.diamonds)">
                <img src="/pet-currencies/diamond.webp" alt="" width="22" height="22">
                {{ formatPetCurrency(wallet.diamonds) }}
              </span>
            </div>
            <button type="button" class="briar-shortcut" aria-label="Garderoba" title="Garderoba"
              aria-haspopup="dialog" @click="wardrobeOpen = true">
              <ion-icon :icon="shirtOutline" aria-hidden="true" />
            </button>
            <button type="button" class="briar-shortcut" aria-label="Otwórz sklep" title="Sklep"
              aria-haspopup="dialog" :disabled="!partnership" @click="openShop()">
              <ion-icon :icon="storefrontOutline" aria-hidden="true" />
            </button>
          </div>

          <div class="briar-stats" :aria-busy="loading || busyAction === 'food'">
            <DuoNestDisclosure v-if="displayedStats" v-model:expanded="statsOpen"
              trigger-class="briar-stat-strip" label="Statystyki zwierzaka">
              <template #summary>
                <span v-for="stat in statOptions" :key="stat.id" class="briar-stat" :data-tone="stat.tone"
                  :class="{ 'is-neglected': isNeglected(stat.id, displayedStats[stat.id]) }"
                  :title="`${stat.label} · ${statPercent.format(displayedStats[stat.id])}%`">
                  <span class="briar-stat-ring" :style="{ '--briar-stat-level': `${displayedStats[stat.id].toFixed(2)}%` }">
                    <ion-icon :icon="stat.icon" aria-hidden="true" />
                  </span>
                  {{ Math.round(displayedStats[stat.id]) }}%
                </span>
              </template>
              <ul class="briar-stat-details" role="list">
                <li v-for="stat in statOptions" :key="stat.id" :data-tone="stat.tone"
                  :class="{ 'is-neglected': isNeglected(stat.id, displayedStats[stat.id]) }">
                  <ion-icon :icon="stat.icon" aria-hidden="true" />
                  <span>{{ stat.label }}</span>
                  <strong aria-hidden="true">{{ statPercent.format(displayedStats[stat.id]) }}%</strong>
                  <div class="briar-stat-track" role="meter" :aria-label="stat.label"
                    :aria-valuemin="stat.id === 'health' ? PET_LIMITS.healthMin : 0"
                    :aria-valuemax="PET_LIMITS.full" :aria-valuenow="displayedStats[stat.id]"
                    :aria-valuetext="`${statPercent.format(displayedStats[stat.id])}%`">
                    <span :style="{ width: `${displayedStats[stat.id]}%` }" />
                  </div>
                </li>
              </ul>
            </DuoNestDisclosure>
            <p v-else-if="!syncError" class="briar-stats-message" role="status">Wczytywanie statystyk…</p>
            <p v-if="syncError" class="briar-stats-message" role="alert">
              Nie udało się pobrać aktualnego stanu zwierzaka.
              <button type="button" @click="refresh">Odśwież</button>
            </p>
          </div>
          <div :inert="statsOpen" class="briar-room-picker" role="group" aria-label="Wybór pokoju" :aria-busy="bedroomLightingChanging">
            <button type="button" aria-label="Poprzedni pokój" :disabled="roomNavigationDisabled" @click="changeRoom(-1)">
              <ion-icon :icon="chevronBackOutline" aria-hidden="true" />
            </button>
            <div>
              <strong aria-live="polite">{{ room.label }}</strong>
              <div class="briar-room-options">
                <button v-for="(option, index) in rooms" :key="option.id" type="button" class="briar-room-option"
                  :aria-label="option.label" :title="option.label" :aria-pressed="roomIndex === index"
                  :disabled="roomNavigationDisabled" @click="selectRoom(index)" />
              </div>
            </div>
            <button type="button" aria-label="Następny pokój" :disabled="roomNavigationDisabled" @click="changeRoom(1)">
              <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
            </button>
          </div>
        </header>
        <section class="briar-home" aria-labelledby="briar-name"
          @pointerdown="startRoomSwipe" @pointermove="moveOverPet" @pointerup="finishRoomSwipe"
          @pointercancel="cancelRoomSwipe" @lostpointercapture="cancelRoomSwipe">
          <div
            class="briar-stage"
            role="group"
            :aria-label="room.label"
            aria-describedby="briar-room-help"
            :data-room="room.id"
            :class="{ 'is-dark': room.id === 'bedroom' && sleeping }"
            data-no-swipe
            tabindex="0"
            @keydown.left.prevent="changeRoom(-1)"
            @keydown.right.prevent="changeRoom(1)"
          >
            <img :key="room.id" :src="`/pet-rooms/${room.id}-portrait.webp`"
              class="briar-scenery" alt="" decoding="async" draggable="false" />
            <div v-if="room.id === 'bedroom'" class="briar-window-sky" aria-hidden="true">
              <span class="briar-window-sun"></span>
              <span class="briar-window-moon"></span>
            </div>
            <div v-if="partnerAction" class="briar-partner-action" role="status">
              <img v-if="partnerAvatarImage && !partnerAvatarImgError" :src="partnerAvatarImage"
                alt="" @error="partnerAvatarImgError = true" />
              <ion-icon v-else :icon="handLeftOutline" aria-hidden="true" />
              <span>
                <strong>{{ waitingPlayerName }}</strong>
                <span>{{ partnerAction }}</span>
              </span>
            </div>
            <div ref="characterArea" class="briar-character">
              <button
                type="button"
                class="briar-pet dn-button-preview"
                :class="{ 'is-ready': status === 'ready' }"
                :aria-label="`Pogłaszcz zwierzaka: ${displayName}`"
                :disabled="status !== 'ready' || sleeping"
                @click="petBunny"
              >
                <Teleport :to="previewTarget || 'body'" :disabled="!previewTarget">
                  <DuoPetCharacter
                    ref="character"
                    :key="`${species}:${characterAttempt}`"
                    :species="species"
                    class="briar-animation"
                    :active="(active && !activeGame) || warmingUp"
                    :sleeping="!previewTarget && sleeping"
                    :still="!!shopModal?.previewTarget && !shopModal.animatedPreview"
                    :mood="previewTarget ? PET_STATUSES.calm.mood : petStatus.mood"
                    :dirt="previewTarget ? undefined : petDirt"
                    :foam="previewTarget ? undefined : petFoam"
                    :bath-reaction="previewTarget ? undefined : bathReaction"
                    :outfit="displayOutfit"
                    :outfit-ready="!partnership || wardrobeReady"
                    :hide-placeholder="!previewTarget"
                    cache-preview
                    :items="items"
                    @status="status = $event"
                  />
                </Teleport>
                <span class="briar-pet-touch" aria-hidden="true" />
                <span v-if="partnerTouch" class="briar-partner-touch" :style="partnerTouch" aria-hidden="true">
                  <ion-icon :icon="handLeftOutline" />
                </span>
              </button>
              <div v-if="active && status === 'loading' && !characterError && !previewTarget"
                class="briar-paws dn-pet-loading" role="status" aria-label="Wczytywanie zwierzaka">
                <ion-icon v-for="step in 3" :key="step" :icon="paw" aria-hidden="true" />
              </div>
            </div>
            <DuoPetBath
              v-if="characterArea"
              :key="species"
              :character="characterArea"
              :foam-position="id => character?.foamPosition(id)"
              :bathroom="active && room.id === 'bathroom'"
              :ready="status === 'ready'"
              :disabled="!petLive.foreground.value || !stats || sleeping || !!busyAction"
              :hygiene="stats?.hygiene ?? PET_LIMITS.full"
              :cleaned-dirt="cleanedDirt"
              :cycle="`${partnership?.id ?? ''}:${lastCleanAt ?? 0}`"
              :live="petLive.bath"
              @reaction="bathReaction = $event"
              @dirt="petDirt = $event"
              @foam="petFoam = $event"
              @clean="washPet"
            />
            <button
              v-if="room.id === 'bedroom'"
              type="button"
              class="briar-lamp dn-button-preview"
              :aria-label="sleeping ? 'Zapal światło w sypialni' : 'Zgaś światło w sypialni'"
              :aria-busy="Boolean(busyAction) || bedroomLightingChanging"
              :aria-describedby="lampError ? 'briar-lamp-error' : undefined"
              :disabled="lampDisabled"
              @click="switchLamp"
            >
              <img src="/pet-rooms/bedside-lamp.svg" alt="" draggable="false" />
              <DuoPetPropHint :icon="powerOutline" :label="sleeping ? 'Zapal' : 'Zgaś'" />
            </button>
            <template v-if="room.id === 'dining-room'">
              <button ref="fridgeButton" type="button" class="briar-fridge dn-button-preview"
                :aria-label="visiblePortion ? 'Odłóż jedzenie do zapasów' : 'Otwórz lodówkę'"
                :aria-haspopup="visiblePortion ? undefined : 'dialog'"
                :disabled="!stats || !!busyAction || returningFood || sharedFood?.phase === 'serving' || petLive.food.remote?.phase === 'held'"
                @click="useFridge">
                <img src="/pet-rooms/fridge.svg" alt="" draggable="false" />
                <DuoPetPropHint v-if="visiblePortion" :icon="arrowUndoOutline" label="Odłóż" />
                <DuoPetPropHint v-else :icon="restaurantOutline" label="Otwórz" />
              </button>
              <DuoPetFoodPortion v-if="visiblePortion && characterArea" :key="visiblePortion.id"
                :item="visiblePortion" :character="characterArea" :fridge="fridgeButton"
                :disabled="!petLive.foreground.value || status !== 'ready' || sleeping || !!busyAction || returningFood"
                :live="sharedFood ? petLive.food : undefined"
                :preview="previewMeal" :consume="serveFood" @aim="character?.aimAtFood($event)" @put-back="portion = undefined" />
            </template>
            <button v-if="room.id === 'game-room'" type="button" class="briar-arcade dn-button-preview"
              aria-label="Graj na konsoli" aria-haspopup="dialog" @click="openArcade">
              <img src="/pet-rooms/console.svg" alt="" draggable="false" />
              <DuoPetPropHint :icon="play" label="Graj" />
            </button>
            <DuoPetPlayBall v-if="room.id === 'game-room' && characterArea" :key="`ball-${species}`"
              :live="petLive.ball"
              :character="characterArea" :disabled="!canTickle"
              @aim="character?.aimAtBall($event)"
              @hit="contact => {
                character?.batAtBall(contact)
                petLive.gesture({ action: 'hit', ...contact })
                saveTickles(1)
              }"
              @reset="character?.resetBallReaction()" />
            <Transition name="briar-status-fade">
              <div v-if="characterError" class="briar-status" role="status">
                <div class="briar-retry">
                  <span>{{ characterError }}</span>
                  <button type="button" class="dn-button-secondary" @click="retryCharacter">Spróbuj ponownie</button>
                </div>
              </div>
            </Transition>
          </div>
          <span id="briar-room-help" hidden>
            {{ sleeping ? 'Zmiana pokoju obudzi zwierzaka.' : 'Przesuń w lewo lub w prawo albo użyj strzałek, aby zmienić pokój.' }}
          </span>
          <p v-if="room.id === 'bedroom' && lampError" id="briar-lamp-error" class="briar-action-error" role="alert">{{ lampError }}</p>
          <p v-if="room.id === 'bathroom' && cleanError" class="briar-action-error" role="alert">{{ cleanError }}</p>
          <p v-if="room.id === 'dining-room' && status === 'ready' && foodError"
            class="briar-action-error" role="alert">{{ foodError }}</p>
        </section>
      </main>
    </ion-content>

    <DuoPetFridge v-model:open="fridgeOpen" :partnership-id="partnership?.id" :species="species"
      :coins="wallet.coins" :stock="partnership?.pet_food_stock" :busy="sleeping || !!busyAction || !!sharedFood" @select="chooseFood" />
    <ion-modal id="briar-arcade-modal" :is-open="arcadeOpen" class="dn-form-sheet-modal dn-pastel-sheet pet-modal briar-arcade-modal"
      :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false"
      aria-labelledby="briar-games-title" @didDismiss="arcadeOpen = false">
      <DuoPetSheetHeader title="Salon gier" title-id="briar-games-title" close-label="Zamknij gry" @close="arcadeOpen = false">
        <span v-if="displayedStats" class="briar-game-energy">
          <ion-icon :icon="flashOutline" aria-hidden="true" />
          Energia {{ Math.floor(displayedStats.energy) }}%
        </span>
      </DuoPetSheetHeader>
      <ion-content>
        <div class="briar-games-list">
          <p v-if="!minigameServerUrl" role="status">Serwer gier jest niedostępny w tej wersji aplikacji.</p>
          <p v-else>Jedna runda zużywa <strong>{{ MEMORY_ENTRY_ENERGY }}% energii</strong> zwierzaka.</p>
          <button v-for="game in arcadeGames" :key="game.id" type="button" class="briar-game-card dn-button-preview"
            :data-game="game.id" :class="{ 'has-invitation': showsGameInvitation(game.id) }"
            :aria-label="savedGameRoom(game.id) ? `Pokaż wynik – ${game.label}` : undefined"
            :disabled="openingGame || !canOpenGame(game.id)" @click="openGame(game.id)">
            <span class="briar-game-copy">
              <strong>{{ game.label }}</strong>
              <span v-if="showsGameInvitation(game.id)">{{ waitingPlayerName }} czeka</span>
              <span v-else-if="!savedGameRoom(game.id)">{{ gameCardAction(game.id) }}</span>
              <span v-if="canOpenGame(game.id)" class="briar-game-play">
                <ion-icon :icon="savedGameRoom(game.id) ? trophyOutline : play" aria-hidden="true" />
                {{ showsGameInvitation(game.id) ? 'Dołącz' : savedGameRoom(game.id) ? 'Wynik' : 'Graj' }}
              </span>
            </span>
            <span v-if="game.id === 'petting' && pettingScores" class="briar-petting-records">
              <ion-icon :icon="trophyOutline" aria-hidden="true" />
              Rekordy
              <span>Ty <strong>{{ pettingScores[currentUser.id] ?? 0 }}</strong></span>
              <span><span class="briar-petting-record-name">{{ waitingPlayerName }}</span>
                <strong>{{ pettingScores[partnerUser?.id ?? ''] ?? 0 }}</strong></span>
            </span>
          </button>
        </div>
      </ion-content>
    </ion-modal>
    <!-- Ionic owns the visibility classes on the modal host. -->
    <ion-modal id="briar-game-modal" :is-open="!!activeGame" class="pet-modal briar-game-screen" :data-game="activeGame" :data-result="gameFinished ? '' : undefined"
      :can-dismiss="canDismissGame" :focus-trap="!confirmState.isOpen"
      :aria-labelledby="gameFinished ? `pet-${activeGame}-result-title` : 'briar-game-title'"
      @willDismiss="acknowledgeClosedResult" @didDismiss="onGameDismissed">
      <ion-header v-if="!gameFinished" class="ion-no-border">
        <div class="briar-game-heading">
          <button type="button" class="dn-button-preview" aria-label="Wróć do Salonu gier" @click="requestGameExit()">
            <ion-icon :icon="chevronBackOutline" aria-hidden="true" />
          </button>
          <h1 id="briar-game-title">{{ arcadeGames.find(game => game.id === activeGame)?.label }}</h1>
          <span v-if="displayedStats && !gameInProgress" class="briar-game-energy" role="img"
            :aria-label="`Energia zwierzaka ${Math.floor(displayedStats.energy)}%`">
            <ion-icon :icon="flashOutline" aria-hidden="true" />
            {{ Math.floor(displayedStats.energy) }}%
          </span>
        </div>
      </ion-header>
      <ion-content>
        <DuoPetMemory v-if="activeGame === 'memory'" ref="memoryGame" :items="items" :wardrobe-ready="wardrobeReady"
          :wardrobe-load-failed="wardrobeLoadFailed" :invite-room-id="gameInviteRoomId" :invite-only="gameInviteOnly"
          @refresh-wardrobe="refreshWardrobe" @finished="gameFinished = true" @in-game="gameInProgress = $event" @exit="requestGameExit"
          @insufficient-energy="showGameEnergyWarning" />
        <DuoPetSudoku v-else-if="activeGame === 'sudoku'" ref="sudokuGame" :invite-room-id="gameInviteRoomId" :invite-only="gameInviteOnly"
          @finished="gameFinished = true" @in-game="gameInProgress = $event" @exit="requestGameExit"
          @insufficient-energy="showGameEnergyWarning" />
        <DuoPetPetting v-else-if="activeGame === 'petting'" :species="species" :outfit="outfit" :items="items"
          :wardrobe-ready="wardrobeReady" :wardrobe-load-failed="wardrobeLoadFailed"
          :invite-room-id="gameInviteRoomId" :invite-only="gameInviteOnly"
          @refresh-wardrobe="refreshWardrobe" @finished="gameFinished = true" @in-game="gameInProgress = $event" @exit="requestGameExit"
          @insufficient-energy="showGameEnergyWarning" />
      </ion-content>
    </ion-modal>
    <DuoPetWardrobeModal
      ref="wardrobeModal"
      :preview-status="status"
      @retry-preview="retryCharacter"
      v-model:open="wardrobeOpen"
      v-model:category="wardrobeCategory"
      :active="active"
      :available="Boolean(partnership)"
      :name="displayName"
      :species="species"
      :items="items"
      :owned-ids="ownedIds"
      :outfit="previewOutfit"
      :ready="wardrobeReady"
      :load-failed="wardrobeLoadFailed"
      :saving="wardrobeSaving"
      :save-failed="wardrobeSaveFailed"
      @shop="openShop(wardrobeCategory)"
      @equip="equip"
      @refresh="refreshWardrobe"
    />
    <DuoPetShop
      ref="shopModal"
      :initial-category="shopCategory"
      :preview-status="status"
      @retry-preview="retryCharacter"
      v-model:open="shopOpen"
      :active="active"
      :name="displayName"
      :species="species"
      :items="items"
      :owned-ids="ownedIds"
      :outfit="outfit"
      :diamonds="wallet.diamonds"
      :ready="wardrobeReady"
      :load-failed="wardrobeLoadFailed"
      :buying="wardrobeBuying || wardrobeSaving"
      :purchase-error="wardrobePurchaseError"
      @buy="buyCart"
      @clear-error="wardrobePurchaseError = ''"
      @refresh="refreshWardrobe"
    />

    <ion-modal
      :is-open="editorOpen"
      class="dn-form-sheet-modal dn-pastel-sheet pet-modal bunny-editor"
      :breakpoints="[0, 1]"
      :initial-breakpoint="1"
      :expand-to-scroll="false"
      :can-dismiss="canDismissEditor"
      aria-labelledby="bunny-editor-title"
      @didDismiss="editorOpen = false"
    >
      <DuoPetSheetHeader title="Edytuj zwierzaka" title-id="bunny-editor-title" close-label="Zamknij"
        :close-disabled="savingPet" @close="editorOpen = false" />
      <ion-content class="ion-padding">
        <form class="bunny-name-form" @submit.prevent="savePet">
          <label for="bunny-name">Imię zwierzaka</label>
          <input
            id="bunny-name"
            v-model="draftName"
            :placeholder="PET_SPECIES[draftSpecies].label"
            type="text"
            maxlength="40"
            autocapitalize="words"
            enterkeyhint="done"
            :disabled="savingPet"
          />
          <fieldset class="briar-species-picker" :disabled="savingPet">
            <legend>Wybierz zwierzaka</legend>
            <div class="briar-species-grid">
              <div v-for="option in speciesOptions" :key="option.id" class="briar-species-tile"
                :class="{ 'is-selected': draftSpecies === option.id }">
                <input v-model="draftSpecies" type="radio" name="pet-species" :value="option.id"
                  :aria-labelledby="`pet-species-label-${option.id}`">
                <img class="briar-species-art" :src="bundledPreviews[option.id]" alt="" draggable="false">
                <span :id="`pet-species-label-${option.id}`">{{ option.label }}</span>
                <span v-if="draftSpecies === option.id" class="briar-species-tick" aria-hidden="true">
                  <ion-icon :icon="checkmarkOutline" />
                </span>
              </div>
            </div>
          </fieldset>
          <p v-if="petSaveFailed" class="bunny-name-error" role="alert">Nie udało się zapisać zmian. Spróbuj ponownie.</p>
          <button class="dn-button-primary" type="submit" :disabled="savingPet || !hasPetChanges">
            {{ savingPet ? 'Zapisywanie…' : 'Zapisz zmiany' }}
          </button>
        </form>
      </ion-content>
    </ion-modal>
  </ion-page>
</template>

<script setup lang="ts">
import '~/assets/css/pet-modal.css'
import { arrowUndoOutline, checkmarkOutline, chevronBackOutline, chevronForwardOutline, flashOutline, play, handLeftOutline, leafOutline, moonOutline, paw, pencilOutline, powerOutline, restaurantOutline, shirtOutline, storefrontOutline, trophyOutline } from 'ionicons/icons'
import { petStatOptions as statOptions } from '~/utils/petStatOptions'
import { useDuoState } from '~/composables/useDuoState'
import { minigameLobbyInvites } from '~/composables/duo/state'
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { useDuoPetCare } from '~/composables/useDuoPetCare'
import { useDuoPetLive } from '~/composables/useDuoPetLive'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { useDuoPetWardrobe } from '~/composables/useDuoPetWardrobe'
import { useConfirm } from '~/composables/useConfirm'
import DuoPetBath from '~/components/DuoPetBath.vue'
import type { PetDirtPatch, PetFoamPatch } from '~/utils/petDirt'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import DuoPetFoodPortion from '~/components/DuoPetFoodPortion.vue'
import DuoPetPlayBall from '~/components/DuoPetPlayBall.vue'
import DuoPetPropHint from '~/components/DuoPetPropHint.vue'
import DuoPetFridge from '~/components/DuoPetFridge.vue'
import DuoPetMemory from '~/components/DuoPetMemory.vue'
import DuoPetPetting from '~/components/DuoPetPetting.vue'
import DuoPetSudoku from '~/components/DuoPetSudoku.vue'
import { rememberedMinigameRoom } from '~/composables/useMinigame'
import DuoPetShop from '~/components/DuoPetShop.vue'
import DuoPetWardrobeModal from '~/components/DuoPetWardrobeModal.vue'
import { loadFromStorage, saveToStorage } from '~/composables/duo/utils'
import { getPetStatus, PET_LIMITS, PET_STATUSES, PET_TICKLE, type PetSettingsUpdate, type PetStats } from '~/functions/src/petCare'
import { readPetWallet } from '~/functions/src/petWallet'
import { PET_WARDROBE_SLOTS, type PetWardrobeItem, type PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { type PetFridge } from '~/functions/src/petFood'
import { DEFAULT_PET_SPECIES, listPetSpecies, PET_SPECIES, type PetSpecies } from '~/functions/src/petSpecies'
import { usePetRive } from '~/utils/petRive'
import { Capacitor } from '@capacitor/core'
import { DuoWidget } from '~/utils/iosWidgetAccess'
import { capturePetWidgetMotion, iosPetWidgetPoseKey } from '~/utils/petWidgetMotion'
import { formatPetCurrency, formatPetCurrencyFull } from '~/utils/petCurrencyFormat'
import { getDuoFirebase } from '~/utils/firebaseInstance'
import { MEMORY_ENTRY_ENERGY } from '~/minigames/memoryRules'
import { PETTING_RULES_VERSION } from '~/minigames/pettingRules'
import { MINIGAME_LABELS, isMinigameName, isMinigameRoomId } from '~/functions/src/minigameInvite'

const props = defineProps<{ active: boolean }>()
const { bundledPreviews } = usePetRive()
const { minigameServerUrl } = useRuntimeConfig().public
const nuxt = useNuxtApp()
const iosWidgetPortrait = Capacitor.getPlatform() === 'ios'
const { authUser, currentUser, partnerUser, partnership, triggerToast } = useDuoState()
const { partnerAvatarImage } = useDuoAvatars()
const partnerAvatarImgError = ref(false)
const waitingPlayerName = computed(() => partnerUser.value?.name?.trim() || 'Druga osoba')
watch(partnerAvatarImage, () => { partnerAvatarImgError.value = false })
const wallet = computed(() => readPetWallet(partnership.value?.pet_wallet))
const petName = computed(() => partnership.value?.pet_name?.trim() || '')
const wardrobeCategories = PET_WARDROBE_SLOTS
const defaultWardrobeCategory = 'pet_fur'
const wardrobeCategory = ref<PetWardrobeSlot>(defaultWardrobeCategory)
const wardrobeCategoryKey = computed(() => authUser.value?.id ? `duonest_wardrobe_category_${authUser.value.id}` : null)
watch(wardrobeCategoryKey, (key) => {
  const saved = key ? loadFromStorage<unknown>(key, null) : null
  wardrobeCategory.value = typeof saved === 'string' && Object.prototype.hasOwnProperty.call(wardrobeCategories, saved)
    ? saved as PetWardrobeSlot
    : defaultWardrobeCategory
}, { immediate: true })
watch(wardrobeCategory, field => {
  const key = wardrobeCategoryKey.value
  if (key) saveToStorage(key, field)
})

const wardrobeOpen = ref(false)
const shopOpen = ref(false)
const shopCategory = ref<PetWardrobeSlot>()
function openShop(category?: PetWardrobeSlot) {
  if (!props.active || !partnership.value) return
  shopCategory.value = category
  shopOpen.value = true
}
const warmingUp = ref(false)
const {
  items, outfit, previewOutfit, ownedIds, ready: wardrobeReady, revision: wardrobeRevision, loadFailed: wardrobeLoadFailed,
  saveFailed: wardrobeSaveFailed, saving: wardrobeSaving, buying: wardrobeBuying, purchaseError: wardrobePurchaseError,
  refresh: refreshWardrobe, equip, buy
} = useDuoPetWardrobe(computed(() => props.active || warmingUp.value), computed(() => wardrobeOpen.value || shopOpen.value))

// Move the mounted player between surfaces. A fresh player has its own startup animation.
const wardrobeModal = ref<InstanceType<typeof DuoPetWardrobeModal>>()
const shopModal = ref<InstanceType<typeof DuoPetShop>>()
const previewTarget = computed(() => wardrobeModal.value?.previewTarget ?? shopModal.value?.previewTarget)
const displayOutfit = computed(() => {
  if (wardrobeModal.value?.previewTarget) return previewOutfit.value
  if (shopModal.value?.previewTarget) return shopModal.value.previewOutfit
  return outfit.value
})

async function buyCart(cart: PetWardrobeItem[]) {
  if (await buy(cart)) triggerToast(cart.length === 1 ? 'Dodatek w garderobie.' : 'Dodatki w garderobie.', { type: 'success' })
}

const statsOpen = ref(false)
const statPercent = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const rooms = [
  { id: 'dining-room', label: 'Jadalnia' },
  { id: 'bathroom', label: 'Łazienka' },
  { id: 'game-room', label: 'Salon gier' },
  { id: 'bedroom', label: 'Sypialnia' }
] as const

const {
  stats, displayedStats, previewFood, clearFoodError, sleeping, species, lastCleanAt, cleanedDirt, loading, syncError, busyAction,
  lampError, cleanError, foodError, tickleError, refresh, performCare, saveTickles, savePetSettings
} = useDuoPetCare(computed(() => props.active))
watch(tickleError, (message) => {
  if (message && props.active) triggerToast(message, { type: 'warning' })
})
const displayName = computed(() => petName.value || PET_SPECIES[species.value].label)
const petStatus = computed(() => stats.value ? getPetStatus(stats.value, sleeping.value) : PET_STATUSES.calm)

const roomIndex = ref(0)
const room = computed(() => rooms[roomIndex.value])
const fridgeOpen = ref(false)
const fridgeButton = ref<HTMLButtonElement>()
const returningFood = ref(false)
const arcadeOpen = ref(false)
const arcadeLabels = MINIGAME_LABELS
type ArcadeGame = keyof typeof arcadeLabels
const arcadeGames = (Object.keys(arcadeLabels) as ArcadeGame[]).map(id => ({ id, label: arcadeLabels[id] }))
type GameLobby = { state: 'idle' | 'busy' } | { state: 'join'; roomId: string }
const arcadeLobbies = reactive<Partial<Record<ArcadeGame, GameLobby | null>>>({})
const pettingScores = shallowRef<Record<string, number> | null>()
const activeGame = ref<ArcadeGame>()
const openingGame = ref(false)
const gameFinished = ref(false)
watch(gameFinished, finished => { if (finished) void refresh() })
const gameInProgress = ref(false)
const memoryGame = ref<InstanceType<typeof DuoPetMemory>>()
const sudokuGame = ref<InstanceType<typeof DuoPetSudoku>>()
const gameInviteRoomId = ref<string>()
const gameInviteOnly = ref(false)
const { confirm, confirmState } = useConfirm()

async function canDismissGame() {
  if (!gameInProgress.value || gameFinished.value) return true
  if (confirmState.value.isOpen) return false
  const confirmed = await confirm({
    title: 'Opuścić rundę?',
    message: activeGame.value === 'petting'
      ? 'Wynik oraz zebrane monety i diamenty zostaną zapisane.'
      : 'Jeśli gra jeszcze trwa, wyjście zakończy rundę. Zdobyte nagrody zostaną rozliczone.',
    confirmText: 'Opuść grę', cancelText: 'Zostań w grze', type: 'warning'
  })
  await nextTick()
  return confirmed
}

function requestGameExit(role?: 'handler') {
  void document.querySelector<HTMLIonModalElement>('#briar-game-modal')?.dismiss(undefined, role)
}

function acknowledgeClosedResult() {
  if (gameFinished.value) (memoryGame.value ?? sudokuGame.value)?.acknowledgeResult()
}

function resetGame() {
  activeGame.value = undefined
  gameInProgress.value = false
  gameFinished.value = false
}

async function onGameDismissed() {
  const returnToArcade = !!activeGame.value
  const pairId = partnership.value?.id
  resetGame()
  // Let Ionic remove the game backdrop before presenting the sheet again.
  await nextTick()
  if (returnToArcade && props.active && pairId && pairId === partnership.value?.id && !activeGame.value) {
    arcadeOpen.value = true
  }
}
function gameCardAction(game: ArcadeGame) {
  const lobby = arcadeLobbies[game]
  if (!minigameServerUrl) return 'Gra niedostępna'
  if (lobby === null) return 'Brak połączenia z serwerem gier'
  if (!lobby) return 'Sprawdzanie poczekalni…'
  if (lobby?.state === 'busy') return 'Pokój Duo zajęty · Solo dostępne'
  return 'Solo lub Duo'
}

function savedGameRoom(game: ArcadeGame) {
  return rememberedMinigameRoom(game, authUser.value?.id, partnership.value?.id)
}

function showsGameInvitation(game: ArcadeGame) {
  return arcadeLobbies[game]?.state === 'join' && !savedGameRoom(game)
}

function canOpenGame(game: ArcadeGame) {
  return Boolean(minigameServerUrl && (savedGameRoom(game) || arcadeLobbies[game]))
}

watch(() => partnership.value?.id, resetGame)
watch([arcadeOpen, activeGame, () => partnership.value?.id, () => authUser.value?.id], ([open, playing, id], _, onCleanup) => {
  for (const { id } of arcadeGames) delete arcadeLobbies[id]
  pettingScores.value = undefined
  if (!open || playing || !id || !minigameServerUrl) return

  let closed = false
  type ArcadeQuery = ArcadeGame | 'scores'
  const requests = new Map<ArcadeQuery, AbortController>()
  const timers = new Map<ArcadeQuery, ReturnType<typeof setTimeout>>()
  const stopInviteWatches = arcadeGames.map(({ id: game }) => watch(() => minigameLobbyInvites.value[game], (roomId, previous) => {
    if (!roomId && !previous) return
    const lobby = arcadeLobbies[game]
    if (lobby?.state === 'join' && lobby.roomId !== roomId) arcadeLobbies[game] = { state: 'idle' }
    void poll(game)
  }))
  onCleanup(() => {
    closed = true
    stopInviteWatches.forEach(stop => stop())
    requests.forEach(request => request.abort())
    timers.forEach(timer => clearTimeout(timer))
  })

  const base = minigameServerUrl.replace(/^ws(s?):/, 'http$1:').replace(/\/$/, '')
  const pair = encodeURIComponent(id)
  async function readArcade(game: ArcadeQuery, signal: AbortSignal) {
    const { auth } = await nuxt.runWithContext(getDuoFirebase)
    const token = await auth.currentUser?.getIdToken()
    if (!token || signal.aborted) throw new Error('Game lobby unavailable')
    const path = game === 'scores' ? `petting/scores/${pair}?rulesVersion=${PETTING_RULES_VERSION}` : `${game}/lobby/${pair}`
    const response = await fetch(`${base}/${path}`, {
      headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store'
    })
    if (!response.ok) throw new Error('Game lobby unavailable')
    return response.json() as Promise<GameLobby | Record<string, number>>
  }

  async function poll(game: ArcadeQuery) {
    clearTimeout(timers.get(game))
    requests.get(game)?.abort()
    const request = new AbortController()
    requests.set(game, request)
    const isCurrent = () => !closed && requests.get(game) === request
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          request.abort()
          reject(new Error('Game lobby timed out'))
        }, 8000)
      })
      const data = await Promise.race([readArcade(game, request.signal), deadline])
      if (isCurrent()) {
        if (game === 'scores') pettingScores.value = data as Record<string, number>
        else arcadeLobbies[game] = data as GameLobby
      }
    } catch {
      if (isCurrent()) {
        if (game === 'scores') pettingScores.value = null
        else arcadeLobbies[game] = null
      }
    } finally {
      clearTimeout(timer)
      if (isCurrent()) {
        requests.delete(game)
        timers.set(game, setTimeout(() => void poll(game), 4000))
      }
    }
  }
  for (const { id: game } of arcadeGames) void poll(game)
  void poll('scores')
})
const portion = shallowRef<PetFridge['items'][number]>()
watch([() => props.active, () => room.value.id, () => partnership.value?.id, species], () => {
  statsOpen.value = false
  fridgeOpen.value = false
  arcadeOpen.value = false
  portion.value = undefined
})
const bedroomIndex = rooms.findIndex(option => option.id === 'bedroom')
watch(sleeping, (asleep) => {
  if (asleep) roomIndex.value = bedroomIndex
}, { immediate: true })

const bedroomLightingDuration = 1800
const bedroomLightingChanging = ref(false)
let bedroomLightingFinished = Promise.resolve()
const lampDisabled = computed(() => !stats.value || !!busyAction.value || bedroomLightingChanging.value)
const roomNavigationDisabled = computed(() => bedroomLightingChanging.value ||
  busyAction.value === 'rest' || busyAction.value === 'wake' || (sleeping.value && (!stats.value || !!busyAction.value)))
watch(() => room.value.id === 'bedroom' ? sleeping.value : undefined, (asleep, wasAsleep, onCleanup) => {
  bedroomLightingChanging.value = false
  if (asleep === undefined || wasAsleep === undefined || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  bedroomLightingChanging.value = true
  bedroomLightingFinished = new Promise<void>(resolve => {
    const timer = window.setTimeout(() => {
      bedroomLightingChanging.value = false
      resolve()
    }, bedroomLightingDuration)
    onCleanup(() => {
      window.clearTimeout(timer)
      resolve()
    })
  })
})

const character = ref<InstanceType<typeof DuoPetCharacter> | null>(null)
const characterArea = ref<HTMLElement | null>(null)
const petDirt = ref<PetDirtPatch[]>([])
const petFoam = ref<(PetFoamPatch | undefined)[]>([])
const bathReaction = ref<'soap' | 'shower'>()
const status = ref<'loading' | 'ready' | 'error'>('loading')
const characterError = computed(() => {
  if (status.value === 'ready') return
  if (wardrobeLoadFailed.value && !wardrobeReady.value) return 'Nie udało się wczytać stroju zwierzaka.'
  if (status.value === 'error') return 'Nie udało się wczytać wyglądu zwierzaka.'
})
// Prepare just the first dressed frame while the initial tab is visible, then pause.
onMounted(() => { warmingUp.value = !props.active && !document.hidden })
watch(warmingUp, (warm, _, onCleanup) => {
  if (!warm) return
  const timer = window.setTimeout(() => { warmingUp.value = false }, 6000)
  onCleanup(() => clearTimeout(timer))
})
watch([status, () => props.active, wardrobeLoadFailed], ([state, shown, failed]) => {
  if (state !== 'loading' || shown || failed) warmingUp.value = false
})
const characterAttempt = ref(0)
const editorOpen = ref(false)
const petLive = useDuoPetLive(computed(() => room.value.id), computed(() => props.active && !activeGame.value))
const sharedFood = computed(() => {
  const frame = petLive.itemFrame('food')
  return frame && frame.item && ['ready', 'held', 'serving'].includes(frame.phase) ? frame : null
})
const foodCatalog = shallowRef<PetFridge['items']>([])
watch([() => partnership.value?.id, species], () => { foodCatalog.value = [] }, { flush: 'sync' })
watch([() => sharedFood.value?.item, () => partnership.value?.id, species], async ([food, pid, currentSpecies], _, onCleanup) => {
  if (!food || !pid || foodCatalog.value.some(item => item.id === food)) return
  let current = true
  onCleanup(() => { current = false })
  const catalog = await getFirebaseBridge().callApi<PetFridge>('/api/duo/mutate', { action: 'pet/fridge', id: pid }).catch(() => null)
  if (current && catalog?.species === currentSpecies) foodCatalog.value = catalog.items
})
const visiblePortion = computed(() => {
  const item = sharedFood.value?.item
  return item ? foodCatalog.value.find(food => food.id === item) ??
    { id: item, label: 'Porcja jedzenia', image: null, priceCoins: 0, effects: {} } : portion.value
})
const partnerAction = computed(() => {
  const food = petLive.food.remote
  if (food && food.owner !== currentUser.value.id) {
    if (food.phase === 'serving' || food.phase === 'served') return 'Karmi zwierzaka'
    if (food.phase === 'held') return 'Trzyma porcję jedzenia'
  }
  const bath = petLive.bath.remote
  const ball = petLive.ball.remote
  if (bath?.phase === 'held' && bath.owner !== currentUser.value.id) return 'Myje zwierzaka'
  if (ball && ball.owner !== currentUser.value.id && (ball.phase === 'held' || ball.phase === 'flight')) return 'Bawi się piłką'
  const gesture = petLive.remoteGesture.value
  return gesture?.action === 'hit' ? 'Bawi się piłką'
    : gesture && gesture.action !== 'stop' ? 'Głaszcze zwierzaka' : ''
})
const partnerTouch = computed(() => {
  const gesture = petLive.remoteGesture.value
  if (!gesture || (gesture.action !== 'aim' && gesture.action !== 'tickle') ||
      gesture.x === undefined || gesture.y === undefined) return null
  return { left: `${Math.min(96, Math.max(4, 50 + gesture.x * 27))}%`,
    top: `${Math.min(96, Math.max(4, 62 + gesture.y * 31))}%` }
})

// RTDB replays the current room snapshot when the app returns to the foreground.
// Restore continuous aiming, but play each discrete reaction only once.
const playedGestures = new Map<string, number>()
let playedMeal: string | undefined
watch(petLive.remoteGesture, gesture => {
  if (!gesture || gesture.action === 'stop') {
    if (!petTouch) character.value?.aimAtTickle(null)
    return
  }
  if (status.value !== 'ready' || sleeping.value || previewTarget.value) return
  const repeated = playedGestures.get(gesture.action) === gesture.ts
  if (gesture.action !== 'aim') playedGestures.set(gesture.action, gesture.ts)
  if (gesture.action === 'hit' && gesture.x !== undefined && gesture.y !== undefined && gesture.strength !== undefined) {
    if (!repeated) character.value?.batAtBall({ x: gesture.x, y: gesture.y, strength: gesture.strength })
  } else if (gesture.action === 'pet') {
    if (!repeated) character.value?.trigger('pet')
  } else if (!petTouch && gesture.x !== undefined && gesture.y !== undefined) {
    character.value?.aimAtTickle({ x: gesture.x, y: gesture.y })
    if (gesture.action === 'tickle' && !repeated) character.value?.trigger('tickle')
  }
})
watch(() => petLive.food.remote, frame => {
  if (frame?.phase === 'served' && frame.action && frame.owner !== currentUser.value.id && frame.lease !== playedMeal) {
    playedMeal = frame.lease
    character.value?.aimAtFood(null)
    if (!previewTarget.value) character.value?.trigger(frame.action)
  }
})

function retryCharacter() {
  status.value = 'loading'
  void refreshWardrobe()
  characterAttempt.value++
}

if (Capacitor.isNativePlatform()) {
  watch([() => props.active && !!stats.value, petStatus, displayName, () => partnership.value?.id, () => room.value.id],
    ([ready, currentStatus, name, partnershipId, roomId]) => {
    const uid = authUser.value?.id
    const profileId = currentUser.value.id
    if (!ready || !uid || !profileId || !partnershipId) return
    void DuoWidget.setPet({
      uid, profileId, partnershipId,
      pet: {
        name, mood: currentStatus.label, animation: currentStatus.mood, sleeping: sleeping.value, room: roomId,
        species: species.value, revision: partnership.value?.pet_wardrobe_revision ?? 0
      }
    }).catch(() => {})
  }, { flush: 'post' })
}

if (iosWidgetPortrait) {
  const pose = computed(() => {
    const uid = authUser.value?.id
    const profileId = currentUser.value.id
    const partnershipId = partnership.value?.id
    const revision = partnership.value?.pet_wardrobe_revision ?? 0
    if (!props.active || status.value !== 'ready' || !wardrobeReady.value || !stats.value ||
        !uid || !profileId || !partnershipId || wardrobeSaving.value || editorOpen.value ||
        fridgeOpen.value || arcadeOpen.value || activeGame.value || bathReaction.value || previewTarget.value ||
        (wardrobeRevision.value !== undefined && wardrobeRevision.value !== revision)) return null
    const animation = petStatus.value.mood
    const key = iosPetWidgetPoseKey(`${partnershipId}:${lastCleanAt.value ?? 0}`, species.value,
      revision, outfit.value, items.value, animation, stats.value.hygiene)
    return { uid, profileId, partnershipId, animation, key }
  })

  let saved = ''
  watch(pose, async (next, _, onCleanup) => {
    if (!next || next.key === saved) return
    let active = true
    onCleanup(() => { active = false })
    const current = () => active && pose.value?.key === next.key && !document.hidden
    try {
      await nextTick()
      // Capture the final Rive pose after the in-app sleep or wake transition.
      const deadline = performance.now() + 1500
      do {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        if (!current()) return
      } while (!character.value?.hasRenderedWidgetMood(next.animation) && performance.now() < deadline)
      if (!character.value?.hasRenderedWidgetMood(next.animation)) return
      const source = characterArea.value?.querySelector('canvas')
      if (!source?.width || !current()) return
      const frames = await capturePetWidgetMotion(source, undefined,
        () => characterArea.value?.querySelector<SVGSVGElement>('.pet-stains'), current, true)
      if (!frames.length || !current()) return
      const { key, ...account } = next
      const result = await DuoWidget.setPetPortrait({ ...account, frames, motionKey: key, offset: 0, total: 1, fromScreen: true })
      if (result.saved && current()) saved = key
    } catch { /* The background renderer can also prepare this portrait. */ }
  }, { flush: 'post' })
}
watch(species, () => { status.value = 'loading' })
const draftName = ref('')
const draftSpecies = ref<PetSpecies>(DEFAULT_PET_SPECIES)
const speciesOptions = listPetSpecies()
const originalPet = shallowRef<{ name: string; species?: PetSpecies }>()
const petChanges = computed<PetSettingsUpdate>(() => {
  const original = originalPet.value
  if (!original) return {}
  const name = draftName.value.trim()
  return {
    ...(name !== original.name ? { name: name || null } : {}),
    ...(draftSpecies.value !== original.species ? { species: draftSpecies.value } : {})
  }
})
const hasPetChanges = computed(() => Object.keys(petChanges.value).length > 0)
const savingPet = ref(false)
const petSaveFailed = ref(false)
let roomSwipe: { pointerId: number; x: number; y: number } | undefined
watch(roomNavigationDisabled, (disabled) => {
  if (disabled) roomSwipe = undefined
})
let swipedRoom = false
let suppressPetClick = false
let petTouch: {
  pointerId: number
  target: HTMLElement
  previous?: { x: number; y: number }
  distance: number
  strokeLength: number
  strokes: number
} | undefined
let nextTickleAnimation = 0
const canTickle = computed(() => props.active && petLive.foreground.value && status.value === 'ready' && !sleeping.value && !bathReaction.value &&
  !editorOpen.value && !wardrobeOpen.value && !shopOpen.value && !fridgeOpen.value && !arcadeOpen.value && !activeGame.value)
watch([canTickle, species, () => partnership.value?.id, () => room.value.id], () => {
  const touch = petTouch
  suppressPetClick ||= !!touch
  petTouch = undefined
  if (touch) {
    petLive.stopTouch()
    if (touch.target.hasPointerCapture(touch.pointerId)) touch.target.releasePointerCapture(touch.pointerId)
  }
  character.value?.aimAtTickle(null)
})

const canDismissEditor = () => !savingPet.value

async function selectRoom(index: number) {
  if (index === roomIndex.value || roomNavigationDisabled.value) return
  if (sleeping.value) {
    const from = roomIndex.value
    const partnershipId = partnership.value?.id
    const wake = await performCare('wake')
    if (!wake || sleeping.value) return
    await bedroomLightingFinished
    if (!props.active || roomIndex.value !== from || partnership.value?.id !== partnershipId || roomNavigationDisabled.value) return
  }
  roomIndex.value = index
}

function changeRoom(step: number) {
  void selectRoom((roomIndex.value + step + rooms.length) % rooms.length)
}

function updateTickleAim(target: HTMLElement, event: PointerEvent) {
  const { left, top, width, height } = target.getBoundingClientRect()
  if (!width || !height) return
  // Match the position and radii of the touch area's clip path.
  const point = {
    x: ((event.clientX - left) / width - 0.5) / 0.27,
    y: ((event.clientY - top) / height - 0.62) / 0.31
  }
  character.value?.aimAtTickle(point)
  petLive.gesture({ action: 'aim', ...point })
  return point
}

function startRoomSwipe(event: PointerEvent) {
  statsOpen.value = false
  if (!event.isPrimary || event.button !== 0) return
  if (!(event.target instanceof Element) || !event.target.closest('.briar-stage')) return
  swipedRoom = false
  suppressPetClick = false
  if (event.target instanceof HTMLElement && event.target.classList.contains('briar-pet-touch')) {
    if (!canTickle.value) return
    petTouch = {
      pointerId: event.pointerId,
      target: event.target,
      previous: { x: event.clientX, y: event.clientY },
      strokeLength: event.target.offsetWidth * 0.13,
      distance: 0,
      strokes: 0
    }
    event.target.setPointerCapture(event.pointerId)
    updateTickleAim(event.target, event)
    return
  }
  if (roomNavigationDisabled.value) return
  roomSwipe = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  event.target.setPointerCapture(event.pointerId)
}

function moveOverPet(event: PointerEvent) {
  const touch = petTouch
  if (!touch || touch.pointerId !== event.pointerId || !canTickle.value) return
  const x = event.clientX
  const y = event.clientY
  if (document.elementFromPoint(x, y) !== touch.target) {
    if (touch.previous) petLive.gesture({ action: 'stop' })
    touch.previous = undefined
    suppressPetClick = true
    character.value?.aimAtTickle(null)
    return
  }
  const aim = updateTickleAim(touch.target, event)
  const previous = touch.previous
  if (!previous) {
    touch.previous = { x, y }
    return
  }
  const movement = Math.hypot(x - previous.x, y - previous.y)
  if (movement < 2) return
  touch.previous = { x, y }
  touch.distance += movement
  if (touch.distance < touch.strokeLength) return
  touch.strokes = Math.min(PET_TICKLE.maxStrokes, touch.strokes + Math.floor(touch.distance / touch.strokeLength))
  touch.distance %= touch.strokeLength
  suppressPetClick = true
  const now = performance.now()
  if (now >= nextTickleAnimation) {
    character.value?.trigger('tickle')
    petLive.gesture({ action: 'tickle', ...aim })
    nextTickleAnimation = now + 1100
  }
  if (touch.strokes === PET_TICKLE.maxStrokes) {
    saveTickles(touch.strokes)
    touch.strokes = 0
  }
}

function finishPetTouch(event: PointerEvent) {
  const touch = petTouch
  if (!touch || touch.pointerId !== event.pointerId) return false
  petTouch = undefined
  character.value?.aimAtTickle(null)
  petLive.gesture({ action: 'stop' })
  if (canTickle.value && touch.strokes) saveTickles(touch.strokes)
  return true
}

function finishRoomSwipe(event: PointerEvent) {
  moveOverPet(event)
  if (finishPetTouch(event)) return
  if (roomSwipe?.pointerId !== event.pointerId) return
  const dx = event.clientX - roomSwipe.x
  const dy = event.clientY - roomSwipe.y
  roomSwipe = undefined
  if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.25) return

  swipedRoom = true
  changeRoom(dx > 0 ? -1 : 1)
}

function cancelRoomSwipe(event: PointerEvent) {
  finishPetTouch(event)
  if (roomSwipe?.pointerId === event.pointerId) roomSwipe = undefined
}

function petBunny(event: MouseEvent) {
  if ((swipedRoom || suppressPetClick) && event.detail > 0) return
  character.value?.trigger('pet')
  petLive.gesture({ action: 'pet' })
}

function switchLamp(event: MouseEvent) {
  if (lampDisabled.value || (swipedRoom && event.detail > 0)) return
  void performCare(sleeping.value ? 'wake' : 'rest')
}

async function useFridge(event: MouseEvent) {
  if ((swipedRoom && event.detail > 0) || returningFood.value || busyAction.value) return
  clearFoodError()
  if (!visiblePortion.value) {
    fridgeOpen.value = true
    return
  }
  if (!sharedFood.value) {
    portion.value = undefined
    return
  }
  if (sharedFood.value.phase !== 'ready') return
  returningFood.value = true
  try {
    if (!await petLive.putFoodBack() && sharedFood.value?.phase === 'ready') {
      triggerToast('Nie odłożono porcji', { type: 'warning' })
    }
  } finally {
    returningFood.value = false
  }
}

function openArcade(event: MouseEvent) {
  if (swipedRoom && event.detail > 0) return
  if (activeGame.value || openingGame.value) return
  arcadeOpen.value = true
}

function openGame(game: ArcadeGame) {
  if (!canOpenGame(game)) return
  const lobby = arcadeLobbies[game]
  const roomId = lobby?.state === 'join' && showsGameInvitation(game) ? lobby.roomId : undefined
  void showGame(game, roomId, !!roomId)
}

async function showGame(game: ArcadeGame, roomId?: string, inviteOnly = false) {
  const pairId = partnership.value?.id
  if (openingGame.value || activeGame.value || !pairId) return false
  openingGame.value = true
  try {
    await nextTick()
    const arcade = document.querySelector<HTMLIonModalElement>('#briar-arcade-modal')
    if (!(await arcade?.dismiss()) && arcadeOpen.value) return false
    if (!props.active || partnership.value?.id !== pairId) return false
    gameInviteRoomId.value = roomId
    gameInviteOnly.value = inviteOnly
    gameFinished.value = false
    gameInProgress.value = false
    activeGame.value = game
    return true
  } finally {
    openingGame.value = false
  }
}

const router = useRouter()
watch([() => router.currentRoute.value.fullPath, () => props.active, () => partnership.value?.id, activeGame, bedroomLightingChanging],
  async ([path, active, pid, gameOpen, lightingChanging]) => {
    const route = router.currentRoute.value
    const { game, room: roomId, view, ...query } = route.query
    if (!active || !pid || gameOpen || lightingChanging || route.path !== '/tabs/tasks' || view !== 'pet' ||
        !isMinigameName(game) || !isMinigameRoomId(roomId)) return
    roomIndex.value = rooms.findIndex(option => option.id === 'game-room')
    await nextTick()
    if (path !== router.currentRoute.value.fullPath || pid !== partnership.value?.id || !props.active || activeGame.value) return
    if (minigameServerUrl && !(await showGame(game, roomId, true))) return
    if (!minigameServerUrl) arcadeOpen.value = true
    if (router.currentRoute.value.fullPath === path) void router.replace({ path: route.path, query: { ...query, view } })
  }, { immediate: true })

function showGameEnergyWarning() {
  requestGameExit('handler')
  triggerToast('Zwierzak jest zmęczony', { type: 'warning' })
}

async function chooseFood(item: PetFridge['items'][number]) {
  if (room.value.id !== 'dining-room' || sleeping.value || busyAction.value) return
  fridgeOpen.value = false
  foodCatalog.value = [...foodCatalog.value.filter(food => food.id !== item.id), item]
  if (!petLive.available.value) portion.value = item
  else if (!await petLive.offerFood(item.id)) triggerToast('Nie podano porcji', { type: 'warning' })
}

function mealAction(item: PetFridge['items'][number]) {
  return (item.effects.hydration ?? 0) > 0 && !item.effects.hunger ? 'drink' : 'feed'
}

function previewMeal() {
  const item = visiblePortion.value
  if (!item) return
  character.value?.trigger(mealAction(item))
  return previewFood(item.id, item.effects)
}

async function serveFood() {
  const item = visiblePortion.value
  if (!item) return
  const pairId = partnership.value?.id
  const profileId = currentUser.value.id
  const consume = async () => {
    if (partnership.value?.id !== pairId || currentUser.value.id !== profileId) return false
    const result = await performCare('food', { foodId: item.id })
    if (!result) return false
    if (portion.value?.id === item.id) portion.value = undefined
    return true
  }
  if (sharedFood.value) await petLive.serve(item.id, mealAction(item), consume)
  else await consume()
}

async function washPet(spots: number[]) {
  const result = await performCare('clean', { bath: { cycle: lastCleanAt.value ?? 0, spots } })
  if (result?.gained && props.active && room.value.id === 'bathroom' && 'vibrate' in navigator) navigator.vibrate(15)
}

function isNeglected(id: keyof PetStats, value: number) {
  return value <= (id === 'health' ? PET_LIMITS.sick : PET_LIMITS.needsCare)
}

function openEditor() {
  originalPet.value = { name: petName.value, species: partnership.value?.pet_care?.species }
  draftName.value = petName.value
  draftSpecies.value = species.value
  petSaveFailed.value = false
  editorOpen.value = true
}

async function savePet() {
  if (!hasPetChanges.value || savingPet.value) return

  savingPet.value = true
  petSaveFailed.value = false
  try {
    if (await savePetSettings(petChanges.value)) {
      editorOpen.value = false
      triggerToast('Zapisano ustawienia', { type: 'love' })
    } else {
      petSaveFailed.value = true
    }
  } catch {
    petSaveFailed.value = true
  } finally {
    savingPet.value = false
  }
}
</script>

<style scoped>
.briar-content {
  --background: var(--dn-canvas);
  --padding-bottom: 0 !important;
}

.briar-view {
  --dn-cream: #fffaf0;
  --dn-cream-ink: var(--dn-ink);
  --dn-accent-ink: var(--dn-ink);
  --dn-line: #35251820;
  --hud-top: calc(var(--ion-safe-area-top, env(safe-area-inset-top, 0px)) + clamp(8px, 2vh, 20px));
  --nav-space: calc(70px + max(12px, env(safe-area-inset-bottom, 0px)));
  --hud-shadow: 0 2px 4px #53382c1a;
  --hud-surface: #fffdf8;
  position: absolute;
  inset: 0;
  max-width: max(440px, 60vh);
  margin-inline: auto;
  background: #fffdf8;
  overflow: hidden;
  color: var(--dn-ink);
}
.briar-view:has(.briar-stage.is-dark) { background: #454959; }
.briar-view:has(.briar-stage.is-dark) .briar-name { color: white; }
@media (prefers-reduced-motion: no-preference) {
  .briar-view { transition: background-color 1.6s ease; }
  .briar-name { transition: color 1.6s ease; }
}
.briar-hud {
  position: absolute;
  z-index: 5;
  inset: var(--hud-top) max(12px, env(safe-area-inset-right)) auto max(12px, env(safe-area-inset-left));
  max-width: 520px;
  margin-inline: auto;
  pointer-events: none;
}
.briar-hud > * { pointer-events: auto; }
.briar-hud button {
  padding: 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
  font: inherit;
}
.briar-hud button:disabled { opacity: .58; cursor: default; }
.briar-hud button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.briar-identity, .briar-wallet, .briar-balance, .briar-mood {
  display: flex;
  align-items: center;
}
.briar-identity { gap: clamp(5px, 2vw, 10px); }
.briar-name {
  display: grid;
  grid-template-columns: minmax(0, auto) 34px;
  align-items: center;
  justify-content: start;
  flex: 1;
  min-width: 0;
  padding-left: 4px;
}
.briar-name h1 {
  margin: 0;
  font: inherit;
  color: inherit;
  font-weight: 900;
  font-size: clamp(20px, 5.8vw, 26px);
  letter-spacing: -.03em;
  line-height: 1.15;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.briar-hud .briar-edit-button {
  display: grid;
  place-items: center;
  align-self: stretch;
  position: relative;
  font-size: 17px;
}
.briar-edit-button::after { position: absolute; inset: -6px 0; content: ''; }
.briar-mood {
  grid-column: 1 / -1;
  gap: 4px;
  font-size: 13px;
  font-weight: 800;
}
.briar-mood ion-icon { flex: none; font-size: 14px; }
.briar-wallet, .briar-hud .briar-shortcut, .briar-stats, .briar-room-picker {
  border: 1px solid #39263738;
  border-radius: 16px;
  background: var(--hud-surface);
  box-shadow: var(--hud-shadow);
}
.briar-wallet {
  min-height: 44px;
  padding-inline: 3px;
  font-size: 14px;
  font-weight: 900;
}
.briar-balance { gap: 4px; padding-inline: clamp(5px, 1.7vw, 10px); }
.briar-balance + .briar-balance { border-left: 1px solid var(--dn-line); }
.briar-balance img { object-fit: contain; }
.briar-hud .briar-shortcut, .briar-room-picker > button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  font-size: 22px;
}
.briar-stats {
  margin-top: 10px;
  font-variant-numeric: tabular-nums;
}
.briar-stats > .nest-disclosure { border-radius: inherit; }
.briar-hud :deep(.briar-stat-strip) {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr)) 22px;
  gap: 0;
  padding: 8px 6px;
  border-radius: inherit;
}
.briar-stats :deep(.nest-disclosure-chevron) { margin: auto; font-size: 16px; color: inherit; }
.briar-stats :deep(.briar-stat-strip:focus-visible) { outline: 2px solid currentColor; outline-offset: 2px; }
.briar-stat {
  display: grid;
  justify-items: center;
  gap: 4px;
  font-size: 14px;
  font-weight: 900;
  line-height: 1.1;
}
.briar-stats [data-tone="peach"] { --tone: #e27a42; }
.briar-stats [data-tone="sky"] { --tone: #459ad8; }
.briar-stats [data-tone="mint"] { --tone: #369f86; }
.briar-stats [data-tone="lilac"] { --tone: #986bc4; }
.briar-stats [data-tone="periwinkle"] { --tone: #df9d26; }
.briar-stats [data-tone="rose"] { --tone: #d85648; }
@property --briar-stat-level {
  syntax: '<percentage>';
  inherits: false;
  initial-value: 0%;
}
.briar-stat-ring {
  display: grid;
  place-items: center;
  position: relative;
  width: clamp(32px, 9.5vw, 40px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: conic-gradient(var(--tone) var(--briar-stat-level), #e6e1d9 0);
}
.briar-stat-ring::before {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--tone) 10%, white);
}
.briar-stat-ring ion-icon {
  position: absolute;
  width: 52%;
  height: 52%;
}
.briar-stat-ring ion-icon, .briar-stat-details ion-icon {
  color: color-mix(in srgb, var(--tone) 65%, #24221f);
  --ionicon-stroke-width: 44px;
}
.briar-stat-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 16px;
  margin: 0;
  padding: 14px 16px 18px;
  list-style: none;
  border-top: 1px solid var(--dn-line);
}
.briar-stat-details li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 5px;
  font-weight: 700;
  font-size: 13px;
}
.briar-stat-details ion-icon { font-size: 16px; }
.briar-stat-track {
  grid-column: 1 / -1;
  height: 6px;
  overflow: hidden;
  border-radius: 6px;
  background: #e6e1d9;
}
.briar-stat-track span { display: block; height: 100%; background: var(--tone); }
.briar-stats .is-neglected { color: #a42516; }
.briar-stats .is-neglected .briar-stat-ring { outline: 2px dashed currentColor; outline-offset: 1px; }
.briar-stats-message { margin: 0; padding: 12px; text-align: center; font-size: 14px; }
.briar-stats-message button { text-decoration: underline; font-weight: 900; }
.briar-room-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12px auto 0;
  width: 232px;
  text-align: center;
  border-radius: 30px;
  padding: 2px 4px;
}
.briar-room-picker[inert] { opacity: 0; visibility: hidden; }
@media (prefers-reduced-motion: no-preference) {
  .briar-stats { transition: background-color 180ms ease; }
  .briar-stat-ring { transition: --briar-stat-level 520ms cubic-bezier(.22, .61, .36, 1); }
  .briar-room-picker { transition: opacity 140ms ease 140ms, visibility 0s 140ms; }
  .briar-room-picker[inert] { transition: opacity 90ms ease, visibility 0s 90ms; }
  .briar-stat-track span {
    transform-origin: left;
    transform: scaleX(0);
    transition: transform 0s 240ms;
  }
  .briar-stat-details li:nth-child(n+3) { --fill-delay: 130ms; }
  .briar-stat-details li:nth-child(n+5) { --fill-delay: 170ms; }
  .briar-stats [data-expanded="true"] .briar-stat-track span {
    transform: scaleX(1);
    transition: transform 260ms cubic-bezier(.16, 1, .3, 1) var(--fill-delay, 90ms);
  }
}
.briar-room-picker > button { border-radius: 50%; }
.briar-room-picker strong { display: block; padding-top: 3px; font-size: 20px; font-weight: 900; line-height: 1.1; }
.briar-room-options { display: flex; justify-content: center; }
.briar-room-option { display: grid; place-items: center; width: 26px; height: 24px; }
.briar-room-option::before {
  content: '';
  width: 7px;
  height: 7px;
  background: currentColor;
  opacity: .45;
  border-radius: 8px;
}
.briar-room-option[aria-pressed="true"]::before { width: 20px; opacity: 1; }
.briar-hud button:enabled:active { transform: scale(.96); }
@media (hover: hover) {
  .briar-hud button:enabled:hover { filter: brightness(.92); }
}
.briar-partner-action {
  position: absolute;
  z-index: 4;
  inset: var(--play-top) 12px auto auto;
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 58%;
  padding: 2px 6px 2px 3px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  text-align: start;
  font-size: .6875rem;
  line-height: 1.2;
  pointer-events: none;
}
.briar-partner-action > :is(img, ion-icon) {
  box-sizing: border-box;
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dn-cream);
  object-fit: cover;
}
.briar-partner-action > span { display: flex; align-items: baseline; min-width: 0; gap: 4px; }
.briar-partner-action strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.briar-partner-action strong + span { flex-shrink: 0; max-width: 75%; color: var(--dn-ink-soft); }

.briar-home, .briar-stage {
  position: absolute;
  inset: 0;
}
.briar-stage {
  --briar-lighting-duration: v-bind('`${bedroomLightingDuration}ms`');
  --briar-prop-shadow: drop-shadow(0 2px 1px rgb(61 37 23 / 14%));
  --floor: min(75%, 100% - var(--nav-space) - 24px);
  /* Keep the skylight below the stats, with one coordinate system for the art and props. */
  top: calc(var(--hud-top) + 108px);
  --play-top: 114px;
  transform: translateZ(0);
  touch-action: pan-y;
}
.briar-stage:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -2px; }
/* Networked props use normalized positions inside this unobstructed area. */
.briar-stage > :deep(:is(.food-floor, .briar-bath, .briar-ball-floor)) {
  top: var(--play-top);
  bottom: var(--nav-space);
  left: max(env(safe-area-inset-left), 50% - 440px);
  right: max(env(safe-area-inset-right), 50% - 440px);
}
.briar-stage[data-room="bedroom"]::after {
  position: absolute;
  z-index: 1;
  inset: 0;
  background: radial-gradient(ellipse at 74% 17%, rgb(200 220 255 / 14%), transparent 57%);
  opacity: 0;
  pointer-events: none;
  transition: opacity 1.6s ease;
  content: '';
}
.briar-stage.is-dark::after { opacity: 1; }
/* Give the layers over the animated Rive canvas their own compositing layers in WebKit. */
.briar-stage[data-room="bedroom"]::after,
.briar-stage > :deep(.food-floor),
.briar-stage > :deep(.briar-bath) {
  transform: translateZ(0);
}
.briar-scenery {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  filter: brightness(calc(100% - var(--pet-room-dim)));
  pointer-events: none;
  animation: briar-room-appear 220ms ease-out both;
}
@keyframes briar-room-appear {
  from { opacity: .45; }
  to { opacity: 1; }
}
.briar-character {
  position: absolute;
  z-index: 0;
  top: var(--floor);
  left: 50%;
  width: min(91%, 64vh, 580px);
  transform: translate(-50%, -83%);
}
.briar-stage[data-room="dining-room"] .briar-character { left: 57%; }
.briar-stage[data-room="game-room"] .briar-character { left: 53%; }
.briar-stage[data-room="bedroom"] .briar-scenery { transition: filter 1.6s ease; }
.briar-stage[data-room="bedroom"] .briar-character {
  width: min(79%, 55vh, 490px);
  left: 33%;
  top: 57%;
  transition: filter 1.6s ease;
}
.briar-stage.is-dark :is(.briar-scenery, .briar-character) {
  filter: brightness(.58) saturate(.66) sepia(.18) hue-rotate(184deg);
}
/* Inner skylight corners in bedroom-portrait.webp (887 × 1774). */
.briar-window-sky {
  position: absolute;
  left: 52.75%;
  width: 41.85%;
  top: 8.9%;
  height: 17.25%;
  clip-path: polygon(0 15%, 67.7% 0, 100% 94.5%, 39.5% 100%);
  overflow: hidden;
  pointer-events: none;
}
.briar-window-sky::before {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 22% 26%, #eee7cb 1px, transparent 2px),
    radial-gradient(circle at 61% 16%, #f8eaca 1px, transparent 2px),
    radial-gradient(circle at 76% 57%, #ddd9ce 1px, transparent 2px),
    radial-gradient(circle at 37% 76%, #f6e8ca 1px, transparent 2px),
    linear-gradient(#29395c, #596c91 70%, #a697a9);
  opacity: 0;
  transition: opacity 1.6s ease;
  content: '';
}
.is-dark .briar-window-sky::before { opacity: 1; }
.briar-window-sun, .briar-window-moon {
  position: absolute;
  left: 38%;
  top: 55%;
  translate: 0 -50%;
  width: min(24%, 5vh);
  aspect-ratio: 1;
}
.briar-window-sun {
  border-radius: 50%;
  background: radial-gradient(circle at 40% 32%, #fff2ce, #f3d9a8 75%, #e8c89b);
  box-shadow: inset 0 0 0 1px #ddbd94, 0 0 10px #fff0bf80;
  transition: transform calc(var(--briar-lighting-duration) - .55s) ease-in-out .55s;
}
.briar-window-sun::before {
  position: absolute;
  inset: -23%;
  border-radius: 50%;
  background: repeating-conic-gradient(from -4deg, #eacb9a 0 7deg, transparent 7deg 30deg);
  mask: radial-gradient(transparent 54%, black 57% 68%, transparent 71%);
  content: '';
}
.is-dark .briar-window-sun { transform: translate(40%, 300%) rotate(18deg); transition-delay: 0s; }
.briar-window-moon {
  transform: translate(-42%, 300%) rotate(-24deg);
  filter: drop-shadow(0 0 5px #dceaffaa);
  transition: transform calc(var(--briar-lighting-duration) - .55s) ease-in-out;
}
.briar-window-moon::before {
  position: absolute;
  inset: 0 0 0 50%;
  border-radius: 0 100% 100% 0 / 0 50% 50% 0;
  background:
    radial-gradient(ellipse at 42% 28%, #d2d7d4 0 7%, transparent 9%),
    radial-gradient(ellipse at 65% 62%, #d2d7d4 0 5%, transparent 7%),
    linear-gradient(90deg, #cbd2d6, #f4efda 32%, #fcf4da);
  content: '';
}
.is-dark .briar-window-moon { transform: translate(-12%, 0) rotate(-12deg); transition-delay: .55s; }
@media (prefers-reduced-motion: reduce) {
  .briar-stage[data-room="bedroom"] :is(.briar-scenery, .briar-character, .briar-window-sun, .briar-window-moon),
  .briar-window-sky::before { transition: none; }
}
.briar-lamp, .briar-fridge, .briar-arcade {
  position: absolute;
  z-index: 2;
  bottom: calc(100% - var(--floor));
  min-width: 44px;
  padding: 0;
  border: 0;
  border-radius: 14px;
  background: transparent;
  touch-action: manipulation;
  cursor: pointer;
}
.briar-fridge {
  left: 5%;
  width: min(24%, 11.5vh);
}
.briar-arcade {
  left: 4%;
  bottom: max(18%, var(--nav-space) + 8px);
  width: min(29%, 16vh);
  min-height: 44px;
}
.briar-lamp {
  right: 19%;
  transform: translateX(50%);
  bottom: 51.5%;
  width: min(17%, 7.5vh);
}
:is(.briar-lamp, .briar-fridge, .briar-arcade) img {
  position: relative;
  display: block;
  width: 100%;
  height: auto;
  filter: var(--briar-prop-shadow);
  transition: filter 280ms ease, transform 150ms ease;
  pointer-events: none;
}
.briar-lamp img { filter: drop-shadow(0 -6px 12px #fff3bbad) var(--briar-prop-shadow); }
.is-dark .briar-lamp img { filter: brightness(.68) saturate(.62) var(--briar-prop-shadow); }
.briar-fridge::before, .briar-arcade::before {
  content: '';
  position: absolute;
  inset: auto 5% -1%;
  height: 7%;
  border-radius: 50%;
  background: rgb(70 43 23 / 15%);
}
@media (hover: hover) {
  :is(.briar-lamp, .briar-fridge, .briar-arcade):enabled:hover img { transform: translateY(-3px); }
}
:is(.briar-lamp, .briar-fridge, .briar-arcade):enabled:active img { transform: scale(.95); }
ion-modal:is(.briar-arcade-modal, .briar-game-screen) {
  --dn-ink-rgb: 36, 34, 31;
  --dn-ink-soft: #604d49;
  --dn-cream: #fffaf0;
  --dn-line: #60402b24;
  --dn-soft: #f5e9e2;
  --dn-accent: #fce1ee;
  --dn-sheet-chrome: var(--dn-cream);
  --game-surface: #fffdf8;
  --game-shadow: 0 3px 2px #53382c16, 0 6px 16px #56311c12;
}
ion-modal.briar-arcade-modal {
  --arcade-inset: clamp(12px, 4vw, 20px);
  --background: var(--dn-bg);
  --dn-sheet-chrome: var(--dn-bg);
  --height: min(calc(662px + var(--ion-safe-area-bottom, 0px)), 92dvh);
  --width: min(540px, 100vw);
}
.briar-arcade-modal ion-content { --background: var(--dn-bg); }
.briar-arcade-modal :deep(.dn-form-sheet-header) { border-bottom: 0; }
.briar-arcade-modal :deep(.dn-form-sheet-header ion-toolbar) {
  --padding-start: 0;
  --padding-end: 0;
  padding-inline: var(--arcade-inset);
}
.briar-game-energy {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 7px 10px;
  border-radius: 999px;
  background: #ffedc8;
  color: var(--dn-ink);
  font-size: .8125rem;
  font-weight: 800;
  white-space: nowrap;
}
.briar-game-energy ion-icon { font-size: 18px; color: #a45b09; }
.briar-games-list {
  display: grid;
  gap: 14px;
  padding: 16px var(--arcade-inset) calc(20px + var(--ion-safe-area-bottom, 0px));
}
.briar-games-list p { margin: 0; color: var(--dn-ink-soft); font-size: .9rem; }
.briar-game-card {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 0;
  border-radius: 22px;
  background: var(--game-surface);
  color: var(--dn-ink);
  text-align: left;
  box-shadow: var(--game-shadow);
}
.briar-game-copy::before, .briar-game-screen :deep(.pet-game-lobby-heading::before) {
  content: '';
  position: absolute;
  right: 10px;
  top: 50%;
  translate: 0 -50%;
  width: 49%;
  aspect-ratio: 3 / 2;
  border-radius: 16px;
  background: var(--briar-game-cover) center / cover no-repeat;
}
[data-game='memory'] {
  --briar-game-cover: url('~/assets/pet-memory-cover.webp');
}
[data-game='sudoku'] {
  --briar-game-cover: url('~/assets/pet-sudoku-cover.webp');
}
[data-game='petting'] {
  --briar-game-cover: url('~/assets/pet-petting-cover.webp');
}
.briar-game-card:not(:disabled) { cursor: pointer; }
.briar-game-card:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.briar-game-copy {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 5px;
  min-height: clamp(126px, 36vw, 162px);
  padding: 14px 53% 14px clamp(12px, 3.6vw, 18px);
  color: var(--dn-ink-soft);
  font-size: .875rem;
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.briar-game-copy > strong {
  color: var(--dn-ink);
  font-size: clamp(1.04rem, 4.9vw, 1.36rem);
  font-weight: 900;
  letter-spacing: -.025em;
}
.briar-game-play {
  display: inline-flex;
  white-space: nowrap;
  gap: 5px;
  align-items: center;
  margin-top: 4px;
  padding: 7px 12px;
  font-size: .8125rem;
  border-radius: 999px;
  color: var(--dn-bg);
  background: var(--dn-ink);
  font-weight: 800;
}
.briar-game-play ion-icon { flex: none; font-size: .875rem; }
.briar-game-card.has-invitation { outline: 2px solid var(--dn-ink); }
@media (min-width: 500px) {
  ion-modal.briar-arcade-modal { --width: 470px; }
}
.briar-petting-records {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 16px;
  border-top: 1px solid var(--dn-line);
  background: var(--dn-cream);
  color: var(--dn-ink-soft);
  font-size: .8125rem;
}
.briar-petting-records > span { display: flex; gap: 4px; min-width: 0; }
.briar-petting-records > span:first-of-type { margin-left: auto; margin-right: 8px; flex: none; }
.briar-petting-records ion-icon { font-size: 17px; flex: none; color: var(--dn-glyph-honey); }
.briar-petting-record-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .briar-game-copy::before { transition: transform .24s ease-out; }
  .briar-game-card:hover:not(:disabled) .briar-game-copy::before { transform: scale(1.04); }
}
ion-modal.briar-game-screen {
  --dn-canvas: #f9eee6;
  --width: 100%;
  --height: 100%;
  --max-width: 100%;
  --max-height: 100%;
  --border-radius: 0;
  --background: var(--pet-room-overlay), linear-gradient(#fff7ec75, #fff4ea57), url('/pet-rooms/game-room-portrait.webp') center 62% / cover no-repeat #ecd6cb;
}
.briar-game-screen ion-content { --background: transparent; }
.briar-game-screen[data-result] {
  --width: min(380px, calc(100% - 32px));
  --height: 350px;
  --max-height: calc(100% - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)));
  --border-radius: 24px;
  --background: var(--game-surface);
}
.briar-game-screen[data-result]:not(:has(.pet-game-result-stats)) { --height: 270px; }
.briar-game-screen[data-result]:not(:has(.pet-game-result-rewards)) { --height: 240px; }
.briar-game-screen[data-result] ion-content::part(scroll) {
  display: grid;
  align-items: safe center;
}
.briar-game-heading {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  max-width: 550px;
  margin: auto;
  padding: calc(var(--ion-safe-area-top, 0px) + 10px) 14px 4px;
}
.briar-game-heading h1 {
  margin: 0;
  font-size: clamp(1.16rem, 6vw, 1.55rem);
  font-weight: 900;
  letter-spacing: -.025em;
}
.briar-game-heading button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--game-surface);
  color: inherit;
  box-shadow: var(--game-shadow);
  font-size: 22px;
  cursor: pointer;
}
.briar-game-heading button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.briar-game-heading .briar-game-energy { justify-self: end; background: var(--game-surface); box-shadow: var(--game-shadow); }
.briar-lamp:focus-visible, .briar-fridge:focus-visible, .briar-arcade:focus-visible {
  outline: 2px solid var(--dn-cream-ink);
  outline-offset: 2px;
  box-shadow: 0 0 0 4px var(--dn-bg);
}
.briar-pet {
  position: relative;
  z-index: 0;
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 20px;
  background: transparent;
  pointer-events: none;
}
.briar-pet-touch {
  position: absolute;
  inset: 0;
  clip-path: ellipse(27% 31% at 50% 62%);
  touch-action: none;
}
.briar-partner-touch {
  position: absolute;
  z-index: 3;
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  background: var(--dn-bg);
  color: var(--dn-ink);
  transform: translate(-50%, -50%);
  pointer-events: none;
  transition: left 90ms linear, top 90ms linear;
}
@media (prefers-reduced-motion: reduce) {
  .briar-partner-touch { transition: none; }
}
.briar-pet:not(:disabled) .briar-pet-touch {
  cursor: pointer;
  pointer-events: auto;
}
.briar-pet:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: -4px;
}
.briar-animation {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  pointer-events: none;
}
.briar-pet:not(.is-ready) .briar-animation { opacity: 0; }
.briar-pet.is-ready .briar-animation { transition: opacity .2s ease-out; }
.briar-paws {
  position: absolute;
  top: 60%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  gap: 7px;
  padding: 12px 17px;
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  box-shadow: 0 3px 8px rgb(61 37 23 / 14%);
  font-size: 19px;
  pointer-events: none;
}
.briar-paws ion-icon { animation: briar-step 1.2s ease-in-out infinite; }
.briar-paws ion-icon:nth-child(2) { animation-delay: .16s; }
.briar-paws ion-icon:nth-child(3) { animation-delay: .32s; }
@keyframes briar-step {
  0%, 60%, 100% { opacity: .35; transform: translateY(2px); }
  30% { opacity: 1; transform: translateY(-3px); }
}
.briar-status {
  position: absolute;
  z-index: 3;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 12px;
  pointer-events: none;
  color: var(--dn-accent-ink);
  text-align: center;
}
.briar-retry {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  font-size: 13px;
  font-weight: 700;
}
.briar-retry button { pointer-events: auto; }
.briar-status-fade-enter-active,
.briar-status-fade-leave-active { transition: opacity .18s ease; }
.briar-status-fade-enter-from,
.briar-status-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .briar-paws ion-icon { animation: none; }
  .briar-pet.is-ready .briar-animation,
  .briar-status-fade-enter-active, .briar-status-fade-leave-active { transition: none; }
}

.briar-action-error {
  position: absolute;
  z-index: 4;
  top: calc(var(--hud-top) + clamp(188px, 28vh, 240px));
  inset-inline: 8px;
  max-width: 460px;
  margin: 0 auto;
  padding: 8px;
  border-radius: 12px;
  background: white;
  color: var(--dn-danger);
  font-size: 13px;
  text-align: center;
}

@media (max-width: 375px), (max-height: 520px) {
  .briar-hud { inset-inline: max(8px, env(safe-area-inset-left)) max(8px, env(safe-area-inset-right)); }
  .briar-identity { gap: 5px; }
  .briar-balance { padding-inline: 4px; gap: 2px; }
  .briar-balance img { width: 18px; height: 18px; }
  .briar-wallet { flex-direction: column; align-items: start; gap: 2px; padding: 4px 8px; border-radius: 16px; font-size: 12px; }
  .briar-balance + .briar-balance { border: 0; }
  .briar-stat-details { padding-inline: 10px; column-gap: 12px; }
  .briar-stat-details ion-icon { display: none; }
  .briar-stat-details li { grid-template-columns: 1fr auto; }
}
@media (max-height: 700px) {
  .briar-stage { top: calc(var(--hud-top) + 88px); --play-top: 86px; }
  .briar-room-picker { margin: 8px 0 0; width: 220px; }
  .briar-stat-ring { width: 30px; }
  .briar-hud :deep(.briar-stat-strip) { padding-block: 6px; }
  .briar-stat { font-size: 13px; gap: 2px; }
  .briar-character { width: min(85%, 54vh); }
  .briar-stage[data-room="bedroom"] .briar-character { width: min(72%, 45vh); }
}
@media (max-height: 600px) {
  .briar-stat-details { padding-block: 6px 12px; row-gap: 6px; }
  .briar-stat-details li { row-gap: 3px; }
  .briar-stage[data-room="dining-room"] { --floor: min(77%, 100% - var(--nav-space) - 24px); }
}
@media (orientation: landscape) and (max-height: 520px) {
  .briar-view { max-width: 700px; }
  .briar-hud {
    left: max(8px, env(safe-area-inset-left));
    right: 51%;
  }
  .briar-room-picker { margin-inline: auto; }
  .briar-stage {
    inset: 0 0 0 50%;
    --play-top: var(--hud-top);
  }
  .briar-fridge { left: auto; right: 7%; }
  .briar-stage[data-room="dining-room"] .briar-character { left: 40%; }
  .briar-arcade { width: 29%; }
}
@media (prefers-reduced-motion: reduce) {
  .briar-scenery { animation: none; }
  .briar-stage[data-room="bedroom"]::after, :is(.briar-lamp, .briar-fridge, .briar-arcade) img { transition: none; }
}

.bunny-editor {
  --height: min(calc(460px + var(--ion-safe-area-bottom, 0px)), 94dvh);
}

.bunny-name-form {
  display: grid;
  gap: 8px;
  max-width: 470px;
  margin-inline: auto;
  color: var(--dn-ink);
}

.bunny-name-form label, .briar-species-picker legend {
  font-size: 14px;
  font-weight: 700;
}

.bunny-name-form #bunny-name {
  width: 100%;
  min-height: 48px;
  padding: 0 14px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  background: var(--dn-bg);
  color: inherit;
  font: inherit;
  font-size: 1rem;
}

.bunny-name-form #bunny-name:focus-visible, .briar-species-tile:has(input:focus-visible) {
  outline: 2px solid var(--dn-ink);
  outline-offset: 2px;
}

.briar-species-picker { min-inline-size: 0; margin: 10px 0 0; padding: 0; border: 0; }
.briar-species-picker legend { margin-bottom: 8px; padding: 0; }
.briar-species-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.briar-species-tile {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 4px;
  min-width: 0;
  padding: 6px 3px 11px;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  background: var(--dn-bg);
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.briar-species-tile.is-selected {
  border-color: var(--dn-ink);
  box-shadow: inset 0 0 0 1px var(--dn-ink);
  background: var(--dn-accent);
}
.briar-species-tile input {
  position: absolute;
  z-index: 1;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
}
.briar-species-tile input:not(:disabled) { cursor: pointer; }
.briar-species-art {
  display: block;
  width: min(100%, 104px);
  aspect-ratio: 1;
  object-fit: contain;
}
.briar-species-tick {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: var(--dn-ink);
  color: var(--dn-bg);
  font-size: 14px;
}

.bunny-name-form .dn-button-primary {
  margin-top: 12px;
  min-height: 48px;
}

.bunny-name-error {
  margin: 0;
  color: var(--dn-danger);
  font-size: 13px;
}

</style>
