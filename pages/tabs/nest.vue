<template>
  <ion-page class="tabs-menu-page">
    <Teleport v-if="headerHost" :to="headerHost">
      <ion-header :translucent="true">
        <ion-toolbar>
          <div class="dn-page-header">
            <div class="header-action-row">
              <div class="nx-brand">
                <span class="nx-date" :title="plannerDate.full">
                  <span class="nx-date-full">{{ plannerDate.full }}</span>
                  <span class="nx-date-short">{{ plannerDate.short }}</span>
                </span>
                <h1 class="nx-brand-name">{{ headerTitle }}</h1>
              </div>
              <div class="nest-header-actions">
                <div
                  v-if="partnerUser?.id"
                  role="img"
                  class="nest-partner-status"
                  :class="{ 'is-offline': !isPartnerOnline }"
                  :aria-label="partnerActivityLabel"
                >
                  <span class="nest-partner-indicator" aria-hidden="true">
                    <span class="nest-partner-avatar" :style="{ backgroundColor: partnerUserAccentColor }">
                      <img
                        v-if="partnerAvatarImage && !partnerAvatarImgError"
                        :src="partnerAvatarImage"
                        alt=""
                        @error="partnerAvatarImgError = true"
                      />
                      <span v-else>{{ partnerDisplayName.charAt(0).toUpperCase() }}</span>
                    </span>
                    <span class="nest-partner-pip" :class="{ 'is-online': isPartnerOnline }"></span>
                  </span>
                  <span v-if="!isPartnerOnline" class="nest-partner-last-seen" aria-hidden="true">
                    {{ partnerLastActiveText || 'Offline' }}
                  </span>
                </div>
                <button
                  v-else
                  type="button"
                  class="dn-header-btn dn-header-btn--icon dn-header-btn--soft"
                  @click="navigateTo('/pairing')"
                  aria-label="Połącz konta"
                >
                  <ion-icon :icon="ioniconsPersonAddOutline" />
                </button>
                <button
                  type="button"
                  class="dn-header-btn dn-header-btn--icon dn-header-btn--soft"
                  aria-label="Edytuj układ Gniazdka" title="Edytuj układ"
                  @click="isLayoutEditorOpen = true"
                >
                  <ion-icon :icon="ioniconsGrid" />
                </button>
                <button
                  type="button"
                  class="dn-header-btn dn-header-btn--icon dn-header-btn--soft"
                  @click="isSettingsOpen = true"
                  aria-label="Ustawienia Gniazdka"
                >
                  <ion-icon :icon="ioniconsSettings" />
                </button>
              </div>
            </div>
          </div>
        </ion-toolbar>
      </ion-header>
    </Teleport>

    <ion-content :fullscreen="true" class="nest-content dn-refreshable">
      <!-- Native Pull-To-Refresh -->
      <ion-refresher slot="fixed" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>

      <div class="nx-page">
        <section v-if="nestCards.length === 0" class="nx-section nx-empty-box">
          <h2 class="nx-section-title">Twoje Gniazdko</h2>
          <p class="nx-empty">Dodaj karty, które chcesz mieć pod ręką.</p>
          <button type="button" class="dn-button-secondary nx-empty-btn" @click="isLayoutEditorOpen = true">Dodaj kartę</button>
        </section>
        <template v-for="card in nestCards" :key="card">
          <section v-if="card === 'summary'" class="nx-summary">
            <div class="nx-summary-card">
              <div class="nx-summary-cover">
                <div class="nx-identity">
                  <div class="nx-people">
                    <span class="nx-duo-avatars">
                      <span class="nx-avatar" :style="{ backgroundColor: currentUserAccentColor }">
                        <img
                          v-if="ownAvatarImage && !myAvatarImgError"
                          :src="ownAvatarImage"
                          alt=""
                          class="nx-avatar-img"
                          @error="myAvatarImgError = true"
                        />
                        <span v-else>{{ (currentUser.name || 'T').charAt(0).toUpperCase() }}</span>
                      </span>
                      <span class="nx-avatar nx-avatar--second" :style="{ backgroundColor: partnerUserAccentColor }">
                        <img
                          v-if="partnerAvatarImage && !partnerAvatarImgError"
                          :src="partnerAvatarImage"
                          alt=""
                          class="nx-avatar-img"
                          @error="partnerAvatarImgError = true"
                        />
                        <span v-else>{{ partnerUser ? partnerDisplayName.charAt(0).toUpperCase() : '?' }}</span>
                      </span>
                      <span class="nx-avatar-heart"><ion-icon :icon="ioniconsHeart" /></span>
                    </span>
                    <span>{{ currentUser.name || 'Ty' }} i {{ partnerUser?.name || partnerTitle }}</span>
                  </div>
                  <h2>{{ partnership?.nest_name || 'Nasze Gniazdko' }}</h2>
                </div>
                <div class="nx-day-counter">
                  <ion-icon :icon="ioniconsHeart" aria-hidden="true" />
                  <strong>{{ daysTogether }}</strong>
                  <span>{{ daysTogether === 1 ? 'dzień razem' : 'dni razem' }}</span>
                </div>
              </div>
              <DuoNestDisclosure class="nx-level-details">
                <template #summary>
                  <ion-icon :icon="getStageIcon(nestLevel)" aria-hidden="true" />
                  <span>Poziom {{ nestLevel }}</span>
                  <span class="nx-level-track" role="progressbar" :aria-label="'Postęp poziomu ' + nestLevel"
                    :aria-valuenow="Math.round(levelProgress * 100)" aria-valuemin="0" aria-valuemax="100">
                    <span :style="{ width: levelProgress * 100 + '%' }"></span>
                  </span>
                  <strong>{{ nestPoints }} pkt</strong>
                </template>
                <p>{{ currentStageName }} · jeszcze {{ pointsToNextLevel }} pkt do poziomu {{ nestLevel + 1 }}</p>
              </DuoNestDisclosure>
            </div>
            <div v-if="currentUser.love_note?.trim() || partnerUser?.love_note?.trim()" class="nx-notes">
              <figure v-if="currentUser.love_note?.trim()" class="nx-message">
                <blockquote>{{ currentUser.love_note }}</blockquote>
                <figcaption>{{ currentUser.name || 'Ty' }}</figcaption>
              </figure>
              <figure v-if="partnerUser?.love_note?.trim()" class="nx-message nx-message--partner">
                <blockquote>{{ partnerUser.love_note }}</blockquote>
                <figcaption>{{ partnerDisplayName }}</figcaption>
              </figure>
            </div>
          </section>

          <section v-if="card === 'points'" class="nx-section nx-widget nx-score">
            <h3 class="nx-section-title"><DuoNestIcon :name="card" tile />Zdobyte punkty</h3>
            <div class="nx-widget-panel nx-score-panel">
              <strong class="nx-stat">{{ nestPoints }} <small>pkt</small></strong>
              <div class="nx-score-people">
                <div v-for="row in scoreRows" :key="row.key" class="nx-score-row" :style="{ '--nx-person-tone': row.color }">
                  <span>{{ row.name }}</span><b>{{ row.points }}</b>
                  <div class="nx-score-track" aria-hidden="true"><i :style="{ width: row.share + '%' }"></i></div>
                </div>
              </div>
            </div>
            <DuoNestDisclosure class="nx-disclosure" label="Bilans zadań">
              <dl class="nx-task-balance">
                <div v-for="row in scoreRows" :key="row.key">
                  <dt>{{ row.name }}</dt>
                  <dd>{{ row.tasks }}</dd>
                </div>
              </dl>
              <p>{{ duoHarmonyMessage }}</p>
            </DuoNestDisclosure>
          </section>

          <section v-if="card === 'rewards'" class="nx-section nx-widget nx-rewards">
            <h3 class="nx-section-title"><DuoNestIcon :name="card" tile />Cele i nagrody</h3>

            <div class="nx-widget-panel nx-reward-panel">
              <span class="nx-reward-ring" aria-hidden="true"
                :style="{ '--nx-goal-progress': (milestonesList.length ? completedMilestonesCount / milestonesList.length * 100 : 0) + '%' }">
                <ion-icon :icon="ioniconsCheckmarkOutline" />
              </span>
              <div>
                <strong class="nx-stat">{{ completedMilestonesCount }} <small>/ {{ milestonesList.length }}</small></strong>
                <p class="nx-widget-caption">Ukończone cele</p>
                <p class="nx-widget-caption">Do wydania: {{ availableNestPoints }} pkt</p>
              </div>
            </div>
            <div v-if="milestonesList.length" class="nx-reward-actions">
              <DuoNestDisclosure class="nx-disclosure" label="Lista celów">
                <div class="nx-chips" data-no-swipe>
                  <button type="button" class="dn-filter-chip" :class="{ active: activeMilestoneFilter === 'all' }" @click="activeMilestoneFilter = 'all'">
                    Wszystkie <span class="nx-chip-count">{{ milestonesList.length }}</span>
                  </button>
                  <button type="button" class="dn-filter-chip" :class="{ active: activeMilestoneFilter === 'shared' }" @click="activeMilestoneFilter = 'shared'">
                    Wspólne <span class="nx-chip-count">{{ sharedCount }}</span>
                  </button>
                  <button type="button" class="dn-filter-chip" :class="{ active: activeMilestoneFilter === 'mine' }" @click="activeMilestoneFilter = 'mine'">
                    Dla Ciebie <span class="nx-chip-count">{{ mineCount }}</span>
                  </button>
                  <button v-if="partnerUser" type="button" class="dn-filter-chip" :class="{ active: activeMilestoneFilter === 'theirs' }" @click="activeMilestoneFilter = 'theirs'">
                    Dla {{ partnerUser.name || partnerDopelniacz }} <span class="nx-chip-count">{{ theirsCount }}</span>
                  </button>
                </div>

                <div v-if="filteredMilestones.length > 0" class="nx-goals">
                  <div
                    v-for="goal in filteredMilestones"
                    :key="goal.id"
                    class="nx-goal"
                    :class="{ 'is-ready': isGoalReady(goal), 'is-claimed': goal.is_completed }"
                  >
                    <div class="nx-goal-top">
                      <div class="nx-row-body">
                        <span class="nx-row-title">{{ goal.title }}</span>
                        <span class="nx-row-sub">{{ getGoalScopeInfo(goal).label }}<template v-if="goal.description"> · {{ goal.description }}</template></span>
                      </div>
                      <button type="button" class="nx-icon-btn" @click.stop="openEditMilestoneModal(goal)" aria-label="Edytuj cel">
                        <ion-icon :icon="ioniconsCreateOutline" />
                      </button>
                    </div>
                    <div class="nx-bar"><div class="nx-bar-fill" :style="{ width: getGoalProgressPct(goal) + '%' }"></div></div>
                    <div class="nx-level-row nx-level-row--meta">
                      <span>{{ goal.is_completed ? 'Zrealizowano' : `${Math.min(getGoalCurrentPoints(goal), milestonePointCost(goal.target_points))} / ${milestonePointCost(goal.target_points)} pkt` }}</span>
                      <span v-if="!goal.is_completed">{{ isGoalReady(goal) ? 'Gotowe' : `${getGoalProgressPct(goal)}%` }}</span>
                      <button v-else type="button" class="dn-button-link nx-text-btn" @click="handleReactivateMilestone(goal)">Ustaw ponownie</button>
                    </div>
                    <button v-if="isGoalReady(goal)" type="button" class="dn-button-primary nx-claim" @click="handleClaimMilestone(goal)">
                      <ion-icon :icon="ioniconsGiftOutline" />
                      <span>Odbierzcie nagrodę</span>
                    </button>
                  </div>
                </div>
                <div v-else class="nx-empty-box">
                  <p class="nx-empty">Brak celów w tej kategorii.</p>
                  <button type="button" class="dn-button-secondary nx-empty-btn" @click="openCreateMilestoneModal">Dodaj cel</button>
                </div>
              </DuoNestDisclosure>
              <button type="button" class="nx-round-btn" @click="openCreateMilestoneModal" aria-label="Dodaj cel">
                <ion-icon :icon="ioniconsAddOutline" />
              </button>
            </div>
            <button v-else class="nx-inline-action" type="button" @click="openCreateMilestoneModal">Dodaj pierwszy cel</button>
          </section>
          <section v-if="card === 'mood'" class="nx-section nx-widget nx-mood">
            <h3 class="nx-section-title"><DuoNestIcon :name="card" tile />Nastrój</h3>
            <div v-if="partnerUser" class="nx-widget-panel nx-mood-panel">
              <div class="nx-mood-person">
                <DuoMoodFace v-if="partnerMood.face" :mood="partnerMood.face" />
                <DuoNestIcon v-else name="mood" tile />
                <div>
                  <strong>{{ partnerMood.label }}</strong>
                  <p class="nx-widget-caption">{{ partnerDisplayName }} · {{ formattedMoodTime }}</p>
                </div>
              </div>
              <p v-if="partnerUser.mood_note?.trim()" class="nx-mood-note">„{{ partnerUser.mood_note }}”</p>
            </div>
            <DuoNestDisclosure class="nx-disclosure" label="Ustaw mój nastrój">
              <form class="nx-card-form" @submit.prevent="selectedMood && updateMood(selectedMood, moodNote)">
                <div class="nx-mood-choices" role="group" aria-label="Jak się dziś czujesz?" data-no-swipe>
                  <button
                    v-for="mood in MOOD_CHOICES"
                    :key="mood.id"
                    type="button"
                    class="dn-filter-chip"
                    :class="{ active: selectedMood === mood.id }"
                    :aria-pressed="selectedMood === mood.id"
                    @click="selectedMood = mood.id"
                  >
                    <DuoMoodFace :mood="mood.id" />
                    {{ mood.label }}
                  </button>
                </div>
                <ion-input
                  v-model="moodNote" maxlength="120"
                  class="nx-card-input"
                  aria-label="Notatka do nastroju"
                  placeholder="Notatka do nastroju (opcjonalnie)"
                  :clear-input="true"
                />
                <button type="submit" class="dn-button-primary" :disabled="!selectedMood">Zapisz nastrój</button>
              </form>
            </DuoNestDisclosure>
          </section>

          <DuoMusicCard v-if="card === 'music' && partnerPlayback" class="nx-music-card"
            :playback="partnerPlayback" :user-name="partnerUser?.name || partnerTitle" compact />
          <section v-if="card === 'music' && !partnerPlayback" class="nx-section nx-widget nx-music">
            <h3 class="nx-section-title"><DuoNestIcon :name="card" tile />Muzyka</h3>
            <div class="nx-widget-panel nx-music-empty">
              <span class="nx-music-disc" aria-hidden="true"></span>
              <p class="nx-widget-caption">Brak udostępnionej muzyki</p>
            </div>
          </section>

          <section v-if="card === 'gestures'" class="nx-section nx-gesture-tray dn-local-button-colors">
            <div class="nx-section-head">
              <h3 class="nx-section-title">Drobny gest</h3>
              <span v-if="isNudgeRateLimited" class="nx-section-meta">Kolejny za {{ formattedNextNudgeTime }}</span>
            </div>

            <div class="nx-gestures" data-no-swipe>
              <button
                v-for="n in nudgePresets"
                :key="n.id"
                type="button"
                class="nx-gesture"
                :disabled="isNudgeRateLimited"
                @click="sendQuickNudge(n.id, n.defaultMsg)"
              >
                <DuoNestIcon :name="'nudge-' + n.id" class="nx-gesture-icon" />
                <span class="nx-gesture-label">{{ n.title }}</span>
              </button>
            </div>
            <DuoNestDisclosure class="nx-disclosure" :label="nudgeMessage.trim() ? 'Edytuj wiadomość' : 'Dodaj wiadomość'">
              <ion-input
                v-model="nudgeMessage" maxlength="200"
                class="nx-card-input"
                aria-label="Wiadomość do gestu"
                placeholder="Wiadomość (opcjonalnie)"
                :clear-input="true"
              />
            </DuoNestDisclosure>
            <DuoNestDisclosure v-if="nudgesList.length" class="nx-disclosure nx-nudge-history" label="Ostatnie gesty">
              <div v-for="nudge in nudgesList.slice(0, 4)" :key="nudge.id" class="nx-list-row">
                <span class="nx-row-icon"><DuoNestIcon :name="'nudge-' + nudge.nudge_type" /></span>
                <span class="nx-row-body">
                  <span class="nx-row-title">{{ nudge.message || getDuoGestureMeta(nudge.nudge_type).title }}</span>
                  <span class="nx-row-sub">
                    {{ nudge.sender_id === currentUser.id ? 'Od Ciebie' : 'Od ' + partnerDopelniaczName }}
                    <template v-if="formatNudgeDateTime(nudge.created_at)"> · {{ formatNudgeDateTime(nudge.created_at) }}</template>
                  </span>
                </span>
              </div>
            </DuoNestDisclosure>
          </section>

          <section v-if="card === 'today'" class="nx-section nx-agenda dn-local-button-colors">
            <div class="nx-section-head">
              <h3 class="nx-section-title">Plan dnia</h3>
              <NuxtLink v-if="isFeatureEnabled('tasks')" to="/tabs/tasks" class="dn-button-link nx-link">Zadania</NuxtLink>
            </div>

            <div v-if="isFeatureEnabled('calendar')" class="nx-week" role="group" aria-label="Dni tygodnia">
              <button v-for="day in weekDays" :key="day.key" type="button"
                :aria-label="day.label" :aria-pressed="day.key === agendaDay" :aria-current="day.key === todayKey ? 'date' : undefined"
                @click="pickedDay = day.key">
                <span>{{ day.weekday }}</span><b>{{ day.number }}</b><i :class="{ marked: day.hasEvents }"></i>
              </button>
            </div>
            <div v-if="agendaDay === todayKey && isFeatureEnabled('tasks') && pendingChores.length > 0" class="nx-list">
              <button
                v-for="task in pendingChores.slice(0, 3)"
                :key="task.id"
                type="button"
                class="nx-list-row"
                @click="toggleTask(task.id)"
              >
                <span class="nx-check" :class="{ checked: task.is_completed }">
                  <ion-icon v-if="task.is_completed" :icon="ioniconsCheckmarkOutline" />
                </span>
                <span class="nx-row-body">
                  <span class="nx-row-title">{{ task.title }}</span>
                  <span class="nx-row-sub">
                    {{ task.assigned_to ? (task.assigned_to === currentUser?.id ? 'Dla Ciebie' : ('Dla ' + (partnerUser?.name || partnerDopelniacz.toLowerCase()))) : 'Wspólne' }}
                  </span>
                </span>
                <span class="nx-row-trail">+{{ taskRewardPoints(task.points) }}</span>
              </button>
            </div>
            <p v-else-if="agendaDay === todayKey && isFeatureEnabled('tasks')" class="nx-empty">Wszystko zrobione. Czas na relaks.</p>

            <NuxtLink v-for="event in agendaEvents" :key="event.id" to="/tabs/calendar" class="nx-event">
              <span class="nx-event-date">
                <span class="nx-event-day">{{ new Date(event.start_time).getDate() }}</span>
                <span class="nx-event-month">{{ new Date(event.start_time).toLocaleDateString('pl-PL', { month: 'short' }).replace('.', '') }}</span>
              </span>
              <span class="nx-row-body">
                <span class="nx-row-title">{{ event.title }}</span>
                <span class="nx-row-sub">{{ formatEventDate(event.start_time) }}</span>
              </span>
              <ion-icon :icon="ioniconsChevronForwardOutline" class="nx-chevron" />
            </NuxtLink>
            <NuxtLink v-if="nextAgendaEvent" to="/tabs/calendar" class="nx-event">
              <DuoNestIcon name="today" tile />
              <span class="nx-row-body">
                <span class="nx-row-sub">Najbliższe wydarzenie · {{ formatEventDate(nextAgendaEvent.start_time) }}</span>
                <span class="nx-row-title">{{ nextAgendaEvent.title }}</span>
              </span>
              <ion-icon :icon="ioniconsChevronForwardOutline" class="nx-chevron" aria-hidden="true" />
            </NuxtLink>
            <p v-else-if="!agendaEvents.length && (agendaDay !== todayKey || !isFeatureEnabled('tasks'))" class="nx-empty">
              Brak wydarzeń do pokazania.
            </p>
          </section>

          <section v-if="card === 'doodle'" class="nx-sketch" aria-label="Otrzymany rysunek">
            <button type="button" class="nx-doodle dn-button-preview" :class="{ 'has-sketch': hasDoodleContent }" aria-label="Otwórz edytor rysunku dla drugiej osoby" @click="isDoodleModalOpen = true">
              <canvas
                v-show="hasDoodleContent"
                :ref="setPreviewCanvas"
                :width="DOODLE_WIDTH"
                :height="DOODLE_HEIGHT"
                class="nx-doodle-canvas"
                aria-hidden="true"
              ></canvas>
              <span class="nx-sketch-caption">
                <DuoNestIcon name="doodle" tile />
                <span class="nx-sketch-copy">
                  <strong>Otrzymany rysunek</strong>
                  <span v-if="hasDoodleContent">{{ partnerUser?.name || receivedDoodle?.author_name || 'Od drugiej osoby' }}</span>
                  <span v-else-if="partnerDoodleLoaded">Nie ma jeszcze rysunku</span>
                  <span v-else>Wczytywanie…</span>
                </span>
                <span class="nx-sketch-action">Rysuj</span>
              </span>
            </button>
          </section>
          <DuoLocationCard v-if="card === 'location' && partnership" :partner-name="partnerDisplayName"
            :open-from-widget="widgetLocationOpen" @map-closed="widgetLocationOpen = false" />
          <section v-if="card === 'shortcuts'" class="nx-section nx-launcher">
            <div class="nx-section-head"><h3 class="nx-section-title"><DuoNestIcon :name="card" />Skróty</h3></div>
            <div v-if="enabledFeatures.length" class="nx-shortcuts">
              <NuxtLink v-for="feature in enabledFeatures" :key="feature" :to="featurePath(feature)" class="nx-shortcut">
                <DuoNestIcon :name="feature" tile />
                {{ FEATURE_DETAILS[feature].label }}
              </NuxtLink>
            </div>
            <p v-else class="nx-empty">Skróty pojawią się po wybraniu zakładek w ustawieniach.</p>
          </section>
        </template>
        <DuoLocationCard v-if="widgetLocationOpen && partnership && !nestCards.includes('location')"
          :partner-name="partnerDisplayName" open-from-widget standalone @map-closed="widgetLocationOpen = false" />

      </div>

      <!-- MODAL: ADD / EDIT MILESTONE GOAL (NO EMOJI - CLEAN SCOPE SELECTOR) -->
      <ion-modal
        :is-open="isMilestoneModalOpen"
        @didDismiss="closeMilestoneModal"
        class="dn-form-sheet-modal dn-pastel-sheet"
        :expand-to-scroll="false"
        :breakpoints="[0, 0.92, 1]"
        :initial-breakpoint="0.92"
        :handle="true"
        data-no-swipe="true"
        aria-labelledby="milestone-sheet-title"
      >
        <ion-header class="dn-form-sheet-header ion-no-border">
          <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
          <ion-toolbar>
            <div class="dn-form-sheet-heading">
              <div class="dn-form-sheet-title-row">
                <DuoNestIcon name="rewards" tile />
                <div class="dn-form-sheet-title-text">
                  <h3 id="milestone-sheet-title" class="dn-form-sheet-title">{{ editingMilestoneId ? 'Edytuj cel' : 'Nowy cel' }}</h3>
                  <span class="dn-form-sheet-subtitle">Nagroda za wspólnie zebrane punkty</span>
                </div>
              </div>
              <button type="button" class="dn-form-sheet-close" @click="closeMilestoneModal" aria-label="Zamknij">
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </ion-toolbar>
        </ion-header>

        <ion-content class="ion-padding">
        <div class="modal-wrapper-inner">

          <div class="modal-form-body">
            <!-- 1. DLA KOGO JEST TEN CEL? (WSPÓLNY / TY / PARTNER) -->
            <div class="form-group dn-sheet-section">
              <label class="form-label">Dla kogo jest ten cel / nagroda? *</label>
              <div class="scope-choice-grid">
                <button
                  type="button"
                  class="scope-choice-btn"
                  :class="{ active: milestoneForm.assigned_to === null }"
                  @click="milestoneForm.assigned_to = null"
                >
                  <ion-icon :icon="ioniconsPeopleOutline" class="scope-btn-icon" />
                  <div class="scope-btn-texts">
                    <span class="scope-btn-title">Wspólny cel</span>
                    <span class="scope-btn-sub">Dla Was obojga (punkty Gniazdka)</span>
                  </div>
                </button>

                <button
                  type="button"
                  class="scope-choice-btn"
                  :class="{ active: milestoneForm.assigned_to === currentUser?.id }"
                  @click="milestoneForm.assigned_to = currentUser?.id || ''"
                >
                  <ion-icon :icon="ioniconsPersonOutline" class="scope-btn-icon" />
                  <div class="scope-btn-texts">
                    <span class="scope-btn-title">Dla Ciebie</span>
                    <span class="scope-btn-sub">Za Twoje zadania i gesty</span>
                  </div>
                </button>

                <button
                  type="button"
                  class="scope-choice-btn"
                  :class="{ active: milestoneForm.assigned_to === partnerUser?.id }"
                  @click="milestoneForm.assigned_to = partnerUser?.id || 'partner'"
                  v-if="partnerUser"
                >
                  <ion-icon :icon="ioniconsHeart" class="scope-btn-icon" />
                  <div class="scope-btn-texts">
                    <span class="scope-btn-title">Dla {{ partnerDisplayName }}</span>
                    <span class="scope-btn-sub">Nagroda za punkty {{ partnerDopelniacz.toLowerCase() }}</span>
                  </div>
                </button>
              </div>
            </div>

            <!-- 2. QUICK TEXT SUGGESTIONS -->
            <div class="form-group dn-sheet-section">
              <label class="form-label">Szybkie propozycje nagród dla par</label>
              <div class="presets-scroll-row">
                <button
                  type="button"
                  v-for="sugg in textRewardSuggestions"
                  :key="sugg.title"
                  class="text-preset-chip"
                  :class="{ active: milestoneForm.title === sugg.title }"
                  @click="applyTextSuggestion(sugg)"
                >
                  <span class="preset-name">{{ sugg.title }}</span>
                  <span class="preset-pts">{{ sugg.pts }} pkt</span>
                </button>
              </div>
            </div>

            <!-- 3. TITLE (CLEAN INPUT - NO EMOJI) -->
            <div class="form-group">
              <label class="form-label">Nazwa nagrody / celu *</label>
              <ion-input aria-label="Nazwa nagrody"
                v-model="milestoneForm.title" maxlength="100"
                placeholder="np. Wspólny seans filmowy z pizzą, Masaż pleców..."
                class="modal-styled-input"
                :clear-input="true"
              />
            </div>

            <!-- 4. TARGET POINTS -->
            <div class="form-group">
              <div class="label-with-pts-val">
                <label class="form-label">Wymagane punkty *</label>
                <span class="pts-target-badge">{{ milestoneForm.target_points || 0 }} pkt</span>
              </div>

              <!-- Custom points input -->
              <div class="custom-pts-input-wrap">
                <ion-input aria-label="Wymagane punkty"
                  :value="milestoneForm.target_points"
                  @ionInput="handleMilestonePtsInput"
                  @keydown="filterDigitsKeydown"
                  type="text"
                  inputmode="numeric"
                  pattern="[0-9]*"
                  maxlength="5"
                  placeholder="Wpisz liczbę punktów..."
                  class="modal-styled-input custom-pts-input"
                />
                <span class="pts-suffix-label">pkt</span>
              </div>

              <!-- Quick selection presets -->
              <div class="quick-pts-label">Szybki wybór:</div>
              <div class="quick-pts-row">
                <button
                  type="button"
                  v-for="pts in quickPointOptions"
                  :key="pts"
                  class="pts-option-pill"
                  :class="{ active: Number(milestoneForm.target_points) === pts }"
                  @click="milestoneForm.target_points = pts"
                >
                  {{ pts }} pkt
                </button>
              </div>
            </div>

            <!-- 5. DESCRIPTION -->
            <div class="form-group">
              <label class="form-label">Dodatkowe ustalenia / opis (opcjonalnie)</label>
              <ion-textarea aria-label="Dodatkowe ustalenia"
                v-model="milestoneForm.description" maxlength="500"
                placeholder="np. Kto przegrał w sprzątaniu robi kolację i deser..."
                class="modal-styled-input modal-textarea-styled"
                :rows="2"
              />
            </div>

            <!-- ACTION BUTTONS -->
            <div class="modal-actions-footer">
              <button
                v-if="editingMilestoneId"
                type="button"
                class="delete-milestone-btn"
                @click="removeCurrentMilestone"
                :disabled="isSavingMilestone"
              >
                <ion-icon :icon="ioniconsTrashOutline" />
                <span>Usuń cel</span>
              </button>
              <button
                type="button"
                class="save-milestone-btn dn-button-sea"
                @click="saveMilestone"
                :disabled="isSavingMilestone || !milestoneForm.title.trim() || !milestoneForm.target_points || Number(milestoneForm.target_points) < 10"
              >
                <ion-icon :icon="ioniconsCheckmarkDoneOutline" />
                <span>{{ editingMilestoneId ? 'Zapisz zmiany' : 'Utwórz cel' }}</span>
              </button>
            </div>
          </div>
        </div>
        </ion-content>
      </ion-modal>

      <!-- SHARED DOODLE / LIVE DRAWING STUDIO MODAL -->
      <DuoNestSettings :is-open="isSettingsOpen" :music-return="musicReturn" @close="closeSettings" />
      <DuoNestLayoutEditor :is-open="isLayoutEditorOpen" @close="isLayoutEditorOpen = false" />
      <DuoDoodleModal :is-open="isDoodleModalOpen" @close="isDoodleModalOpen = false" />

    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import { isTaskPending } from '~/functions/src/taskSchedule'
import { useMusic } from '~/composables/useMusic'
import { useConfirm } from '~/composables/useConfirm'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import DuoMoodFace from '~/components/DuoMoodFace.vue'
import { MOOD_CHOICES, moodDisplay, type MoodId } from '~/functions/src/moods'
import { taskRewardPoints } from '~/functions/src/taskPoints'
import { availableRewardPoints, milestonePointCost } from '~/functions/src/rewardPoints'
import type { NestMilestone } from '~/types/duo'
import DuoDoodleModal from '~/components/DuoDoodleModal.vue'
import { featurePath } from '~/utils/duoPersonalization'
import { FEATURE_DETAILS } from '~/utils/duoPersonalizationUi'
import { DUO_GESTURE_PRESETS, formatNudgeDateTime, getDuoGestureMeta } from '~/utils/duoGestures'
import { DOODLE_HEIGHT, DOODLE_WIDTH, doodleForDay, redrawDoodle } from '~/utils/duoDoodle'

defineProps<{ headerHost: HTMLElement | null; headerTitle: string }>()

const { ownAvatarImage, partnerAvatarImage } = useDuoAvatars()

const {
  currentUser,
  partnerUser,
  partnership,
  nestLevel,
  nestPoints,
  pointsToNextLevel,
  levelProgress,
  daysTogether,
  tasksList,
  eventsList,
  isPartnerOnline,
  partnerLastSeenAt,
  updateMood,
  sendNudge,
  nudgesList,
  isNudgeRateLimited,
  formattedNextNudgeTime,
  toggleTask,
  currentUserAccentColor,
  partnerUserAccentColor,
  getUserAccentColor,
  hexToRgba,
  userPoints,
  partnerPoints,
  userPointsPct,
  partnerPointsPct,
  userCompletedTasksCount,
  partnerCompletedTasksCount,
  milestonesList,
  addMilestone,
  updateMilestone,
  deleteMilestone,
  claimMilestone,
  reactivateMilestone,
  initFirebaseSync,
  partnerDoodle,
  partnerDoodleLoaded,
  partnerTitle,
  partnerDopelniacz,
  partnerDisplayName,
  partnerDopelniaczName,
} = useDuoState()

const { confirm } = useConfirm()
const { nestCards, enabledFeatures, isFeatureEnabled } = useDuoPersonalization()
const router = useRouter()
const widgetLocationOpen = ref(false)
watch([() => router.currentRoute.value.fullPath, () => partnership.value?.id], () => {
  const { path, query: { location, ...query }, hash } = router.currentRoute.value
  if (path !== '/tabs/nest' || location !== 'open' || !partnership.value) return
  widgetLocationOpen.value = true
  void router.replace({ path, query, hash })
}, { immediate: true })
const isSettingsOpen = ref(false)
const musicReturn = ref<'connected' | 'profile'>()

function closeSettings() {
  isSettingsOpen.value = false
  musicReturn.value = undefined
}

watch(() => router.currentRoute.value.fullPath, () => {
  const { path, query, hash } = router.currentRoute.value
  if (path.replace(/\/$/, '') !== '/tabs/nest') {
    closeSettings()
    return
  }
  const { music, ...otherQuery } = query
  if (music !== 'connected' && music !== 'profile') return

  musicReturn.value = music
  isSettingsOpen.value = true
  void router.replace({ path, query: otherQuery, hash })
}, { immediate: true })

const isLayoutEditorOpen = ref(false)
const myAvatarImgError = ref(false)
const partnerAvatarImgError = ref(false)
watch(ownAvatarImage, () => {
  myAvatarImgError.value = false
})
watch(partnerAvatarImage, () => {
  partnerAvatarImgError.value = false
})

const {
  partnerPlayback,
  startMusicPolling,
  stopMusicPolling
} = useMusic()

const isDoodleModalOpen = ref(false)
const doodleToday = useDoodleToday()
const receivedDoodle = computed(() =>
  doodleForDay(partnerDoodle.value, doodleToday.value, partnership.value?.id, partnerUser.value?.id)
)
const hasDoodleContent = computed(() => !!receivedDoodle.value?.strokes.length)
const previewCanvasRef = ref<HTMLCanvasElement | null>(null)
function setPreviewCanvas(value: unknown) {
  previewCanvasRef.value = value instanceof HTMLCanvasElement ? value : null
}

const renderPreviewCanvas = () => {
  redrawDoodle(previewCanvasRef.value, receivedDoodle.value?.strokes ?? [])
}

// iOS can discard canvas backing stores when the app is backgrounded.
let previewRaf = 0
const schedulePreviewRender = () => {
  if (typeof window === 'undefined') return
  cancelAnimationFrame(previewRaf)
  previewRaf = requestAnimationFrame(() => renderPreviewCanvas())
}
watch(receivedDoodle, schedulePreviewRender, { flush: 'post' })
const liveNowMs = ref(Date.now())
const onPreviewVisibility = () => {
  if (!document.hidden) {
    liveNowMs.value = Date.now()
    schedulePreviewRender()
  }
}

watch(previewCanvasRef, (canvas, prev) => {
  prev?.removeEventListener('contextrestored', schedulePreviewRender)
  if (canvas) {
    canvas.addEventListener('contextrestored', schedulePreviewRender)
    schedulePreviewRender()
  }
}, { immediate: true, flush: 'post' })

onIonViewDidEnter(() => schedulePreviewRender())

let activityTimer: ReturnType<typeof setInterval> | undefined

onMounted(async () => {
  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onPreviewVisibility)
    window.addEventListener('pageshow', schedulePreviewRender)
    activityTimer = setInterval(() => {
      liveNowMs.value = Date.now()
    }, 20000)
  }

  startMusicPolling()

  try {
    await initFirebaseSync()
  } catch (_) {}

  nextTick(() => {
    renderPreviewCanvas()
  })
})

onUnmounted(() => {
  cancelAnimationFrame(previewRaf)
  document.removeEventListener('visibilitychange', onPreviewVisibility)
  window.removeEventListener('pageshow', schedulePreviewRender)
  stopMusicPolling()
  if (activityTimer) {
    clearInterval(activityTimer)
    activityTimer = undefined
  }
})

const partnerLastActiveText = computed(() => {
  if (isPartnerOnline.value || !partnerLastSeenAt.value) return null
  const lastSeen = Date.parse(partnerLastSeenAt.value)
  if (!Number.isFinite(lastSeen)) return null

  const minutes = Math.floor((liveNowMs.value - lastSeen) / 60_000)
  if (minutes < 1) return 'przed chwilą'
  if (minutes < 60) return `${minutes} min temu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} godz. temu`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 dzień temu' : `${days} dni temu`
})

const partnerActivityLabel = computed(() => {
  const name = partnerDisplayName.value
  if (isPartnerOnline.value) return `${name} jest teraz online`
  return partnerLastActiveText.value
    ? `${name} jest offline. Ostatnia aktywność: ${partnerLastActiveText.value}.`
    : `${name} jest offline.`
})

const stageNames: Record<number, { name: string; desc: string }> = {
  1: { name: 'Przytulne Gałązki', desc: 'Fundament Waszego wspólnego domu. Każde drobne zadanie splata nowe gałązki.' },
  2: { name: 'Ciepły Puch i Mech', desc: 'Gniazdko staje się wyjątkowo miękkie i przytulne. Znakomicie współpracujecie!' },
  3: { name: 'Wygodny Szałas Marzeń', desc: 'Solidna kryjówka pełna miłości, harmonii i wspólnych rytuałów.' },
  4: { name: 'Mistrzowskie Gniazdo', desc: 'Prawdziwe arcydzieło domowego ładu i partnerstwa. Jesteście zgranym duetem!' },
  5: { name: 'Magiczny Zamek Miłości', desc: 'Najwyższy stopień zaufania i wspólnego szczęścia. Legendarne gniazdo!' }
}

const currentStageName = computed(() => {
  const lvl = Math.min(Math.max(nestLevel.value, 1), 5)
  return stageNames[lvl]?.name || 'Przytulne Gniazdko'
})

const currentStageDescription = computed(() => {
  const lvl = Math.min(Math.max(nestLevel.value, 1), 5)
  return stageNames[lvl]?.desc || ''
})

const getStageIcon = (level: number) => {
  const icons: Record<number, any> = {
    1: ioniconsLeaf,
    2: ioniconsSparkles,
    3: ioniconsHome,
    4: ioniconsStar,
    5: ioniconsHeart
  }
  const lvl = Math.min(Math.max(level, 1), 5)
  return icons[lvl] || ioniconsLeaf
}

const pendingChores = computed(() => {
  return tasksList.value.filter(task => isTaskPending(task, liveNowMs.value))
})

const todayKey = computed(() => new Date(liveNowMs.value).toDateString())
const plannerDate = computed(() => {
  const date = new Date(liveNowMs.value)
  return {
    full: date.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }),
    short: date.toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' })
  }
})
const pickedDay = ref('')
watch(todayKey, () => { pickedDay.value = '' })
const agendaDay = computed(() => pickedDay.value || todayKey.value)
const weekDays = computed(() => {
  const monday = new Date(liveNowMs.value)
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7)
  const eventDays = new Set(eventsList.value.map(event => new Date(event.start_time).toDateString()))
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + index)
    const key = date.toDateString()
    return { key, number: date.getDate(), weekday: date.toLocaleDateString('pl-PL', { weekday: 'short' }),
      label: date.toLocaleDateString('pl-PL', { dateStyle: 'full' }), hasEvents: eventDays.has(key) }
  })
})
const agendaEvents = computed(() => isFeatureEnabled('calendar')
  ? eventsList.value.filter(event => new Date(event.start_time).toDateString() === agendaDay.value)
  : [])
const nextAgendaEvent = computed(() =>
  isFeatureEnabled('calendar') && agendaDay.value === todayKey.value && !agendaEvents.value.length
    ? eventsList.value.find(event => Date.parse(event.start_time) > liveNowMs.value)
    : undefined
)

const scoreRows = computed(() => [
  { key: 'mine', name: currentUser.value.name || 'Ty', points: userPoints.value, share: userPointsPct.value,
    color: currentUserAccentColor.value, tasks: userCompletedTasksCount.value },
  { key: 'partner', name: partnerUser.value?.name || partnerTitle.value, points: partnerPoints.value, share: partnerPointsPct.value,
    color: partnerUserAccentColor.value, tasks: partnerCompletedTasksCount.value }
])

const formattedMoodTime = computed(() => {
  if (!partnerUser.value?.mood_updated_at) return 'Dzisiaj'
  const date = new Date(partnerUser.value.mood_updated_at)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
})

const partnerMood = computed(() => moodDisplay(partnerUser.value?.current_mood))
const selectedMood = ref<MoodId | null>(null)
const moodNote = ref('')
watch([() => currentUser.value.current_mood, () => currentUser.value.mood_note], ([mood, note]) => {
  selectedMood.value = MOOD_CHOICES.find(choice => choice.id === mood)?.id ?? null
  moodNote.value = note || ''
}, { immediate: true })

const formatEventDate = (dateStr: string) => {
  try {
    const d = new Date(dateStr)
    return d.toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
  } catch (e) {
    return dateStr
  }
}

const nudgePresets = DUO_GESTURE_PRESETS
const nudgeMessage = ref('')

const sendQuickNudge = async (type: string, msg: string) => {
  const draft = nudgeMessage.value
  if (await sendNudge(type, draft.trim() || msg) && nudgeMessage.value === draft) {
    nudgeMessage.value = ''
  }
}

// --- DUO POINTS & MILESTONES STATE ---
const duoHarmonyMessage = computed(() => {
  const diff = Math.abs(userPointsPct.value - partnerPointsPct.value)
  if (nestPoints.value === 0) {
    return 'Czas zacząć zbierać punkty! Ukończcie pierwsze wspólne zadanie.'
  }
  if (diff <= 15) {
    return 'Idealny balans w związku! Dzielicie się obowiązkami ramię w ramię.'
  }
  if (userPointsPct.value > partnerPointsPct.value) {
    return `Prowadzisz z wynikiem ${userPoints.value} pkt! ${partnerDisplayName.value} na pewno to docenia.`
  }
  return `${partnerDisplayName.value} ma dziś małą przewagę (${partnerPoints.value} pkt)! Czas wyrównać szanse.`
})

const completedMilestonesCount = computed(() => {
  return milestonesList.value.filter(m => m.is_completed).length
})

// Scope filtering for Milestones
const activeMilestoneFilter = ref<'all' | 'shared' | 'mine' | 'theirs'>('all')

const sharedCount = computed(() => {
  return milestonesList.value.filter(m => !m.assigned_to).length
})

const mineCount = computed(() => {
  return milestonesList.value.filter(m => m.assigned_to === currentUser.value.id).length
})

const theirsCount = computed(() => {
  if (!partnerUser.value) return 0
  return milestonesList.value.filter(m => m.assigned_to === partnerUser.value?.id).length
})

const filteredMilestones = computed(() => {
  if (activeMilestoneFilter.value === 'shared') {
    return milestonesList.value.filter(m => !m.assigned_to)
  }
  if (activeMilestoneFilter.value === 'mine') {
    return milestonesList.value.filter(m => m.assigned_to === currentUser.value.id)
  }
  if (activeMilestoneFilter.value === 'theirs') {
    return milestonesList.value.filter(m => partnerUser.value && m.assigned_to === partnerUser.value.id)
  }
  return milestonesList.value
})

const getGoalScopeInfo = (goal: any) => {
  if (!goal.assigned_to) {
    return {
      label: 'Wspólny cel',
      color: '#0f172a',
      bg: 'rgba(15, 23, 42, 0.08)',
      border: 'rgba(15, 23, 42, 0.2)'
    }
  }
  if (goal.assigned_to === currentUser.value.id) {
    const color = currentUserAccentColor.value || '#0f172a'
    return {
      label: 'Dla Ciebie',
      color: color,
      bg: hexToRgba(color, 0.12),
      border: hexToRgba(color, 0.3)
    }
  }
  const color = partnerUserAccentColor.value || '#1e293b'
  return {
    label: `Dla ${partnerDopelniaczName.value}`,
    color: color,
    bg: hexToRgba(color, 0.12),
    border: hexToRgba(color, 0.3)
  }
}

const availableUserPoints = computed(() => availableRewardPoints(
  userPoints.value, partnership.value?.reward_points_spent?.[currentUser.value.id]
))
const availablePartnerPoints = computed(() => {
  const id = partnerUser.value?.id
  return id ? availableRewardPoints(partnerPoints.value, partnership.value?.reward_points_spent?.[id]) : 0
})
const availableNestPoints = computed(() => availableUserPoints.value + availablePartnerPoints.value)

const getGoalCurrentPoints = (goal: NestMilestone): number => {
  if (!goal.assigned_to) return availableNestPoints.value
  if (goal.assigned_to === currentUser.value.id) return availableUserPoints.value
  if (goal.assigned_to === partnerUser.value?.id) return availablePartnerPoints.value
  return 0
}

const isGoalReady = (goal: NestMilestone): boolean => {
  const cost = milestonePointCost(goal.target_points)
  return !goal.is_completed && cost > 0 && getGoalCurrentPoints(goal) >= cost
}

const getGoalProgressPct = (goal: NestMilestone): number => {
  if (goal.is_completed) return 100
  const cost = milestonePointCost(goal.target_points)
  return cost ? Math.min(100, Math.round((getGoalCurrentPoints(goal) / cost) * 100)) : 0
}

const isMilestoneModalOpen = ref(false)
const isSavingMilestone = ref(false)
const editingMilestoneId = ref<string | null>(null)
const milestoneForm = ref({
  title: '',
  target_points: 80 as number | string,
  assigned_to: null as string | null,
  description: ''
})

const textRewardSuggestions = [
  { title: 'Wieczorny seans z ulubioną pizzą', pts: 60 },
  { title: 'Relaksujący masaż', pts: 100 },
  { title: 'Śniadanie do łóżka w weekend', pts: 80 },
  { title: 'Romantyczna kolacja na mieście', pts: 150 },
  { title: 'Dzień relaksu bez domowych obowiązków', pts: 120 },
  { title: 'Wyjście do kina z popcornem', pts: 75 },
  { title: 'Kawa i ciacho w ulubionej kawiarni', pts: 50 },
  { title: 'Weekendowy wyjazd za miasto', pts: 300 }
]

const quickPointOptions = [40, 60, 80, 100, 150, 200, 300, 500]

const handleMilestonePtsInput = (event: any) => {
  const inputEl = event?.target
  const raw = event?.detail?.value ?? inputEl?.value ?? ''
  const sanitized = String(raw).replace(/\D/g, '')
  milestoneForm.value.target_points = sanitized ? parseInt(sanitized, 10) : ''
  if (inputEl && inputEl.value !== String(milestoneForm.value.target_points)) {
    inputEl.value = milestoneForm.value.target_points
  }
}

const filterDigitsKeydown = (event: KeyboardEvent) => {
  const allowedKeys = [
    'Backspace',
    'Delete',
    'Tab',
    'Escape',
    'Enter',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End'
  ]
  if (allowedKeys.includes(event.key)) {
    return
  }
  if ((event.ctrlKey || event.metaKey) && ['a', 'c', 'v', 'x', 'z', 'A', 'C', 'V', 'X', 'Z'].includes(event.key)) {
    return
  }
  if (!/^[0-9]$/.test(event.key)) {
    event.preventDefault()
  }
}

const openCreateMilestoneModal = () => {
  editingMilestoneId.value = null
  milestoneForm.value = {
    title: '',
    target_points: 80,
    assigned_to: null,
    description: ''
  }
  isMilestoneModalOpen.value = true
}

const openEditMilestoneModal = (goal: any) => {
  editingMilestoneId.value = goal.id
  milestoneForm.value = {
    title: goal.title,
    target_points: goal.target_points,
    assigned_to: goal.assigned_to ?? null,
    description: goal.description || ''
  }
  isMilestoneModalOpen.value = true
}

const closeMilestoneModal = () => {
  isMilestoneModalOpen.value = false
  editingMilestoneId.value = null
}

const applyTextSuggestion = (sugg: { title: string; pts: number }) => {
  milestoneForm.value.title = sugg.title
  if (!editingMilestoneId.value) {
    milestoneForm.value.target_points = sugg.pts
  }
}

const saveMilestone = async () => {
  const { title, target_points, assigned_to, description } = milestoneForm.value
  const points = Number(target_points)
  if (isSavingMilestone.value || !title.trim() || !Number.isFinite(points) || points < 10) return
  const id = editingMilestoneId.value
  isSavingMilestone.value = true
  try {
    const saved = id
      ? await updateMilestone(id, { title: title.trim(), target_points: points, assigned_to, description: description.trim() })
      : await addMilestone(title, points, assigned_to, description)
    if (saved) closeMilestoneModal()
  } finally {
    isSavingMilestone.value = false
  }
}

const removeCurrentMilestone = async () => {
  const id = editingMilestoneId.value
  if (id && !isSavingMilestone.value) {
    const confirmed = await confirm({
      title: 'Usuń wspólny cel',
      message: 'Czy na pewno chcesz usunąć ten cel z Waszego Gniazdka?',
      itemHighlight: milestoneForm.value.title || '',
      confirmText: 'Usuń cel',
      cancelText: 'Anuluj',
      type: 'danger',
      icon: 'trash'
    })
    if (confirmed && !isSavingMilestone.value && editingMilestoneId.value === id) {
      isSavingMilestone.value = true
      try {
        if (await deleteMilestone(id)) closeMilestoneModal()
      } finally {
        isSavingMilestone.value = false
      }
    }
  }
}

const handleClaimMilestone = async (goal: any) => {
  await claimMilestone(goal.id)
}

const handleReactivateMilestone = (goal: any) => {
  reactivateMilestone(goal.id)
}

const handleRefresh = async (event: any) => {
  try {
    await initFirebaseSync()
  } catch (_) {}
  finally {
    event.target.complete()
  }
}
</script>

<style scoped>
/* ========================================================== */
/* TOP NAVIGATION BAR / HEADER (GNIAZDKO)                     */
/* ========================================================== */
ion-header {
  box-shadow: none;
}

ion-toolbar {
  --background: color-mix(in srgb, var(--dn-canvas) 88%, transparent);
  --border-width: 0;
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
}

.header-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  gap: 12px;
}

.brand-badge {
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  cursor: pointer;
  user-select: none;
}

.brand-logo {
  width: 38px;
  height: 38px;
  object-fit: contain;
  transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.brand-badge:active .brand-logo {
  transform: scale(0.94);
}

.brand-text-col {
  display: flex;
  flex-direction: column;
}

.brand-name {
  font-family: var(--ion-heading-font-family);
  font-size: 19px;
  font-weight: 700;
  color: #1c1b19;
  letter-spacing: -0.025em;
  display: block;
  line-height: 1.1;
}

.brand-sub {
  font-size: 11px;
  color: #737373;
  font-weight: 600;
  letter-spacing: -0.01em;
  display: block;
}

.header-actions-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* COUPLE / PARTNER INDICATOR CAPSULE */
.couple-indicator-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: var(--dn-soft);
  border: none;
  border-radius: 999px;
  padding: 4px 12px 4px 4px;
  cursor: pointer;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  box-shadow: none;
  max-width: 185px;
}

.couple-indicator-badge:hover {
  background: #f8f9fb;
  border-color: rgba(28, 27, 25, 0.16);
  box-shadow: none;
}

.couple-indicator-badge:active {
  transform: scale(0.96);
}

.couple-indicator-badge.is-online {
  border-color: rgba(142, 142, 142, 0.25);
  box-shadow: none;
}

.couple-indicator-badge.is-online:hover {
  background: #f8f9fb;
  border-color: rgba(142, 142, 142, 0.4);
}

.couple-indicator-badge.not-paired {
  border-style: dashed;
  border-color: #d4d4d4;
}

.partner-avatar-wrap {
  position: relative;
  flex-shrink: 0;
  width: 30px;
  height: 30px;
}

.partner-avatar-mini {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.25), 0 1px 3px rgba(28, 27, 25, 0.12);
  overflow: hidden;
}

.partner-avatar-mini.unpaired-avatar {
  background: #1c1b19;
}

.unpaired-icon {
  font-size: 15px;
  color: #ffffff;
}

.partner-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.avatar-initial {
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  text-transform: uppercase;
}

.status-pip {
  position: absolute;
  bottom: -1px;
  right: -1px;
  width: 9.5px;
  height: 9.5px;
  border-radius: 50%;
  background: #a2a2a2;
  border: 2px solid #ffffff;
  box-shadow: 0 1px 2px rgba(28, 27, 25, 0.15);
  transition: all 0.25s ease;
}

.status-pip.is-online {
  background: #8e8e8e;
  box-shadow: none;
  animation: pulsePip 2s infinite ease-in-out;
}

@keyframes pulsePip {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.18); opacity: 0.8; }
}

.partner-info-col {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  line-height: 1.3;
}

.partner-name-row {
  display: flex;
  align-items: center;
}

.partner-name-tag {
  max-width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 700;
  color: #1c1b19;
  letter-spacing: -0.015em;
  line-height: 1.35;
  padding-bottom: 2px;
}

.partner-status-row {
  display: flex;
  align-items: center;
  margin-top: 1.5px;
}

.status-live-badge {
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
  font-size: 9.5px;
  font-weight: 700;
  color: #6f6f6f;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  line-height: 1.3;
  padding-bottom: 1px;
}

.status-pulse-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #8e8e8e;
  display: inline-block;
  box-shadow: none;
}

.status-time-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9.5px;
  font-weight: 600;
  color: #737373;
  line-height: 1.3;
  padding-bottom: 1px;
  max-width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-clock-icon {
  font-size: 10.5px;
  color: #a2a2a2;
  flex-shrink: 0;
}

.partner-time-sub {
  font-size: 9.5px;
  font-weight: 500;
  color: #a2a2a2;
  line-height: 1.3;
  padding-bottom: 1px;
}

/* QUICK SETTINGS BUTTON */
.quick-gear-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: var(--dn-soft);
  color: #1c1b19;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  cursor: pointer;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  padding: 0;
  box-shadow: none;
  flex-shrink: 0;
}

.quick-gear-btn:hover {
  background: #f8f9fb;
  color: #1c1b19;
  border-color: rgba(28, 27, 25, 0.16);
  transform: rotate(25deg);
  box-shadow: none;
}

.quick-gear-btn:active {
  transform: scale(0.92);
}

/* ========================================================== */
/* ENRICHED NEST HERO CARD (ATMOSPHERIC, WARM & INTERACTIVE)  */
/* ========================================================== */
.nest-hero-card {
  background: linear-gradient(135deg, #1c1b19 0%, #1c1b19 45%, #1c1b19 100%);
  color: #ffffff;
  border-radius: 24px;
  padding: 20px 20px 18px 20px;
  position: relative;
  overflow: hidden;
  box-shadow: none;
  border: 1px solid rgba(255, 255, 255, 0.12);
}

/* Atmospheric Ambient Glows */
.hero-ambient-glow {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
  filter: blur(40px);
  z-index: 0;
}

.glow-top-right {
  top: -20px;
  right: -20px;
  width: 130px;
  height: 130px;
  background: radial-gradient(circle, rgba(217, 104, 86, 0.22) 0%, transparent 70%);
}

.glow-bottom-left {
  bottom: -30px;
  left: -20px;
  width: 140px;
  height: 140px;
  background: radial-gradient(circle, rgba(163, 163, 163, 0.18) 0%, transparent 70%);
}

/* Ambient Constellation Stars (Night Sky Effect) */
.hero-decor-stars {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  pointer-events: none;
  z-index: 1;
  overflow: hidden;
}

.decor-star {
  position: absolute;
  filter: drop-shadow(0 0 3px rgba(236, 237, 239, 0.45));
}

.star-1 {
  top: 9%;
  left: 42%;
  font-size: 11px;
  color: #ecedef;
  animation: starBlinkFast 3.4s ease-in-out infinite 0.2s;
}

.star-2 {
  top: 18%;
  left: 69%;
  font-size: 8px;
  color: #e0e0e0;
  animation: starFlickerShimmer 4.1s ease-in-out infinite 1.5s;
}

.star-3 {
  top: 42%;
  left: 86%;
  font-size: 10px;
  color: #ecedef;
  animation: starGlowSlow 5.2s ease-in-out infinite 0.8s;
}

.star-4 {
  top: 50%;
  left: 12%;
  font-size: 8px;
  color: #e5e6e8;
  animation: starBlinkFast 2.8s ease-in-out infinite 2.1s;
}

.star-5 {
  top: 76%;
  left: 64%;
  font-size: 9px;
  color: #ecedef;
  animation: starFlickerShimmer 3.9s ease-in-out infinite 0.6s;
}

.star-6 {
  top: 86%;
  left: 26%;
  font-size: 8px;
  color: #e0e0e0;
  animation: starGlowSlow 4.7s ease-in-out infinite 2.8s;
}

/* Micro Star Dust Dots */
.decor-star-dot {
  position: absolute;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 0 4px rgba(236, 237, 239, 0.85);
}

.dot-1 {
  top: 7%;
  left: 18%;
  width: 2.5px;
  height: 2.5px;
  animation: starBlinkFast 3.1s ease-in-out infinite 1.1s;
}

.dot-2 {
  top: 14%;
  left: 84%;
  width: 3px;
  height: 3px;
  animation: starGlowSlow 4.4s ease-in-out infinite 0.4s;
}

.dot-3 {
  top: 34%;
  left: 36%;
  width: 2px;
  height: 2px;
  animation: starFlickerShimmer 3.6s ease-in-out infinite 2.3s;
}

.dot-4 {
  top: 62%;
  left: 49%;
  width: 2.5px;
  height: 2.5px;
  animation: starBlinkFast 4.8s ease-in-out infinite 1.7s;
}

.dot-5 {
  top: 70%;
  left: 91%;
  width: 3px;
  height: 3px;
  animation: starGlowSlow 3.2s ease-in-out infinite 0.9s;
}

.dot-6 {
  top: 82%;
  left: 7%;
  width: 2px;
  height: 2px;
  animation: starFlickerShimmer 4.3s ease-in-out infinite 3.1s;
}

.dot-7 {
  top: 91%;
  left: 76%;
  width: 2.5px;
  height: 2.5px;
  animation: starBlinkFast 2.6s ease-in-out infinite 0.5s;
}

/* Top Row: Avatars & Days Together */
.hero-top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: relative;
  z-index: 2;
}

.hero-avatar-duo {
  display: flex;
  align-items: center;
  position: relative;
  cursor: pointer;
  transition: transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1);
  padding: 2px;
}

.hero-avatar-duo:active {
  transform: scale(0.95);
}

.avatar-ring {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 2.5px solid #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 17px;
  box-shadow: none;
}

.avatar-mine {
  background: #1c1b19;
  color: #ffffff;
  z-index: 2;
}

.avatar-theirs {
  background: #bebebe;
  color: #ffffff;
  margin-left: -12px;
  z-index: 1;
}

.avatar-heart-pill {
  position: absolute;
  top: -5px;
  left: 31px;
  z-index: 3;
  color: #d96856;
  font-size: 16px;
  filter: drop-shadow(0 2px 4px rgba(28, 27, 25, 0.4));
}

.heart-pulse-icon {
  animation: heartbeat 2.2s infinite ease-in-out;
}

/* Glassmorphic Anniversary Badge */
.anniversary-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 5px 12px 5px 8px;
  border-radius: 16px;
  backdrop-filter: blur(12px);
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.anniversary-badge:hover {
  background: rgba(255, 255, 255, 0.14);
  transform: translateY(-1px);
}

.anniversary-badge:active {
  transform: scale(0.95);
}

.anniversary-icon-wrap {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: linear-gradient(135deg, rgba(217, 104, 86, 0.25) 0%, rgba(217, 104, 86, 0.12) 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: none;
}

.anniversary-flame-icon {
  color: #d96856;
  font-size: 16px;
}

.anniversary-text-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.anniversary-days {
  font-size: 22px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
  color: #ffffff;
}

.anniversary-sub {
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: rgba(255, 255, 255, 0.75);
  margin-top: 2px;
}

.hero-body {
  margin-top: 14px;
  position: relative;
  z-index: 2;
}

.hero-header-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.hero-nest-name {
  font-size: 22px;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: -0.02em;
  line-height: 1.25;
  margin: 0;
  text-shadow: 0 2px 6px rgba(28, 27, 25, 0.25);
  word-break: break-word;
  overflow-wrap: break-word;
}

.hero-stage-badge-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.hero-stage-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.18);
  padding: 4px 12px;
  border-radius: 999px;
  backdrop-filter: blur(8px);
  color: #ffffff;
}

.stage-icon-svg {
  font-size: 14px;
  color: #bbbbbb;
  flex-shrink: 0;
}

.hero-celebrate-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: #ffffff;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
  backdrop-filter: blur(8px);
  flex-shrink: 0;
}

.hero-celebrate-btn:hover {
  background: rgba(255, 255, 255, 0.25);
  transform: translateY(-1px);
}

.hero-celebrate-btn:active {
  transform: scale(0.93);
}

.hero-stage-quote {
  background: rgba(255, 255, 255, 0.05);
  border-left: 3px solid #bbbbbb;
  border-radius: 0 12px 12px 0;
  padding: 8px 12px;
  margin-top: 10px;
}

.hero-stage-desc {
  font-size: 12px;
  line-height: 1.45;
  color: rgba(229, 230, 232, 0.88);
  margin: 0;
}

/* 3-Metric Quick Stats Strip */
.hero-metrics-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 14px;
  padding: 8px 14px;
  margin-top: 14px;
  position: relative;
  z-index: 2;
}

.hero-metric-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 1;
  text-align: center;
}

.metric-label {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: rgba(255, 255, 255, 0.6);
  text-transform: uppercase;
}

.metric-val {
  font-size: 13.5px;
  font-weight: 700;
  color: #ffffff;
  margin-top: 2px;
  letter-spacing: -0.01em;
}

.metric-divider {
  width: 1px;
  height: 22px;
  background: rgba(255, 255, 255, 0.12);
}

/* XP Progress Bar */
.hero-progress-box {
  margin-top: 14px;
  position: relative;
  z-index: 2;
}

.hero-progress-track {
  height: 7.5px;
  background: rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  overflow: hidden;
  box-shadow: inset 0 1px 2px rgba(28, 27, 25, 0.2);
}

.hero-progress-bar {
  height: 100%;
  background: linear-gradient(90deg, #ffffff 0%, #d4d4d4 70%, #a2a2a2 100%);
  border-radius: 999px;
  transition: width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
  box-shadow: none;
}

.hero-progress-labels {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  margin-top: 6px;
  font-weight: 600;
}

.xp-current {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #f2f3f5;
  font-weight: 700;
}

.xp-icon {
  font-size: 12px;
  color: #ffffff;
}

.xp-next {
  color: rgba(255, 255, 255, 0.7);
}

.xp-next strong {
  color: #ffffff;
}

/* Keyframe Animations */
@keyframes heartbeat {
  0%, 100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.22);
  }
}

@keyframes floatUp {
  0%, 100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-5px);
  }
}

@keyframes auraPulse {
  0%, 100% {
    opacity: 0.4;
    transform: scale(0.95);
  }
  50% {
    opacity: 0.85;
    transform: scale(1.1);
  }
}

@keyframes starBlinkFast {
  0%, 100% {
    opacity: 0.12;
    transform: scale(0.65);
  }
  30% {
    opacity: 0.18;
    transform: scale(0.7);
  }
  36% {
    opacity: 0.95;
    transform: scale(1.25);
  }
  44% {
    opacity: 0.25;
    transform: scale(0.75);
  }
  75% {
    opacity: 0.65;
    transform: scale(1.05);
  }
}

@keyframes starFlickerShimmer {
  0%, 100% {
    opacity: 0.15;
    transform: scale(0.75);
  }
  18% {
    opacity: 0.85;
    transform: scale(1.15);
  }
  26% {
    opacity: 0.22;
    transform: scale(0.8);
  }
  38% {
    opacity: 0.92;
    transform: scale(1.2);
  }
  65% {
    opacity: 0.15;
    transform: scale(0.7);
  }
}

@keyframes starGlowSlow {
  0%, 100% {
    opacity: 0.15;
    transform: scale(0.75);
  }
  50% {
    opacity: 0.78;
    transform: scale(1.12);
  }
}

/* SECTION BADGES */
.section-badge {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #737373;
  text-transform: uppercase;
  display: block;
  line-height: 1.35;
  margin-bottom: 3px;
}

.card-header-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
}

.card-header-row h4 {
  font-size: 16px;
  font-weight: 700;
  color: #1c1b19;
}

/* MOOD WIDGET */
.partner-mood-body {
  display: flex;
  align-items: center;
  gap: 14px;
  background: #f8f9fb;
  border-radius: 16px;
  padding: 12px 14px;
  border: 1px solid #e5e6e8;
}

.mood-icon-bubble {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: #f2f3f5;
  color: #1c1b19;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: none;
}

.mood-details {
  flex: 1;
}

.mood-label-pill {
  font-size: 12px;
  font-weight: 700;
  color: #1c1b19;
  display: inline-block;
  line-height: 1.35;
  padding-bottom: 1px;
  margin-bottom: 2px;
}

.mood-note-quote {
  font-size: 13px;
  color: #404040;
  font-style: italic;
  margin: 0;
  line-height: 1.3;
}

.mood-note-empty {
  font-size: 12px;
  color: #a2a2a2;
  margin: 0;
}

.mood-time {
  font-size: 11px;
  color: #a2a2a2;
  font-weight: 600;
}

/* NUDGE CARD */
.nudge-sub {
  font-size: 12px;
  color: #737373;
  margin: -4px 0 12px 0;
}

.nudge-already-sent-box {
  background: linear-gradient(135deg, #f8f9fb 0%, #f7f8fa 100%);
  border: 1px solid #e7e8ea;
  border-radius: 16px;
  padding: 14px 16px;
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sent-status-icon-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sent-sparkle-badge {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: var(--dn-soft);
  color: var(--dn-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  flex-shrink: 0;
  box-shadow: none;
}

.sent-status-texts {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sent-title {
  font-size: 13px;
  font-weight: 700;
  color: #6f6f6f;
}

.sent-subtitle {
  font-size: 12px;
  color: #585858;
}

.nudge-timer-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: var(--dn-soft);
  border: none;
  border-radius: 999px;
  padding: 7px 12px;
  font-size: 12px;
  color: #585858;
  box-shadow: none;
  width: fit-content;
}

.timer-clock-icon {
  font-size: 15px;
  color: #8e8e8e;
}

.nudge-actions-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
}

.nudge-btn {
  background: #ffffff;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  padding: 10px 2px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.nudge-btn:active {
  transform: scale(0.92);
  background: #f2f3f5;
  border-color: #1c1b19;
}

.nudge-icon-circle {
  color: #d96856;
}

.nudge-text {
  font-size: 10px;
  font-weight: 700;
  color: #545454;
  white-space: nowrap;
}

/* MINI TASKS LIST */
.view-all-link {
  font-size: 12px;
  font-weight: 700;
  color: #1c1b19;
  text-decoration: none;
}

.mini-tasks-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mini-task-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: #f8f9fb;
  border-radius: 12px;
  border: 1px solid #e5e6e8;
  cursor: pointer;
}

.checkbox-circle {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid #a2a2a2;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: #ffffff;
  transition: all 0.2s ease;
}

.checkbox-circle.checked {
  background: #8e8e8e;
  border-color: #8e8e8e;
}

.mini-task-details {
  flex: 1;
  min-width: 0;
}

.mini-task-title {
  font-size: 13px;
  font-weight: 600;
  color: #1c1b19;
  display: block;
  word-break: break-word;
  overflow-wrap: break-word;
  min-width: 0;
  line-height: 1.35;
}

.mini-task-assignee {
  font-size: 11px;
  color: #737373;
}

.mini-task-pts {
  font-size: 11px;
  font-weight: 700;
  color: #1c1b19;
  flex-shrink: 0;
  white-space: nowrap;
}

.empty-mini-card {
  padding: 14px;
  text-align: center;
  font-size: 12px;
  color: #737373;
  background: #f8f9fb;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.check-icon {
  font-size: 18px;
  color: #8e8e8e;
}

/* EVENT SUMMARY */
.event-desc {
  font-size: 13px;
  color: #545454;
  margin: 0 0 10px 0;
  word-break: break-word;
  overflow-wrap: break-word;
  min-width: 0;
}

.event-date-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dn-ink);
  background: var(--dn-soft);
  border: none;
  padding: 4px 10px;
  border-radius: 999px;
}

/* ========================================================== */
/* DUO POINTS BREAKDOWN & SHARED MILESTONES / REWARDS SECTION */
/* ========================================================== */
.points-milestones-card {
  position: relative;
  overflow: hidden;
}

.add-goal-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #1c1b19;
  border: 1px solid #1c1b19;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  padding: 6px 14px;
  border-radius: 999px;
  cursor: pointer;
  box-shadow: none;
  transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.add-goal-btn:hover {
  background: #1c1b19;
  transform: translateY(-1px);
  box-shadow: none;
}

.add-goal-btn:active {
  transform: scale(0.96);
}

/* 1. DUO BALANCE & POINTS SECTION */
.duo-balance-section {
  background: linear-gradient(180deg, #f8f9fb 0%, #f2f3f5 100%);
  border: 1px solid #e5e6e8;
  border-radius: 18px;
  padding: 14px;
  margin-top: 14px;
}

.duo-players-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.player-stat-card {
  background: #ffffff;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: none;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
  min-width: 0;
}

.player-stat-card:hover {
  transform: translateY(-1px);
  box-shadow: none;
}

.player-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.player-avatar-circle {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 13px;
  flex-shrink: 0;
  box-shadow: none;
}

.player-identity {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.player-label-tag {
  font-size: 9.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #a2a2a2;
}

.player-full-name {
  font-size: 13px;
  font-weight: 700;
  color: #1c1b19;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.player-points-display {
  display: flex;
  align-items: baseline;
  gap: 3px;
  margin-top: -2px;
}

.player-points-num {
  font-size: 24px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
}

.player-points-unit {
  font-size: 11.5px;
  font-weight: 700;
  color: #737373;
}

.player-tasks-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 500;
  color: #545454;
  background: var(--dn-soft);
  border: none;
  padding: 3px 8px;
  border-radius: 999px;
  width: fit-content;
}

/* Duo Ratio & Balance Bar */
.duo-ratio-container {
  margin-top: 14px;
  padding: 0 2px;
}

.duo-ratio-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 700;
  margin-bottom: 7px;
}

.ratio-user-side,
.ratio-partner-side {
  display: flex;
  align-items: center;
  gap: 5px;
}

.ratio-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}

.ratio-text {
  letter-spacing: -0.01em;
}

.ratio-total-center-badge {
  background: var(--dn-soft);
  border: none;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 10.5px;
  color: #404040;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  box-shadow: none;
}

.center-sparkle {
  color: #b1b1b1;
  font-size: 12px;
}

.duo-modern-bar-track {
  height: 8px;
  background: #e5e6e8;
  border-radius: 999px;
  overflow: hidden;
  display: flex;
  box-shadow: inset 0 1px 2px rgba(28, 27, 25, 0.06);
  gap: 2px;
}

.duo-modern-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* Harmony Callout Card */
.duo-harmony-card {
  margin-top: 12px;
  background: linear-gradient(135deg, #f9fafc 0%, #f1f2f4 100%);
  border: 1px solid #e4e5e7;
  border-radius: 12px;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.harmony-icon-bubble {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--dn-soft);
  color: var(--dn-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  flex-shrink: 0;
  box-shadow: none;
}

.harmony-message-text {
  font-size: 11.5px;
  font-weight: 600;
  color: #585858;
  margin: 0;
  line-height: 1.4;
}

/* 2. MILESTONES & REWARDS SECTION */
.milestones-unified-section {
  margin-top: 20px;
  border-top: 1px solid #f2f3f5;
  padding-top: 16px;
}

.milestones-section-header {
  margin-bottom: 12px;
}

.milestones-title-group {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.milestones-heading {
  font-size: 15px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0;
}

.milestones-count-pill {
  font-size: 11px;
  font-weight: 500;
  color: #1c1b19;
  background: var(--dn-soft);
  border: none;
  padding: 2px 8px;
  border-radius: 999px;
  white-space: nowrap;
}

.milestones-sub-desc {
  font-size: 12px;
  color: #737373;
  margin: 3px 0 0 0;
  line-height: 1.4;
}

/* Filter Chips Scroll */
.milestones-filter-scroll {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 4px 2px 10px 2px;
  scrollbar-width: none;
}

.milestones-filter-scroll::-webkit-scrollbar {
  display: none;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--dn-soft);
  border: none;
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dn-ink);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.18s ease;
  flex-shrink: 0;
}

.filter-chip:hover {
  background: #f2f3f5;
  color: #1c1b19;
}

.filter-chip.active {
  background: #1c1b19;
  border-color: #1c1b19;
  color: #ffffff;
  box-shadow: none;
}

.chip-icon {
  font-size: 13px;
}

.chip-count {
  font-size: 10px;
  font-weight: 700;
  background: rgba(28, 27, 25, 0.06);
  padding: 1px 6px;
  border-radius: 999px;
}

.filter-chip.active .chip-count {
  background: rgba(255, 255, 255, 0.25);
  color: #ffffff;
}

/* Milestones Grid */
.milestones-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 4px;
}

.milestone-card-item {
  background: #ffffff;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  padding: 14px;
  transition: all 0.2s ease;
  min-width: 0;
  overflow: hidden;
  box-shadow: none;
}

.milestone-card-item:hover {
  border-color: #d4d4d4;
  box-shadow: none;
}

.milestone-card-item.is-ready {
  border-color: #a3a3a3;
  background: linear-gradient(180deg, #ffffff 0%, #f8f9fb 100%);
  box-shadow: none;
}

.milestone-card-item.is-claimed {
  border-color: #e5e6e8;
  background: #f8f9fb;
  opacity: 0.95;
}

.milestone-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.goal-scope-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  border-width: 1px;
  border-style: solid;
  letter-spacing: -0.01em;
  flex-shrink: 0;
}

.scope-mini-icon {
  font-size: 13px;
}

.milestone-top-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.goal-pts-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  font-weight: 500;
  color: #1c1b19;
  background: var(--dn-soft);
  border: none;
  padding: 2px 8px;
  border-radius: 999px;
}

.trophy-icon {
  font-size: 13px;
  color: #b1b1b1;
}

.goal-edit-btn {
  background: var(--dn-soft);
  border: none;
  color: var(--dn-ink);
  width: 26px;
  height: 26px;
  border-radius: 50%;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  transition: all 0.15s ease;
  padding: 0;
}

.goal-edit-btn:hover {
  background: #f2f3f5;
  color: #1c1b19;
  border-color: #d4d4d4;
}

.milestone-text-block {
  margin-bottom: 10px;
  min-width: 0;
}

.milestone-title {
  font-size: 14.5px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0;
  line-height: 1.35;
  word-break: break-word;
  overflow-wrap: break-word;
  min-width: 0;
}

.milestone-desc {
  font-size: 12px;
  color: #737373;
  margin: 3px 0 0 0;
  line-height: 1.4;
  word-break: break-word;
  overflow-wrap: break-word;
  min-width: 0;
}

/* Progress Wrap */
.milestone-progress-wrap {
  margin-top: 10px;
}

.milestone-progress-bar-bg {
  height: 6.5px;
  background: var(--dn-soft);
  border: none;
  border-radius: 999px;
  overflow: hidden;
}

.milestone-progress-bar-fill {
  height: 100%;
  background: #1c1b19;
  border-radius: 999px;
  transition: width 0.4s ease;
}

.milestone-progress-bar-fill.fill-ready {
  background: linear-gradient(90deg, #a3a3a3 0%, #838383 100%) !important;
}

.milestone-progress-bar-fill.fill-claimed {
  background: #a3a3a3 !important;
}

.milestone-progress-labels {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 5px;
  font-size: 11px;
}

.milestone-current-pts {
  color: #545454;
  font-weight: 600;
}

.milestone-pct-badge {
  font-weight: 700;
  color: #1c1b19;
}

.milestone-card-item.is-ready .milestone-pct-badge {
  color: #838383;
  font-weight: 700;
}

.milestone-claimed-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #8e8e8e;
  font-weight: 700;
}

/* Claim Button */
.milestone-claim-action {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #e5e6e8;
}

.claim-reward-btn {
  width: 100%;
  background: linear-gradient(135deg, #1c1b19 0%, #1c1b19 100%);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  padding: 10px 14px;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: none;
  transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.claim-reward-btn:hover {
  filter: brightness(1.05);
  transform: translateY(-1px);
  box-shadow: none;
}

.claim-reward-btn:active {
  transform: scale(0.98);
}

/* Claimed State Footer */
.milestone-claimed-action {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #e5e6e8;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.claimed-note {
  font-size: 11.5px;
  color: #8e8e8e;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.heart-mini {
  color: #d96856;
  font-size: 12px;
}

.reactivate-goal-link {
  background: transparent;
  border: none;
  color: #1c1b19;
  font-size: 11.5px;
  font-weight: 700;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
  text-decoration: underline;
  transition: color 0.15s ease;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.reactivate-icon {
  font-size: 13px;
}

.reactivate-goal-link:hover {
  color: #404040;
}

/* Empty Milestones State */
.empty-milestones-box {
  text-align: center;
  padding: 26px 16px;
  background: #f8f9fb;
  border: 1.5px dashed #d4d4d4;
  border-radius: 16px;
  margin-top: 6px;
}

.empty-icon-circle {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--dn-soft);
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 10px auto;
  color: #1c1b19;
  font-size: 20px;
  box-shadow: none;
}

.empty-milestones-box h6 {
  font-size: 14px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0 0 4px 0;
}

.empty-milestones-box p {
  font-size: 12px;
  color: #737373;
  margin: 0 0 12px 0;
  line-height: 1.4;
}

.add-first-goal-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #1c1b19;
  color: #ffffff;
  padding: 7px 16px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  border: none;
  cursor: pointer;
  box-shadow: none;
  transition: all 0.2s ease;
}

.add-first-goal-btn:hover {
  background: #1c1b19;
  transform: translateY(-1px);
}

.add-first-goal-btn:active {
  transform: scale(0.96);
}

/* ========================================================== */
/* MODAL STYLING (ADD / EDIT MILESTONE)                        */
/* ========================================================== */
.dn-custom-modal {
  --height: auto;
  --max-height: 90vh;
  --border-radius: 20px;
}

.modal-wrapper-inner {
  padding: 4px 0 calc(24px + env(safe-area-inset-bottom));
}

.modal-header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.modal-header-bar h3 {
  font-size: 18px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0;
}

.modal-close-icon-btn {
  background: var(--dn-soft);
  border: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--dn-ink);
  cursor: pointer;
  font-size: 18px;
}

.modal-form-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* Scope choice grid */
.scope-choice-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
}

.scope-choice-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  background: #f8f9fb;
  border: 1.5px solid #e5e6e8;
  border-radius: 14px;
  padding: 10px 14px;
  cursor: pointer;
  text-align: left;
  transition: all 0.2s ease;
}

.scope-choice-btn:hover {
  background: #f2f3f5;
}

.scope-choice-btn.active {
  background: #f8f9fb;
  border-color: #1c1b19;
  box-shadow: none;
}

.scope-btn-icon {
  font-size: 22px;
  color: #737373;
  flex-shrink: 0;
}

.scope-choice-btn.active .scope-btn-icon {
  color: #1c1b19;
}

.scope-btn-texts {
  display: flex;
  flex-direction: column;
}

.scope-btn-title {
  font-size: 13.5px;
  font-weight: 700;
  color: #1c1b19;
}

.scope-btn-sub {
  font-size: 11px;
  color: #737373;
  margin-top: 1px;
}

/* Text Presets Scroll */
.presets-scroll-row {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 4px 0;
  scrollbar-width: none;
}

.presets-scroll-row::-webkit-scrollbar {
  display: none;
}

.text-preset-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #f8f9fb;
  border: 1px solid #e5e6e8;
  border-radius: 12px;
  padding: 7px 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
  flex-shrink: 0;
}

.text-preset-chip:hover {
  background: #f2f3f5;
}

.text-preset-chip.active {
  background: #f2f3f5;
  border-color: #1c1b19;
}

.preset-name {
  font-size: 12px;
  font-weight: 600;
  color: #1c1b19;
}

.preset-pts {
  font-size: 10.5px;
  font-weight: 700;
  color: #1c1b19;
  background: rgba(28, 27, 25, 0.08);
  padding: 2px 6px;
  border-radius: 999px;
}

/* Modal Inputs */
.modal-styled-input,
.nx-card-input {
  width: 100%;
  --padding-start: 14px;
  --padding-end: 14px;
  --background: var(--dn-field);
  --border-radius: 14px;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--dn-field-line);
  font-size: 16px;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
  min-height: 52px;
}

.modal-styled-input:focus-within,
.nx-card-input:focus-within {
  border-color: var(--dn-ink);
  box-shadow: 0 0 0 3px rgba(28, 27, 25, 0.06);
}

.modal-textarea-styled {
  --padding-start: 14px;
  --padding-top: 10px;
}

/* Target Points Selection */
.label-with-pts-val {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pts-target-badge {
  font-size: 13px;
  font-weight: 500;
  color: #1c1b19;
  background: var(--dn-soft);
  padding: 2px 8px;
  border-radius: 999px;
}

.custom-pts-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  margin-top: 4px;
  margin-bottom: 4px;
}

.custom-pts-input {
  --padding-end: 46px;
}

.pts-suffix-label {
  position: absolute;
  right: 14px;
  font-size: 13px;
  font-weight: 700;
  color: #737373;
  pointer-events: none;
  z-index: 3;
}

.quick-pts-label {
  font-size: 11px;
  font-weight: 600;
  color: #737373;
  margin-top: 4px;
}

.quick-pts-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pts-option-pill {
  background: var(--dn-soft);
  border: none;
  color: #545454;
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pts-option-pill.active {
  background: #1c1b19;
  border-color: #1c1b19;
  color: #ffffff;
}

/* Modal Actions Footer */
.modal-actions-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px solid #f2f3f5;
}

.delete-milestone-btn {
  background: #f3f4f6;
  border: 1px solid #fcefec;
  color: #c2412d;
  font-size: 13px;
  font-weight: 700;
  padding: 12px 16px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.delete-milestone-btn:hover {
  background: #e6e7e9;
}

.save-milestone-btn {
  flex: 1;
  padding: 12px 20px;
  border-radius: 12px;
  font-size: 14px;
}

/* ========================================================== */
/* 4. LIVE SHARED DOODLE / KARTECZKA NA LODÓWCE CARD           */
/* ========================================================== */
.nest-doodle-card {
  cursor: pointer;
  transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s ease;
  position: relative;
  overflow: hidden;
}

.nest-doodle-card:active {
  transform: scale(0.99);
}

.doodle-header-status {
  display: flex;
  align-items: center;
}

.doodle-status-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.doodle-status-pill.drawing {
  background: rgba(217, 104, 86, 0.12);
  border: 1px solid rgba(217, 104, 86, 0.35);
  color: #c2412d;
  animation: doodlePillPulse 1.6s infinite ease-in-out;
}

.doodle-status-pill.author {
  background: #f2f3f5;
  color: #545454;
  border: 1px solid #e5e6e8;
}

.doodle-status-pill.empty {
  background: #f8f9fb;
  color: #a2a2a2;
  border: 1px dashed #d4d4d4;
}

.live-dot-pulse {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: #d96856;
  box-shadow: none;
}

@keyframes doodlePillPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.85; transform: scale(1.03); }
}

.nest-doodle-preview-box {
  position: relative;
  margin-top: 14px;
  min-height: 200px;
  background-color: #ffffff;
  background-image: radial-gradient(#e5e6e8 1.2px, transparent 1.2px);
  background-size: 20px 20px;
  border-radius: 18px;
  border: 1px solid #e5e6e8;
  box-shadow: inset 0 1px 3px rgba(28, 27, 25, 0.03), 0 2px 10px rgba(28, 27, 25, 0.04);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.preview-canvas-wrap {
  position: relative;
  width: 100%;
  height: 220px;
  display: flex;
  flex-direction: column;
}

.preview-mini-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

.preview-meta-bar {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 14px 10px;
  background: linear-gradient(to top, rgba(255, 255, 255, 0.98) 0%, rgba(255, 255, 255, 0.75) 60%, transparent 100%);
  color: #737373;
  font-size: 11px;
  pointer-events: none;
}

.meta-author {
  font-weight: 500;
  color: #404040;
}

.meta-author strong {
  color: #1c1b19;
  font-weight: 700;
}

.meta-action-hint {
  font-size: 10.5px;
  color: #a2a2a2;
  font-weight: 600;
}

/* EMPTY DOODLE STATE */
.doodle-empty-canvas {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px 20px;
  text-align: center;
  min-height: 200px;
  background-color: #f9fafc;
}

.empty-doodle-illustration {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 10px;
}

.empty-brush-icon {
  font-size: 32px;
  color: #a2a2a2;
}

.empty-doodle-title {
  font-family: var(--ion-font-family);
  font-size: 15px;
  font-weight: 700;
  color: #1c1b19;
  margin: 0 0 4px;
}

.empty-doodle-sub {
  font-size: 12px;
  color: #737373;
  max-width: 280px;
  margin: 0 0 16px;
  line-height: 1.45;
}

.doodle-start-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 20px;
  font-size: 13px;
  font-weight: 700;
  border-radius: 9999px;
  background: #1c1b19;
  color: #ffffff;
  border: none;
  box-shadow: none;
  cursor: pointer;
  transition: transform 0.16s ease, background 0.16s ease;
}

.doodle-start-btn:active {
  transform: scale(0.96);
  background: #1c1b19;
}

/* ---------- Header (Minimal) ---------- */
.header-action-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.nest-header-actions {
  display: flex;
  align-items: center;
  min-width: 0;
}

.nest-header-actions .dn-header-btn {
  position: relative;
  isolation: isolate;
  width: 44px;
  height: 44px;
  --dn-button-surface: transparent;
  --dn-icon-glyph: var(--dn-glyph-lilac);
}

.nest-header-actions .dn-header-btn::before {
  position: absolute;
  z-index: -1;
  inset: 5px;
  border-radius: inherit;
  background: var(--dn-button-state, var(--dn-accent));
  content: '';
}

.nest-header-actions .dn-header-btn:last-child { --dn-icon-glyph: var(--dn-glyph-sky); }
.nest-header-actions .dn-header-btn ion-icon { font-size: 17px; }

.nest-partner-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  height: 34px;
  margin-inline-end: 3px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
}

.nest-partner-status.is-offline {
  padding-inline-end: 7px;
  background: var(--dn-cream);
}

.nest-partner-indicator {
  position: relative;
  display: block;
  flex-shrink: 0;
}

.nest-partner-last-seen {
  overflow: hidden;
  color: var(--dn-ink);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nest-partner-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
}

.nest-partner-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.nest-partner-pip {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid #ffffff;
  background: #c3c6cc;
}

.nest-partner-pip.is-online {
  background: #2fa36b;
}

/* Minimal: no ambient glows or floating sparkles on the hero card */
.hero-ambient-glow,
.hero-decor-stars {
  display: none !important;
}

/* =========================================================
   GNIAZDKO – Minimal layout (nx-*)
   ========================================================= */
.nx-brand { flex: 1 0 min-content; }
.nx-date {
  display: block;
  container-type: inline-size;
  overflow: hidden;
  color: var(--dn-muted);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nx-date::first-letter { text-transform: uppercase; }
.nx-date-short { display: none; }
@container (max-width: 160px) {
  .nx-date-full { display: none; }
  .nx-date-short { display: inline; }
}
.nx-brand-name {
  margin: 3px 0 0;
  color: var(--dn-ink);
  font-size: clamp(22px, 7vw, 34px);
  letter-spacing: -.055em;
  font-weight: 750;
  line-height: 1.06;
  white-space: nowrap;
}
.nest-content { --background: var(--dn-canvas); }
.dn-page-header, .nx-page { max-width: 960px; margin-inline: auto; }
.nx-page {
  --dn-serif: var(--ion-font-family);
  --nest-gap: 10px;
  --nx-card-radius: 28px;
  --nx-panel-radius: 18px;
  --nx-summary-padding: clamp(14px, 4vw, 20px);
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: var(--nest-gap);
  padding: 8px clamp(12px, 4vw, 24px) 24px;
}
.nx-page > section, .nx-page :deep(.location-card) {
  box-sizing: border-box;
  min-width: 0;
  flex: 1 1 100%;
}
@media (min-width: 760px) {
  .nx-page > section, .nx-page :deep(.location-card) {
    flex-basis: calc((100% - var(--nest-gap)) / 2);
  }
}
.nx-summary {
  display: grid;
  align-self: start;
  gap: 10px;
}
.nx-summary-card {
  display: grid;
  gap: 12px;
  padding: var(--nx-summary-padding);
  border: 1px solid var(--dn-accent-deep);
  border-radius: var(--nx-card-radius);
  background: var(--dn-accent);
}
.nx-summary-cover {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding-block: 4px;
}
.nx-identity { min-width: 0; }
.nx-day-counter {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 90px;
  padding: 24px 9px 9px;
  border-radius: 9px;
  background: linear-gradient(#ec7183 16px, white 16px);
  box-shadow: 0 3px 0 #e9c9c8, 0 5px 0 #f8e0de;
  transform: rotate(-3deg);
}
.nx-day-counter::before, .nx-day-counter::after {
  content: '';
  position: absolute;
  top: -4px;
  width: 4px;
  height: 10px;
  border-radius: 4px;
  background: var(--dn-ink-soft);
}
.nx-day-counter::before { left: 18%; }
.nx-day-counter::after { right: 18%; }
.nx-day-counter ion-icon { position: absolute; top: 4px; font-size: 9px; color: white; }
.nx-day-counter strong { font-size: clamp(28px, 8vw, 44px); line-height: 1; letter-spacing: -.06em; }
.nx-day-counter > span { color: var(--dn-muted); margin-top: 3px; font-size: 11px; font-weight: 650; }
.nx-identity h2 {
  margin: 10px 0 0;
  font-family: var(--ion-font-family);
  font-size: clamp(19px, 5.6vw, 26px);
  line-height: 1.05;
  letter-spacing: -.045em;
  overflow-wrap: anywhere;
}
.nx-people { display: flex; align-items: center; gap: 7px; color: #654c51; font-size: 12px; overflow-wrap: anywhere; }
.nx-duo-avatars {
  position: relative;
  display: flex;
  flex-shrink: 0;
}

.nx-avatar {
  width: 27px;
  height: 27px;
  border-radius: 50%;
  border: 2px solid var(--dn-cream);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-size: 15px;
  font-weight: 600;
}

.nx-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.nx-avatar--second {
  margin-left: -10px;
}

.nx-avatar-heart {
  position: absolute;
  left: 50%;
  bottom: -4px;
  width: 13px;
  height: 13px;
  margin-left: -6px;
  border-radius: 50%;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--dn-danger);
  font-size: 11px;
  box-shadow: 0 1px 3px rgba(28, 27, 25, 0.12);
}

.nx-level-details {
  padding-inline: 10px;
  border-radius: var(--nx-panel-radius);
  background: color-mix(in srgb, var(--dn-bg) 72%, var(--dn-accent));
}
.nx-notes {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  margin: 0 8px;
}
.nx-message { max-width: 88%; margin: 0; min-width: 0; }
.nx-message blockquote {
  margin: 0;
  padding: 9px 15px;
  border-radius: 20px 20px 20px 4px;
  background: var(--dn-accent);
  color: var(--dn-ink);
  font-size: 15px;
  line-height: 1.4;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.nx-message figcaption { margin: 3px 8px 0; color: var(--dn-muted); font-size: 11px; }
.nx-message--partner { align-self: flex-end; }
.nx-message--partner blockquote { border-radius: 20px 20px 4px 20px; background: var(--dn-soft); }
.nx-message--partner figcaption { text-align: right; }
.nx-level-details :deep(.nest-disclosure-trigger) {
  min-height: 44px;
  padding: 6px;
  color: var(--dn-accent-ink);
  font-size: 12px;
  cursor: pointer;
}
.nx-level-details p, .nx-disclosure p { font-size: 13px; color: var(--dn-muted); margin: 6px 0; }
.nx-level-track, .nx-score-track {
  height: 5px;
  background: var(--dn-canvas);
  border-radius: 9px;
  overflow: hidden;
}
.nx-level-track { flex: 1; background: #f7d8dd; }
.nx-level-track span, .nx-score-track i {
  display: block; height: 100%; background: #e76c83; border-radius: inherit;
}

.nx-level-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 14px;
  font-weight: 500;
  color: var(--dn-ink);
}

.nx-level-row--meta {
  margin-top: 8px;
  font-size: 12.5px;
  font-weight: 400;
  color: var(--dn-muted);
}

.nx-bar {
  margin-top: 12px;
}

.nx-bar {
  height: 6px;
  border-radius: 999px;
  background: rgba(28, 27, 25, 0.08);
  overflow: hidden;
}

.nx-bar-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--dn-ink);
  transition: width 0.4s ease;
}

/* --- Sections --- */
.nx-section {
  min-width: 0;
  margin: 0;
  padding: 16px;
  border-radius: var(--nx-card-radius);
  background: var(--dn-bg);
  box-shadow: inset 0 0 0 1px #2822200c;
}
.nx-section { overflow: hidden; }

.nx-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.nx-section-title {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0;
  font-family: var(--dn-serif);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--dn-ink);
}

.nx-section-title .nest-icon { font-size: 18px; }

.nx-section-meta {
  font-size: 13px;
  color: var(--dn-muted);
}

.nx-link {
  font-size: 14px;
  font-weight: 500;
  color: var(--dn-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* --- Rows --- */
.nx-row,
.nx-list-row,
.nx-event {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  text-align: left;
}

.nx-row-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--dn-soft);
  color: var(--dn-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 20px;
}

.nx-row-icon--ink {
  background: var(--dn-ink);
  color: #ffffff;
}

.nx-row-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.nx-row-title {
  font-size: 15.5px;
  font-weight: 500;
  color: var(--dn-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nx-row-sub {
  font-size: 13px;
  color: var(--dn-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nx-row-trail {
  font-size: 13px;
  font-weight: 500;
  color: var(--dn-muted);
}

.nx-list {
  display: flex;
  flex-direction: column;
}

.nx-list-row {
  min-height: 56px;
  padding: 6px 0;
  border: none;
  background: transparent;
  font-family: inherit;
  cursor: pointer;
}

.nx-check {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: none;
  background: var(--dn-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: #ffffff;
  font-size: 14px;
}

.nx-check.checked {
  background: var(--dn-ink);
}

.nx-empty {
  margin: 0;
  font-size: 14px;
  color: var(--dn-muted);
}

.nx-event {
  margin-top: 14px;
  padding: 12px 14px 12px 12px;
  border-radius: var(--nx-panel-radius);
  background: var(--dn-cream);
  text-decoration: none;
}

.nx-event-date {
  width: 48px;
  height: 52px;
  border-radius: 14px;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.nx-event-day {
  font-family: var(--dn-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1;
  color: var(--dn-ink);
}

.nx-event-month {
  margin-top: 2px;
  font-size: 11px;
  font-weight: 500;
  text-transform: uppercase;
  color: var(--dn-muted);
}

.nx-chevron {
  font-size: 18px;
  color: var(--dn-faint);
}

/* --- Gestures --- */
.nx-gestures {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

.nx-gesture {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 6px 2px;
  border-radius: 12px;
  border: none;
  background: transparent;
  font-family: inherit;
  cursor: pointer;
}

.nx-gesture .nx-gesture-icon {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  font-size: 23px;
}

.nx-gesture .nx-gesture-icon,
.nx-shortcut .nest-icon {
  background: var(--wash);
  box-shadow: inset 0 1px 0 var(--dn-bg);
}

.nx-gesture:active:not(:disabled) .nx-gesture-icon { --dn-icon-tile-strength: 42%; }
.nx-shortcut:active .nest-icon { --dn-icon-tile-strength: 20%; }

@media (prefers-reduced-motion: no-preference) {
  .nx-gesture-icon, .nx-shortcut .nest-icon { transition: scale 150ms ease, background-color 150ms ease; }
  .nx-gesture:active:not(:disabled) .nx-gesture-icon, .nx-shortcut:active .nest-icon { scale: .94; }
}

.nx-gesture:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.nx-gesture-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--dn-ink);
  text-align: center;
}

/* Received drawing */
.nx-sketch { align-self: start; }
.nx-doodle {
  display: block;
  width: 100%;
  padding: 0;
  border: 1px solid var(--dn-field-line);
  border-radius: var(--nx-card-radius);
  overflow: hidden;
  background: transparent;
  color: var(--dn-ink);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.nx-doodle-canvas {
  display: block;
  width: 100%;
  height: auto;
  max-height: 210px;
  object-fit: contain;
}
.nx-sketch-caption {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px;
}
.nx-doodle.has-sketch .nx-sketch-caption { border-top: 1px solid var(--dn-line); }
.nx-doodle:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 2px; }
.nx-sketch-caption .nest-icon { background: transparent; border: 1px solid var(--dn-line); border-radius: 50%; font-size: 20px; }
.nx-sketch-copy { flex: 1; display: grid; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.nx-sketch-copy strong { font-size: 17px; letter-spacing: -.035em; }
.nx-sketch-copy > span { color: var(--dn-muted); font-size: 13px; }
.nx-sketch-action {
  flex-shrink: 0;
  color: var(--dn-accent-ink);
  border-inline-start: 1px solid var(--dn-line);
  padding-inline-start: 10px;
  font-size: 12px;
  font-weight: 650;
}

/* Nest widgets */
.nx-widget {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-self: start;
}
.nx-page > .nx-music-card { align-self: start; padding: 16px; }
.nx-widget .nx-section-title { font-size: 15px; gap: 6px; line-height: 1.18; min-width: 0; }
.nx-widget .nx-section-title .nest-icon { font-size: 16px; }
.nx-score { --nx-widget-tone: var(--dn-icon-rose); }
.nx-rewards { --nx-widget-tone: var(--dn-icon-peach); }
.nx-mood { --nx-widget-tone: var(--dn-icon-honey); }
.nx-music { --nx-widget-tone: var(--dn-icon-lilac); }
.nx-widget-panel {
  background: color-mix(in srgb, var(--dn-bg) 84%, var(--nx-widget-tone));
  border-radius: var(--nx-panel-radius);
  padding: 10px;
  min-width: 0;
}
.nx-stat {
  display: block;
  font-size: 26px;
  line-height: 1.05;
  letter-spacing: -.04em;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.nx-stat small { color: var(--dn-muted); font-size: 12px; letter-spacing: 0; font-weight: 600; }
.nx-widget-caption { margin: 2px 0 0; color: var(--dn-muted); font-size: 11px; line-height: 1.35; }
.nx-score-people { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 12px; margin-top: 8px; }
.nx-score-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 6px; font-size: 11px; }
.nx-score-row span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nx-score-track { grid-column: 1 / -1; height: 4px; background: var(--dn-bg); }
.nx-score-track i { background: color-mix(in srgb, var(--nx-person-tone) 45%, var(--dn-bg)); }
.nx-task-balance {
  display: grid;
  gap: 6px;
  margin: 10px 0 0;
  padding: 10px;
  border-radius: 12px;
  background: var(--dn-canvas);
  font-size: 13px;
}
.nx-task-balance > div { display: flex; justify-content: space-between; gap: 10px; }
.nx-task-balance dt { min-width: 0; overflow-wrap: anywhere; }
.nx-task-balance dd { margin: 0; font-weight: 700; }
.nx-reward-panel, .nx-music-empty {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-height: 62px;
}
.nx-reward-panel { padding-inline: 8px; }
.nx-reward-panel > div { min-width: 0; }
.nx-reward-ring, .nx-music-disc {
  width: 34px;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 50%;
}
.nx-reward-ring {
  background: conic-gradient(var(--nx-widget-tone) var(--nx-goal-progress), var(--dn-bg) 0);
}
.nx-reward-ring ion-icon {
  font-size: 13px;
  padding: 5px;
  border-radius: inherit;
  background: var(--dn-bg);
  color: var(--dn-muted);
}
.nx-mood-person { display: flex; align-items: center; gap: 7px; }
.nx-mood-choices {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.nx-mood-choices .dn-filter-chip {
  gap: 4px;
  padding-inline: 8px 11px;
}
.nx-mood-choices [aria-pressed="true"] { outline: 1px solid var(--dn-accent-ink); outline-offset: -1px; }
.nx-mood-person > div { min-width: 0; overflow-wrap: anywhere; }
.nx-mood-person strong { display: block; font-size: 13px; line-height: 1.25; }
.nx-mood-note {
  margin: 7px 0 0;
  color: var(--dn-ink);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.nx-music-disc {
  --nx-groove: color-mix(in srgb, var(--nx-widget-tone) 36%, var(--dn-bg));
  background: radial-gradient(circle, var(--dn-bg) 0 8%, var(--nx-widget-tone) 9% 21%, transparent 22%),
    repeating-radial-gradient(circle, var(--nx-groove) 0 4px, var(--dn-soft) 5px 6px);
}
.nx-disclosure, .nx-inline-action { margin-top: 8px; }
.nx-widget > :is(.nx-disclosure, .nx-inline-action, .nx-reward-actions) {
  margin-top: auto;
}
.nx-disclosure :deep(.nest-disclosure-trigger), .nx-inline-action {
  min-height: 40px; align-content: center; cursor: pointer;
  color: var(--dn-ink); font-size: 12px; font-weight: 650;
}
.nx-widget :deep(.nest-disclosure-trigger) {
  min-height: 44px;
  padding-inline: 10px;
  border-radius: 12px;
  font-size: 13px;
}
.nx-widget :deep(.nest-disclosure-trigger[aria-expanded="true"]) {
  background: var(--dn-soft);
  color: var(--dn-accent-ink);
}
.nx-widget :deep(.nest-disclosure-trigger:focus-visible) {
  outline: 2px solid var(--dn-accent-ink);
  outline-offset: -2px;
}
.nx-widget > .nx-disclosure, .nx-reward-actions {
  border-top: 1px solid var(--dn-line);
  padding-top: 8px;
}
.nx-reward-actions { position: relative; }
.nx-reward-actions > .nx-disclosure { margin: 0; }
.nx-reward-actions :deep(.nest-disclosure-trigger) { width: calc(100% - 52px); }
.nx-reward-actions .nx-round-btn { position: absolute; inset: 8px 0 auto auto; width: 44px; height: 44px; padding: 0; }
.nx-inline-action { min-height: 44px; border-radius: 12px; padding-inline: 8px; }
.nx-rewards .nx-inline-action {
  --dn-button-surface: color-mix(in srgb, var(--dn-bg) 76%, var(--nx-widget-tone));
}
.nx-rewards .nx-inline-action:active {
  --dn-button-surface: color-mix(in srgb, var(--dn-bg) 68%, var(--nx-widget-tone));
}
.nx-note {
  margin: 12px 0 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--dn-muted);
}

/* --- Goals --- */
.nx-round-btn,
.nx-icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: var(--dn-soft);
  color: var(--dn-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  cursor: pointer;
  flex-shrink: 0;
}

.nx-icon-btn {
  background: transparent;
  color: var(--dn-muted);
}

.nx-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 10px 0 14px;
}
.nx-chips .dn-filter-chip {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: start;
}

.nx-card-form {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin-top: 14px;
}

.nx-card-input + .nx-gestures,
.nx-nudge-history {
  margin-top: 12px;
}

.nx-nudge-history .nx-list-row {
  cursor: inherit;
}

.nx-chip-count {
  opacity: 0.55;
  margin-left: 2px;
}

.nx-goals {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.nx-goal {
  padding: 16px;
  border: 1px solid var(--dn-line);
  border-radius: var(--nx-panel-radius);
  background: transparent;
}

.nx-goal-top {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
}

.nx-text-btn {
  padding: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dn-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.nx-claim {
  width: 100%;
  margin-top: 14px;
}

.nx-empty-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}

.nx-empty-btn {
  min-height: 44px;
  padding: 0 18px;
}

.nx-shortcuts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 5.25rem), 1fr));
  gap: 12px 8px;
}
.nx-shortcut {
  display: flex;
  flex-direction: column;
  text-align: center;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 5px 2px;
  border-radius: 12px;
  background: transparent;
  color: var(--dn-ink);
  text-decoration: none;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  word-break: normal;
  overflow-wrap: normal;
  text-wrap: balance;
}
.nx-shortcut .nest-icon { --dn-icon-tile-strength: 16%; font-size: 18px; }
@media (prefers-contrast: no-preference) {
  .nx-launcher { --dn-icon-lighten: 8%; }
}
.nx-page .dn-filter-chip.active { background: var(--dn-accent); color: var(--dn-accent-ink); }
@media (max-width: 360px) {
  .nx-people { flex-wrap: wrap; }
  .dn-page-header { padding-inline: 10px; }
}

.nx-week {
  display: grid;
  grid-template-columns: repeat(7,minmax(0,1fr));
  gap: 2px;
  margin-block: 8px 14px;
}
.nx-week button {
  display: grid;
  justify-items: center;
  gap: 4px;
  min-height: 48px;
  padding: 5px 0;
  border: 0;
  background: transparent;
  color: var(--dn-muted);
  border-radius: 14px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.nx-week b {
  display: grid; place-items: center; width: 30px; height: 30px;
  border: 1px solid var(--dn-accent-press); border-radius: 50%; background: var(--dn-canvas); color: var(--dn-accent-ink); font-size: 14px;
}
.nx-week button[aria-pressed="true"] { background: var(--dn-accent-deep); color: var(--dn-accent-ink); }
.nx-week button[aria-pressed="true"] b { background: var(--dn-accent-press); border-color: var(--dn-accent-ink); color: var(--dn-accent-ink); }
@media (prefers-reduced-motion: no-preference) {
  .nx-round-btn, .nx-doodle, .nx-week button b,
  .nx-page :deep(.location-open) { transition: scale 140ms ease-out; }
  .nx-round-btn:active, .nx-week button:active b { scale: .94; }
  .nx-doodle:active, .nx-page :deep(.location-open:active) { scale: .985; }
  .nx-week button { transition: background-color 160ms ease; }
  .nx-week button b { transition: scale 140ms ease-out, color 160ms ease, background-color 160ms ease, border-color 160ms ease; }
}
.nx-week i { width: 4px; height: 4px; border-radius: 50%; }
.nx-week i.marked { background: var(--dn-accent-ink); }
.nx-section.nx-agenda { background: var(--dn-accent); }
.nx-agenda :is(.nx-link, .nx-event-day, .nx-event-month, .nx-chevron, .nx-row-trail) { color: var(--dn-accent-ink); }
.nx-agenda :is(.nx-list-row, .nx-event) {
  border: 1px solid var(--dn-accent-deep);
  border-radius: var(--nx-panel-radius);
  background: var(--dn-canvas);
}
.nx-agenda .nx-list-row:active { background: var(--dn-accent-deep); }
.nx-agenda .nx-list-row { padding-inline: 12px; }
.nx-agenda .nx-list-row + .nx-list-row { margin-top: 5px; }
.nx-agenda :is(.nx-event-date, .nx-check) { background: var(--dn-accent); border: 1px solid var(--dn-accent-press); }
.nx-agenda .nx-check.checked { background: var(--dn-accent-press); color: var(--dn-accent-ink); }
.nx-agenda .nx-event > .nest-icon { --wash: var(--dn-accent); --dn-icon-glyph: var(--dn-glyph-rose); }
.nx-section.nx-launcher, .nx-section.nx-gesture-tray, .nx-section.nx-agenda {
  box-shadow: none;
}
.nx-section.nx-launcher {
  --nx-shortcuts-gutter: 5px;
  padding-inline: var(--nx-shortcuts-gutter);
}
.nx-launcher > .nx-section-head {
  padding-inline: calc(var(--nx-summary-padding) + 1px - var(--nx-shortcuts-gutter));
}
.nx-section:is(.nx-gesture-tray, .nx-agenda) {
  /* Match the summary card's inset, including its 1px border. */
  padding-inline: calc(var(--nx-summary-padding) + 1px);
}
.nx-gesture-label { overflow-wrap: anywhere; font-size: 11px; }
.nx-gesture-tray .nx-disclosure { border-top: 1px solid var(--dn-line); }
.nx-gesture-tray .nx-disclosure :deep(.nest-disclosure-trigger) { padding-inline: 0; }
</style>
