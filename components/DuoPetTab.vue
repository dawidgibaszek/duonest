<template>
  <ion-page class="section-page section-page--pet">
    <ion-header class="ion-no-border" :translucent="true">
      <ion-toolbar>
        <div class="dn-page-header">
          <div class="header-action-row">
            <h1 class="dn-header-title">Zwierzak</h1>
            <div class="briar-header-actions">
              <button type="button" class="dn-header-btn dn-header-btn--soft briar-wardrobe-button" aria-haspopup="dialog" @click="wardrobeOpen = true">
                <ion-icon :icon="shirtOutline" aria-hidden="true" />
                Garderoba
              </button>
              <button type="button" class="dn-header-btn briar-edit-button" aria-label="Edytuj zwierzaka" aria-haspopup="dialog" :disabled="!partnership" @click="openEditor">
                <ion-icon :icon="pencilOutline" aria-hidden="true" />
                <span>Edytuj</span>
              </button>
            </div>
          </div>
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content :fullscreen="true" class="briar-content">
      <main class="briar-view">
        <section class="dn-card briar-home" aria-labelledby="briar-name"
          @pointerdown="startRoomSwipe" @pointermove="moveOverPet" @pointerup="finishRoomSwipe"
          @pointercancel="cancelRoomSwipe" @lostpointercapture="cancelRoomSwipe">
          <div class="briar-identity">
            <div class="briar-name">
              <DuoNestIcon name="pet" tile />
              <h2 id="briar-name" :title="displayName">{{ displayName }}</h2>
            </div>
            <div class="briar-wallet-actions">
              <div class="briar-wallet" role="group" aria-label="Saldo walut">
                <span class="briar-balance" role="img" :aria-label="`Monety: ${formatPetCurrencyFull(wallet.coins)}`"
                  :title="formatPetCurrencyFull(wallet.coins)">
                  <img src="/pet-currencies/coin.webp" alt="" width="22" height="22">
                  <span>{{ formatPetCurrency(wallet.coins) }}</span>
                </span>
                <span class="briar-balance" role="img" :aria-label="`Diamenty: ${formatPetCurrencyFull(wallet.diamonds)}`"
                  :title="formatPetCurrencyFull(wallet.diamonds)">
                  <img src="/pet-currencies/diamond.webp" alt="" width="22" height="22">
                  <span>{{ formatPetCurrency(wallet.diamonds) }}</span>
                </span>
              </div>
              <button type="button" class="briar-shop-button dn-button-preview" aria-label="Otwórz sklep"
                aria-haspopup="dialog" :disabled="!partnership" @click="shopOpen = true">
                <ion-icon :icon="storefrontOutline" aria-hidden="true" />
              </button>
            </div>
          </div>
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
            <img :key="room.id" :src="room.image" class="briar-scenery" alt="" loading="lazy" decoding="async" draggable="false" />
            <div v-if="room.id === 'bedroom'" class="briar-window-sky" aria-hidden="true">
              <span class="briar-window-sun"></span>
              <span class="briar-window-moon"></span>
            </div>
            <span v-if="stats" class="dn-pill briar-mood">
              <ion-icon class="dn-pastel-icon" :data-tone="sleeping ? 'lilac' : 'mint'" :icon="sleeping ? moonOutline : leafOutline" aria-hidden="true" />
              {{ petStatus.label }}
            </span>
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
                :aria-label="`Pogłaszcz zwierzaka: ${displayName}`"
                :disabled="status !== 'ready' || sleeping"
                @click="petBunny"
              >
                <DuoPetCharacter
                  ref="character"
                  :key="`${species}:${characterAttempt}`"
                  :species="species"
                  class="briar-animation"
                  :active="active && (iosWidgetPortrait || (!wardrobeOpen && !shopOpen)) && !editorOpen && !fridgeOpen && !arcadeOpen && !activeGame"
                  :sleeping="sleeping"
                  :mood="petStatus.mood"
                  :dirt="petDirt"
                  :foam="petFoam"
                  :bath-reaction="bathReaction"
                  :outfit="outfit"
                  :outfit-ready="!partnership || wardrobeReady"
                  cache-preview
                  :items="items"
                  @status="status = $event"
                />
                <span class="briar-pet-touch" aria-hidden="true" />
                <span v-if="partnerTouch" class="briar-partner-touch" :style="partnerTouch" aria-hidden="true">
                  <ion-icon :icon="handLeftOutline" />
                </span>
              </button>
            </div>
            <DuoPetBath
              v-if="characterArea"
              :key="species"
              :character="characterArea"
              :foam-position="id => character?.foamPosition(id)"
              :bathroom="active && room.id === 'bathroom'"
              :ready="status === 'ready'"
              :disabled="!stats || sleeping || !!busyAction"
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
              aria-label="Światło w sypialni"
              :aria-pressed="!sleeping"
              :aria-busy="Boolean(busyAction) || bedroomLightingChanging"
              :aria-describedby="lampError ? 'briar-lamp-error' : undefined"
              :disabled="lampDisabled"
              @click="switchLamp"
            >
              <svg class="briar-lamp-art" viewBox="0 0 108 126" aria-hidden="true">
                <defs>
                  <linearGradient id="briar-linen" x2=".95" y2=".22">
                    <stop stop-color="#edbd83"/><stop offset=".37" stop-color="#fff2c7"/>
                    <stop offset=".7" stop-color="#ffe3ad"/><stop offset="1" stop-color="#dfaa76"/>
                  </linearGradient>
                  <linearGradient id="briar-ceramic" x2=".85" y2=".6">
                    <stop stop-color="#fff0dd"/><stop offset=".46" stop-color="#e7c4b2"/><stop offset="1" stop-color="#bc9182"/>
                  </linearGradient>
                </defs>
                <g stroke="#795c4b" stroke-width="2" stroke-linejoin="round">
                  <path d="M48 57h12v23H48z" fill="#b98c60"/>
                  <path d="M42 76q12-6 24 0c-1 10 14 13 13 25-1 11-11 16-25 16s-25-5-25-16c-1-12 14-15 13-25Z" fill="url(#briar-ceramic)"/>
                  <path d="M35 114q19 6 38 0l-2 5q-17 4-34 0Z" fill="#bd9271"/>
                  <g class="briar-lamp-chain">
                    <path d="M77 55v25" fill="none" stroke-width="1.8"/>
                    <circle cx="77" cy="83" r="3.5" fill="#eac28a"/>
                  </g>
                  <path class="briar-lamp-shade" d="M31 15q23-7 46 0l19 45q-4 6-12 4-6 5-14 1-8 5-16 1-8 4-16-1-8 4-14-1-8 2-12-4Z" fill="url(#briar-linen)"/>
                </g>
                <path d="m35 19-13 38m23-40-5 42m23-42 6 42m6-39 12 37" fill="none" stroke="#b18864" stroke-opacity=".35" stroke-linecap="round"/>
                <path d="M57 89a7 7 0 1 0 6 10 8 8 0 0 1-6-10Z" fill="#987253"/>
              </svg>
            </button>
            <template v-if="room.id === 'dining-room'">
              <button type="button" class="briar-fridge dn-button-preview" aria-label="Otwórz lodówkę"
                aria-haspopup="dialog" :disabled="!stats || !!busyAction" @click="openFridge">
                <svg viewBox="0 0 92 128" aria-hidden="true">
                  <defs>
                    <linearGradient id="briar-fridge-enamel" x2=".96" y2=".24">
                      <stop stop-color="#f0f3dc"/><stop offset=".44" stop-color="#dee8ce"/><stop offset="1" stop-color="#b9cfb3"/>
                    </linearGradient>
                  </defs>
                  <g stroke="#746657" stroke-width="1.8" stroke-linejoin="round">
                    <path d="M18 111h11l-2 10h-7zm45 0h11l-2 10h-7z" fill="#ab8974"/>
                    <rect x="9" y="6" width="73" height="110" rx="13" fill="#a6ba9e"/>
                    <path d="M9 21Q9 6 24 6h34q14 0 14 14v18q0 4-4 4H14q-5 0-5-5Z" fill="url(#briar-fridge-enamel)"/>
                    <path d="M9 49q0-4 5-4h54q4 0 4 4v53q0 13-13 13H23q-14 0-14-13Z" fill="url(#briar-fridge-enamel)"/>
                    <g fill="#eacda4">
                      <rect x="15" y="30" width="18" height="5" rx="2.5"/>
                      <rect x="15" y="53" width="18" height="5" rx="2.5"/>
                    </g>
                  </g>
                  <path d="M14 21q0-10 11-10h24m-35 53v32" fill="none" stroke="#fffbed" stroke-width="2" stroke-linecap="round"/>
                  <g transform="rotate(8 51 77)">
                    <path d="M40 64h21v24l-4 3H40Z" fill="#fff4d8" stroke="#b8aa8d" stroke-width="1.2"/>
                    <path d="M53 74q5 1 1 5l-7 5q-1-1 2-8 1-3 4-2Z" fill="#d9996e"/>
                    <path d="m54 74 1-4m0 4 3-2" fill="none" stroke="#789078" stroke-width="2" stroke-linecap="round"/>
                    <circle cx="50" cy="65" r="3" fill="#ca9181" stroke="#a57565"/>
                  </g>
                </svg>
              </button>
              <DuoPetFoodPortion v-if="visiblePortion && characterArea" :key="visiblePortion.id"
                :item="visiblePortion" :character="characterArea" :disabled="status !== 'ready' || sleeping || !!busyAction"
                :live="sharedFood ? petLive.food : undefined"
                :consume="serveFood" @aim="character?.aimAtFood($event)" @put-back="portion = undefined" />
              <span v-if="visiblePortion && !partnerAction && status === 'ready' && !foodError" class="dn-pill briar-room-hint" role="status">
                Przeciągnij porcję na mordkę i puść.
              </span>
            </template>
            <button v-if="room.id === 'game-room'" type="button" class="briar-arcade dn-button-preview"
              aria-label="Otwórz gry" aria-haspopup="dialog" @click="openArcade">
              <img src="/pet-rooms/arcade-cabinet.webp" alt="" draggable="false" />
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
              <div v-if="status !== 'ready'" class="briar-status" :class="{ 'is-loading': status !== 'error' && !(wardrobeLoadFailed && !wardrobeReady) }" role="status">
                <div v-if="status === 'error' || (wardrobeLoadFailed && !wardrobeReady)" class="briar-loading briar-retry">
                  <span>{{ wardrobeLoadFailed && !wardrobeReady ? 'Nie udało się wczytać stroju zwierzaka.' : 'Nie udało się wczytać wyglądu zwierzaka.' }}</span>
                  <button type="button" class="dn-button-secondary" @click="retryCharacter">Spróbuj ponownie</button>
                </div>
                <div v-else class="briar-loading dn-pet-loading">
                  <ion-spinner name="crescent" aria-hidden="true" />
                  Wczytywanie zwierzaka…
                </div>
              </div>
            </Transition>
          </div>
          <span id="briar-room-help" hidden>
            {{ sleeping ? 'Zmiana pokoju obudzi zwierzaka.' : 'Przesuń w lewo lub w prawo albo użyj strzałek, aby zmienić pokój.' }}
          </span>
          <p v-if="room.id === 'bedroom' && lampError" id="briar-lamp-error" class="briar-action-error" role="alert">{{ lampError }}</p>
          <p v-if="room.id === 'bathroom' && cleanError" class="briar-action-error" role="alert">{{ cleanError }}</p>
          <p v-if="room.id === 'dining-room' && portion && status === 'ready' && foodError"
            class="briar-action-error" role="alert">{{ foodError }}</p>

          <div class="briar-room-picker" role="group" aria-label="Wybór pokoju" :aria-busy="bedroomLightingChanging">
            <button
              v-for="(option, index) in rooms"
              :key="option.id"
              type="button"
              class="briar-room-option"
              :aria-pressed="roomIndex === index"
              :disabled="roomNavigationDisabled"
              @click="selectRoom(index)"
            >
              <span class="briar-room-thumb" aria-hidden="true">
                <img :src="option.image" alt="" loading="lazy" decoding="async" />
              </span>
              <span>{{ option.label }}</span>
            </button>
          </div>
        </section>

        <section class="dn-card briar-stats" aria-labelledby="briar-stats-title" :aria-busy="loading">
          <h2 id="briar-stats-title">Statystyki</h2>
          <ul v-if="stats" class="briar-stats-grid" role="list">
            <li v-for="stat in statOptions" :key="stat.id" class="briar-stat" :data-tone="stat.tone" :class="{ 'is-neglected': isNeglected(stat.id, stats[stat.id]) }">
              <div class="briar-stat-top">
                <span class="briar-stat-icon" aria-hidden="true">
                  <ion-icon class="dn-pastel-icon" :data-tone="stat.tone" :icon="stat.icon" />
                </span>
                <span class="briar-stat-value" aria-hidden="true">{{ statPercent.format(stats[stat.id]) }}%</span>
              </div>
              <span class="briar-stat-label">{{ stat.label }}</span>
              <div
                class="briar-stat-track"
                role="meter"
                :aria-label="stat.label"
                :aria-valuemin="stat.id === 'health' ? PET_LIMITS.healthMin : 0"
                :aria-valuemax="PET_LIMITS.full"
                :aria-valuenow="stats[stat.id]"
                :aria-valuetext="`${statPercent.format(stats[stat.id])}%`"
              >
                <span :style="{ width: `${stats[stat.id]}%` }" />
              </div>
            </li>
          </ul>
          <p v-else-if="!syncError" class="briar-stats-message" role="status">Wczytywanie statystyk…</p>
          <template v-if="syncError">
            <p class="briar-stats-message is-error" role="alert">Nie udało się pobrać aktualnego stanu zwierzaka.</p>
            <button type="button" class="dn-button-secondary briar-stats-retry" @click="refresh">Odśwież</button>
          </template>
        </section>
      </main>
    </ion-content>

    <DuoPetFridge v-model:open="fridgeOpen" :partnership-id="partnership?.id" :species="species"
      :coins="wallet.coins" :stock="partnership?.pet_food_stock" :busy="sleeping || !!busyAction || !!sharedFood" @select="chooseFood" />
    <ion-modal id="briar-arcade-modal" :is-open="arcadeOpen" class="dn-form-sheet-modal dn-pastel-sheet briar-arcade-modal"
      :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false"
      aria-labelledby="briar-games-title" @didDismiss="arcadeOpen = false">
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true" />
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <ion-icon class="dn-pastel-icon" data-tone="lilac" :icon="gameControllerOutline" aria-hidden="true" />
              <h2 id="briar-games-title" class="dn-form-sheet-title">Salon gier</h2>
            </div>
            <button type="button" class="dn-form-sheet-close" aria-label="Zamknij gry" @click="arcadeOpen = false">
              <ion-icon :icon="closeOutline" aria-hidden="true" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>
      <ion-content>
        <div class="briar-games-list">
          <button v-for="game in arcadeGames" :key="game.id" type="button" class="dn-card dn-button-preview briar-game-card"
            :data-game="game.id" :class="{ 'has-invitation': showsGameInvitation(game.id) }"
            :aria-label="showsGameInvitation(game.id)
              ? `Dołącz do Duo: ${game.label}. ${waitingPlayerName} czeka. Zużywa ${MEMORY_ENTRY_ENERGY}% energii zwierzaka.`
              : undefined"
            :disabled="openingGame || !canOpenGame(game.id)" @click="openGame(game.id)">
            <span class="briar-game-art" aria-hidden="true" />
            <span class="briar-game-card-copy">
              <strong class="briar-game-card-title">{{ game.label }}</strong>
              <span v-if="showsGameInvitation(game.id)" class="briar-game-invitation">
                <strong>Dołącz do Duo</strong>
                <span>{{ waitingPlayerName }} czeka</span>
              </span>
              <span class="briar-game-details">
                <small v-if="!showsGameInvitation(game.id)">{{ gameCardAction(game.id) }}</small>
                <span class="briar-game-energy">
                  <ion-icon :icon="flashOutline" aria-hidden="true" />
                  {{ MEMORY_ENTRY_ENERGY }}% energii
                </span>
              </span>
              <span v-if="game.id === 'petting' && pettingScores" class="briar-petting-records" aria-label="Rekordy Głaskanki">
                <ion-icon :icon="trophyOutline" aria-hidden="true" />
                <span>Ty <strong>{{ pettingScores[currentUser.id] ?? 0 }}</strong></span>
                <span><span class="briar-petting-record-name">{{ waitingPlayerName }}</span>
                  <strong>{{ pettingScores[partnerUser?.id ?? ''] ?? 0 }}</strong></span>
              </span>
            </span>
            <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
          </button>
          <p v-if="!minigameServerUrl" class="briar-game-unavailable">Serwer gier jest niedostępny w tej wersji aplikacji.</p>
        </div>
      </ion-content>
    </ion-modal>
    <!-- Ionic owns the visibility classes on the modal host. -->
    <ion-modal id="briar-game-modal" :is-open="!!activeGame" class="briar-game-screen" :data-result="gameFinished ? '' : undefined"
      :can-dismiss="canDismissGame" :focus-trap="!confirmState.isOpen"
      :aria-labelledby="gameFinished ? `pet-${activeGame}-result-title` : 'briar-game-title'"
      @willDismiss="acknowledgeClosedResult" @didDismiss="onGameDismissed">
      <ion-header v-if="!gameFinished" class="ion-no-border">
        <ion-toolbar>
          <ion-buttons slot="start">
            <ion-button class="dn-button-preview" fill="clear" aria-label="Wróć do Salonu gier" @click="requestGameExit()">
              <ion-icon slot="icon-only" :icon="chevronBackOutline" aria-hidden="true" />
            </ion-button>
          </ion-buttons>
          <ion-title id="briar-game-title">{{ arcadeGames.find(game => game.id === activeGame)?.label }}</ion-title>
        </ion-toolbar>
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
      @equip="equip"
      @refresh="refreshWardrobe"
    />
    <DuoPetShop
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
      :buying="wardrobeBuying"
      :purchase-error="wardrobePurchaseError"
      @buy="buyAccessory"
      @refresh="refreshWardrobe"
    />

    <ion-modal
      :is-open="editorOpen"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--pet bunny-editor"
      :breakpoints="[0, 1]"
      :initial-breakpoint="1"
      :can-dismiss="canDismissEditor"
      aria-labelledby="bunny-editor-title"
      @didDismiss="editorOpen = false"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="pet" tile />
              <h2 id="bunny-editor-title" class="dn-form-sheet-title">Edytuj zwierzaka</h2>
            </div>
            <button type="button" class="dn-form-sheet-close" aria-label="Zamknij" :disabled="savingPet" @click="editorOpen = false">
              <ion-icon :icon="closeOutline" aria-hidden="true" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>
      <ion-content class="ion-padding">
        <form class="bunny-name-form dn-sheet-section" @submit.prevent="savePet">
          <label for="bunny-name">Imię zwierzaka</label>
          <input
            id="bunny-name"
            v-model="draftName"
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
                <img class="briar-species-art" :src="petPreviewUrls[option.id]" alt="" draggable="false">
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
import { checkmarkOutline, chevronBackOutline, chevronForwardOutline, closeOutline, flashOutline, gameControllerOutline, handLeftOutline, happyOutline, heartOutline, leafOutline, moonOutline, pencilOutline, restaurantOutline, shirtOutline, sparklesOutline, storefrontOutline, trophyOutline, waterOutline } from 'ionicons/icons'
import { useDuoState } from '~/composables/useDuoState'
import { minigameLobbyInvites } from '~/composables/duo/state'
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { useDuoPetCare } from '~/composables/useDuoPetCare'
import { useDuoPetLive } from '~/composables/useDuoPetLive'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { useDuoPetWardrobe } from '~/composables/useDuoPetWardrobe'
import { useConfirm } from '~/composables/useConfirm'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import DuoPetBath from '~/components/DuoPetBath.vue'
import type { PetDirtPatch, PetFoamPatch } from '~/utils/petDirt'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import DuoPetFoodPortion from '~/components/DuoPetFoodPortion.vue'
import DuoPetPlayBall from '~/components/DuoPetPlayBall.vue'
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
const { petPreviewUrls, preloadPetRigs } = usePetRive()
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
const {
  items, outfit, previewOutfit, ownedIds, ready: wardrobeReady, revision: wardrobeRevision, loadFailed: wardrobeLoadFailed,
  saveFailed: wardrobeSaveFailed, saving: wardrobeSaving, buying: wardrobeBuying, purchaseError: wardrobePurchaseError,
  refresh: refreshWardrobe, equip, buy
} = useDuoPetWardrobe(computed(() => props.active), computed(() => wardrobeOpen.value || shopOpen.value))

async function buyAccessory(item: PetWardrobeItem) {
  if (await buy(item)) triggerToast('Dodatek w garderobie.', { type: 'success' })
}

const statOptions = [
  { id: 'hunger', label: 'Najedzenie', icon: restaurantOutline, tone: 'peach' },
  { id: 'hydration', label: 'Nawodnienie', icon: waterOutline, tone: 'sky' },
  { id: 'hygiene', label: 'Higiena', icon: sparklesOutline, tone: 'mint' },
  { id: 'happiness', label: 'Szczęście', icon: happyOutline, tone: 'lilac' },
  { id: 'energy', label: 'Energia', icon: flashOutline, tone: 'periwinkle' },
  { id: 'health', label: 'Zdrowie', icon: heartOutline, tone: 'rose' }
] as const

const statPercent = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const rooms = [
  { id: 'dining-room', label: 'Jadalnia', image: '/pet-rooms/dining-room.webp' },
  { id: 'bathroom', label: 'Łazienka', image: '/pet-rooms/bathroom.webp' },
  { id: 'game-room', label: 'Salon gier', image: '/pet-rooms/game-room.webp' },
  { id: 'bedroom', label: 'Sypialnia', image: '/pet-rooms/bedroom.webp' }
] as const

const {
  stats, sleeping, species, lastCleanAt, cleanedDirt, loading, syncError, busyAction,
  lampError, cleanError, foodError, tickleError, refresh, performCare, saveTickles, savePetSettings
} = useDuoPetCare(computed(() => props.active))
watch(tickleError, (message) => {
  if (message && props.active) triggerToast(message, { type: 'warning' })
})
onMounted(() => { void preloadPetRigs(species.value) })
const displayName = computed(() => petName.value || PET_SPECIES[species.value].label)
const petStatus = computed(() => stats.value ? getPetStatus(stats.value, sleeping.value) : PET_STATUSES.calm)

const roomIndex = ref(0)
const room = computed(() => rooms[roomIndex.value])
const fridgeOpen = ref(false)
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
      ? 'Serwer zapisze wynik i zdobyte monety. Diamenty dostajesz za grę do końca rundy.'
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
  if (savedGameRoom(game)) return 'Sprawdź wynik rundy'
  if (lobby === null) return 'Brak połączenia z serwerem gier'
  if (!lobby && minigameServerUrl) return 'Sprawdzanie poczekalni…'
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

watch(petLive.remoteGesture, (gesture, previous) => {
  if (!gesture || gesture.action === 'stop') {
    if (!petTouch) character.value?.aimAtTickle(null)
    return
  }
  if (status.value !== 'ready' || sleeping.value) return
  if (gesture.action === 'hit' && gesture.x !== undefined && gesture.y !== undefined && gesture.strength !== undefined) {
    character.value?.batAtBall({ x: gesture.x, y: gesture.y, strength: gesture.strength })
  } else if (gesture.action === 'pet') {
    character.value?.trigger('pet')
  } else if (!petTouch && gesture.x !== undefined && gesture.y !== undefined) {
    character.value?.aimAtTickle({ x: gesture.x, y: gesture.y })
    if (gesture.action === 'tickle' && gesture.ts !== previous?.ts) character.value?.trigger('tickle')
  }
})
watch(() => petLive.food.remote, (frame, previous) => {
  if (frame?.phase === 'served' && frame.action && frame.owner !== currentUser.value.id &&
      (previous?.phase !== 'served' || frame.lease !== previous.lease)) {
    character.value?.aimAtFood(null)
    character.value?.trigger(frame.action)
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
        fridgeOpen.value || arcadeOpen.value || activeGame.value || bathReaction.value ||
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
const canTickle = computed(() => props.active && status.value === 'ready' && !sleeping.value && !bathReaction.value &&
  !editorOpen.value && !wardrobeOpen.value && !shopOpen.value && !fridgeOpen.value && !arcadeOpen.value && !activeGame.value)
watch([canTickle, species, () => partnership.value?.id, () => room.value.id], () => {
  suppressPetClick ||= !!petTouch
  petTouch = undefined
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

function openFridge(event: MouseEvent) {
  if (swipedRoom && event.detail > 0) return
  if (!busyAction.value) portion.value = undefined
  fridgeOpen.value = true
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
  triggerToast('Zwierzak jest zbyt zmęczony.', { type: 'warning' })
}

async function chooseFood(item: PetFridge['items'][number]) {
  if (room.value.id !== 'dining-room' || sleeping.value || busyAction.value) return
  fridgeOpen.value = false
  if (!foodCatalog.value.some(food => food.id === item.id)) foodCatalog.value = [...foodCatalog.value, item]
  if (!petLive.available.value) portion.value = item
  else if (!await petLive.offerFood(item.id)) triggerToast('Nie udało się położyć porcji obok zwierzaka.', { type: 'warning' })
}

async function serveFood() {
  const item = visiblePortion.value
  if (!item) return
  const pairId = partnership.value?.id
  const profileId = currentUser.value.id
  const action = (item.effects.hydration ?? 0) > 0 && !item.effects.hunger ? 'drink' : 'feed'
  const consume = async () => {
    if (partnership.value?.id !== pairId || currentUser.value.id !== profileId) return false
    const result = await performCare('food', { foodId: item.id })
    if (!result) return false
    if (props.active && room.value.id === 'dining-room') character.value?.trigger(action)
    if (portion.value?.id === item.id) portion.value = undefined
    return true
  }
  if (sharedFood.value) await petLive.serve(item.id, action, consume)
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
      triggerToast('Zapisano ustawienia zwierzaka', { type: 'love' })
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
.dn-page-header {
  max-width: 720px;
  margin-inline: auto;
  padding-inline: clamp(12px, 4vw, 24px);
}
.dn-header-title { margin: 0; font-size: clamp(26px, 7vw, 34px); }
.briar-header-actions {
  display: flex;
  gap: 6px;
}
.briar-header-actions button { min-height: 44px; border-radius: 999px; }

@media (max-width: 420px) {
  .briar-wardrobe-button {
    padding-inline: 11px;
  }

  .briar-edit-button {
    width: 44px;
    padding: 0;
  }

  .briar-edit-button span {
    display: none;
  }
}

@media (max-width: 360px) {
  .dn-page-header {
    padding-inline: 12px;
  }

  .header-action-row {
    gap: 8px;
  }
}

.briar-content {
  --background: var(--dn-canvas);
  --padding-bottom: calc(105px + env(safe-area-inset-bottom, 0px));
}

.briar-view {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  width: min(100%, 720px);
  margin-inline: auto;
  padding: 10px clamp(12px, 4vw, 24px) 20px;
}

.briar-home,.briar-stats {
  margin: 0;
  padding: clamp(10px, 3vw, 16px);
  border-radius: 28px;
}
.briar-home { display: grid; gap: 12px; }
.briar-identity {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px 10px;
  padding-block: 1px;
}
.briar-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.briar-name h2 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--dn-ink);
  font: 700 clamp(21px, 6vw, 30px) / 1.15 var(--dn-serif);
  letter-spacing: -.025em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.briar-name .nest-icon,
.section-page--pet .dn-form-sheet-title-row > .nest-icon {
  font-size: 20px;
}
.briar-mood {
  position: absolute;
  z-index: 3;
  inset-block-start: 8px;
  inset-inline-start: 8px;
  margin: 0;
  max-width: calc(100% - 16px);
  padding: 5px 8px;
  border: 1px solid var(--dn-line);
  color: var(--dn-accent-ink);
  background: var(--dn-accent);
  font-size: 11px;
  font-weight: 700;
  pointer-events: none;
}
.briar-mood ion-icon { flex: none; font-size: 14px; }
.briar-partner-action {
  position: absolute;
  z-index: 4;
  inset: 8px 8px auto auto;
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

.briar-wallet-actions {
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 6px;
}
.briar-wallet {
  display: flex;
  align-items: center;
  padding: 4px 0;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-bg);
  color: var(--dn-cream-ink);
}
.briar-balance {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 50px;
  padding-inline: 8px;
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.briar-balance + .briar-balance { border-inline-start: 1px solid var(--dn-line); }
.briar-balance img { flex: none; object-fit: contain; }
.briar-shop-button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-cream);
  color: var(--dn-ink);
  font-size: 23px;
}
.briar-shop-button:not(:disabled) { cursor: pointer; }
.briar-shop-button:disabled { opacity: .6; }
.briar-shop-button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }

.briar-stage {
  --briar-lighting-duration: v-bind('`${bedroomLightingDuration}ms`');
  --briar-prop-outline: drop-shadow(1px 0 0 var(--dn-cream)) drop-shadow(-1px 0 0 var(--dn-cream))
    drop-shadow(0 1px 0 var(--dn-cream)) drop-shadow(0 -1px 0 var(--dn-cream));
  position: relative;
  transform: translateZ(0);
  aspect-ratio: 3 / 2;
  min-height: 164px;
  overflow: hidden;
  touch-action: pan-y;
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  background: var(--dn-accent);
}
.briar-stage:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: 2px;
}
.briar-stage[data-room="bedroom"]::after {
  position: absolute;
  z-index: 1;
  inset: 0;
  background: radial-gradient(ellipse at 23% 32%, rgb(200 220 255 / 14%), transparent 57%);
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
  object-fit: cover;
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
  inset: auto 0 -3% 0;
  width: min(70%, 390px);
  margin-inline: auto;
}
.briar-stage[data-room="bedroom"] .briar-scenery {
  object-fit: fill;
  transition: filter 1.6s ease;
}
.briar-stage[data-room="bedroom"] .briar-character {
  width: 58%;
  bottom: 7.8%;
  transition: filter 1.6s ease;
}
.briar-stage.is-dark :is(.briar-scenery, .briar-character) {
  filter: brightness(.58) saturate(.66) sepia(.18) hue-rotate(184deg);
}
/* This mask follows the curtains and the painted hills in the bedroom artwork. */
.briar-window-sky {
  position: absolute;
  left: 8.54167%;
  top: 10%;
  width: 29.375%;
  height: 35%;
  mask: url('~/assets/pet-bedroom-window-mask.png') center / 100% 100% no-repeat;
  overflow: hidden;
  pointer-events: none;
}
.briar-window-sky::before {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 22% 26%, #eee7cb 0 .45%, transparent .8%),
    radial-gradient(circle at 68% 16%, #f8eaca 0 .5%, transparent .85%),
    radial-gradient(circle at 80% 47%, #ddd9ce 0 .45%, transparent .8%),
    radial-gradient(circle at 33% 61%, #f6e8ca 0 .35%, transparent .7%),
    linear-gradient(#29395c, #596c91 70%, #a697a9);
  opacity: 0;
  transition: opacity 1.6s ease;
  content: '';
}
.is-dark .briar-window-sky::before { opacity: 1; }
.briar-window-sun, .briar-window-moon {
  position: absolute;
  left: 37%;
  top: 29%;
  width: 26%;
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
.is-dark .briar-window-sun { transform: translate(40%, 225%) rotate(18deg); transition-delay: 0s; }
.briar-window-moon {
  transform: translate(-42%, 225%) rotate(-24deg);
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
  right: 6%;
  bottom: 7%;
  display: grid;
  justify-items: center;
  width: clamp(70px, 21%, 120px);
  padding: 0;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: var(--dn-cream-ink);
  touch-action: manipulation;
}
.briar-fridge { right: 0; bottom: 9%; width: clamp(84px, 27%, 150px); }
.briar-lamp {
  right: 5%;
  bottom: 44.5%;
  width: 15%;
  min-width: 44px;
  opacity: 1;
  transform: translateZ(0);
}
.briar-arcade { left: 8%; right: auto; bottom: 10%; width: clamp(48px, 22%, 138px); }
.briar-arcade::before {
  content: '';
  position: absolute;
  inset: auto 4% -1% 3%;
  height: 6%;
  border-radius: 50%;
  background: rgb(44 31 28 / 32%);
  filter: blur(2px);
  pointer-events: none;
}
.briar-lamp:not(:disabled), .briar-fridge:not(:disabled), .briar-arcade { cursor: pointer; }
.briar-lamp-art, .briar-fridge svg, .briar-arcade img {
  --lamp-tone: brightness(1) saturate(1);
  position: relative;
  display: block;
  width: 92%;
  overflow: visible;
  filter: var(--lamp-tone) var(--briar-prop-outline);
  transition: filter 280ms ease;
}
.briar-arcade img { width: 100%; height: auto; scale: -1 1; pointer-events: none; }
.briar-fridge svg, .briar-arcade img { transition: transform 160ms ease; }
.briar-fridge:not(:disabled):hover svg, .briar-fridge:focus-visible svg,
.briar-arcade:is(:hover, :focus-visible) img { transform: translateY(-2px); }
.briar-arcade-modal { --height: min(440px, 90dvh); }
.briar-arcade-modal .dn-form-sheet-header ion-toolbar {
  --padding-start: 0;
  --padding-end: 0;
}
.briar-arcade-modal ion-content {
  --padding-start: var(--ion-safe-area-left, 0px);
  --padding-end: var(--ion-safe-area-right, 0px);
}
.briar-arcade-modal .dn-form-sheet-heading,
.briar-games-list {
  width: calc(100% - 32px);
  max-width: 438px;
  margin-inline: auto;
}
.briar-games-list {
  display: grid;
  gap: 10px;
  padding-block: 14px;
}
.briar-game-card {
  display: grid;
  grid-template-columns: clamp(52px, 22%, 76px) minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-height: 84px;
  margin: 0;
  padding: 8px 12px 8px 8px;
  border-color: var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  text-align: start;
}
.briar-game-art {
  min-height: 66px;
  align-self: stretch;
  border-radius: 10px;
  background: var(--dn-cream) var(--briar-game-cover) 75% center / auto 100% no-repeat;
}
.briar-game-card[data-game='memory'] {
  --briar-game-cover: url('~/assets/pet-memory-cover.webp');
}
.briar-game-card[data-game='sudoku'] {
  --briar-game-cover: url('~/assets/pet-sudoku-cover.webp');
}
.briar-game-card[data-game='petting'] {
  --briar-game-cover: url('~/assets/pet-petting-cover.webp');
}
.briar-game-card:not(:disabled) { cursor: pointer; }
.briar-game-card:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.briar-game-card-copy { display: grid; min-width: 0; gap: 5px; line-height: 1.2; }
.briar-game-card-title { font-size: 1rem; font-weight: 850; }
.briar-game-details, .briar-petting-records, .briar-game-invitation {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  color: var(--dn-ink-soft);
  font-size: .75rem;
}
.briar-game-details small { font-size: inherit; }
.briar-petting-records { flex-wrap: nowrap; }
.briar-petting-records > span { display: flex; gap: 3px; min-width: 0; }
.briar-petting-records > span:first-of-type { flex: none; }
.briar-petting-records ion-icon, .briar-game-energy ion-icon { flex: none; font-size: .875rem; }
.briar-petting-records strong { color: var(--dn-ink); font-weight: 850; }
.briar-petting-record-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.briar-game-energy {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-weight: 700;
  white-space: nowrap;
}
.briar-game-card.has-invitation {
  border-color: var(--dn-ink);
  background: var(--dn-cream);
}
.briar-game-invitation strong { color: var(--dn-ink); font-weight: 850; }
.briar-game-invitation > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.briar-game-card > ion-icon { color: var(--dn-ink-soft); font-size: 16px; }
.briar-game-unavailable { margin: 0; color: var(--dn-muted); font-size: .85rem; }
.briar-game-screen {
  --width: 100%;
  --height: 100%;
  --max-width: 100%;
  --max-height: 100%;
  --border-radius: 0;
}
.briar-game-screen[data-result] {
  --width: min(380px, calc(100% - 32px));
  --height: 350px;
  --max-height: calc(100% - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)));
  --border-radius: 24px;
  --background: var(--dn-bg);
}
.briar-game-screen[data-result]:not(:has(.pet-game-result-stats)) { --height: 270px; }
.briar-game-screen[data-result]:not(:has(.pet-game-result-rewards)) { --height: 240px; }
.briar-game-screen[data-result] ion-content { --background: var(--dn-bg); }
.briar-game-screen[data-result] ion-content::part(scroll) {
  display: grid;
  align-items: safe center;
}
.briar-game-screen :is(ion-header, ion-toolbar) {
  --background: transparent;
  background: transparent;
}
.briar-game-screen ion-toolbar {
  padding-top: calc(var(--ion-safe-area-top, 0px) + 10px);
}
.briar-game-screen ion-title {
  font-size: clamp(1.25rem, 5vw, 1.5rem);
  font-weight: 800;
}
.briar-game-screen ion-button {
  --background: transparent;
  --background-hover: transparent;
  --background-focused: transparent;
  --background-activated: transparent;
  --ripple-color: transparent;
  background: transparent;
}
.briar-game-screen ion-button::part(native):focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: -2px;
}
.briar-stage :deep(.briar-room-hint) {
  position: absolute;
  z-index: 2;
  top: 8px;
  left: 50%;
  width: max-content;
  max-width: calc(100% - 16px);
  margin: 0;
  padding: 4px 9px;
  /* Keep the hint on a separate compositing layer above the Rive canvas in WebKit. */
  transform: translate3d(-50%, 0, 0);
  border: 1px solid var(--dn-line);
  background: var(--dn-bg);
  color: var(--dn-cream-ink);
  font-size: 11px;
  font-weight: 700;
  text-align: center;
  pointer-events: none;
}
.briar-stage:has(> .briar-mood) :deep(.briar-room-hint) { top: 40px; }
.briar-lamp-chain { transform-origin: 77px 55px; transition: transform 160ms ease; }
.briar-lamp:not(:disabled):hover .briar-lamp-chain,
.briar-lamp:focus-visible .briar-lamp-chain { transform: rotate(-9deg); }
.briar-lamp:not(:disabled):active .briar-lamp-chain { transform: scaleY(1.18); }
.is-dark .briar-lamp-art { --lamp-tone: brightness(.68) saturate(.65); }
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
.briar-loading {
  padding: 8px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  font-size: 13px;
  font-weight: 700;
}
.briar-loading { display: flex; align-items: center; gap: 7px; }
.briar-status.is-loading { align-items: end; padding-bottom: 8px; }
.briar-status.is-loading .briar-loading { padding: 5px 9px; font-size: .75rem; }
.briar-retry { flex-direction: column; }
.briar-retry button { pointer-events: auto; }
.briar-loading ion-spinner { --color: var(--dn-accent-ink); width: 16px; height: 16px; }
.briar-status-fade-enter-active,
.briar-status-fade-leave-active { transition: opacity .18s ease; }
.briar-status-fade-enter-from,
.briar-status-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .briar-status-fade-enter-active, .briar-status-fade-leave-active { transition: none; }
}

.briar-room-picker {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(3px, 1.4vw, 8px);
}
.briar-room-option {
  --dn-button-surface: var(--dn-button-state, var(--dn-canvas));
  display: grid;
  grid-template-rows: auto 1fr;
  place-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px 4px 6px;
  border: 1px solid var(--dn-line);
  border-radius: 15px;
  font-size: clamp(10px, 3vw, 13px);
  font-weight: 700;
  line-height: 1.2;
}
.briar-room-option[aria-pressed="true"] {
  --dn-button-surface: var(--dn-accent-deep);
  border-color: var(--dn-accent-ink);
}
.briar-room-option:disabled { opacity: .55; }
.briar-room-thumb {
  display: block;
  width: 100%;
  aspect-ratio: 2 / 1;
  overflow: hidden;
  border-radius: 10px;
  background: var(--dn-accent);
}
.briar-room-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.briar-action-error { margin: 0; color: var(--dn-danger); font-size: 13px; }

@media (prefers-reduced-motion: reduce) {
  .briar-scenery { animation: none; }
  .briar-stage[data-room="bedroom"]::after, .briar-lamp-art, .briar-lamp-chain, .briar-fridge svg, .briar-arcade img { transition: none; }
}

.briar-stats h2 {
  margin: 0 0 12px;
  color: var(--dn-ink);
  font: 650 22px / 1.2 var(--dn-serif);
  letter-spacing: -0.025em;
}

.briar-stats-message {
  margin: 10px 0 0;
  color: var(--dn-muted);
  font-size: 13px;
}

.briar-stats-message.is-error {
  color: var(--dn-danger);
}

.briar-stats-retry {
  margin-top: 8px;
}

.briar-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
@media (min-width: 540px) {
  .briar-stats-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (min-width: 820px) {
  .dn-page-header { max-width: 960px; }
  .briar-view {
    width: min(100%, 960px);
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
    align-items: start;
  }
  .briar-stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.briar-stat {
  --stat-tone: var(--dn-icon-rose);
  display: grid;
  gap: 6px;
  padding: 10px 11px 12px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: color-mix(in srgb, var(--stat-tone) 9%, var(--dn-bg));
}
.briar-stat[data-tone="peach"] { --stat-tone: var(--dn-icon-peach); }
.briar-stat[data-tone="sky"] { --stat-tone: var(--dn-icon-sky); }
.briar-stat[data-tone="mint"] { --stat-tone: var(--dn-icon-mint); }
.briar-stat[data-tone="lilac"] { --stat-tone: var(--dn-icon-lilac); }
.briar-stat[data-tone="periwinkle"] { --stat-tone: var(--dn-icon-periwinkle); }

.briar-stat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.briar-stat-icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--stat-tone) var(--dn-tint-share), var(--dn-bg));
  color: var(--dn-cream-ink);
  font-size: 17px;
}

.briar-stat-value {
  color: var(--dn-cream-ink);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.briar-stat-label {
  color: var(--dn-ink);
  font-size: 13px;
  font-weight: 700;
}

.briar-stat-track {
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--stat-tone) var(--dn-tint-share), var(--dn-bg));
}

.briar-stat-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: color-mix(in srgb, var(--stat-tone) 74%, var(--dn-ink));
  transition: width 240ms ease-out;
}

.briar-stat.is-neglected {
  border-color: color-mix(in srgb, var(--dn-danger) 24%, var(--dn-cream-deep));
}

.briar-stat.is-neglected .briar-stat-value {
  color: var(--dn-danger);
}

.briar-stat.is-neglected .briar-stat-track span {
  background: color-mix(in srgb, var(--dn-danger) 76%, var(--dn-cream-ink));
}

@media (prefers-reduced-motion: reduce) {
  .briar-stat-track span {
    transition: none;
  }
}

.bunny-editor {
  --height: min(475px, 100%);
}

.bunny-name-form {
  display: grid;
  gap: 10px;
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
  background: var(--dn-field);
  color: inherit;
  font: inherit;
}

.bunny-name-form #bunny-name:focus-visible, .briar-species-tile:has(input:focus-visible) {
  outline: 2px solid var(--dn-ink);
  outline-offset: 2px;
}

.briar-species-picker { min-inline-size: 0; margin: 2px 0 0; padding: 0; border: 0; }
.briar-species-picker legend { margin-bottom: 8px; padding: 0; }
.briar-species-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 116px), 1fr)); gap: 8px; }
.briar-species-tile {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 4px;
  min-width: 0;
  padding: 5px 8px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-field);
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.briar-species-tile.is-selected {
  border-color: var(--dn-accent-ink);
  box-shadow: inset 0 0 0 1px var(--dn-accent-ink);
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
  border-radius: 6px;
  background: var(--dn-accent-ink);
  color: var(--dn-bg);
  font-size: 14px;
}

.bunny-name-form .dn-button-primary {
  margin-top: 6px;
}

.bunny-name-error {
  margin: 0;
  color: var(--dn-danger);
  font-size: 13px;
}

@media (min-width: 680px) {
  .briar-view {
    grid-template-columns: 1.12fr 1fr;
    gap: 24px;
    padding-top: 18px;
  }

  .briar-character {
    width: min(100%, 400px);
  }

  .briar-stats {
    align-self: start;
  }
}
</style>
