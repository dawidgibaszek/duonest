<template>
  <ion-page class="section-page section-page--calendar">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack />
      <ion-toolbar>
        <div class="dn-page-header">
          <div class="header-action-row">
            <div>
              <h1 class="dn-header-title">Terminarz</h1>
              <div class="header-status-line" v-if="isPartnerOnline">
                <span class="partner-online-pill">
                  <span class="pulsing-dot"></span>
                  <span>{{ partnerUser?.name || partnerTitle }} w aplikacji</span>
                </span>
              </div>
            </div>

            <div class="header-buttons-group">
              <button
                type="button"
                class="dn-header-btn dn-header-btn--icon dn-header-btn--soft"
                @click="showSyncModal = true"
                title="Synchronizuj z kalendarzem w telefonie, Google, Apple i Outlook"
                aria-label="Synchronizacja kalendarza"
              >
                <ion-icon :icon="ioniconsSyncOutline" />
              </button>
              <button
                type="button"
                class="dn-header-btn dn-header-btn--icon"
                aria-label="Dodaj plan"
                @click="openAddModalForDate(selectedDateStr)"
              >
                <ion-icon :icon="ioniconsAddOutline" />
              </button>
            </div>
          </div>
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content :fullscreen="true" class="calendar-page-content">
      <ion-refresher slot="fixed" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>
      <main class="calendar-content-wrap">
      <!-- VIEW MODE SEGMENT SWITCHER -->
      <div class="view-mode-bar">
        <div class="dn-subtabs">
          <button
            type="button" class="dn-subtab"
            :class="{ active: activeViewMode === 'month' }"
            :aria-pressed="activeViewMode === 'month'"
            @click="activeViewMode = 'month'"
          >
            <ion-icon :icon="ioniconsGridOutline" />
            <span>Miesiąc</span>
          </button>
          <button
            type="button" class="dn-subtab"
            :class="{ active: activeViewMode === 'week' }"
            :aria-pressed="activeViewMode === 'week'"
            @click="activeViewMode = 'week'"
          >
            <ion-icon :icon="ioniconsCalendarOutline" />
            <span>Tydzień</span>
          </button>
          <button
            type="button" class="dn-subtab"
            :class="{ active: activeViewMode === 'agenda' }"
            :aria-pressed="activeViewMode === 'agenda'"
            @click="activeViewMode = 'agenda'"
          >
            <ion-icon :icon="ioniconsListOutline" />
            <span>Agenda</span>
          </button>
        </div>
      </div>

      <div class="category-filters" role="group" aria-label="Filtruj plany według kategorii">
        <button
          v-for="cat in calendarCategories"
          :key="cat.value"
          type="button"
          class="category-filter"
          :data-category="cat.value"
          :aria-pressed="selectedCategoryFilter === cat.value"
          :aria-label="cat.label"
          @click="selectedCategoryFilter = cat.value"
        >
          <span class="category-filter-icon" aria-hidden="true">
            <DuoIcon :name="'cat-' + cat.value" :size="19" />
          </span>
          <span>{{ cat.value === 'work' ? 'Wizyty' : cat.label }}</span>
        </button>
      </div>

      <!-- ============================================== -->
      <!-- VIEW 1: INTERACTIVE MONTH CALENDAR GRID       -->
      <!-- ============================================== -->
      <div v-show="activeViewMode === 'month'" class="month-view-container">
        <div
          class="dn-card calendar-card"
          data-no-swipe
          @touchstart.stop="onCalendarTouchStart"
          @touchend.stop="onCalendarTouchEnd"
        >
          <!-- Month Navigation Bar -->
          <div class="month-nav-bar">
            <button type="button" class="nav-arrow-btn" @click="prevMonth" aria-label="Poprzedni miesiąc">
              <ion-icon class="dn-pastel-icon" :icon="ioniconsChevronBackOutline" />
            </button>
            
            <div class="month-label-group">
              <h2 class="month-label" aria-live="polite">{{ currentMonthName }} {{ currentYear }}</h2>
              <button class="today-chip-btn" v-if="!isCurrentMonthViewed" @click="jumpToToday">
                Dzisiaj
              </button>
            </div>

            <button type="button" class="nav-arrow-btn" @click="nextMonth" aria-label="Następny miesiąc">
              <ion-icon class="dn-pastel-icon" :icon="ioniconsChevronForwardOutline" />
            </button>
          </div>

          <!-- Weekdays Header (Pon - Nie) -->
          <div class="weekdays-grid">
            <span v-for="day in weekDaysShort" :key="day" class="weekday-name">
              {{ day }}
            </span>
          </div>

          <!-- Month Days Grid -->
          <div class="days-grid">
            <button
              type="button"
              v-for="cell in calendarCells"
              :key="cell.dateStr"
              class="day-cell"
              :class="{
                'not-current-month': !cell.isCurrentMonth
              }"
              :aria-current="cell.isToday ? 'date' : undefined"
              :aria-pressed="cell.dateStr === selectedDateStr"
              :aria-label="cell.dateStr + (cell.events.length ? `, planów: ${cell.events.length}` : '')"
              @click="selectDate(cell.dateStr)"
            >
              <span class="day-number">{{ cell.dayNumber }}</span>

              <!-- Category event dots on this day -->
              <span class="day-dots-container" v-if="cell.events.length > 0" aria-hidden="true">
                <span
                  v-for="(evt, idx) in cell.events.slice(0, 3)"
                  :key="idx"
                  class="category-dot"
                  :class="'dot-' + evt.category"
                ></span>
                <span v-if="cell.events.length > 3" class="more-dots-badge">+{{ cell.events.length - 3 }}</span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- ============================================== -->
      <!-- VIEW 2: WEEK HORIZONTAL STRIP VIEW             -->
      <!-- ============================================== -->
      <div v-show="activeViewMode === 'week'" class="week-view-container">
        <div
          class="dn-card week-strip-card"
          data-no-swipe
          @touchstart.stop="onWeekTouchStart"
          @touchend.stop="onWeekTouchEnd"
        >
          <div class="week-strip-header">
            <button type="button" class="nav-arrow-btn" @click="prevWeek" aria-label="Poprzedni tydzień">
              <ion-icon class="dn-pastel-icon" :icon="ioniconsChevronBackOutline" />
            </button>
            <span class="week-strip-title">Tydzień: {{ formatWeekRangeLabel }}</span>
            <button type="button" class="nav-arrow-btn" @click="nextWeek" aria-label="Następny tydzień">
              <ion-icon class="dn-pastel-icon" :icon="ioniconsChevronForwardOutline" />
            </button>
          </div>

          <div class="week-strip-grid">
            <button
              v-for="wDay in currentWeekDays"
              :key="wDay.dateStr"
              class="week-day-pill"
              type="button"
              :aria-current="wDay.isToday ? 'date' : undefined"
              :aria-pressed="wDay.dateStr === selectedDateStr"
              :aria-label="wDay.dateStr + (wDay.events.length ? `, planów: ${wDay.events.length}` : '')"
              @click="selectDate(wDay.dateStr)"
            >
              <span class="w-name">{{ wDay.dayNameShort }}</span>
              <span class="w-num">{{ wDay.dayNumber }}</span>
              <span class="w-dot-line" aria-hidden="true">
                <span
                  v-for="(ev, idx) in wDay.events.slice(0, 2)"
                  :key="idx"
                  class="category-dot mini"
                  :class="'dot-' + ev.category"
                ></span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <button
        v-if="featuredUpcomingEvent && activeViewMode !== 'agenda'"
        type="button"
        class="featured-plan"
        @click="selectDate(getDateOnly(featuredUpcomingEvent.start_time))"
      >
        <span class="featured-plan-icon" aria-hidden="true">
          <DuoIcon name="calendar-heart" :size="20" />
        </span>
        <span class="featured-plan-text">
          <span>Najbliższy plan</span>
          <strong>{{ featuredUpcomingEvent.title }}</strong>
        </span>
        <span class="featured-countdown">{{ getCountdownLabel(featuredUpcomingEvent.start_time) }}</span>
        <ion-icon :icon="ioniconsChevronForwardOutline" aria-hidden="true" />
      </button>

      <div v-show="activeViewMode !== 'agenda'" class="dn-card selected-day-card">
        <div class="day-card-header">
          <div class="day-header-left">
            <span class="day-section-tag">Plan dnia</span>
            <h2>{{ formattedSelectedDate }}</h2>
          </div>
          <button class="day-quick-add-btn" @click="openAddModalForDate(selectedDateStr)">
            <ion-icon :icon="ioniconsAddOutline" />
            <span>Zaplanuj</span>
          </button>
        </div>

        <!-- Events List on Selected Day (Unified Agenda Card Design) -->
        <TransitionGroup
          name="dn-list"
          tag="div"
          class="agenda-cards-list day-events-cards-list"
          v-if="filteredSelectedDayEvents.length > 0"
        >
          <div
            v-for="evt in filteredSelectedDayEvents"
            :key="evt.id"
            class="dn-card agenda-card"
            :class="[
              'border-' + evt.category,
              {
                'is-event-done': evt.is_completed,
                'dn-completing': completingEventIds.has(evt.id),
                'dn-item-deleting': deletingEventIds.has(evt.id)
              }
            ]"
            @click="openEditModal(evt)"
          >
            <div class="agenda-card-top">
              <div class="top-left-badges">
                <span class="upcoming-cat-badge" :class="'cat-' + evt.category">
                  <DuoIcon :name="'cat-' + evt.category" :size="12" />
                  <span>{{ getCategoryLabel(evt.category) }}</span>
                </span>
                <span v-if="evt.is_surprise" class="surprise-tag">
                  <DuoIcon name="gift" :size="11" />
                  <span>Niespodzianka</span>
                </span>
              </div>
              <span class="countdown-badge">{{ getCountdownLabel(evt.start_time) }}</span>
            </div>

            <h4
              class="agenda-title"
              :class="{
                strike: evt.is_completed,
                'dn-strike-animated': completingEventIds.has(evt.id)
              }"
            >
              {{ evt.title }}
            </h4>

            <div class="agenda-meta-row" v-if="evt.start_time || evt.location">
              <span class="meta-date" v-if="evt.start_time">
                <ion-icon :icon="ioniconsTimeOutline" />
                {{ formatTimeOnly(evt.start_time) }}<template v-if="evt.end_time"> - {{ formatTimeOnly(evt.end_time) }}</template>
              </span>
              <a
                v-if="evt.location"
                :href="getMapsUrl(evt.location)"
                target="_blank"
                class="meta-loc"
                @click.stop
              >
                <ion-icon :icon="ioniconsLocationOutline" />
                <span>{{ evt.location }}</span>
                <ion-icon :icon="ioniconsOpenOutline" class="open-icon-mini" />
              </a>
            </div>

            <div class="agenda-desc" v-if="evt.description">
              {{ evt.description }}
            </div>

            <div class="agenda-footer-row">
              <span
                class="planner-text"
                :style="{
                  color: getUserAccentColor(evt.created_by),
                  backgroundColor: hexToRgba(getUserAccentColor(evt.created_by), 0.1),
                  borderColor: hexToRgba(getUserAccentColor(evt.created_by), 0.25)
                }"
              >
                Inicjatywa: {{ evt.planner_name || (evt.created_by === currentUser?.id ? 'Ty' : (partnerUser?.name || partnerTitle)) }}
              </span>
              <div class="agenda-card-actions" @click.stop>
                <button
                  class="icon-action-btn"
                  :class="{
                    'done-btn': evt.is_completed,
                    'dn-check-pop': completingEventIds.has(evt.id)
                  }"
                  @click="animatedToggleEvent(evt.id)"
                  :title="evt.is_completed ? 'Oznacz jako niezrealizowane' : 'Oznacz jako zrealizowane'"
                >
                  <ion-icon :icon="evt.is_completed ? ioniconsCheckmarkCircle : ioniconsCheckmarkCircleOutline" />
                </button>
                <button
                  class="icon-action-btn sync-action-btn"
                  @click="handleQuickExportEvent(evt)"
                  title="Dodaj do kalendarza w telefonie / Google / Apple"
                  aria-label="Dodaj do zewnętrznego kalendarza"
                >
                  <ion-icon :icon="ioniconsCalendarOutline" />
                </button>
                <button class="icon-action-btn" @click="openEditModal(evt)" title="Edytuj">
                  <ion-icon :icon="ioniconsPencilOutline" />
                </button>
                <button class="icon-action-btn delete" @click="confirmDeleteEvent(evt.id, evt.title)" title="Usuń">
                  <ion-icon :icon="ioniconsTrashOutline" />
                </button>
              </div>
            </div>
          </div>
        </TransitionGroup>

        <!-- Empty Day State with Quick Ideas -->
        <div class="empty-day-state" v-else>
          <div class="empty-day-icon">
            <DuoIcon name="empty-calendar" :size="34" />
          </div>
          <h4>Brak planów na ten dzień</h4>
          
          <!-- QUICK INSPIRATION BUTTONS -->
          <div class="quick-ideas-box">
            <span class="ideas-header">
              <DuoIcon name="idea" :size="13" />
              <span>Pomysły we dwoje</span>
            </span>
            <div class="ideas-grid">
              <button
                v-for="idea in coupleIdeas"
                :key="idea.title"
                class="idea-chip"
                @click="openAddModalWithIdea(idea)"
              >
                <DuoIcon :name="'cat-' + idea.category" :size="13" />
                <span>{{ idea.title }}</span>
              </button>
            </div>
          </div>

        </div>
      </div>

      <!-- ============================================== -->
      <!-- VIEW 3: FULL AGENDA / TIMELINE VIEW            -->
      <!-- ============================================== -->
      <div v-show="activeViewMode === 'agenda'" class="agenda-view-container">
        <!-- UPCOMING LIST -->
        <div class="agenda-section" v-if="groupedAgenda.upcoming.length > 0">
          <div class="agenda-section-title">
            <ion-icon :icon="ioniconsFlameOutline" />
            <span>NADCHODZĄCE PLANY ({{ groupedAgenda.upcoming.length }})</span>
          </div>

          <TransitionGroup name="dn-list" tag="div" class="agenda-cards-list">
            <div
              v-for="evt in groupedAgenda.upcoming"
              :key="evt.id"
              class="dn-card agenda-card"
              :class="[
                'border-' + evt.category,
                {
                  'is-event-done': evt.is_completed,
                  'dn-completing': completingEventIds.has(evt.id),
                  'dn-item-deleting': deletingEventIds.has(evt.id)
                }
              ]"
              @click="selectDate(getDateOnly(evt.start_time)); activeViewMode = 'month'"
            >
              <div class="agenda-card-top">
                <div class="top-left-badges">
                  <span class="upcoming-cat-badge" :class="'cat-' + evt.category">
                    <DuoIcon :name="'cat-' + evt.category" :size="12" />
                    <span>{{ getCategoryLabel(evt.category) }}</span>
                  </span>
                  <span v-if="evt.is_surprise" class="surprise-tag">
                    <DuoIcon name="gift" :size="11" />
                    <span>Niespodzianka</span>
                  </span>
                </div>
                <span class="countdown-badge">{{ getCountdownLabel(evt.start_time) }}</span>
              </div>

              <h4
                class="agenda-title"
                :class="{
                  strike: evt.is_completed,
                  'dn-strike-animated': completingEventIds.has(evt.id)
                }"
              >
                {{ evt.title }}
              </h4>

              <div class="agenda-meta-row">
                <span class="meta-date">
                  <ion-icon :icon="ioniconsCalendarOutline" />
                  {{ formatFullDate(evt.start_time) }}
                </span>
                <span class="meta-time" v-if="evt.end_time">
                  <ion-icon :icon="ioniconsTimeOutline" />
                  do {{ formatTimeOnly(evt.end_time) }}
                </span>
                <a
                  v-if="evt.location"
                  :href="getMapsUrl(evt.location)"
                  target="_blank"
                  class="meta-loc"
                  @click.stop
                >
                  <ion-icon :icon="ioniconsLocationOutline" />
                  <span>{{ evt.location }}</span>
                  <ion-icon :icon="ioniconsOpenOutline" class="open-icon-mini" />
                </a>
              </div>

              <div class="agenda-desc" v-if="evt.description">
                {{ evt.description }}
              </div>

              <div class="agenda-footer-row">
                <span
                  class="planner-text"
                  :style="{
                    color: getUserAccentColor(evt.created_by),
                    backgroundColor: hexToRgba(getUserAccentColor(evt.created_by), 0.1),
                    borderColor: hexToRgba(getUserAccentColor(evt.created_by), 0.25)
                  }"
                >
                  Inicjatywa: {{ evt.planner_name || (evt.created_by === currentUser?.id ? 'Ty' : (partnerUser?.name || partnerTitle)) }}
                </span>
                <div class="agenda-card-actions" @click.stop>
                  <button
                    class="icon-action-btn"
                    :class="{
                      'done-btn': evt.is_completed,
                      'dn-check-pop': completingEventIds.has(evt.id)
                    }"
                    @click="animatedToggleEvent(evt.id)"
                    :title="evt.is_completed ? 'Oznacz jako niezrealizowane' : 'Oznacz jako zrealizowane'"
                  >
                    <ion-icon :icon="evt.is_completed ? ioniconsCheckmarkCircle : ioniconsCheckmarkCircleOutline" />
                  </button>
                  <button
                    class="icon-action-btn sync-action-btn"
                    @click="handleQuickExportEvent(evt)"
                    title="Dodaj do kalendarza w telefonie / Google / Apple"
                    aria-label="Dodaj do zewnętrznego kalendarza"
                  >
                    <ion-icon :icon="ioniconsCalendarOutline" />
                  </button>
                  <button class="icon-action-btn" @click="openEditModal(evt)" title="Edytuj">
                    <ion-icon :icon="ioniconsPencilOutline" />
                  </button>
                  <button class="icon-action-btn delete" @click="confirmDeleteEvent(evt.id, evt.title)" title="Usuń">
                    <ion-icon :icon="ioniconsTrashOutline" />
                  </button>
                </div>
              </div>
            </div>
          </TransitionGroup>
        </div>

        <!-- COMPLETED EVENTS SECTION -->
        <div class="agenda-section" v-if="groupedAgenda.completed.length > 0">
          <div class="agenda-section-title completed-title">
            <ion-icon :icon="ioniconsCheckmarkDoneCircleOutline" />
            <span>ZREALIZOWANE WSPÓLNE CHWILE ({{ groupedAgenda.completed.length }})</span>
          </div>

          <TransitionGroup name="dn-list" tag="div" class="agenda-cards-list">
            <div
              v-for="evt in groupedAgenda.completed"
              :key="evt.id"
              class="dn-card agenda-card completed-agenda-card"
              :class="{
                'dn-item-deleting': deletingEventIds.has(evt.id)
              }"
            >
              <div class="agenda-card-top">
                <span class="upcoming-cat-badge completed-badge">
                  <DuoIcon name="check-circle" :size="12" />
                  <span>Zrealizowano</span>
                </span>
                <span class="meta-date">{{ formatFullDate(evt.start_time) }}</span>
              </div>
              <h4 class="agenda-title strike">{{ evt.title }}</h4>
              <div class="agenda-footer-row" @click.stop>
                <span class="planner-text">Wspomnienie we dwoje</span>
                <button class="icon-action-btn delete" @click="confirmDeleteEvent(evt.id, evt.title)">
                  <ion-icon :icon="ioniconsTrashOutline" />
                </button>
              </div>
            </div>
          </TransitionGroup>
        </div>

        <!-- EMPTY AGENDA STATE -->
        <div class="dn-card empty-agenda-card" v-if="groupedAgenda.upcoming.length === 0 && groupedAgenda.completed.length === 0">
          <DuoIcon name="calendar-heart" :size="40" />
          <h3>Wasz kalendarz czeka na pierwsze plany</h3>
          <p>Zaplanujcie randkę, wspólny wyjazd lub domowy wieczór!</p>
          <button class="dn-button-sea" @click="openAddModalForDate(selectedDateStr)">
            <ion-icon :icon="ioniconsAddOutline" />
            <span>Dodaj pierwszy plan</span>
          </button>
        </div>
      </div>
      </main>

      <!-- ============================================== -->
      <!-- MODAL DODAWANIA I EDYCJI PLANU DLA PAR         -->
      <!-- ============================================== -->
      <ion-modal
        :is-open="showEventModal"
        @didDismiss="closeEventModal"
        class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--calendar"
        aria-labelledby="calendar-event-sheet-title"
        :expand-to-scroll="false"
        :breakpoints="[0, 0.92, 1]"
        :initial-breakpoint="0.92"
        :handle="true"
        data-no-swipe="true"
      >
        <ion-header class="dn-form-sheet-header ion-no-border">
          <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
          <ion-toolbar>
            <div class="dn-form-sheet-heading">
              <div class="dn-form-sheet-title-row">
                <DuoNestIcon name="calendar" tile />
                <div class="dn-form-sheet-title-text">
                  <h3 id="calendar-event-sheet-title" class="dn-form-sheet-title">{{ isEditingMode ? 'Edytuj plan' : 'Nowy plan' }}</h3>
                </div>
              </div>
              <button type="button" class="dn-form-sheet-close" @click="closeEventModal" aria-label="Zamknij">
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </ion-toolbar>
        </ion-header>

        <ion-content class="ion-padding modal-content-box">
          <form id="calendar-event-form" @submit.prevent="handleSaveEvent" class="modal-form">
            <section class="calendar-form-panel dn-sheet-section" aria-label="Informacje o planie">
              <!-- TITLE -->
              <div class="form-group">
                <label class="form-label">Tytuł planu *</label>
                <ion-input aria-label="Tytuł planu"
                  v-model="modalForm.title"
                  maxlength="100"
                  placeholder="np. Kolacja we dwoje"
                  class="modal-input"
                  :clear-input="true"
                />
              </div>

              <!-- CATEGORY SELECTOR -->
              <div class="form-group">
                <label class="form-label">Kategoria</label>
                <div class="category-grid" role="group" aria-label="Kategoria planu">
                  <button
                    type="button"
                    v-for="cat in eventCategories"
                    :key="cat.value"
                    class="cat-select-btn"
                    :aria-pressed="modalForm.category === cat.value"
                    @click="modalForm.category = cat.value"
                  >
                    <DuoIcon :name="'cat-' + cat.value" :size="20" />
                    <span class="cat-text">{{ cat.label }}</span>
                  </button>
                </div>
              </div>
            </section>

            <DuoNestDisclosure class="calendar-form-panel dn-sheet-section" trigger-class="calendar-form-trigger">
              <template #summary>
                <ion-icon :icon="ioniconsCalendarOutline" aria-hidden="true" />
                <span>
                  <strong>Termin</strong>
                  <small>{{ formatFullDate(modalForm.startTime) }}<template v-if="modalForm.endTime"> · do {{ formatTimeOnly(modalForm.endTime) }}</template></small>
                </span>
              </template>
              <div class="calendar-form-panel-body">
                <div class="form-group">
                  <label class="form-label">Rozpoczęcie</label>
                  <ion-datetime
                    v-model="modalForm.startTime"
                    aria-label="Data i godzina rozpoczęcia"
                    presentation="date-time"
                    locale="pl-PL"
                    hour-cycle="h23"
                    class="custom-datetime"
                  />
                </div>
                <div class="form-group">
                  <div class="calendar-end-heading">
                    <label class="form-label">Zakończenie</label>
                    <button v-if="modalForm.endTime" type="button" class="calendar-clear-time dn-input-clear" @click="modalForm.endTime = ''">
                      Usuń godzinę
                    </button>
                  </div>
                  <ion-datetime
                    v-model="modalForm.endTime"
                    aria-label="Godzina zakończenia"
                    presentation="time"
                    locale="pl-PL"
                    hour-cycle="h23"
                    class="custom-datetime"
                  />
                </div>
              </div>
            </DuoNestDisclosure>

            <DuoNestDisclosure v-if="!isEditingMode" class="calendar-form-panel dn-sheet-section" label="Pomysły na plan" trigger-class="calendar-form-trigger">
              <div class="calendar-form-panel-body">
                <div class="modal-ideas-chips">
                  <button
                    type="button"
                    v-for="idea in coupleIdeas"
                    :key="idea.title"
                    class="idea-pill-btn"
                    @click="applyIdeaToForm(idea)"
                  >
                    <DuoIcon :name="'cat-' + idea.category" :size="12" />
                    <span>{{ idea.title }}</span>
                  </button>
                </div>
              </div>
            </DuoNestDisclosure>

            <DuoNestDisclosure class="calendar-form-panel dn-sheet-section" label="Miejsce, notatki i organizator" trigger-class="calendar-form-trigger">
              <div class="calendar-form-panel-body">
                <!-- WHO IS PLANNING / SURPRISE -->
                <div class="form-group">
                  <label class="form-label">Inicjator / Kto organizuje</label>
                  <div class="planner-options-row">
                    <button
                      type="button"
                      class="planner-chip"
                      :class="{ active: modalForm.plannerName === 'Wspólnie' }"
                      @click="modalForm.plannerName = 'Wspólnie'; modalForm.isSurprise = false"
                    >
                      Wspólny plan
                    </button>
                    <button
                      type="button"
                      class="planner-chip"
                      :class="{ active: modalForm.plannerName === currentUser?.name }"
                      @click="modalForm.plannerName = currentUser?.name || ''"
                    >
                      {{ currentUser?.name || 'Ja' }}
                    </button>
                    <button
                      type="button"
                      class="planner-chip"
                      :class="{ active: modalForm.plannerName === (partnerUser?.name || partnerTitle) }"
                      @click="modalForm.plannerName = partnerUser?.name || partnerTitle"
                    >
                      {{ partnerUser?.name || partnerTitle }}
                    </button>
                  </div>

                  <!-- SURPRISE TOGGLE -->
                  <div class="surprise-toggle-card" :class="{ active: modalForm.isSurprise }" @click="modalForm.isSurprise = !modalForm.isSurprise">
                    <div class="surprise-left">
                      <div class="gift-icon-box">
                        <DuoIcon name="gift" :size="18" />
                      </div>
                      <div>
                        <span class="surprise-title">Oznacz jako Niespodziankę</span>
                        <span class="surprise-sub">Dla uśmiechu {{ partnerDopelniacz.toLowerCase() }}!</span>
                      </div>
                    </div>
                    <ion-checkbox aria-label="Oznacz jako niespodziankę" :checked="modalForm.isSurprise" @click.stop @ionChange="modalForm.isSurprise = $event.detail.checked" />
                  </div>
                </div>

                <!-- LOCATION -->
                <div class="form-group">
                  <label class="form-label">Lokalizacja / Miejsce (opcjonalnie)</label>
                  <ion-input aria-label="Lokalizacja"
                    v-model="modalForm.location"
                    maxlength="100"
                    placeholder="np. Restauracja Marcello, Kino Muranów, Park Oliwski..."
                    class="modal-input"
                    :clear-input="true"
                  />
                </div>

                <!-- NOTES / WHAT TO BRING -->
                <div class="form-group">
                  <label class="form-label">Notatki lub co zabrać</label>
                  <ion-textarea aria-label="Notatki lub co zabrać"
                    v-model="modalForm.description"
                    maxlength="500"
                    placeholder="np. Stolik zarezerwowany na 19:30, zabrać ciepły sweter..."
                    class="modal-input modal-textarea"
                    :rows="2"
                  />
                </div>
              </div>
            </DuoNestDisclosure>

            <!-- QUICK SYNC TO EXTERNAL CALENDAR (when editing) -->
            <div class="modal-sync-box" v-if="isEditingMode && editingEventId">
              <span class="modal-sync-label">Synchronizacja z kalendarzem w telefonie:</span>
              <div class="modal-sync-buttons-row">
                <button
                  type="button"
                  class="modal-sync-chip google"
                  @click="addCurrentEditingEventToGoogle"
                >
                  <ion-icon :icon="ioniconsLogoGoogle" />
                  <span>Google</span>
                </button>
                <button
                  type="button"
                  class="modal-sync-chip apple"
                  @click="downloadCurrentEditingEventIcs"
                >
                  <ion-icon :icon="ioniconsLogoApple" />
                  <span>Apple / .ics</span>
                </button>
                <button
                  type="button"
                  class="modal-sync-chip outlook"
                  @click="addCurrentEditingEventToOutlook"
                >
                  <ion-icon :icon="ioniconsLogoWindows" />
                  <span>Outlook</span>
                </button>
              </div>
            </div>

          </form>
        </ion-content>
        <ion-footer class="calendar-modal-footer ion-no-border">
          <button type="submit" form="calendar-event-form" class="dn-button-primary submit-btn" :disabled="isSubmitting">
            <ion-spinner v-if="isSubmitting" name="crescent" />
            <ion-icon v-else :icon="ioniconsCheckmarkOutline" aria-hidden="true" />
            <span>{{ isEditingMode ? 'Zapisz zmiany' : 'Dodaj plan' }}</span>
          </button>
        </ion-footer>
      </ion-modal>

      <!-- CALENDAR SYNC MODAL (APPLE, GOOGLE, OUTLOOK, WEBCAL, IMPORT/EXPORT) -->
      <DuoCalendarSyncModal
        :is-open="showSyncModal"
        @close="showSyncModal = false"
      />

      <!-- QUICK SINGLE EVENT SYNC ACTION SHEET -->
      <DuoActionSheet
        section="calendar"
        :is-open="showEventSyncActionSheet"
        title="Dodaj do kalendarza"
        :subtitle="selectedSyncEvent?.title || 'Wybierz aplikację kalendarza'"
        :buttons="eventSyncActionSheetButtons"
        @dismiss="showEventSyncActionSheet = false"
      />

      <!-- Floating bottom tab bar spacer so content never gets obscured -->
      <div class="tab-bottom-spacer" style="height: 105px;" aria-hidden="true"></div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed, reactive, onMounted } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import type { EventItem } from '~/types/duo'
import { useConfirm } from '~/composables/useConfirm'
import DuoIcon from '~/components/DuoIcon.vue'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import DuoNestDisclosure from '~/components/DuoNestDisclosure.vue'
import DuoCalendarSyncModal from '~/components/DuoCalendarSyncModal.vue'
import {
  generateGoogleCalendarUrl,
  generateOutlookCalendarUrl,
  generateSingleEventIcs,
  downloadIcsFile
} from '~/utils/calendarSync'
import {
  logoGoogle as ioniconsLogoGoogle,
  logoApple as ioniconsLogoApple,
  logoWindows as ioniconsLogoWindows
} from 'ionicons/icons'

const {
  eventsList,
  currentUser,
  partnerUser,
  partnerTitle,
  partnerDopelniacz,
  isPartnerOnline,
  addEvent,
  updateEvent,
  deleteEvent,
  toggleEventCompleted,
  triggerToast,
  getUserAccentColor,
  hexToRgba,
  initFirebaseSync
} = useDuoState()

const completingEventIds = ref<Set<string>>(new Set())
const deletingEventIds = ref<Set<string>>(new Set())

const animatedToggleEvent = async (id: string) => {
  const evt = eventsList.value.find(e => e.id === id)
  const willBeCompleted = evt ? !evt.is_completed : false
  if (willBeCompleted) {
    completingEventIds.value.add(id)
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(25)
    }
    await new Promise(r => setTimeout(r, 240))
    completingEventIds.value.delete(id)
  }
  await toggleEventCompleted(id)
}

const { confirm } = useConfirm()

// View modes: 'month' | 'week' | 'agenda'
const activeViewMode = ref<'month' | 'week' | 'agenda'>('month')

// Category Filter
const selectedCategoryFilter = ref<string>('all')

// Calendar Synchronization State
const showSyncModal = ref(false)
const selectedSyncEvent = ref<EventItem | null>(null)
const showEventSyncActionSheet = ref(false)

const handleQuickExportEvent = (event: EventItem) => {
  selectedSyncEvent.value = event
  showEventSyncActionSheet.value = true
}

const addSelectedEventToGoogle = () => {
  if (!selectedSyncEvent.value) return
  const url = generateGoogleCalendarUrl(selectedSyncEvent.value)
  if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener')
  showEventSyncActionSheet.value = false
}

const addSelectedEventToOutlook = () => {
  if (!selectedSyncEvent.value) return
  const url = generateOutlookCalendarUrl(selectedSyncEvent.value)
  if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener')
  showEventSyncActionSheet.value = false
}

const downloadSelectedEventIcs = () => {
  if (!selectedSyncEvent.value) return
  const icsContent = generateSingleEventIcs(selectedSyncEvent.value)
  const filename = `${selectedSyncEvent.value.title.replace(/[^a-zA-Z0-9żźćńółęąśŻŹĆŃÓŁĘĄŚ_-]/g, '_')}.ics`
  downloadIcsFile(filename, icsContent)
  triggerToast('Pobrano plik planu (.ics)')
  showEventSyncActionSheet.value = false
}

const eventSyncActionSheetButtons = computed(() => [
  {
    text: 'Kalendarz Google',
    description: 'Otwórz w aplikacji Google lub przeglądarce',
    icon: ioniconsLogoGoogle,
    handler: () => {
      addSelectedEventToGoogle()
    }
  },
  {
    text: 'Kalendarz Apple / Telefon (.ics)',
    description: 'Pobierz plik do otwarcia na iPhone, iPad lub Mac',
    icon: ioniconsLogoApple,
    handler: () => {
      downloadSelectedEventIcs()
    }
  },
  {
    text: 'Microsoft Outlook',
    description: 'Dodaj do kalendarza Outlook online',
    icon: ioniconsLogoWindows,
    handler: () => {
      addSelectedEventToOutlook()
    }
  },
  {
    text: 'Anuluj',
    role: 'cancel',
    handler: () => {
      showEventSyncActionSheet.value = false
    }
  }
])

const addCurrentEditingEventToGoogle = () => {
  if (!editingEventId.value) return
  const ev = eventsList.value.find(e => e.id === editingEventId.value)
  if (!ev) return
  const url = generateGoogleCalendarUrl(ev)
  if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener')
}

const downloadCurrentEditingEventIcs = () => {
  if (!editingEventId.value) return
  const ev = eventsList.value.find(e => e.id === editingEventId.value)
  if (!ev) return
  const icsContent = generateSingleEventIcs(ev)
  const filename = `${ev.title.replace(/[^a-zA-Z0-9żźćńółęąśŻŹĆŃÓŁĘĄŚ_-]/g, '_')}.ics`
  downloadIcsFile(filename, icsContent)
  triggerToast('Pobrano plik planu (.ics)')
}

const addCurrentEditingEventToOutlook = () => {
  if (!editingEventId.value) return
  const ev = eventsList.value.find(e => e.id === editingEventId.value)
  if (!ev) return
  const url = generateOutlookCalendarUrl(ev)
  if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener')
}

onMounted(async () => {
  try {
    await initFirebaseSync()
  } catch (_) {}
})

// Local date formatting helpers
const formatLocalDate = (d: Date): string => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const toLocalIsoString = (date: Date): string => {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${y}-${m}-${day}T${hh}:${mm}:${ss}`
}

const toDbTimestamp = (dateStr: string): string => {
  if (!dateStr) return new Date().toISOString()
  const d = new Date(dateStr)
  return !isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString()
}

const toDbEndTimestamp = (endTimeStr: string, startDateStr: string): string | null => {
  if (!endTimeStr || !endTimeStr.trim()) return null
  const trimmed = endTimeStr.trim()
  let endD: Date | null = null

  if (/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const datePart = startDateStr ? startDateStr.split('T')[0] : formatLocalDate(new Date())
    const fullLocal = `${datePart}T${trimmed.substring(0, 5)}:00`
    const d = new Date(fullLocal)
    if (!isNaN(d.getTime())) endD = d
  } else {
    const timeMatch = trimmed.match(/T(\d{2}:\d{2}(:\d{2})?)/)
    if (timeMatch && startDateStr) {
      const datePart = startDateStr.split('T')[0]
      const fullLocal = `${datePart}T${timeMatch[1].substring(0, 5)}:00`
      const d = new Date(fullLocal)
      if (!isNaN(d.getTime())) endD = d
    } else {
      const d = new Date(trimmed)
      if (!isNaN(d.getTime())) endD = d
    }
  }

  if (!endD) return null

  // Ensure end time is strictly after start time
  const startD = new Date(toDbTimestamp(startDateStr))
  if (endD.getTime() <= startD.getTime()) {
    // If within 12 hours earlier, assume it extends past midnight into the next day
    if (startD.getTime() - endD.getTime() < 12 * 60 * 60 * 1000) {
      endD = new Date(endD.getTime() + 24 * 60 * 60 * 1000)
    }
  }

  return endD.toISOString()
}

// Calendar Navigation State
const viewDate = ref(new Date())
const selectedDateStr = ref(formatLocalDate(new Date()))
const selectedDay = computed(() => new Date(`${selectedDateStr.value}T00:00:00`))

// Modal State
const showEventModal = ref(false)
const isEditingMode = ref(false)
const editingEventId = ref<string | null>(null)

const modalForm = reactive({
  title: '',
  category: 'date' as EventItem['category'],
  startTime: toLocalIsoString(new Date()),
  endTime: '',
  location: '',
  description: '',
  plannerName: 'Wspólnie',
  isSurprise: false
})

const weekDaysShort = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd']
const monthNamesPl = [
  'Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec',
  'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'
]

const eventCategories: Array<{ value: EventItem['category']; label: string }> = [
  { value: 'date', label: 'Randka' },
  { value: 'trip', label: 'Wyjazd' },
  { value: 'home', label: 'Dom' },
  { value: 'anniversary', label: 'Rocznica' },
  { value: 'work', label: 'Wizyty / Praca' },
  { value: 'other', label: 'Inne' }
]
const calendarCategories = [{ value: 'all', label: 'Całość' } as const, ...eventCategories]

// Quick inspirations for couples
const coupleIdeas: Array<{ title: string; category: EventItem['category']; location?: string; desc?: string }> = [
  { title: 'Romantyczna kolacja', category: 'date', location: 'Ulubiona restauracja', desc: 'Wieczór tylko we dwoje' },
  { title: 'Wieczór filmowy & popcorn', category: 'home', desc: 'Kocyk, film i pyszne przekąski' },
  { title: 'Spacer i wspólna kawa', category: 'date', location: 'Park / kawiarnia', desc: 'Dobre rozmowy i relaks' },
  { title: 'Weekendowy wyjazd', category: 'trip', desc: 'Mała ucieczka za miasto' },
  { title: 'Wspólne gotowanie nowego dania', category: 'home', desc: 'Odkrywanie nowych smaków razem' }
]

// Month View Computed
const currentYear = computed(() => viewDate.value.getFullYear())
const currentMonthIndex = computed(() => viewDate.value.getMonth())
const currentMonthName = computed(() => monthNamesPl[currentMonthIndex.value])

const isCurrentMonthViewed = computed(() => {
  const now = new Date()
  return now.getFullYear() === currentYear.value && now.getMonth() === currentMonthIndex.value
})

const prevMonth = () => {
  viewDate.value = new Date(currentYear.value, currentMonthIndex.value - 1, 1)
}

const nextMonth = () => {
  viewDate.value = new Date(currentYear.value, currentMonthIndex.value + 1, 1)
}

// Touch swipe gestures for Month & Week navigation
let calTouchStartX = 0
let calTouchStartY = 0

const onCalendarTouchStart = (e: TouchEvent) => {
  e.stopPropagation()
  calTouchStartX = e.changedTouches[0].screenX
  calTouchStartY = e.changedTouches[0].screenY
}

const onCalendarTouchEnd = (e: TouchEvent) => {
  e.stopPropagation()
  if (!calTouchStartX) return
  const deltaX = e.changedTouches[0].screenX - calTouchStartX
  const deltaY = e.changedTouches[0].screenY - calTouchStartY
  calTouchStartX = 0

  if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(12)
    }
    if (deltaX < 0) {
      nextMonth()
    } else {
      prevMonth()
    }
  }
}

const onWeekTouchStart = (e: TouchEvent) => {
  e.stopPropagation()
  calTouchStartX = e.changedTouches[0].screenX
  calTouchStartY = e.changedTouches[0].screenY
}

const onWeekTouchEnd = (e: TouchEvent) => {
  e.stopPropagation()
  if (!calTouchStartX) return
  const deltaX = e.changedTouches[0].screenX - calTouchStartX
  const deltaY = e.changedTouches[0].screenY - calTouchStartY
  calTouchStartX = 0

  if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(12)
    }
    if (deltaX < 0) {
      nextWeek()
    } else {
      prevWeek()
    }
  }
}

const handleSwipeCompleteEvent = (evt: EventItem) => {
  animatedToggleEvent(evt.id)
}

const jumpToToday = () => {
  const now = new Date()
  viewDate.value = new Date(now.getFullYear(), now.getMonth(), 1)
  selectedDateStr.value = formatLocalDate(now)
}

const selectDate = (dateStr: string) => {
  selectedDateStr.value = dateStr
  const [year, month] = dateStr.split('-').map(Number)
  if (year && month && (year !== currentYear.value || month - 1 !== currentMonthIndex.value)) {
    viewDate.value = new Date(year, month - 1, 1)
  }
}

// Helpers
const getDateOnly = (isoString: string) => {
  if (!isoString) return ''
  try {
    const d = new Date(isoString)
    if (!isNaN(d.getTime())) {
      return formatLocalDate(d)
    }
  } catch (_) {}
  return isoString.split('T')[0] || ''
}

const formatTimeOnly = (isoString: string) => {
  try {
    if (!isoString) return ''
    if (/^\d{2}:\d{2}(:\d{2})?$/.test(isoString)) {
      return isoString.substring(0, 5)
    }
    const d = new Date(isoString)
    if (!isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, '0')
      const mm = String(d.getMinutes()).padStart(2, '0')
      return `${hh}:${mm}`
    }
    const match = isoString.match(/T(\d{2}:\d{2})/)
    return match ? match[1] : ''
  } catch {
    return ''
  }
}

const getMapsUrl = (location: string) => {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`
}

// Category Helpers
const getCategoryLabel = (category: string) => {
  const c = eventCategories.find(cat => cat.value === category)
  return c ? c.label : 'Plan'
}

// Filtered events
const filteredEventsList = computed(() => {
  if (selectedCategoryFilter.value === 'all') return eventsList.value
  return eventsList.value.filter(e => e.category === selectedCategoryFilter.value)
})

// Next Big Event for Hero Banner
const featuredUpcomingEvent = computed(() => {
  const now = Date.now() - 3600000 // 1 hour grace
  const upcoming = filteredEventsList.value
    .filter(e => !e.is_completed && new Date(e.start_time).getTime() >= now)
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())
  return upcoming[0] || null
})

// Grid Cells for Month View
interface CalendarCell {
  dateStr: string
  dayNumber: number
  isCurrentMonth: boolean
  isToday: boolean
  events: EventItem[]
}

const calendarCells = computed<CalendarCell[]>(() => {
  const year = currentYear.value
  const month = currentMonthIndex.value
  const todayStr = formatLocalDate(new Date())

  const firstDayOfMonth = new Date(year, month, 1)
  const lastDayOfMonth = new Date(year, month + 1, 0)
  
  let startDayOfWeek = firstDayOfMonth.getDay() - 1
  if (startDayOfWeek === -1) startDayOfWeek = 6

  const totalDays = lastDayOfMonth.getDate()
  const prevMonthLastDay = new Date(year, month, 0).getDate()

  const cells: CalendarCell[] = []

  // 1. Previous month trailing days
  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    const day = prevMonthLastDay - i
    const d = new Date(year, month - 1, day)
    const dateStr = formatLocalDate(d)
    cells.push({
      dateStr,
      dayNumber: day,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      events: filteredEventsList.value.filter(e => getDateOnly(e.start_time) === dateStr)
    })
  }

  // 2. Current month days
  for (let day = 1; day <= totalDays; day++) {
    const d = new Date(year, month, day)
    const dateStr = formatLocalDate(d)
    cells.push({
      dateStr,
      dayNumber: day,
      isCurrentMonth: true,
      isToday: dateStr === todayStr,
      events: filteredEventsList.value.filter(e => getDateOnly(e.start_time) === dateStr)
    })
  }

  // 3. Next month leading days
  const remaining = (7 - (cells.length % 7)) % 7
  for (let day = 1; day <= remaining; day++) {
    const d = new Date(year, month + 1, day)
    const dateStr = formatLocalDate(d)
    cells.push({
      dateStr,
      dayNumber: day,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      events: filteredEventsList.value.filter(e => getDateOnly(e.start_time) === dateStr)
    })
  }

  return cells
})

// Current Week Days (Week View Strip)
const currentWeekDays = computed(() => {
  const base = selectedDay.value
  let dayOfWeek = base.getDay() - 1
  if (dayOfWeek === -1) dayOfWeek = 6

  const monday = new Date(base)
  monday.setDate(base.getDate() - dayOfWeek)

  const todayStr = formatLocalDate(new Date())
  const weekDays = []

  for (let i = 0; i < 7; i++) {
    const d = new Date(monday)
    d.setDate(monday.getDate() + i)
    const dateStr = formatLocalDate(d)
    weekDays.push({
      dateStr,
      date: d,
      dayNumber: d.getDate(),
      dayNameShort: weekDaysShort[i],
      isToday: dateStr === todayStr,
      events: filteredEventsList.value.filter(e => getDateOnly(e.start_time) === dateStr)
    })
  }
  return weekDays
})

const weekRangeFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short' })
const formatWeekRangeLabel = computed(() =>
  weekRangeFormat.formatRange(currentWeekDays.value[0]!.date, currentWeekDays.value[6]!.date).replace(/[–—]/g, '-')
)

const prevWeek = () => {
  const cur = new Date(selectedDay.value)
  cur.setDate(cur.getDate() - 7)
  selectDate(formatLocalDate(cur))
}

const nextWeek = () => {
  const cur = new Date(selectedDay.value)
  cur.setDate(cur.getDate() + 7)
  selectDate(formatLocalDate(cur))
}

// Selected day events
const filteredSelectedDayEvents = computed(() => {
  return filteredEventsList.value.filter(e => getDateOnly(e.start_time) === selectedDateStr.value)
})

// Formatted label for selected day
const formattedSelectedDate = computed(() =>
  selectedDay.value.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })
)

// Agenda / Upcoming Events
const filteredUpcomingEvents = computed(() => {
  const now = Date.now() - 86400000
  return filteredEventsList.value.filter(e => !e.is_completed && new Date(e.start_time).getTime() >= now)
})

const groupedAgenda = computed(() => {
  const upcoming = filteredUpcomingEvents.value
  const completed = filteredEventsList.value
    .filter(e => e.is_completed)
    .sort((a, b) => new Date(b.start_time).getTime() - new Date(a.start_time).getTime())
  return { upcoming, completed }
})

const formatFullDate = (dateStr: string) => {
  try {
    const d = new Date(dateStr)
    return d.toLocaleDateString('pl-PL', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  } catch {
    return dateStr
  }
}

const getCountdownLabel = (dateStr: string) => {
  try {
    const target = new Date(dateStr)
    const now = new Date()
    const targetDate = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()
    const nowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const diffDays = Math.round((targetDate - nowDate) / (1000 * 60 * 60 * 24))

    if (diffDays === 0) return 'Dzisiaj'
    if (diffDays === 1) return 'Jutro'
    if (diffDays === 2) return 'Pojutrze'
    if (diffDays > 2) return `Za ${diffDays} dni`
    if (diffDays === -1) return 'Wczoraj'
    return `${Math.abs(diffDays)} dni temu`
  } catch {
    return ''
  }
}

// Modal Handlers
const openAddModalForDate = (dateStr: string) => {
  isEditingMode.value = false
  editingEventId.value = null
  modalForm.title = ''
  modalForm.category = 'date'
  modalForm.startTime = `${dateStr}T19:00:00`
  modalForm.endTime = ''
  modalForm.location = ''
  modalForm.description = ''
  modalForm.plannerName = 'Wspólnie'
  modalForm.isSurprise = false
  showEventModal.value = true
}

const openAddModalWithIdea = (idea: { title: string; category: EventItem['category']; location?: string; desc?: string }) => {
  openAddModalForDate(selectedDateStr.value)
  modalForm.title = idea.title
  modalForm.category = idea.category
  if (idea.location) modalForm.location = idea.location
  if (idea.desc) modalForm.description = idea.desc
}

const applyIdeaToForm = (idea: { title: string; category: EventItem['category']; location?: string; desc?: string }) => {
  modalForm.title = idea.title
  modalForm.category = idea.category
  if (idea.location) modalForm.location = idea.location
  if (idea.desc) modalForm.description = idea.desc
}

const openEditModal = (evt: EventItem) => {
  isEditingMode.value = true
  editingEventId.value = evt.id
  modalForm.title = evt.title
  modalForm.category = evt.category
  const startD = new Date(evt.start_time)
  modalForm.startTime = !isNaN(startD.getTime()) ? toLocalIsoString(startD) : evt.start_time
  if (evt.end_time) {
    const endD = new Date(evt.end_time)
    modalForm.endTime = !isNaN(endD.getTime()) ? toLocalIsoString(endD) : evt.end_time
  } else {
    modalForm.endTime = ''
  }
  modalForm.location = evt.location || ''
  modalForm.description = evt.description || ''
  modalForm.plannerName = evt.planner_name || 'Wspólnie'
  modalForm.isSurprise = !!evt.is_surprise
  showEventModal.value = true
}

const closeEventModal = () => {
  showEventModal.value = false
  isEditingMode.value = false
  editingEventId.value = null
}

const isSubmitting = ref(false)

const handleSaveEvent = async () => {
  if (isSubmitting.value) return
  const cleanTitle = modalForm.title.trim().slice(0, 100)
  if (!cleanTitle) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(40)
    }
    triggerToast('Wpisz nazwę wydarzenia przed zapisaniem', { type: 'warning' })
    return
  }

  isSubmitting.value = true
  try {
    const startTimestamp = toDbTimestamp(modalForm.startTime)
    const endTimestamp = toDbEndTimestamp(modalForm.endTime, modalForm.startTime)
    const cleanLocation = modalForm.location.trim().slice(0, 100) || null
    const cleanDesc = modalForm.description.trim().slice(0, 500) || null

    if (isEditingMode.value && editingEventId.value) {
      const saved = await updateEvent(editingEventId.value, {
        title: cleanTitle,
        category: modalForm.category,
        start_time: startTimestamp,
        end_time: endTimestamp,
        location: cleanLocation,
        description: cleanDesc,
        planner_name: modalForm.plannerName,
        is_surprise: modalForm.isSurprise
      })
      if (!saved) return
    } else {
      const saved = await addEvent(
        cleanTitle,
        modalForm.category,
        startTimestamp,
        cleanDesc || '',
        cleanLocation || '',
        endTimestamp || '',
        modalForm.isSurprise,
        modalForm.plannerName
      )
      if (!saved) return
    }

    closeEventModal()
  } finally {
    isSubmitting.value = false
  }
}

const confirmDeleteEvent = async (id: string, title: string) => {
  const confirmed = await confirm({
    title: 'Usuń plan',
    message: `Czy na pewno chcesz usunąć plan "${title}"?`,
    itemHighlight: title,
    confirmText: 'Usuń',
    cancelText: 'Anuluj',
    type: 'danger',
    icon: 'trash'
  })
  if (confirmed) {
    if (deletingEventIds.value.has(id)) return
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([10, 30, 10])
    }
    deletingEventIds.value.add(id)
    setTimeout(async () => {
      try {
        await deleteEvent(id)
      } finally {
        deletingEventIds.value.delete(id)
      }
    }, 240)
  }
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
.calendar-page-content {
  --background: var(--dn-canvas);
  --padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
}

.calendar-content-wrap {
  margin-inline: auto;
  padding: 12px var(--calendar-gutter) 20px;
}

.section-page--calendar {
  --calendar-gutter: clamp(12px, 4vw, 24px);
  --calendar-width: 640px;
  --calendar-ring: color-mix(in srgb, var(--dn-icon-fill) 53%, var(--dn-bg));
}
.calendar-content-wrap,.dn-page-header { max-width: var(--calendar-width); }
.dn-page-header { margin-inline: auto; padding-inline: var(--calendar-gutter); }
.header-action-row { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; gap: 8px; }
.header-action-row > :first-child { grid-area: 1 / 2; text-align: center; }
.header-buttons-group { display: contents; }
.header-buttons-group button { grid-area: 1 / 1; width: 44px; height: 44px; border-radius: 50%; }
.header-buttons-group button:last-child { grid-column: 3; }
.dn-header-title { justify-content: center; margin: 0; font-size: 25px; }
.header-status-line { margin-top: 3px; color: var(--dn-muted); font-size: 11px; }

.view-mode-bar { margin: 0 0 10px; }
.view-mode-bar .dn-subtabs {
  display: grid;
  grid-template-columns: repeat(3,minmax(0,1fr));
  gap: 3px;
  padding: 3px;
  border: 0;
  border-radius: 999px;
  background: var(--dn-accent);
}
.view-mode-bar .dn-subtab {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 0;
  --dn-button-surface: var(--dn-button-state,transparent);
  min-height: 44px;
  padding: 4px 3px;
  border-radius: 999px;
  font-size: clamp(11px,3.4vw,13px);
}
.view-mode-bar .dn-subtab ion-icon { display: block; flex: none; }
.view-mode-bar .dn-subtab.active { --dn-button-surface: var(--dn-bg); box-shadow: 0 1px 4px var(--dn-accent-press); }
.view-mode-bar .dn-subtab.active::after { display: none; }

.category-filters {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 1px;
  margin-bottom: 12px;
}
.category-filter {
  --filter-tone: var(--dn-icon-fill);
  --dn-button-surface: var(--dn-button-state,transparent);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 56px;
  padding: 4px 0;
  border-radius: 15px;
  font-size: clamp(10px, 2.6vw, 12px);
  font-weight: 650;
  white-space: nowrap;
}
.category-filter:is([data-category="date"], [data-category="anniversary"]) { --filter-tone: var(--dn-icon-rose); }
.category-filter[data-category="trip"] { --filter-tone: var(--dn-icon-sky); }
.category-filter[data-category="home"] { --filter-tone: var(--dn-icon-mint); }
.category-filter[data-category="work"] { --filter-tone: var(--dn-icon-honey); }
.category-filter[data-category="other"] { --filter-tone: var(--dn-icon-lilac); }
.category-filter-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--filter-tone) var(--dn-tint-share), var(--dn-bg));
  color: color-mix(in srgb, var(--filter-tone) 58%, var(--dn-ink));
}
:is(.cat-select-btn, .idea-chip, .idea-pill-btn, .ideas-header) > .duo-icon,

.calendar-card,.week-strip-card,.selected-day-card {
  margin: 0 0 14px;
  padding: clamp(9px, 3vw, 20px);
  border: 1px solid var(--dn-line);
  border-radius: 28px;
  background: var(--dn-bg);
  box-shadow: none;
}
.month-nav-bar,.week-strip-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.month-label-group { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px; min-width: 0; }
.month-label,.week-strip-title { margin: 0; color: var(--dn-ink); font-size: 17px; font-weight: 750; text-align: center; }
.today-chip-btn { padding: 5px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; cursor: pointer; }
.nav-arrow-btn {
  --dn-button-surface: var(--dn-button-state,var(--dn-accent));
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 50%;
  font-size: 17px;
  cursor: pointer;
}
.weekdays-grid,.days-grid { display: grid; grid-template-columns: repeat(7,minmax(0,1fr)); text-align: center; }
.weekday-name { padding: 5px 0 7px; color: var(--dn-muted); font-size: 11px; font-weight: 750; }
.day-cell {
  --dn-button-surface: var(--dn-button-state,transparent);
  position: relative;
  display: grid;
  place-items: start center;
  min-height: 44px;
  padding: 2px 0 9px;
  border-radius: 14px;
}
.day-cell[aria-pressed="true"] { --dn-button-surface: transparent; }
.day-cell[aria-pressed="true"]:not(:focus-visible) { outline: 0; }
.day-number,.w-num {
  display: grid;
  place-items: center;
  width: min(100% - 4px, clamp(30px, 8.7vw, 42px));
  aspect-ratio: 1;
  border: 2px solid var(--calendar-ring);
  border-radius: 50%;
  color: var(--dn-ink);
  font-size: clamp(13px, 3.7vw, 16px);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  transition: background-color .16s ease, border-color .16s ease;
}
.day-cell.not-current-month .day-number { color: var(--dn-muted); border-color: var(--dn-line); }
:is(.day-cell,.week-day-pill)[aria-current="date"] :is(.day-number,.w-num) { border-color: var(--dn-accent-ink); }
:is(.day-cell,.week-day-pill)[aria-pressed="true"] :is(.day-number,.w-num) {
  background: var(--dn-accent-deep);
  border-color: var(--dn-accent-ink);
  color: var(--dn-accent-ink);
  font-weight: 800;
}
.day-dots-container,.w-dot-line { display: flex; align-items: center; justify-content: center; gap: 2px; min-height: 6px; }
.day-dots-container { position: absolute; bottom: 0; height: 9px; }
.category-dot { width: 5px; height: 5px; border-radius: 50%; }
.category-dot.mini { width: 4px; height: 4px; }
.more-dots-badge { color: var(--dn-muted); font-size: 8px; }
.dot-date,.dot-anniversary { background: var(--dn-icon-rose); }
.dot-trip { background: var(--dn-icon-sky); }
.dot-home { background: var(--dn-icon-mint); }
.dot-work { background: var(--dn-icon-honey); }
.dot-other { background: var(--dn-icon-lilac); }

.week-strip-grid { display: grid; grid-template-columns: repeat(7,minmax(0,1fr)); }
.week-day-pill {
  --dn-button-surface: var(--dn-button-state,transparent);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 6px 0;
  border-radius: 14px;
}
.w-name { color: var(--dn-muted); font-size: 10px; font-weight: 700; }

.featured-plan {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: clamp(6px, 2vw, 12px);
  width: 100%;
  margin-bottom: 14px;
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 22px;
  text-align: start;
}
.featured-plan-text { display: grid; gap: 3px; min-width: 0; }
.featured-plan-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--dn-accent); color: var(--dn-accent-ink); }
.featured-plan-text > span { color: var(--dn-muted); font-size: 11px; }
.featured-plan-text strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.featured-countdown { max-width: 13ch; padding: 5px 7px; border-radius: 999px; background: var(--dn-accent); color: var(--dn-accent-ink); font-size: 11px; line-height: 1.25; text-align: center; }
.featured-plan > ion-icon { color: var(--dn-accent-ink); }

.selected-day-card { padding: clamp(13px,4vw,19px); }
.day-card-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 12px; }
.day-section-tag { display: block; margin-bottom: 3px; color: var(--dn-muted); font-size: 12px; font-weight: 650; }
.day-card-header h2 { margin: 0; color: var(--dn-ink); font-size: 17px; font-weight: 750; }
.day-card-header h2::first-letter { text-transform: uppercase; }
.day-quick-add-btn,.idea-chip,.idea-pill-btn,.planner-chip,.cat-select-btn,.modal-sync-chip {
  --dn-button-surface: var(--dn-button-state,var(--dn-bg));
  border: 1px solid var(--dn-line);
  background: var(--dn-bg);
  border-radius: 999px;
  color: var(--dn-ink);
  cursor: pointer;
}
.day-quick-add-btn { --dn-button-surface: var(--dn-button-state,var(--dn-accent)); display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 5px 11px; font-size: 12px; font-weight: 700; }
.day-events-cards-list,.agenda-cards-list { display: grid; gap: 8px; }
.agenda-card {
  --event-tone: var(--dn-icon-rose);
  display: grid;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 13px;
  border: 1px solid var(--dn-line);
  border-left: 0;
  border-radius: 19px;
  background: var(--dn-bg);
  box-shadow: none;
  cursor: pointer;
}
.agenda-card.border-trip { --event-tone: var(--dn-icon-sky); }
.agenda-card.border-home { --event-tone: var(--dn-icon-mint); }
.agenda-card.border-work { --event-tone: var(--dn-icon-honey); }
.agenda-card.border-other { --event-tone: var(--dn-icon-lilac); }
.agenda-card::before { content:""; width:4px; position:absolute; inset:0 auto 0 0; background:color-mix(in srgb,var(--event-tone) 65%,var(--dn-bg)); }
.agenda-card { position: relative; }
.agenda-card.is-event-done { background: var(--dn-canvas); opacity: .76; }
.agenda-card-top,.agenda-footer-row,.agenda-meta-row,.agenda-card-actions,.top-left-badges { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.agenda-card-top,.agenda-footer-row { justify-content: space-between; }
.agenda-title { margin: 0; color: var(--dn-ink); font-size: 15px; font-weight: 750; line-height: 1.35; overflow-wrap: anywhere; }
.agenda-title.strike { color: var(--dn-muted); text-decoration: line-through; }
.agenda-meta-row { color: var(--dn-muted); font-size: 12px; }
.meta-loc { max-width: 100%; color: var(--dn-accent-ink); overflow-wrap: anywhere; }
.agenda-desc,.event-desc-box { padding: 9px 10px; border: 1px solid var(--dn-line); border-radius: 13px; background: var(--dn-canvas); color: var(--dn-ink-soft); font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
.planner-text,.creator-tag,.surprise-tag,.countdown-badge {
  max-width: 100%;
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--dn-soft);
  color: var(--dn-ink-soft);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.agenda-card-actions { margin-inline-start: auto; }
.icon-action-btn,.edit-btn,.delete-btn,.event-done-toggle,.goal-menu-btn {
  --dn-button-surface: var(--dn-button-state,transparent);
  --dn-button-ink: var(--dn-muted);
  display: grid;
  place-items: center;
  width: 36px;
  height: 38px;
  border: 0;
  border-radius: 12px;
  font-size: 17px;
  cursor: pointer;
}
.icon-action-btn.delete,.delete-btn { --dn-button-ink: var(--dn-danger); }
.empty-agenda-card {
  display: grid;
  justify-items: center;
  gap: 9px;
  margin: 0;
  padding: 21px 14px;
  border: 1px solid var(--dn-line);
  border-radius: 23px;
  background: var(--dn-bg);
  text-align: center;
}
.empty-day-state { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; }
.empty-day-icon { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 50%; background: var(--dn-accent); color: var(--dn-accent-ink); }
.empty-agenda-card > .duo-icon { color: var(--dn-accent-ink); }
.empty-day-state h4,.empty-agenda-card h3 { margin: 0; color: var(--dn-ink); font-size: 15px; font-weight: 750; }
.empty-agenda-card p { margin: 0; color: var(--dn-muted); font-size: 13px; }
.quick-ideas-box { grid-column: 1 / -1; padding: 11px; border-radius: 17px; background: var(--dn-canvas); }
.ideas-header { display: inline-flex; align-items: center; gap: 5px; margin-bottom: 8px; color: var(--dn-ink-soft); font-size: 12px; font-weight: 700; }
.ideas-grid { display: flex; flex-wrap: wrap; gap: 6px; }
.idea-chip,.idea-pill-btn { display: inline-flex; align-items: center; gap: 5px; min-height: 36px; padding: 5px 10px; font-size: 12px; font-weight: 650; }

.agenda-view-container { display: grid; gap: 14px; }
.agenda-section { min-width: 0; }
.agenda-section-title { display: flex; align-items: center; gap: 7px; margin: 0 0 9px 4px; color: var(--dn-ink-soft); font-size: 11px; font-weight: 750; letter-spacing: .04em; }
.agenda-section-title ion-icon { color: var(--dn-icon-glyph); }
.agenda-section-title.completed-title ion-icon { color: var(--dn-glyph-mint); }
.completed-agenda-card { background: var(--dn-accent); }
.upcoming-cat-badge,.category-tag-mini { display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 999px; background: color-mix(in srgb,var(--event-tone,var(--dn-icon-rose)) var(--dn-tint-share),var(--dn-bg)); color: var(--dn-ink-soft); font-size: 11px; font-weight: 700; }
.completed-badge { background: var(--dn-accent); }
.meta-date,.meta-time,.event-time-chip { color: var(--dn-muted); }
.surprise-tag { display: inline-flex; align-items: center; gap: 4px; }
.event-title-wrap,.event-extra-details { min-width: 0; width: 100%; }
.item-event-title { margin: 0; color: var(--dn-ink); font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
.event-desc-box { width: 100%; box-sizing: border-box; }

.modal-content-box { --background: var(--dn-canvas); }
.modal-form { display: grid; gap: 14px; padding-bottom: 20px; }
.calendar-form-panel { margin: 0; }
.calendar-form-panel:not(.nest-disclosure) { display: grid; gap: 10px; }
.calendar-form-panel :is(.form-group,.form-label) { margin-block-end: 0; }
.calendar-form-panel .form-label { margin-bottom: 6px; }
.calendar-form-panel :deep(.nest-disclosure-panel) { margin: 0; }
.calendar-form-panel :deep(.calendar-form-trigger) {
  --dn-button-surface: var(--dn-button-state, var(--dn-accent));
  --dn-button-ink: var(--dn-accent-ink);
  min-height: 44px;
  padding: 8px 10px;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 750;
}
.calendar-form-trigger > span { display: grid; gap: 2px; }
.calendar-form-trigger small { font-size: 12px; font-weight: 600; }
.calendar-form-panel-body { display: grid; gap: 12px; padding-top: 10px; }
.calendar-end-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px; }
.calendar-clear-time { min-height: 36px; padding: 3px 10px; border-radius: 999px; font-size: 12px; }
.modal-sync-box,.surprise-toggle-card {
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 17px;
  background: var(--dn-bg);
}
.modal-sync-label { display: block; margin-bottom: 8px; color: var(--dn-muted); font-size: 12px; font-weight: 700; }
.modal-ideas-chips,.modal-sync-buttons-row,.planner-options-row { display: flex; flex-wrap: wrap; gap: 6px; }
.modal-input {
  --background: var(--dn-bg);
  --padding-start: 12px;
  --padding-end: 10px;
  min-height: 48px;
  border: 1px solid var(--dn-field-line);
  border-radius: 15px;
  overflow: hidden;
  font-size: 16px;
}
.modal-input:focus-within { border-color: var(--dn-accent-ink); box-shadow: 0 0 0 2px var(--dn-accent); }
.category-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 7px; }
.cat-select-btn { display: grid; justify-items: center; gap: 6px; min-height: 66px; padding: 8px 4px; border-radius: 15px; font-size: 12px; }
.cat-select-btn[aria-pressed="true"],.planner-chip.active,.custom-date-btn.active,.day-select-btn.active,.cook-chip-btn.active { background: var(--dn-accent); border-color: var(--dn-accent-press); color: var(--dn-accent-ink); }
.custom-datetime {
  --background: var(--dn-bg);
  width: 100%;
  max-width: 100%;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
}
.surprise-toggle-card { display: flex; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; }
.surprise-left { display: flex; align-items: center; gap: 9px; }
.gift-icon-box { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 13px; background: var(--dn-accent); color: var(--dn-accent-ink); }
.surprise-title { display: block; color: var(--dn-ink); font-size: 14px; font-weight: 700; }
.surprise-sub { color: var(--dn-muted); font-size: 12px; }
.planner-chip,.modal-sync-chip { min-height: 38px; padding: 6px 11px; font-size: 12px; font-weight: 650; }
.calendar-modal-footer {
  padding: 8px clamp(12px, 4vw, 20px) max(10px, var(--ion-safe-area-bottom, 0px));
  border-top: 1px solid var(--dn-line);
  background: var(--dn-bg);
}
.calendar-modal-footer .submit-btn { width: 100%; min-height: 46px; margin: 0; border-radius: 999px; }
.calendar-modal-footer ion-spinner { width: 18px; height: 18px; }

@media (max-width: 360px) {
  .featured-countdown { font-size: 10px; }
  .w-name { font-size: 9px; }
}
@media (prefers-reduced-motion: reduce) {
  .day-number,.w-num { transition: none; }
}
</style>
