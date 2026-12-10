<template>
  <Teleport defer to="ion-app">
    <ion-modal
      :is-open="isOpen"
      mode="ios"
      class="nest-settings-modal"
      aria-labelledby="nest-settings-title"
      @willPresent="handleSettingsWillPresent"
      @didPresent="handleSettingsPresent"
      @didDismiss="handleSettingsDismiss"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <h2 id="nest-settings-title" class="dn-form-sheet-title">Ustawienia</h2>
            <button type="button" class="dn-form-sheet-close" aria-label="Zamknij ustawienia" @click="emit('close')">
              <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
            </button>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="nest-settings-content">
        <div class="nest-settings-stack">
          <button type="button" class="settings-entry settings-profile" @click="openEditProfileModal">
            <span class="settings-avatar" aria-hidden="true">
              <img v-if="ownAvatarImage && !myAvatarImgError" :src="ownAvatarImage" alt="" class="rl-avatar-img" @error="myAvatarImgError = true" />
              <DuoNestIcon v-else name="settings-profile" />
            </span>
            <span class="settings-entry-copy">
              <strong>{{ currentUser.name?.trim() || 'Twój profil' }}</strong>
              <span>Edytuj profil</span>
            </span>
            <ion-icon :icon="ioniconsChevronForwardOutline" class="settings-entry-arrow" aria-hidden="true" />
          </button>
          <button type="button" class="settings-entry settings-tabs" @click="isFeatureSettingsOpen = true">
            <DuoNestIcon name="shortcuts" tile />
            <span class="settings-entry-copy">
              <strong>Twoje zakładki</strong>
              <span>Personalizacja aplikacji</span>
            </span>
            <ion-icon :icon="ioniconsChevronForwardOutline" class="settings-entry-arrow" aria-hidden="true" />
          </button>
          <!-- NEST -->
          <section class="rl-section">
            <div class="rl-section-head">
              <h3 class="rl-section-title"><DuoNestIcon name="summary" tile />Gniazdko</h3>
            </div>

            <label class="rl-label">Nazwa</label>
            <div class="rl-field">
              <ion-input aria-label="Nazwa gniazdka"
                v-model="nestNameInput" maxlength="60"
                placeholder="np. Nasze Ciepłe Gniazdko"
                class="rl-input"
                :clear-input="true"
              />
            </div>
            <div class="rl-chips rl-chips--wrap">
              <button
                v-for="sugg in nestNameSuggestions"
                :key="sugg"
                type="button"
                class="dn-filter-chip"
                :class="{ active: nestNameInput === sugg }"
                @click="nestNameInput = sugg"
              >
                {{ sugg }}
              </button>
            </div>

            <label class="rl-label">Data rocznicy</label>
            <div class="rl-field">
              <ion-input aria-label="Data rocznicy" type="date" v-model="anniversaryInput" class="rl-input rl-input--date" />
            </div>
            <p class="rl-hint">
              <template v-if="anniversaryInput">Razem od {{ formattedAnniversaryDisplay }} · {{ daysTogether }} dni</template>
              <template v-else>Data pierwszej randki lub ślubu - od niej liczymy Wasze dni</template>
            </p>

            <button type="button" class="dn-button-primary rl-full-btn" @click="handleSaveNestSettings">
              Zapisz
            </button>
          </section>

          <section v-if="partnership" class="rl-section">
            <div class="rl-section-head">
              <h3 class="rl-section-title"><DuoNestIcon name="location" tile />Lokalizacja</h3>
              <span class="rl-status" :class="{ 'is-on': isLocationStatusOn }">{{ locationStatusLabel }}</span>
            </div>
            <p class="rl-desc">Zezwól na pobieranie swojej pozycji w parze.</p>
            <p v-if="locationSharingError" class="rl-banner rl-banner--error" role="status">{{ locationSharingError }}</p>

            <div class="rl-row rl-row--card rl-loc-card" :class="{ 'rl-loc-card--cream': isLocationAttentionNeeded }">
              <span class="rl-row-icon">
                <ion-icon :icon="isLocationAttentionNeeded ? ioniconsAlertCircleOutline : ioniconsCheckmarkCircleOutline" aria-hidden="true" />
              </span>
              <span class="rl-loc-copy">
                <span class="rl-loc-title">{{ locationModeInfo.title }}</span>
                <span class="rl-loc-sub">{{ locationModeInfo.sub }}</span>
                <span v-if="deadlineLabel" class="rl-loc-sub">Udostępnianie do {{ deadlineLabel }}</span>
              </span>
            </div>

            <div class="rl-loc-actions">
              <button v-if="canStopLocationSharing" type="button" class="dn-button-secondary rl-full-btn"
                :disabled="locationSharingStopping || locationSharingStarting" @click="stopLocationFromSettings">
                {{ locationSharingStopping ? 'Zatrzymywanie…' : pendingStop && !isLocationSharing ? 'Ponów usunięcie odczytu' : 'Zatrzymaj udostępnianie lokalizacji' }}
              </button>
              <button v-else-if="canStartLocation || isMobileUiPreview" type="button" class="dn-button-primary rl-full-btn"
                :disabled="!canStartLocation || locationSharingStarting" @click="startSharing">
                <ion-icon :icon="ioniconsLocationOutline" aria-hidden="true" />
                {{ locationSharingStarting ? 'Włączanie…' : 'Włącz udostępnianie' }}
              </button>

              <button v-if="canRetryFirstFix" type="button" class="dn-button-secondary rl-full-btn"
                :disabled="locationSharingStarting || locationSharingStopping" @click="retryFirstFix">
                Ponów odczyt mojej pozycji
              </button>
              <button v-if="canStartLocation || isMobileUiPreview" type="button" class="dn-button-secondary rl-full-btn"
                :disabled="!canStartLocation" @click="openSystemLocationSettings">
                <ion-icon :icon="ioniconsSettingsOutline" aria-hidden="true" />
                {{ isMobileUiPreview ? 'Ustawienia lokalizacji w telefonie' : locationSettingsButtonLabel }}
              </button>
              <DuoLocationHistoryAccess :enabled="isOpen" button-class="dn-button-secondary rl-full-btn" />
            </div>
          </section>

          <!-- NOTIFICATIONS -->
          <section class="rl-section">
            <div class="rl-section-head">
              <h3 class="rl-section-title"><DuoNestIcon name="settings-notifications" tile />Powiadomienia</h3>
              <span class="rl-status" :class="{ 'is-on': isMasterPushChecked && (!isPushNativeApp || nativeRegistered) }">
                <template v-if="pushPermission === 'denied'">Zablokowane</template>
                <template v-else-if="isPushSubscribing">Łączenie</template>
                <template v-else-if="isMasterPushChecked && isPushNativeApp && !nativeRegistered">Wymaga ponowienia</template>
                <template v-else-if="isMasterPushChecked">Aktywne</template>
                <template v-else-if="pushPermission === 'granted'">Wyłączone</template>
                <template v-else>Wymaga zgody</template>
              </span>
            </div>

            <div class="rl-list">
              <div class="rl-toggle-row rl-toggle-row--main">
                <span class="rl-row-body">
                  <span class="rl-row-title">Na tym urządzeniu</span>
                  <span class="rl-row-sub">Wiadomości i aktywność {{ partnerDopelniacz.toLowerCase() }}</span>
                </span>
                <ion-toggle
                  aria-label="Powiadomienia na tym urządzeniu"
                  :checked="isMasterPushChecked"
                  :disabled="!isPushSupported || isPushSubscribing || isTestingPush || isTogglingMasterPush"
                  @ionChange="handleMasterPushToggle($event)"
                />
              </div>
            </div>

            <div v-if="pushPermission === 'denied'" class="rl-banner rl-banner--error">
              <template v-if="isPushNativeApp">Powiadomienia są wyłączone dla DuoNest. Otwórz Ustawienia iOS → Powiadomienia → DuoNest → Zezwalaj na powiadomienia.</template>
              <template v-else>Powiadomienia są zablokowane w przeglądarce. Kliknij ikonę kłódki obok adresu strony → Uprawnienia → Powiadomienia → Zezwól, a potem odśwież stronę.</template>
            </div>

            <button
              v-if="isPushSupported ? pushPermission !== 'denied' && (!isMasterPushChecked || (isPushNativeApp && !nativeRegistered)) : isMobileUiPreview"
              type="button"
              class="dn-button-primary rl-full-btn"
              :disabled="!isPushSupported || isPushSubscribing || isTestingPush"
              @click="requestPushPermission()"
            >
              {{ isMasterPushChecked ? 'Ponów rejestrację' : 'Zezwól na powiadomienia' }}
            </button>

            <DuoNestDisclosure class="settings-inline-disclosure settings-notification-options" label="Rodzaje powiadomień">
              <div class="rl-list">
                <div
                  v-for="row in [
                    { key: 'nudges', icon: 'gestures', title: 'Gesty', desc: 'Buziaki, uściski i czułości' },
                    { key: 'mood', icon: 'mood', title: `Nastrój ${partnerDopelniacz.toLowerCase()}`, desc: 'Zmiana samopoczucia i notatki' },
                    { key: 'calendar', icon: 'calendar', title: 'Terminarz', desc: 'Nowe plany i przypomnienia' },
                    { key: 'shopping', icon: 'shopping', title: 'Zakupy', desc: 'Nowe produkty na liście' },
                    { key: 'tasks', icon: 'tasks', title: 'Zadania', desc: 'Ukończone obowiązki i punkty' },
                    { key: 'meals', icon: 'meals', title: 'Obiady', desc: 'Menu i nowe propozycje dań' },
                    { key: 'wishlist', icon: 'wishlist', title: 'Lista życzeń', desc: 'Nowe marzenia (niespodzianki zostają tajne)' },
                    { key: 'savings', icon: 'savings', title: 'Skarbonki', desc: 'Wpłaty, wypłaty i nowe cele' },
                    { key: 'minigames', icon: 'minigames', title: 'Minigry', desc: 'Zaproszenia push do poczekalni' },
                    { key: 'partnerOnline', icon: 'settings-profile', title: `Wejście ${partnerDopelniacz.toLowerCase()}`, desc: `Gdy ${partnerTitle.toLowerCase()} otwiera DuoNest` },
                    { key: 'sound', icon: 'settings-sound', title: 'Dźwięk', desc: 'Sygnał przy powiadomieniu' },
                    { key: 'vibrate', icon: 'settings-vibration', title: 'Wibracja', desc: 'Impuls haptyczny' }
                  ].filter(row => !isPushNativeApp || (row.key !== 'vibrate' && row.key !== 'partnerOnline'))"
                  :key="row.key"
                  class="rl-toggle-row"
                >
                  <DuoNestIcon :name="row.icon" tile />
                  <span class="rl-row-body">
                    <span class="rl-row-title">{{ row.title }}</span>
                    <span class="rl-row-sub">{{ row.desc }}</span>
                  </span>
                  <ion-toggle :aria-label="`Powiadomienia: ${row.title}`"
                    :checked="(pushSettings as any)[row.key]"
                    @ionChange="runToggle($event, () => togglePushCategory(row.key as any, $event.detail?.checked), () => (pushSettings as any)[row.key])"
                  />
                </div>
              </div>

              <button
                type="button"
                class="dn-button-secondary rl-full-btn"
                :disabled="!isMasterPushChecked || isPushSubscribing || isTestingPush || isTogglingMasterPush"
                @click="sendTestNotification()"
              >
                {{ isTestingPush ? 'Wysyłanie…' : 'Wyślij testowe powiadomienie' }}
              </button>
            </DuoNestDisclosure>
          </section>

          <section v-if="isMobileUiPreview || diagnostics.available || usageAnalytics.available" class="rl-section">
            <div class="rl-section-head">
              <h3 class="rl-section-title"><DuoNestIcon name="settings-privacy" tile />Prywatność</h3>
            </div>
            <p v-if="isMobileUiPreview" class="rl-desc">Te zgody możesz zmienić w aplikacji mobilnej.</p>
            <div class="rl-list">
              <div v-if="diagnostics.available || isMobileUiPreview" class="rl-toggle-row">
                <span class="rl-row-body">
                  <span class="rl-row-title">Wysyłaj raporty diagnostyczne</span>
                  <span class="rl-row-sub">Pomóż nam poprawiać wydajność DuoNest. Raporty nie zawierają treści z aplikacji ani danych konta.</span>
                </span>
                <ion-toggle
                  aria-label="Wysyłaj raporty diagnostyczne"
                  :checked="diagnostics.enabled.value"
                  :disabled="!diagnostics.available || diagnosticsSaving"
                  @ionChange="handleDiagnosticsToggle"
                />
              </div>
              <p v-if="diagnostics.available && diagnosticsError" class="rl-error" role="alert">{{ diagnosticsError }}</p>
              <div v-if="usageAnalytics.available || isMobileUiPreview" class="rl-toggle-row">
                <span class="rl-row-body">
                  <span class="rl-row-title">Udostępniaj statystyki użycia</span>
                  <span class="rl-row-sub">Pomóż nam rozwijać najczęściej używane funkcje. Treści i dane konta nie są przesyłane.</span>
                </span>
                <ion-toggle
                  aria-label="Udostępniaj statystyki użycia"
                  :checked="usageAnalytics.enabled.value"
                  :disabled="!usageAnalytics.available || usageAnalytics.saving.value"
                  @ionChange="handleAnalyticsToggle"
                />
              </div>
              <p v-if="usageAnalytics.available && analyticsError" class="rl-error" role="alert">{{ analyticsError }}</p>
            </div>
          </section>

          <!-- PAIR -->
          <section class="rl-section">
            <div class="rl-section-head">
              <h3 class="rl-section-title"><DuoNestIcon name="gestures" tile />Para</h3>
              <span v-if="partnership" class="rl-status is-on">Połączono</span>
            </div>
            <p v-if="partnership && partnerUser" class="rl-desc">Połączone konto · <strong>{{ partnerDisplayName }}</strong></p>
            <p v-else-if="!partnership" class="rl-desc">Udostępnij swój kod lub wpisz kod z drugiego konta.</p>

            <div class="rl-code">
              <span class="rl-code-label">Twój kod</span>
              <span class="rl-code-text">{{ currentUser.pairing_code }}</span>
              <button type="button" class="rl-code-copy" @click="copyPairingCode">
                <ion-icon :icon="ioniconsCopyOutline" />
                <span>{{ copyStatus }}</span>
              </button>
            </div>

            <template v-if="!partnership">
              <label class="rl-label">Kod parowania</label>
              <div class="rl-inline-form">
                <ion-input aria-label="Kod parowania" v-model="inputPartnerCode" placeholder="np. 8K4P2QZ" class="rl-input" :maxlength="15" />
                <button type="button" class="dn-button-primary rl-inline-btn" :disabled="!inputPartnerCode.trim()" @click="handlePairWithCode">
                  Połącz
                </button>
              </div>
              <p v-if="pairingError" class="rl-error">{{ pairingError }}</p>
            </template>
            <DuoNestDisclosure class="settings-inline-disclosure">
              <template #summary>
                <DuoNestIcon name="settings-privacy" />
                <span>{{ partnership ? 'Bezpieczeństwo w parze' : 'Bezpieczeństwo' }}</span>
              </template>
              <DuoCommunitySafety :partnership-id="partnership?.id" />
              <button v-if="partnership" type="button" class="dn-button-link rl-danger-link settings-pair-disconnect" @click="handleDisconnect">
                <ion-icon :icon="ioniconsUnlinkOutline" aria-hidden="true" />
                Rozłącz konto pary
              </button>
            </DuoNestDisclosure>
            <p class="rl-desc pair-help">W sprawie DuoNest napisz na <a href="mailto:kontakt@duonestapp.pl">kontakt@duonestapp.pl</a>.</p>
          </section>

          <!-- ACCOUNT -->
          <section class="rl-section">
            <div class="rl-section-head">
              <h3 class="rl-section-title"><DuoNestIcon name="settings-account" tile />Konto</h3>
            </div>
            <p class="rl-desc">{{ currentUser.email || currentUser.name || 'Użytkownik' }}</p>

            <div class="rl-list">
              <button type="button" class="rl-toggle-row rl-nav-row" :aria-expanded="isPasswordChangeOpen" @click="togglePasswordChangeForm">
                <span class="rl-row-icon rl-row-icon--sm"><ion-icon :icon="ioniconsLockClosedOutline" /></span>
                <span class="rl-row-body"><span class="rl-row-title">Zmień hasło</span></span>
                <ion-icon :icon="isPasswordChangeOpen ? ioniconsChevronUpOutline : ioniconsChevronDownOutline" class="rl-chevron" />
              </button>
            </div>

            <transition name="expand">
              <form v-if="isPasswordChangeOpen" class="rl-pwd-form" @submit.prevent="handleChangePassword">
                <div class="rl-pwd-field">
                  <input
                    v-model="currentPasswordInput" maxlength="4096"
                    :type="showCurrentPassword ? 'text' : 'password'"
                    placeholder="Obecne hasło"
                    class="rl-native-input"
                    autocomplete="current-password"
                    required
                  />
                  <button type="button" class="rl-eye" tabindex="-1" @click="showCurrentPassword = !showCurrentPassword">
                    <ion-icon :icon="showCurrentPassword ? ioniconsEyeOffOutline : ioniconsEyeOutline" />
                  </button>
                </div>
                <div class="rl-pwd-field">
                  <input
                    v-model="newPasswordInput" maxlength="4096"
                    :type="showNewPassword ? 'text' : 'password'"
                    placeholder="Nowe hasło (min. 6 znaków)"
                    class="rl-native-input"
                    autocomplete="new-password"
                    minlength="6"
                    required
                  />
                  <button type="button" class="rl-eye" tabindex="-1" @click="showNewPassword = !showNewPassword">
                    <ion-icon :icon="showNewPassword ? ioniconsEyeOffOutline : ioniconsEyeOutline" />
                  </button>
                </div>
                <div class="rl-pwd-field">
                  <input
                    v-model="confirmNewPasswordInput" maxlength="4096"
                    :type="showConfirmNewPassword ? 'text' : 'password'"
                    placeholder="Powtórz nowe hasło"
                    class="rl-native-input"
                    autocomplete="new-password"
                    minlength="6"
                    required
                  />
                  <button type="button" class="rl-eye" tabindex="-1" @click="showConfirmNewPassword = !showConfirmNewPassword">
                    <ion-icon :icon="showConfirmNewPassword ? ioniconsEyeOffOutline : ioniconsEyeOutline" />
                  </button>
                </div>

                <div v-if="changePasswordError" class="rl-banner rl-banner--error">{{ changePasswordError }}</div>
                <div v-if="changePasswordSuccess" class="rl-banner">{{ changePasswordSuccess }}</div>

                <div class="rl-btn-row">
                  <button type="button" class="dn-button-secondary" :disabled="isChangingPassword" @click="cancelPasswordChange">Anuluj</button>
                  <button type="submit" class="dn-button-primary" :disabled="isChangingPassword || !isPasswordFormValid">
                    <ion-spinner v-if="isChangingPassword" name="crescent" />
                    <span v-else>Zapisz hasło</span>
                  </button>
                </div>
              </form>
            </transition>

            <button type="button" class="dn-button-secondary rl-full-btn rl-signout" @click="handleSignOut">
              <ion-icon :icon="ioniconsPowerOutline" />
              <span>Wyloguj się</span>
            </button>
          </section>

          <section class="rl-section" :aria-labelledby="sessionsTitleId">
            <div class="rl-section-head">
              <h3 :id="sessionsTitleId" ref="sessionsTitle" class="rl-section-title" tabindex="-1">
                <span class="rl-row-icon rl-row-icon--sm" aria-hidden="true"><ion-icon :icon="ioniconsDesktopOutline" /></span>
                Sesje
              </h3>
            </div>
            <p v-if="sessionsLoading" class="rl-desc" role="status">Wczytywanie sesji…</p>
            <div v-else-if="sessionsLoadError">
              <p class="rl-banner rl-banner--error" role="alert">Nie udało się wczytać sesji.</p>
              <button type="button" class="dn-button-secondary" @click="refreshAccountSessions">Spróbuj ponownie</button>
            </div>
            <template v-else>
              <p v-if="sessionEndError" class="rl-banner rl-banner--error" role="alert">{{ sessionEndError }}</p>
              <p v-if="accountSessions.length === 0" class="rl-desc">Brak aktywnych sesji.</p>
              <ul v-else class="rl-list rl-session-list" role="list">
                <li v-for="session in accountSessions" :key="session.id" class="rl-toggle-row rl-session-row">
                  <span class="rl-row-icon rl-row-icon--sm" aria-hidden="true"><ion-icon :icon="sessionDevices[session.kind].icon" /></span>
                  <div class="rl-row-body">
                    <strong class="rl-row-title">{{ session.name }}</strong>
                    <span class="rl-row-sub">
                      {{ sessionDevices[session.kind].label }}<template v-if="session.id === currentAccountSessionId"> · To urządzenie</template>
                    </span>
                    <span class="rl-row-sub">Ostatnia aktywność
                      <time :datetime="new Date(session.lastActiveAt).toISOString()">{{ sessionDateFormat.format(session.lastActiveAt) }}</time>
                    </span>
                  </div>
                  <button
                    type="button"
                    class="dn-button-secondary rl-session-end"
                    :disabled="endingSessionId !== null"
                    :aria-label="'Zakończ sesję na urządzeniu ' + session.name"
                    @click="handleEndAccountSession(session)"
                  >
                    {{ endingSessionId === session.id ? 'Kończenie…' : 'Zakończ' }}
                  </button>
                </li>
              </ul>
            </template>
          </section>
          <DuoLegalLinks />
        </div>
      </ion-content>
    </ion-modal>

    <ion-modal
      :is-open="isEditProfileModalOpen"
      @didDismiss="closeEditProfileModal"
      class="dn-form-sheet-modal nest-profile-modal"
      aria-labelledby="nest-profile-title"
      :expand-to-scroll="false"
      :breakpoints="[0, 0.92, 1]"
      :initial-breakpoint="0.92"
      :handle="true"
      data-no-swipe="true"
    >
      <div class="rl-profile-modal-layout">
        <ion-header class="dn-form-sheet-header ion-no-border">
          <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
          <ion-toolbar>
            <div class="dn-form-sheet-heading">
              <h2 id="nest-profile-title" class="dn-form-sheet-title">Twój profil</h2>
              <button type="button" class="dn-form-sheet-close" @click="closeEditProfileModal" aria-label="Zamknij">
                <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
              </button>
            </div>
          </ion-toolbar>
        </ion-header>

        <div class="ion-content-scroll-host rl-profile-scroll">
          <div class="nest-settings-stack">
            <section class="rl-section rl-profile-identity">
              <div class="rl-avatar-editor">
                <span class="rl-avatar-preview" :style="{ backgroundColor: selectedCustomColor, color: isLightColor(selectedCustomColor) ? 'var(--dn-ink)' : 'var(--dn-bg)' }" aria-hidden="true">
                  <img
                    v-if="ownAvatarImage && !myAvatarImgError"
                    :src="ownAvatarImage"
                    alt=""
                    class="rl-avatar-img"
                    @error="myAvatarImgError = true"
                  />
                  <span v-else>{{ (editProfileForm.name || currentUser.name || 'T').charAt(0).toUpperCase() }}</span>
                </span>
                <div class="rl-avatar-actions">
                  <h3 class="rl-section-title">Zdjęcie profilowe</h3>
                  <input
                    ref="avatarFileInputRef"
                    type="file"
                    :accept="AVATAR_ACCEPT"
                    class="rl-avatar-file-input"
                    tabindex="-1"
                    @change="handleAvatarFileChange"
                  />
                  <p class="rl-avatar-hint">Popularne formaty zdjęć · do {{ AVATAR_MAX_FILE_MB }} MB</p>
                  <div class="rl-avatar-btns">
                    <button
                      type="button"
                      class="dn-button-secondary rl-avatar-btn"
                      :disabled="isUploadingAvatar || isRemovingAvatar"
                      @click="triggerAvatarPicker"
                    >
                      <ion-spinner v-if="isUploadingAvatar" name="crescent" />
                      <template v-else>
                        <ion-icon :icon="ioniconsCameraOutline" aria-hidden="true" />
                        <span>{{ currentUser.avatar_url ? 'Zmień zdjęcie' : 'Dodaj zdjęcie' }}</span>
                      </template>
                    </button>
                    <button
                      v-if="currentUser.avatar_url"
                      type="button"
                      class="dn-button-secondary rl-avatar-btn rl-avatar-btn--danger"
                      :disabled="isUploadingAvatar || isRemovingAvatar"
                      @click="handleRemoveAvatar"
                    >
                      <ion-spinner v-if="isRemovingAvatar" name="crescent" />
                      <template v-else>
                        <ion-icon :icon="ioniconsTrashOutline" aria-hidden="true" />
                        <span>Usuń</span>
                      </template>
                    </button>
                  </div>
                </div>
              </div>
              <p v-if="avatarError" class="rl-error" role="alert">{{ avatarError }}</p>

              <label class="rl-label">Imię lub pseudonim</label>
              <div class="rl-field">
                <ion-input aria-label="Imię lub pseudonim" v-model="editProfileForm.name" maxlength="60" placeholder="np. Dawid, Kasia..." class="rl-input" :clear-input="true" />
              </div>
            </section>

            <!-- ACCENT COLOUR -->
            <section class="rl-section">
              <div class="rl-section-head">
                <h3 class="rl-section-title"><DuoNestIcon name="profile-color" tile />Twój kolor</h3>
              </div>
              <p class="rl-desc">Wyróżnia Twój awatar i wszystko, co przypisane do Ciebie.</p>

              <div class="rl-swatches" data-no-swipe>
                <button
                  v-for="c in quickColorInspirations"
                  :key="c.hex"
                  type="button"
                  class="rl-swatch-dot dn-button-preview"
                  :aria-pressed="selectedPreset?.hex === c.hex"
                  :style="{ backgroundColor: c.hex }"
                  :aria-label="c.label"
                  @click="handleSelectInspiration(c.hex)"
                ></button>
              </div>

              <DuoProfileColorPicker
                class="rl-custom-color"
                :model-value="selectedCustomColor"
                :selected="!selectedPreset"
                :disabled="isSavingColor || isSavingProfile"
                @update:model-value="syncPickerFromHex"
              />

              <div class="rl-color-top">
                <div class="rl-hex">
                  <span class="rl-hex-hash">#</span>
                  <input
                    type="text"
                    class="rl-hex-input"
                    :value="selectedCustomColor.replace('#', '').toUpperCase()"
                    @input="handleHexInput"
                    placeholder="HEX"
                    aria-label="Kod koloru HEX"
                    maxlength="6"
                  />
                </div>
                <button
                  type="button"
                  class="dn-button-primary rl-color-save"
                  :disabled="isSavingColor"
                  @click="handleSaveCustomColor"
                >
                  <ion-spinner v-if="isSavingColor" name="crescent" />
                  <span v-else>Zapisz</span>
                </button>
              </div>

              <DuoNestDisclosure class="settings-inline-disclosure rl-color-details" label="Dostosuj odcień">
                <div class="rl-slider">
                  <div class="rl-slider-head"><span>Odcień</span><span>{{ pickerHue }}°</span></div>
                  <input type="range" min="0" max="360" step="1" v-model.number="pickerHue"
                    class="duo-color-range hue-range" aria-label="Odcień" @input="exactPickerColor = null" />
                </div>
                <div class="rl-slider">
                  <div class="rl-slider-head"><span>Nasycenie</span><span>{{ pickerSaturation }}%</span></div>
                  <input
                    type="range" min="5" max="100" step="1" v-model.number="pickerSaturation"
                    class="duo-color-range"
                    aria-label="Nasycenie"
                    @input="exactPickerColor = null"
                    :style="{ background: `linear-gradient(to right, hsl(${pickerHue}, 5%, ${pickerLightness}%), hsl(${pickerHue}, 100%, ${pickerLightness}%))` }"
                  />
                </div>
                <div class="rl-slider">
                  <div class="rl-slider-head"><span>Jasność</span><span>{{ pickerLightness }}%</span></div>
                  <input
                    type="range" min="10" max="90" step="1" v-model.number="pickerLightness"
                    class="duo-color-range"
                    aria-label="Jasność"
                    @input="exactPickerColor = null"
                    :style="{ background: `linear-gradient(to right, #000000 0%, hsl(${pickerHue}, ${pickerSaturation}%, 50%) 50%, #ffffff 100%)` }"
                  />
                </div>
              </DuoNestDisclosure>
            </section>

            <DuoNestDisclosure class="rl-section rl-language">
              <template #summary>
                <DuoNestIcon name="profile-language" tile />
                <span class="rl-language-labels">
                  <strong>Płeć i forma językowa</strong>
                  <span>{{ selectedGenderOption?.label || 'Płeć niepodana' }} · {{ selectedProfileGrammarLabel }}</span>
                </span>
              </template>
              <div class="rl-language-body" data-no-swipe>
                <fieldset class="rl-language-group">
                  <legend>Płeć <span>(opcjonalnie)</span></legend>
                  <div class="rl-gender-grid">
                    <button
                      v-for="option in GENDER_OPTIONS"
                      :key="option.value"
                      type="button"
                      class="rl-language-option rl-gender-btn"
                      :aria-pressed="editProfileForm.gender === option.value"
                      @click="editProfileForm.gender = editProfileForm.gender === option.value ? '' : option.value"
                    >
                      <ion-icon :icon="option.icon" class="rl-gender-icon" aria-hidden="true" />
                      <span>{{ option.label }}</span>
                    </button>
                  </div>
                </fieldset>

                <fieldset class="rl-language-group">
                  <legend>Forma językowa</legend>
                  <div class="rl-grammar-grid">
                    <button
                      type="button"
                      class="rl-language-option rl-grammar-btn"
                      :aria-pressed="!editProfileForm.grammatical_gender"
                      @click="editProfileForm.grammatical_gender = ''"
                    >
                      <span class="rl-language-labels">
                        <strong>Automatyczna</strong>
                        <span>Dopasowana do wybranej płci</span>
                      </span>
                      <ion-icon v-if="!editProfileForm.grammatical_gender" :icon="ioniconsCheckmarkCircle" aria-hidden="true" />
                    </button>
                    <button
                      v-for="option in GRAMMAR_OPTIONS"
                      :key="option.value"
                      type="button"
                      class="rl-language-option rl-grammar-btn"
                      :aria-pressed="editProfileForm.grammatical_gender === option.value"
                      @click="editProfileForm.grammatical_gender = option.value"
                    >
                      <span class="rl-language-labels">
                        <strong>{{ option.label }}</strong>
                        <span>{{ option.example }}</span>
                      </span>
                      <ion-icon v-if="editProfileForm.grammatical_gender === option.value" :icon="ioniconsCheckmarkCircle" aria-hidden="true" />
                    </button>
                  </div>
                </fieldset>
              </div>
            </DuoNestDisclosure>

            <section class="rl-section">
              <div class="rl-section-head">
                <h3 class="rl-section-title"><DuoNestIcon name="gestures" tile />Czuła myśl</h3>
              </div>
              <div class="rl-note-panel">
                <ion-textarea aria-label="Czuła myśl"
                  v-model="editProfileForm.love_note" maxlength="200"
                  placeholder="np. Zawsze przy Tobie!"
                  class="rl-input rl-textarea"
                  :rows="2"
                  :auto-grow="true"
                />
                <div class="rl-chips" data-no-swipe>
                  <button
                    v-for="note in quickLoveNoteSuggestions"
                    :key="note"
                    type="button"
                    class="dn-filter-chip"
                    :aria-pressed="editProfileForm.love_note === note"
                    @click="editProfileForm.love_note = note"
                  >
                    {{ note }}
                  </button>
                </div>
              </div>
            </section>

            <!-- MUSIC -->
            <section class="rl-section rl-music-settings">
              <div class="rl-section-head">
                <h3 class="rl-section-title"><DuoNestIcon name="music" tile />Muzyka</h3>
                <span class="rl-status" :class="{ 'is-on': musicConnection.connected }">
                  {{ musicConnection.connected ? 'Połączone' : 'Niepołączone' }}
                </span>
              </div>

              <div v-if="musicSuccessMessage" class="rl-banner">{{ musicSuccessMessage }}</div>
              <div v-if="musicErrorMessage" class="rl-banner rl-banner--error">{{ musicErrorMessage }}</div>

              <template v-if="!musicConnection.connected">
                <div class="rl-music-panel">
                  <p class="rl-desc">Przez Last.fm możesz udostępniać na żywo to, czego słuchasz w innych aplikacjach.</p>
                  <div class="rl-platforms">
                    <span v-for="sv in availablePlatforms" :key="sv.id" class="rl-platform">
                      <DuoMusicLogo :service="sv.id" size="xs" />
                    </span>
                  </div>
                  <ol class="rl-steps">
                    <li>Włącz scrobblowanie w aplikacji muzycznej (Spotify: <a href="https://www.last.fm/settings/applications" target="_blank" rel="noopener noreferrer">last.fm/settings/applications</a> → <em>Connect</em>).</li>
                    <li>Zaloguj konto Last.fm poniżej.</li>
                  </ol>
                </div>
                <button type="button" class="dn-button-primary rl-full-btn" :disabled="musicLoading" @click="connectMusic()">
                  <ion-spinner v-if="musicLoading" name="crescent" />
                  <span v-else>Zaloguj przez Last.fm</span>
                </button>
                <button type="button" class="dn-button-link rl-link rl-link--center" @click="showManualNickInput = !showManualNickInput">
                  {{ showManualNickInput ? 'Ukryj' : 'Albo wpisz login Last.fm' }}
                </button>
                <div v-if="showManualNickInput" class="rl-inline-form">
                  <input
                    v-model="lastFmUsernameInput" maxlength="64"
                    type="text"
                    placeholder="Login Last.fm"
                    class="rl-native-input"
                    @keydown.enter="handleManualConnect"
                  />
                  <button
                    type="button"
                    class="dn-button-primary rl-inline-btn"
                    :disabled="!lastFmUsernameInput.trim() || musicLoading"
                    @click="handleManualConnect"
                  >
                    Połącz
                  </button>
                </div>
              </template>

              <template v-else>
                <div class="rl-row rl-row--card rl-music-panel">
                  <span class="rl-row-icon rl-row-icon--plain">
                    <DuoMusicLogo :service="musicConnection.music_service || 'spotify'" size="small" />
                  </span>
                  <span class="rl-row-body">
                    <span class="rl-row-title">{{ musicConnection.display_name || 'Last.fm' }}</span>
                    <span class="rl-row-sub">{{ currentPlatformName }}</span>
                  </span>
                  <button type="button" class="rl-icon-btn" :disabled="musicLoading" aria-label="Odśwież" @click="refreshMusicStatus(true)">
                    <ion-icon :icon="ioniconsRefreshOutline" :class="{ 'is-spinning': musicLoading }" />
                  </button>
                </div>

                <p class="rl-label">Główna platforma</p>
                <div class="rl-chips" data-no-swipe>
                  <button
                    v-for="platform in availablePlatforms"
                    :key="platform.id"
                    type="button"
                    class="dn-filter-chip rl-platform-chip"
                    :aria-pressed="(musicConnection.music_service || 'spotify') === platform.id"
                    @click="handleSelectService(platform.id)"
                  >
                    <DuoMusicLogo :service="platform.id" size="xs" />
                    <span>{{ platform.name }}</span>
                  </button>
                </div>

                <div class="rl-list rl-music-sharing">
                  <div class="rl-toggle-row rl-toggle-row--main">
                    <span class="rl-row-body">
                      <span class="rl-row-title">Pokazuj {{ partnerCelownik.toLowerCase() }}</span>
                      <span class="rl-row-sub">Twoja muzyka we wspólnym Gniazdku</span>
                    </span>
                    <ion-toggle :aria-label="'Udostępniaj muzykę ' + partnerCelownik.toLowerCase()"
                      :checked="musicConnection.visible_to_partner"
                      @ionChange="runToggle($event, () => setMusicVisibility($event.detail.checked), () => musicConnection.visible_to_partner)"
                    />
                  </div>
                </div>

                <div v-if="musicConnection.visible_to_partner && myMusicPlayback" class="rl-music-preview">
                  <h4>Podgląd w Gniazdku</h4>
                  <DuoMusicCard :playback="myMusicPlayback" :user-name="currentUser.name?.trim() || 'Druga osoba'" is-preview compact />
                </div>
                <p v-else class="rl-hint">
                  {{ !musicConnection.visible_to_partner ? 'Udostępnianie jest wyłączone.' : 'Włącz utwór, aby zobaczyć podgląd.' }}
                  Utwór się nie zmienia?
                  <a href="https://www.last.fm/settings/applications" target="_blank" rel="noopener noreferrer">Połącz ponownie Spotify w Last.fm</a>.
                </p>

                <button type="button" class="dn-button-link rl-danger-link" :disabled="musicLoading" @click="disconnectMusic">
                  Odłącz konto muzyczne
                </button>
              </template>
            </section>
            <section v-if="isEditProfileModalOpen" class="rl-section" aria-label="Usuwanie konta">
              <DuoAccountDeletion />
            </section>
          </div>
        </div>
        <footer class="rl-profile-footer">
          <div class="rl-profile-footer-inner">
            <p v-if="profileSaveError" class="rl-profile-error" role="alert">{{ profileSaveError }}</p>
            <button
              type="button"
              class="dn-button-primary rl-full-btn"
              :disabled="isSavingProfile || !editProfileForm.name.trim()"
              :aria-busy="isSavingProfile"
              @click="handleSaveProfile"
            >
              {{ isSavingProfile ? 'Zapisywanie…' : 'Zapisz profil' }}
            </button>
          </div>
        </footer>
      </div>
    </ion-modal>

    <DuoFeatureSettings :is-open="isFeatureSettingsOpen" @close="isFeatureSettingsOpen = false" />
  </Teleport>
</template>

<script setup lang="ts">
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { ref, computed, watch, nextTick } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import { useDuoDiagnostics } from '~/composables/useDuoDiagnostics'
import { usePushNotifications } from '~/composables/usePushNotifications'
import { useDuoLocation } from '~/composables/useDuoLocation'
import { MUSIC_SERVICES, useMusic } from '~/composables/useMusic'
import { useConfirm } from '~/composables/useConfirm'
import { normalizeGenderIdentity } from '~/functions/src/duoGrammar'
import { translateAppError } from '~/utils/errorTranslator'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'
import { AVATAR_ACCEPT, AVATAR_MAX_FILE_MB } from '~/utils/avatarStorage'
import { hslToHex } from '~/utils/duoColors'
import DuoMusicCard from '~/components/DuoMusicCard.vue'

const props = defineProps<{ isOpen: boolean; musicReturn?: 'connected' | 'profile' }>()
const emit = defineEmits<{ close: [] }>()
const { ownAvatarImage } = useDuoAvatars()

/**
 * ion-toggle with a one-way `:checked` flips itself on tap. If the action fails or is
 * refused (e.g. notification permission denied), Vue does not re-render because the
 * bound value did not change – so we put the toggle back to the real state.
 */
const diagnostics = useDuoDiagnostics()
const usageAnalytics = useDuoAnalytics()
const analyticsError = ref('')

async function handleAnalyticsToggle(event: CustomEvent<{ checked: boolean }>) {
  if (!usageAnalytics.available) return
  analyticsError.value = ''
  try {
    await usageAnalytics.setEnabled(event.detail.checked)
  } catch {
    analyticsError.value = 'Nie udało się zapisać ustawienia.'
    if (event.target instanceof HTMLElement) {
      (event.target as HTMLIonToggleElement).checked = usageAnalytics.enabled.value
    }
  }
}
const diagnosticsSaving = ref(false)
const diagnosticsError = ref('')

async function handleDiagnosticsToggle(event: CustomEvent<{ checked: boolean }>) {
  if (!diagnostics.available) return
  diagnosticsSaving.value = true
  diagnosticsError.value = ''
  try {
    await diagnostics.setEnabled(event.detail.checked)
  } catch {
    diagnosticsError.value = 'Nie udało się zapisać ustawienia. Spróbuj ponownie.'
    if (event.target instanceof HTMLElement) {
      (event.target as HTMLIonToggleElement).checked = diagnostics.enabled.value
    }
  } finally {
    diagnosticsSaving.value = false
  }
}

const runToggle = async (event: any, action: () => unknown, actual: () => unknown) => {
  const el = event?.target as HTMLIonToggleElement | null
  try {
    await action()
  } finally {
    await nextTick()
    if (el) el.checked = Boolean(actual())
  }
}

const {
  currentUser,
  partnerUser,
  partnership,
  daysTogether,
  currentUserAccentColor,
  updateMyProfile,
  uploadMyAvatar,
  removeMyAvatar,
  updatePartnershipSettings,
  pairWithCode,
  disconnectPartnership,
  signOutUser,
  changeUserPassword,
  triggerToast,
  partnerTitle,
  partnerDopelniacz,
  partnerCelownik,
  partnerNarzednik,
  partnerDisplayName,
  GENDER_OPTIONS,
  GRAMMAR_OPTIONS
} = useDuoState()

const locationSharingStopping = ref(false)
const {
  sharing: isLocationSharing, myPosition: hasSharedPosition, updatingSharing: locationSharingStarting,
  sharingError: locationSharingError,
  isLocationStatusOn, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
  deadlineLabel, pendingStop, canStartLocation, refreshLocationStatus, openLocationSettings, startSharing, stopSharing,
  canRetryFirstFix, retryFirstFix
} = useDuoLocation()
const canStopLocationSharing = computed(() => isLocationSharing.value || hasSharedPosition.value
  || pendingStop.value || locationSharingError.value.startsWith('Telefon przestał'))

async function openSystemLocationSettings() {
  try {
    await openLocationSettings()
  } catch (err) {
    triggerToast(translateAppError(err), { type: 'warning' })
  }
}

async function stopLocationFromSettings() {
  locationSharingStopping.value = true
  try {
    await stopSharing()
    triggerToast('Udostępnianie lokalizacji zatrzymane.', { type: 'success' })
  } catch {
    triggerToast(locationSharingError.value, { type: 'warning' })
  } finally {
    locationSharingStopping.value = false
  }
}

const {
  isNativeApp: isPushNativeApp,
  isSupported: isPushSupported,
  permission: pushPermission,
  isPushEnabled,
  isSubscribing: isPushSubscribing,
  nativeRegistered,
  isTestingPush,
  pushSettings,
  requestPermission: requestPushPermission,
  toggleMasterPush,
  toggleCategory: togglePushCategory,
  sendTestNotification
} = usePushNotifications()

const isMasterPushChecked = computed(() => Boolean(isPushEnabled.value && pushPermission.value === 'granted'))
const isTogglingMasterPush = ref(false)
const handleMasterPushToggle = async (event: any) => {
  if (isTogglingMasterPush.value) return
  const el = event?.target as HTMLIonToggleElement | null
  const targetVal = Boolean(event?.detail?.checked)
  if (targetVal === isMasterPushChecked.value) return
  isTogglingMasterPush.value = true
  try {
    await toggleMasterPush(targetVal)
  } catch (err) {
    console.warn('[Push] Master toggle error:', err)
  } finally {
    await nextTick()
    if (el) el.checked = isMasterPushChecked.value
    isTogglingMasterPush.value = false
  }
}

const {
  connection: musicConnection,
  myPlayback: myMusicPlayback,
  isLoading: musicLoading,
  errorMessage: musicErrorMessage,
  refreshMusicStatus,
  connectMusic,
  connectMusicUsername,
  disconnectMusic,
  setMusicVisibility,
  setMusicService
} = useMusic()

const showManualNickInput = ref(false)
const lastFmUsernameInput = ref('')

const availablePlatforms = MUSIC_SERVICES

const currentPlatformName = computed(() => {
  const current = musicConnection.value?.music_service || 'spotify'
  const match = availablePlatforms.find(p => p.id === current)
  return match?.name || 'Spotify'
})

const handleSelectService = async (serviceId: string) => {
  await setMusicService(serviceId)
}

const handleManualConnect = async () => {
  if (!lastFmUsernameInput.value.trim()) return
  const ok = await connectMusicUsername(lastFmUsernameInput.value.trim())
  if (ok) {
    lastFmUsernameInput.value = ''
    showManualNickInput.value = false
  }
}

const { confirm } = useConfirm()
const { loadAccountSessions, endAccountSession, currentAccountSessionId } = useAccountSessions()
type AccountSession = Awaited<ReturnType<typeof loadAccountSessions>>[number]
const accountSessions = ref<AccountSession[]>([])
const sessionsTitleId = useId()
const sessionsTitle = ref<HTMLHeadingElement | null>(null)
const sessionsLoading = ref(false)
const sessionsLoadError = ref(false)
const sessionEndError = ref('')
const endingSessionId = ref<string | null>(null)
let sessionLoadSequence = 0
const sessionDateFormat = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
const sessionDevices: Record<AccountSession['kind'], { label: string; icon: string }> = {
  phone: { label: 'Telefon', icon: ioniconsPhonePortraitOutline },
  tablet: { label: 'Tablet', icon: ioniconsTabletPortraitOutline },
  computer: { label: 'Komputer', icon: ioniconsDesktopOutline },
  unknown: { label: 'Urządzenie', icon: ioniconsHelpCircleOutline }
}

async function refreshAccountSessions() {
  const sequence = ++sessionLoadSequence
  sessionsLoading.value = true
  sessionsLoadError.value = false
  sessionEndError.value = ''
  try {
    const sessions = await loadAccountSessions()
    if (sequence === sessionLoadSequence) accountSessions.value = sessions
  } catch {
    if (sequence === sessionLoadSequence) sessionsLoadError.value = true
  } finally {
    if (sequence === sessionLoadSequence) sessionsLoading.value = false
  }
}

watch(() => props.isOpen, open => {
  if (open) void refreshAccountSessions()
  else sessionLoadSequence++
}, { immediate: true })

async function handleEndAccountSession(session: AccountSession) {
  if (endingSessionId.value !== null) return
  const current = session.id === currentAccountSessionId.value
  const confirmed = await confirm({
    title: 'Zakończyć sesję?',
    message: current ? 'Nastąpi wylogowanie z aplikacji na tym urządzeniu.' : 'Na tym urządzeniu trzeba będzie zalogować się ponownie.',
    itemHighlight: session.name,
    confirmText: 'Zakończ sesję',
    type: 'danger',
    icon: 'logout'
  })
  if (!confirmed || !props.isOpen || endingSessionId.value !== null) return

  endingSessionId.value = session.id
  sessionEndError.value = ''
  try {
    await endAccountSession(session.id)
    sessionLoadSequence++
    sessionsLoading.value = false
    accountSessions.value = accountSessions.value.filter(item => item.id !== session.id)
    if (!current && props.isOpen) {
      await nextTick()
      sessionsTitle.value?.focus({ preventScroll: true })
    }
  } catch {
    sessionEndError.value = 'Nie udało się zakończyć sesji. Spróbuj ponownie.'
  } finally {
    endingSessionId.value = null
  }
}

const musicSuccessMessage = ref('')

function handleSettingsWillPresent() {
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused.closest('ion-router-outlet')) focused.blur()
}

function handleSettingsPresent() {
  void refreshLocationStatus()
  if (!props.musicReturn) return

  openEditProfileModal()
  if (props.musicReturn === 'connected') {
    musicSuccessMessage.value = 'Konto muzyczne zosta?o pomy?lnie po??czone!'
    void refreshMusicStatus(true)
  }
}

function handleSettingsDismiss() {
  cancelPasswordChange()
  emit('close')
}

// Nest Settings Inputs
const nestNameInput = ref(partnership.value?.nest_name || 'Nasze Ciepłe Gniazdko')
const anniversaryInput = ref(partnership.value?.anniversary_date || '')

watch(() => partnership.value?.nest_name, (newName) => {
  if (newName) nestNameInput.value = newName
})
watch(() => partnership.value?.anniversary_date, (newDate) => {
  if (newDate) anniversaryInput.value = newDate
})

// Nest name suggestions
const nestNameSuggestions = [
  'Nasze Ciepłe Gniazdko',
  'Zamek Miłości',
  'Oaza Spokoju',
  'Bezpieczny Port',
  'Przystań Marzeń'
]

const formattedAnniversaryDisplay = computed(() => {
  if (!anniversaryInput.value) return ''
  try {
    const parts = anniversaryInput.value.split('-')
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10)
      const month = parseInt(parts[1], 10) - 1
      const day = parseInt(parts[2], 10)
      const d = new Date(year, month, day)
      return d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })
    }
    return anniversaryInput.value
  } catch (_) {
    return anniversaryInput.value
  }
})

const handleSaveNestSettings = async () => {
  const nestName = nestNameInput.value.trim()
  if (!nestName) {
    triggerToast('Podaj nazwę gniazdka', { type: 'warning' })
    return
  }

  try {
    const saved = await updatePartnershipSettings({
      nest_name: nestName,
      anniversary_date: anniversaryInput.value || null
    })
    if (!saved) return
    nestNameInput.value = nestName
    triggerToast('Zapisano ustawienia gniazdka')
  } catch (_) {
    triggerToast('Nie udało się zapisać ustawień gniazdka', { type: 'warning' })
  }
}

// ==========================================================
// CUSTOM RGB COLOR PICKER & HSL SLIDERS
// ==========================================================
const hexToHsl = (hex: string): { h: number; s: number; l: number } => {
  let c = hex.replace('#', '').trim()
  if (c.length === 3) c = c.split('').map(x => x + x).join('')
  const r = parseInt(c.substring(0, 2), 16) / 255 || 0
  const g = parseInt(c.substring(2, 4), 16) / 255 || 0
  const b = parseInt(c.substring(4, 6), 16) / 255 || 0

  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break
      case g: h = (b - r) / d + 2; break
      case b: h = (r - g) / d + 4; break
    }
    h /= 6
  }
  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100)
  }
}

const isLightColor = (hex: string): boolean => {
  let c = hex.replace('#', '').trim()
  if (c.length === 3) c = c.split('').map(x => x + x).join('')
  const r = parseInt(c.substring(0, 2), 16) || 0
  const g = parseInt(c.substring(2, 4), 16) || 0
  const b = parseInt(c.substring(4, 6), 16) || 0
  const yiq = (r * 299 + g * 587 + b * 114) / 1000
  return yiq >= 150
}

const hexToRgbString = (hex: string): string => {
  let c = hex.replace('#', '').trim()
  if (c.length === 3) c = c.split('').map(x => x + x).join('')
  const r = parseInt(c.substring(0, 2), 16) || 0
  const g = parseInt(c.substring(2, 4), 16) || 0
  const b = parseInt(c.substring(4, 6), 16) || 0
  return `RGB: ${r}, ${g}, ${b}`
}

const initialHsl = hexToHsl(currentUserAccentColor.value || '#0f172a')
const pickerHue = ref(initialHsl.h)
const pickerSaturation = ref(initialHsl.s)
const pickerLightness = ref(initialHsl.l)
const exactPickerColor = ref<string | null>(null)
const isSavingColor = ref(false)

const selectedCustomColor = computed(() => {
  return exactPickerColor.value ?? hslToHex(pickerHue.value, pickerSaturation.value, pickerLightness.value)
})

const quickColorInspirations = [
  { hex: '#f43f5e', label: 'Różana Miłość' },
  { hex: '#e11d48', label: 'Głęboki Karmin' },
  { hex: '#fb7185', label: 'Ciepły Koral' },
  { hex: '#f59e0b', label: 'Złoty Bursztyn' },
  { hex: '#10b981', label: 'Szmaragdowy Gaj' },
  { hex: '#14b8a6', label: 'Morska Bryza' },
  { hex: '#0284c7', label: 'Błękit Oceanu' },
  { hex: '#6366f1', label: 'Indygo Zmierzchu' },
  { hex: '#8b5cf6', label: 'Fiolet Lawendy' },
  { hex: '#ec4899', label: 'Słodka Fuksja' },
  { hex: '#0f172a', label: 'Głęboki Obsydian' },
  { hex: '#1e293b', label: 'Ciemny Grafit' }
].map(color => {
  const { h, s, l } = hexToHsl(color.hex)
  return { ...color, pickerHex: hslToHex(h, s, l) }
})
const selectedPreset = computed(() => quickColorInspirations.find(color =>
  color.hex === selectedCustomColor.value || color.pickerHex === selectedCustomColor.value
))

const syncPickerFromHex = (hex: string) => {
  const cleanHex = hex.trim().toLowerCase()
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(cleanHex)) return
  const { h, s, l } = hexToHsl(cleanHex)
  pickerHue.value = h
  pickerSaturation.value = s
  pickerLightness.value = l
  exactPickerColor.value = cleanHex.length === 4
    ? '#' + [...cleanHex.slice(1)].map(digit => digit.repeat(2)).join('')
    : cleanHex
}

const handleHexInput = (event: Event) => {
  const target = event.target as HTMLInputElement
  let val = target.value.trim()
  if (!val.startsWith('#')) val = '#' + val
  if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
    syncPickerFromHex(val)
  }
}

const handleSelectInspiration = (hex: string) => {
  syncPickerFromHex(hex)
}

const handleSaveCustomColor = async () => {
  if (isSavingColor.value) return
  const colorToSave = selectedCustomColor.value
  isSavingColor.value = true

  try {
    if (!(await updateMyProfile({ avatar_color: colorToSave }))) return
    triggerToast('Zapisano kolor')
  } catch (err: any) {
    triggerToast('Błąd zapisu koloru', { type: 'warning' })
  } finally {
    isSavingColor.value = false
  }
}

watch(currentUserAccentColor, (newColor) => {
  if (newColor && newColor.toLowerCase() !== selectedCustomColor.value.toLowerCase()) {
    syncPickerFromHex(newColor)
  }
})

// Personal Profile Modal & Avatar
const isEditProfileModalOpen = ref(false)
const isFeatureSettingsOpen = ref(false)
watch(() => props.isOpen, (isOpen) => {
  if (isOpen) return
  isEditProfileModalOpen.value = false
  isFeatureSettingsOpen.value = false
})

const isSavingProfile = ref(false)
const profileSaveError = ref('')
const avatarFileInputRef = ref<HTMLInputElement | null>(null)
const isUploadingAvatar = ref(false)
const isRemovingAvatar = ref(false)
const avatarError = ref('')
const myAvatarImgError = ref(false)

watch(ownAvatarImage, () => {
  myAvatarImgError.value = false
})

const triggerAvatarPicker = () => {
  avatarError.value = ''
  avatarFileInputRef.value?.click()
}

const handleAvatarFileChange = async (event: Event) => {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (input) input.value = ''
  if (!file || isUploadingAvatar.value || isRemovingAvatar.value) return

  avatarError.value = ''
  isUploadingAvatar.value = true
  try {
    await uploadMyAvatar(file)
    myAvatarImgError.value = false
    triggerToast('Zapisano zdjęcie')
  } catch (error) {
    avatarError.value = translateAppError(error)
  } finally {
    isUploadingAvatar.value = false
  }
}

const handleRemoveAvatar = async () => {
  if (!currentUser.value?.avatar_url || isUploadingAvatar.value || isRemovingAvatar.value) return

  avatarError.value = ''
  isRemovingAvatar.value = true
  try {
    await removeMyAvatar()
    myAvatarImgError.value = false
    triggerToast('Usunięto zdjęcie')
  } catch (error) {
    avatarError.value = translateAppError(error)
  } finally {
    isRemovingAvatar.value = false
  }
}

const editProfileForm = ref({
  name: '',
  gender: '',
  grammatical_gender: '',
  love_note: ''
})
const selectedGenderOption = computed(() => GENDER_OPTIONS.find(option => option.value === editProfileForm.value.gender))
const selectedProfileGrammarLabel = computed(() =>
  GRAMMAR_OPTIONS.find(option => option.value === editProfileForm.value.grammatical_gender)?.label || 'Forma automatyczna'
)

const quickLoveNoteSuggestions = [
  'Zawsze przy Tobie',
  'Mój ulubiony człowiek!',
  'Dziękuję, że jesteś',
  'Tęsknię za Tobą!',
  'Najlepsze chwile to te z Tobą'
]

const openEditProfileModal = () => {
  profileSaveError.value = ''
  avatarError.value = ''
  syncPickerFromHex(currentUserAccentColor.value)
  editProfileForm.value = {
    name: currentUser.value?.name || '',
    gender: normalizeGenderIdentity(currentUser.value?.gender) || '',
    grammatical_gender: currentUser.value?.grammatical_gender || '',
    love_note: currentUser.value?.love_note || ''
  }
  isEditProfileModalOpen.value = true
}

const closeEditProfileModal = () => {
  avatarError.value = ''
  musicSuccessMessage.value = ''
  syncPickerFromHex(currentUserAccentColor.value)
  isEditProfileModalOpen.value = false
}

const handleSaveProfile = async () => {
  const name = editProfileForm.value.name.trim()
  if (isSavingProfile.value || !name) return
  isSavingProfile.value = true
  profileSaveError.value = ''
  try {
    const { gender, grammatical_gender, ...fields } = editProfileForm.value
    const desired = {
      ...fields,
      name,
      avatar_color: selectedCustomColor.value,
      gender: gender || null,
      grammatical_gender: grammatical_gender || null
    }
    const existing = currentUser.value
    const updates = Object.fromEntries(
      Object.entries(desired).filter(([key, value]) => {
        const previous = key === 'gender' ? normalizeGenderIdentity(existing.gender) : existing[key as keyof typeof desired]
        return (previous ?? (value === null ? null : '')) !== value
      })
    )
    if (Object.keys(updates).length > 0 && !await updateMyProfile(updates)) {
      profileSaveError.value = 'Sesja się zmieniła. Otwórz profil ponownie.'
      return
    }
    isEditProfileModalOpen.value = false
  } catch (error) {
    profileSaveError.value = translateAppError(error)
  } finally {
    isSavingProfile.value = false
  }
}

const inputPartnerCode = ref('')
const pairingError = ref('')
const copyStatus = ref('Kopiuj')

const copyPairingCode = async () => {
  try {
    await navigator.clipboard.writeText(currentUser.value?.pairing_code || '')
    copyStatus.value = 'Skopiowano!'
    setTimeout(() => {
      copyStatus.value = 'Kopiuj'
    }, 2500)
    triggerToast('Skopiowano kod')
  } catch (e) {
    copyStatus.value = 'Skopiuj kod'
  }
}

const handlePairWithCode = async () => {
  pairingError.value = ''
  if (!inputPartnerCode.value.trim()) return

  const res = await pairWithCode(inputPartnerCode.value.trim())
  if (!res.success) {
    pairingError.value = res.error || 'Błąd parowania'
  } else {
    inputPartnerCode.value = ''
  }
}

const handleDisconnect = async () => {
  const confirmed = await confirm({
    title: 'Rozłącz konto pary',
    message: `Czy na pewno chcesz rozłączyć połączenie z ${partnerNarzednik.value}? Wspólne dane przestaną być synchronizowane.`,
    confirmText: 'Rozłącz parę',
    cancelText: 'Anuluj',
    type: 'danger',
    icon: 'unlink'
  })
  if (confirmed) {
    disconnectPartnership()
    navigateTo('/pairing', { replace: true })
  }
}

// Password Change inside Account Card
const isPasswordChangeOpen = ref(false)
const currentPasswordInput = ref('')
const newPasswordInput = ref('')
const confirmNewPasswordInput = ref('')
const showCurrentPassword = ref(false)
const showNewPassword = ref(false)
const showConfirmNewPassword = ref(false)
const isChangingPassword = ref(false)
const changePasswordError = ref('')
const changePasswordSuccess = ref('')

const isPasswordFormValid = computed(() => {
  return (
    Boolean(currentPasswordInput.value) &&
    newPasswordInput.value.length >= 6 &&
    newPasswordInput.value === confirmNewPasswordInput.value
  )
})

const togglePasswordChangeForm = () => {
  isPasswordChangeOpen.value = !isPasswordChangeOpen.value
  changePasswordError.value = ''
  changePasswordSuccess.value = ''
}

const cancelPasswordChange = () => {
  isPasswordChangeOpen.value = false
  currentPasswordInput.value = ''
  newPasswordInput.value = ''
  confirmNewPasswordInput.value = ''
  changePasswordError.value = ''
  changePasswordSuccess.value = ''
}

const handleChangePassword = async () => {
  if (!isPasswordFormValid.value || isChangingPassword.value) return

  if (newPasswordInput.value !== confirmNewPasswordInput.value) {
    changePasswordError.value = 'Nowe hasła nie są identyczne.'
    return
  }

  isChangingPassword.value = true
  changePasswordError.value = ''
  changePasswordSuccess.value = ''

  try {
    const res = await changeUserPassword(currentPasswordInput.value, newPasswordInput.value)
    if (!res.success) {
      changePasswordError.value = translateAppError(res.error, 'Nie udało się zmienić hasła. Spróbuj ponownie.')
      return
    }

    changePasswordSuccess.value = 'Twoje hasło zostało pomyślnie zmienione!'
    currentPasswordInput.value = ''
    newPasswordInput.value = ''
    confirmNewPasswordInput.value = ''
    setTimeout(() => {
      isPasswordChangeOpen.value = false
      changePasswordSuccess.value = ''
    }, 2500)
  } catch (err: any) {
    changePasswordError.value = translateAppError(err, 'Nie udało się zmienić hasła. Spróbuj ponownie.')
  } finally {
    isChangingPassword.value = false
  }
}

const handleSignOut = async () => {
  const confirmed = await confirm({
    title: 'Wyloguj się',
    message: 'Czy na pewno chcesz wylogować się z aplikacji DuoNest?',
    confirmText: 'Wyloguj',
    cancelText: 'Zostań',
    type: 'primary',
    icon: 'logout'
  })
  if (confirmed) {
    await signOutUser()
  }
}

</script>

<style scoped>

.pair-help a {
  color: var(--dn-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.nest-settings-modal,
.nest-profile-modal {
  --background: var(--dn-canvas);
  --settings-width: 640px;
  --settings-gutter: clamp(12px, 4vw, 24px);
}

.nest-settings-modal {
  --width: 100%;
  --height: 100%;
  --max-width: none;
  --max-height: none;
  --border-radius: 0;
}

.nest-settings-modal ion-toolbar,
.nest-profile-modal ion-toolbar {
  --background: var(--dn-canvas);
  --padding-start: var(--settings-gutter);
  --padding-end: var(--settings-gutter);
}

.nest-settings-modal ion-toolbar { padding: max(6px, var(--ion-safe-area-top, 0px)) 0 5px; }
.nest-profile-modal .dn-form-sheet-handle-spacer { background: var(--dn-canvas); }

:is(.nest-settings-modal, .nest-profile-modal) .dn-form-sheet-heading {
  max-width: var(--settings-width);
  margin-inline: auto;
}

:is(.nest-settings-modal, .nest-profile-modal) .dn-form-sheet-title {
  font-family: var(--ion-font-family);
  font-size: clamp(26px, 6vw, 34px);
  font-weight: 750;
  letter-spacing: -.045em;
}

:is(.nest-settings-modal, .nest-profile-modal) .dn-form-sheet-close {
  width: 44px;
  height: 44px;
  flex-basis: 44px;
}

.nest-settings-content {
  --background: var(--dn-canvas);
  --padding-top: 8px;
  --padding-bottom: calc(24px + var(--ion-safe-area-bottom, 0px));
}

.nest-settings-stack {
  display: grid;
  gap: 12px;
  width: min(var(--settings-width), calc(100% - 2 * var(--settings-gutter)));
  margin-inline: auto;
}

.settings-entry {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.settings-profile {
  --dn-button-surface: var(--dn-accent);
  padding: 16px;
  border-radius: 28px;
}

.settings-avatar {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  flex: none;
  border: 2px solid var(--dn-bg);
  border-radius: 50%;
  background: var(--dn-bg);
  font-size: 25px;
}

.settings-tabs { --dn-button-surface: var(--dn-bg); }
.settings-entry:active { --dn-button-surface: var(--dn-accent-deep); }
.settings-tabs .nest-icon { font-size: 20px; }
.settings-entry-copy { display: grid; flex: 1; min-width: 0; gap: 3px; }
.settings-entry-copy strong { font-size: 15px; line-height: 1.2; overflow-wrap: anywhere; }
.settings-profile .settings-entry-copy strong { font-size: 20px; letter-spacing: -.025em; }
.settings-entry-copy > span { color: var(--dn-muted); font-size: 13px; }
.settings-entry-arrow {
  box-sizing: content-box;
  padding: 7px;
  border-radius: 50%;
  background: var(--dn-bg);
  color: var(--dn-accent-ink);
  flex: none;
  font-size: 15px;
}
.settings-tabs .settings-entry-arrow { background: var(--dn-soft); }

.nest-settings-stack > .rl-section {
  min-width: 0;
  margin: 0;
  padding: clamp(12px, 4vw, 18px);
  border: 1px solid var(--dn-line);
  border-radius: 28px;
  background: var(--dn-bg);
}

.nest-settings-stack .rl-section-head { flex-wrap: wrap; gap: 6px 10px; }
.nest-settings-stack .rl-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font: 700 17px/1.2 var(--ion-font-family);
  letter-spacing: -.02em;
}
.nest-settings-stack .rl-section-title .nest-icon { font-size: 17px; }
.nest-settings-stack .rl-status { font-size: 11px; }
.nest-settings-stack .rl-desc { overflow-wrap: anywhere; }
.nest-settings-stack .rl-row-title, .nest-settings-stack .rl-row-sub { white-space: normal; overflow-wrap: anywhere; }
.nest-settings-stack .rl-toggle-row { gap: 9px; }
.nest-settings-stack .rl-toggle-row ion-toggle {
  flex: none;
  --track-background: var(--dn-line);
  --track-background-checked: var(--dn-accent-press);
  --handle-background-checked: var(--dn-bg);
}
.nest-settings-stack .rl-toggle-row .nest-icon { font-size: 16px; }
.nest-settings-stack .rl-toggle-row--main { border-radius: 18px; }
.nest-settings-stack .rl-nav-row {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  min-height: 50px;
  padding-inline: 10px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
}
.settings-inline-disclosure { margin-top: 10px; border-top: 1px solid var(--dn-line); }
.settings-inline-disclosure :deep(.nest-disclosure-trigger) { min-height: 44px; border: 0; color: var(--dn-ink); font-size: 13px; font-weight: 650; }
:is(.settings-inline-disclosure, .rl-language) :deep(.nest-disclosure-trigger:focus-visible) { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
.rl-danger-link.settings-pair-disconnect {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  margin: 0;
  padding: 4px 8px;
  border-top: 1px solid var(--dn-line);
  font-size: 13px;
  font-weight: 650;
  text-align: start;
  outline-offset: -2px;
}
.settings-pair-disconnect ion-icon { flex: none; font-size: 16px; }
.settings-notification-options .rl-full-btn { margin-bottom: 4px; }

.nest-settings-stack .rl-code {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 8px;
  padding: 10px 12px;
  border-radius: 18px;
}
.nest-settings-stack .rl-code-label { grid-column: 1; }
.nest-settings-stack .rl-code-text { grid-area: 2 / 1; font: 700 17px/1.2 var(--ion-font-family); overflow-wrap: anywhere; }
.nest-settings-stack .rl-code-copy { --dn-button-surface: var(--dn-bg); grid-area: 1 / 2 / 3; min-height: 44px; padding-inline: 10px; }
.nest-settings-stack .rl-code-copy:active { --dn-button-surface: var(--dn-accent-deep); }

/* Settings actions share the same accent. Surface and border distinguish their roles. */
.dn-button-primary {
  --dn-button-ink: var(--dn-accent-ink);
  border: 1px solid var(--dn-accent-press);
}

.dn-button-secondary,
.dn-form-sheet-close,
.dn-filter-chip,
.rl-language-option,
.rl-icon-btn {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  border: 1px solid var(--dn-line);
}

.dn-button-secondary:disabled,
.rl-icon-btn:disabled,
.rl-danger-link:disabled { opacity: .45; }

.rl-eye { --dn-button-surface: transparent; }
.rl-eye { --dn-button-ink: var(--dn-muted); }

.rl-avatar-img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
  display: block;
}

/* ---------- Sections ---------- */
.rl-section {
  margin: 0 20px;
  padding: 24px 0;
  border-bottom: 1px solid var(--dn-line);
}

.rl-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.rl-section-title {
  margin: 0;
  font-family: var(--dn-serif);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--dn-ink);
}

.rl-desc {
  margin: -6px 0 14px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--dn-muted);
}

.rl-desc strong {
  color: var(--dn-ink);
  font-weight: 600;
}

.rl-label {
  display: block;
  margin: 18px 0 8px;
  padding-left: 2px;
  font-size: 13px;
  font-weight: 500;
  color: var(--dn-muted);
}

.rl-section-head + .rl-label {
  margin-top: 0;
}

.rl-hint {
  margin: 8px 2px 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dn-muted);
}

.rl-hint a,
.rl-steps a {
  color: var(--dn-ink);
}

.rl-error {
  margin: 8px 2px 0;
  font-size: 13px;
  color: var(--dn-danger);
}

.rl-link {
  padding: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--dn-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.rl-link--center {
  display: block;
  margin: 14px auto 0;
}

.rl-danger-link {
  display: block;
  margin-top: 18px;
  padding: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--dn-danger);
  cursor: pointer;
}

.rl-status {
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--dn-soft);
  font-size: 12px;
  font-weight: 500;
  color: var(--dn-muted);
}

.rl-status.is-on {
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
}

.rl-banner {
  margin-bottom: 12px;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--dn-cream);
  font-size: 13.5px;
  line-height: 1.45;
  color: var(--dn-ink);
}

.rl-banner--error {
  background: color-mix(in srgb, var(--dn-danger) 9%, var(--dn-bg));
  color: var(--dn-danger);
}

/* ---------- Rows ---------- */
.rl-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.rl-row--card {
  padding: 12px;
  border-radius: 20px;
  background: var(--dn-soft);
}

.rl-row-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 19px;
}

.rl-row-icon--ink {
  background: var(--dn-ink);
  color: var(--dn-bg);
}

.rl-row-icon--plain {
  background: var(--dn-bg);
}

.rl-row-icon--sm {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--dn-soft);
  font-size: 17px;
}

.rl-row-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
}

.rl-row-title {
  font-size: 15.5px;
  font-weight: 500;
  color: var(--dn-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rl-row-sub {
  font-size: 13px;
  color: var(--dn-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rl-icon-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--dn-bg);
  color: var(--dn-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  cursor: pointer;
}

.rl-list {
  display: flex;
  flex-direction: column;
}

.rl-session-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.nest-settings-stack .rl-session-row { padding-block: 10px; }
.rl-session-row .rl-row-title { font-weight: 700; }
.rl-session-end {
  flex: none;
  min-height: 44px;
  padding-inline: 10px;
  border: 1px solid var(--dn-line);
  font-size: .8125rem;
}
.rl-session-end:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }

.rl-toggle-row {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 60px;
  padding: 8px 0;
  border: none;
  border-bottom: 1px solid var(--dn-line);
  background: transparent;
  font-family: inherit;
  color: var(--dn-ink);
}

.rl-toggle-row:last-child {
  border-bottom: none;
}

.rl-toggle-row--main {
  padding: 10px 14px;
  border-radius: 20px;
  background: var(--dn-soft);
  border-bottom: none;
}

.rl-nav-row {
  width: 100%;
  cursor: pointer;
}

.rl-chevron {
  font-size: 18px;
  color: var(--dn-faint);
}

/* ---------- Inputs ---------- */
.rl-field {
  margin-bottom: 4px;
}

.rl-input {
  --background: var(--dn-field);
  --highlight-color-focused: var(--dn-accent-ink);
  --padding-start: 16px;
  --padding-end: 12px;
  --placeholder-color: var(--dn-faint);
  --placeholder-opacity: 1;
  min-height: 52px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  font-size: 16px;
  color: var(--dn-ink);
  overflow: hidden;
}

.rl-input--date {
  text-align: left;
}

.rl-input--date :deep(.native-input::-webkit-datetime-edit) {
  flex: none;
  padding-inline-end: 0;
}

.rl-input--date :deep(.native-input::-webkit-calendar-picker-indicator) {
  margin-inline-start: -8px;
  padding-inline: 0;
}

.rl-textarea {
  --padding-top: 14px;
  --padding-bottom: 14px;
}

.rl-native-input {
  flex: 1;
  width: 100%;
  min-height: 52px;
  padding: 0 16px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  background: var(--dn-field);
  font-family: inherit;
  font-size: 16px;
  color: var(--dn-ink);
  outline: none;
  box-sizing: border-box;
}

.rl-native-input:focus {
  border-color: var(--dn-ink);
}

.rl-inline-form {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.rl-inline-form .rl-input {
  flex: 1;
}

.rl-inline-btn { padding-inline: 20px; }

.rl-full-btn {
  width: 100%;
  margin-top: 16px;
}

.rl-btn-row {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.rl-btn-row > * {
  flex: 1;
}

/* ---------- Chips ---------- */
.rl-chips {
  display: flex;
  gap: 8px;
  margin: 0 -20px;
  padding: 0 20px 2px;
  overflow-x: auto;
  scrollbar-width: none;
}

.rl-chips::-webkit-scrollbar {
  display: none;
}

.rl-chips--wrap {
  flex-wrap: wrap;
  margin: 10px 0 0;
  padding: 0;
}

.rl-section .rl-field + .rl-chips {
  margin-top: 10px;
}

.rl-chips + .rl-field {
  margin-top: 12px;
}

.rl-platform-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* ---------- Colour ---------- */
.rl-custom-color { margin-block: 8px 10px; }

.rl-color-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.rl-hex {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 52px;
  padding: 0 14px;
  border: 1px solid var(--dn-field-line);
  border-radius: 14px;
  background: var(--dn-field);
}

.rl-hex:focus-within {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: -2px;
}

.rl-hex-hash {
  color: var(--dn-faint);
  font-size: 16px;
}

.rl-hex-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 16px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--dn-ink);
  outline: none;
}

.rl-color-save { padding-inline: 18px; }

.rl-swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0 0;
  padding: 9px;
  border-radius: 18px;
  background: var(--dn-canvas);
}

.rl-swatch-dot {
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border: 3px solid var(--dn-bg);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--dn-line);
  cursor: pointer;
}

.rl-swatch-dot[aria-pressed="true"], .rl-swatch-dot:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: 1px;
}

.rl-slider {
  margin-top: 16px;
}

.rl-slider-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--dn-muted);
}

/* ---------- Music ---------- */
.rl-music-panel,
.rl-music-sharing .rl-toggle-row {
  padding: 12px;
  border-radius: 18px;
  background: var(--dn-soft);
}

.rl-music-panel .rl-desc { margin: 0 0 10px; }
.rl-music-sharing { margin-top: 12px; }
.rl-music-settings .rl-hint a { overflow-wrap: anywhere; }

.rl-platforms {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
}

.rl-platform {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--dn-bg);
  display: flex;
  align-items: center;
  justify-content: center;
}

.rl-steps {
  margin: 0;
  padding-left: 20px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--dn-muted);
}

.rl-steps li + li {
  margin-top: 6px;
}

.rl-music-preview {
  display: grid;
  justify-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 12px;
  border-radius: 18px;
  background: var(--dn-canvas);
}

.rl-music-preview h4 { margin: 0; color: var(--dn-muted); font-size: 12px; font-weight: 650; }
.rl-music-preview > .music-activity-card { width: min(100%, 240px); }

/* ---------- Pair code (cream) ---------- */
.rl-code {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 14px 14px 16px;
  border-radius: 20px;
  background: var(--dn-cream);
}

.rl-code-label {
  font-size: 12.5px;
  color: var(--dn-cream-ink);
}

.rl-code-text {
  flex: 1;
  font-family: var(--dn-serif);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--dn-ink);
}

.rl-code-copy {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 14px;
  border: none;
  border-radius: 999px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-family: inherit;
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
}

/* ---------- Password ---------- */
.rl-pwd-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
}

.rl-pwd-field {
  position: relative;
}

.rl-pwd-field .rl-native-input {
  padding-right: 52px;
}

.rl-eye {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 40px;
  height: 40px;
  border: none;
  background: transparent;
  color: var(--dn-muted);
  font-size: 18px;
  cursor: pointer;
}

.rl-signout {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

/* ---------- Profile sheet ---------- */
.rl-profile-modal-layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--dn-canvas);
}

.rl-profile-modal-layout > ion-header {
  flex: none;
}

.rl-profile-scroll {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
  padding-block: 10px 16px;
}

.rl-profile-scroll > .nest-settings-stack {
  flex: none;
}

.nest-settings-stack > .rl-profile-identity {
  background: var(--dn-accent);
}

.rl-avatar-editor {
  display: flex;
  align-items: center;
  gap: 14px;
}

.rl-avatar-preview {
  width: clamp(60px, 18vw, 76px);
  aspect-ratio: 1;
  border-radius: 50%;
  border: 3px solid var(--dn-bg);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--dn-bg);
  font-size: 24px;
  font-weight: 600;
  overflow: hidden;
}

.rl-avatar-actions {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rl-avatar-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.rl-avatar-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rl-avatar-btn {
  min-height: 40px;
  padding: 0 14px;
  font-size: 13.5px;
}

.rl-avatar-btn--danger {
  color: var(--dn-danger);
}

.rl-avatar-hint {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--dn-muted);
}

.rl-profile-scroll .rl-chips { margin: 10px 0 0; padding: 2px 0; }
.rl-profile-scroll .rl-inline-form { margin-top: 10px; }
.rl-profile-footer {
  flex: none;
  padding: 10px var(--settings-gutter) calc(10px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--dn-line);
  background: var(--dn-bg);
}
.rl-profile-footer-inner { max-width: var(--settings-width); margin-inline: auto; }

/* kept: colour picker internals */
.duo-color-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 14px;
  border-radius: 999px;
  outline: none;
  cursor: pointer;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dn-ink) 12%, transparent);
}
.duo-color-range:focus-visible {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: 3px;
}
.hue-range {
  background: linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%);
}
.duo-color-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--dn-bg);
  border: 2px solid var(--dn-ink);
  box-shadow: none;
  cursor: pointer;
  transition: transform 0.1s ease;
}
.duo-color-range::-webkit-slider-thumb:active {
  transform: scale(1.18);
}
.duo-color-range::-moz-range-thumb {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--dn-bg);
  border: 2px solid var(--dn-ink);
  box-shadow: none;
  cursor: pointer;
}

.nest-settings-stack > .rl-language { padding: 0; }
.rl-language :deep(.nest-disclosure-trigger) {
  min-height: 64px;
  padding: 12px clamp(12px, 4vw, 18px);
  border: 0;
  border-radius: inherit;
}
.rl-language .nest-icon { font-size: 17px; }

.rl-language-labels {
  display: grid;
  gap: 3px;
  flex: 1;
  min-width: 0;
  color: var(--dn-ink);
  font-size: 13px;
}

.rl-language-labels > span,
.rl-language-group legend span {
  color: var(--dn-muted);
  font-size: 12px;
  font-weight: 400;
}

.rl-language-body {
  display: grid;
  gap: 16px;
  padding: 14px clamp(12px, 4vw, 18px);
  border-top: 1px solid var(--dn-line);
}

.rl-language-group {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.rl-language-group legend {
  margin-bottom: 8px;
  padding: 0;
  font-size: 13px;
  font-weight: 700;
}

.rl-gender-grid,
.rl-grammar-grid {
  display: grid;
  gap: 6px;
}

.rl-gender-grid {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 142px), 1fr));
}

.rl-gender-btn:last-child {
  grid-column: 1 / -1;
}

.rl-language-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  background: var(--dn-field);
  color: var(--dn-ink);
  cursor: pointer;
  text-align: left;
  font-size: 13px;
}

.rl-language-option ion-icon {
  flex-shrink: 0;
  font-size: 17px;
}

.rl-profile-error {
  margin: 0 0 8px;
  color: var(--dn-danger);
  font-size: 13px;
}

.rl-note-panel { padding: 10px; border-radius: 18px; background: var(--dn-accent); }
.rl-note-panel .rl-chips { margin-top: 8px; }
.rl-color-details .rl-slider:first-child { margin-top: 4px; }
.rl-color-details .rl-slider:last-child { padding-bottom: 4px; }

.rl-loc-card {
  align-items: flex-start;
  margin-top: 2px;
  background: var(--dn-soft);
}

.rl-loc-card--cream {
  background: var(--dn-cream);
}

.rl-loc-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.rl-loc-title {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--dn-ink);
  line-height: 1.3;
}

.rl-loc-sub {
  font-size: 13px;
  line-height: 1.45;
  color: var(--dn-muted);
}

.rl-loc-card--cream .rl-loc-sub {
  color: var(--dn-cream-ink);
}

.rl-loc-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
}

.rl-loc-actions .rl-full-btn {
  margin-top: 0;
}
</style>
