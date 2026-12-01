<template>
  <ion-page class="section-page section-page--savings">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack />
    </ion-header>

    <ion-content class="savings-content">
      <!-- Native Pull-To-Refresh -->
      <ion-refresher slot="fixed" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>

      <main class="savings-container">
        <header class="savings-summary-hero">
          <div class="hero-title-row">
            <DuoNestIcon name="savings" tile />
            <h1>Skarbonki</h1>
          </div>
          <div class="hero-progress-section">
            <span class="hero-balance-sub">Łącznie odłożone</span>
            <p class="hero-balance-val">{{ formatMoney(totalCurrentSaved) }} <small>PLN</small></p>
            <progress class="savings-progress" :value="overallProgressPct" max="100" aria-label="Łączny postęp skarbonek" />
            <div class="hero-progress-header">
              <span>Suma celów <strong>{{ formatMoney(totalTargetAmount) }} PLN</strong></span>
              <span class="hero-pct-pill">{{ overallProgressPct }}%</span>
            </div>
          </div>
          <button type="button" class="dn-button-primary new-goal-btn" @click="openAddModal">
            <ion-icon :icon="ioniconsAddOutline" aria-hidden="true" />
            Nowa skarbonka
          </button>
        </header>

        <div class="savings-status" role="group" aria-label="Status skarbonek" data-no-swipe>
          <button
            type="button"
            class="status-pill"
            :aria-pressed="statusFilter === 'active'"
            @click="statusFilter = 'active'"
          >
            <span>W trakcie</span>
          </button>

          <button
            type="button"
            class="status-pill"
            :aria-pressed="statusFilter === 'completed'"
            @click="statusFilter = 'completed'"
          >
            <span>Zrealizowane</span>
          </button>

          <button
            type="button"
            class="status-pill"
            :aria-pressed="statusFilter === 'all'"
            @click="statusFilter = 'all'"
          >
            <span>Wszystkie</span>
          </button>
        </div>

        <!-- CATEGORY FILTER CHIPS -->
        <div class="filter-scroll" role="group" aria-label="Kategoria skarbonki" data-no-swipe v-if="savingsGoals.length">
          <button
            type="button"
            v-for="cat in categoryFilters"
            :key="cat.key"
            class="filter-pill"
            :aria-pressed="selectedCategoryFilter === cat.key"
            @click="selectedCategoryFilter = cat.key"
          >
            <ion-icon :icon="cat.icon" aria-hidden="true" />
            <span>{{ cat.label }}</span>
          </button>
        </div>

        <!-- EMPTY STATE -->
        <div v-if="filteredGoals.length === 0" class="dn-card empty-state-card">
          <DuoNestIcon name="savings" tile class="empty-icon-wrap" />
          <h2 class="empty-title">
            {{ selectedCategoryFilter !== 'all' ? 'Brak skarbonek w tej kategorii' : statusFilter === 'completed' ? 'Brak zrealizowanych celów' : 'Brak skarbonek' }}
          </h2>
        </div>

        <!-- GOALS LIST -->
        <TransitionGroup
          name="dn-list"
          tag="div"
          v-else
          class="goals-grid"
        >
          <article
            v-for="goal in filteredGoals"
            :key="goal.id"
            class="dn-card goal-card"
            :style="{ '--goal-color': goal.color || defaultGoalColor }"
            :class="{
              'is-completed': goal.is_completed,
              'dn-item-deleting': deletingGoalIds.has(goal.id)
            }"
          >
            <!-- Goal Header -->
            <div class="goal-header">
              <div class="goal-icon-box">
                <ion-icon :icon="getIconComponent(goal.icon || 'airplane')" aria-hidden="true" />
              </div>
              <div class="goal-info">
                <div class="goal-title-row">
                  <h2 class="goal-title">{{ goal.title }}</h2>
                  <span v-if="goal.is_completed" class="badge-completed">
                    <ion-icon :icon="ioniconsCheckmarkCircle" />
                    Zrealizowany
                  </span>
                </div>
                <div class="goal-meta-row">
                  <span class="meta-tag category-tag">{{ getCategoryLabel(goal.category) }}</span>
                  <span v-if="goal.target_date" class="meta-tag date-tag">
                    <ion-icon :icon="ioniconsTimeOutline" />
                    {{ formatDaysLeft(goal.target_date) }}
                  </span>
                </div>
              </div>

              <!-- Options Dropdown/Menu Button -->
              <button
                type="button"
                class="goal-menu-btn"
                @click="openGoalActions(goal)"
                aria-label="Więcej opcji"
              >
                <ion-icon :icon="ioniconsEllipsisHorizontalOutline" />
              </button>
            </div>

            <!-- Amounts & Progress -->
            <div class="goal-progress-wrap">
              <div class="goal-amounts-row">
                <div>
                  <span class="current-amt-label">Uzbierano</span>
                  <div class="current-amt-value">
                    <span>{{ formatMoney(goal.current_amount) }}</span>
                    <small>{{ goal.currency || 'PLN' }}</small>
                  </div>
                </div>
                <div class="text-right">
                  <span class="target-amt-label">Cel</span>
                  <div class="target-amt-value">
                    <span>{{ formatMoney(goal.target_amount) }}</span>
                    <small>{{ goal.currency || 'PLN' }}</small>
                  </div>
                </div>
              </div>

              <!-- Progress Bar -->
              <progress class="savings-progress" :value="calculateGoalPct(goal)" max="100" :aria-label="`Postęp celu ${goal.title}`" />

              <div class="goal-progress-sub">
                <span class="pct-text">{{ calculateGoalPct(goal) }}% osiągnięto</span>
                <span v-if="!goal.is_completed" class="missing-text">
                  Brakuje {{ formatMoney(Math.max(0, goal.target_amount - goal.current_amount)) }} {{ goal.currency || 'PLN' }}
                </span>
              </div>
            </div>

            <!-- Recent Contribution Snapshot -->
            <div class="goal-recent-contrib" v-if="getGoalLatestContribution(goal.id)">
              <div class="contrib-user-dot" :style="{ background: getUserColor(getGoalLatestContribution(goal.id)!.user_id) }"></div>
              <span class="contrib-snapshot-text">
                Ostatnia wpłata:
                <strong>+{{ formatMoney(getGoalLatestContribution(goal.id)!.amount) }} zł</strong>
                od {{ getUserName(getGoalLatestContribution(goal.id)!.user_id) }}
                <span v-if="getGoalLatestContribution(goal.id)!.note"> • {{ getGoalLatestContribution(goal.id)!.note }}</span>
              </span>
            </div>

            <!-- Action Buttons -->
            <div class="goal-actions-row">
              <button
                type="button"
                class="dn-button-primary goal-action-primary"
                @click="openDepositModal(goal)"
              >
                <ion-icon :icon="ioniconsAddOutline" />
                <span>Wpłać</span>
              </button>

              <button
                type="button"
                class="dn-button-secondary goal-action-secondary"
                @click="openHistoryModal(goal)"
              >
                <ion-icon :icon="ioniconsTimeOutline" />
                <span>Historia ({{ getGoalContributionsCount(goal.id) }})</span>
              </button>
            </div>
          </article>
        </TransitionGroup>
      </main>
    </ion-content>

    <!-- 1. MODAL: NOWY CEL / EDYTUJ CEL -->
    <ion-modal
      :is-open="isGoalModalOpen"
      @didDismiss="closeGoalModal"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--savings"
      :expand-to-scroll="false"
      :breakpoints="[0, 0.88, 1]"
      :initial-breakpoint="0.88"
      :handle="true"
      data-no-swipe="true"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="savings" tile />
              <h2 class="dn-form-sheet-title">{{ isEditingGoal ? 'Edytuj skarbonkę' : 'Nowa skarbonka' }}</h2>
            </div>
            <div class="modal-header-actions">
              <button
                type="button"
                class="dn-form-sheet-close"
                @click="closeGoalModal"
                aria-label="Zamknij"
              >
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding modal-form-content">
        <form @submit.prevent="handleSaveGoal" class="goal-form">
          <div class="form-group">
            <label class="form-label" for="goal-title">Nazwa skarbonki *</label>
            <ion-input aria-label="Nazwa skarbonki"
              id="goal-title"
              v-model="goalFormTitle"
              maxlength="100"
              placeholder="np. Wyjazd do Rzymu"
              class="custom-ion-input"
              :clear-input="true"
              required
            />
          </div>

          <div class="form-row-2">
            <div class="form-group flex-1">
              <label class="form-label" for="goal-target-amount">Kwota docelowa (PLN) *</label>
              <ion-input aria-label="Kwota docelowa w PLN"
                id="goal-target-amount"
                v-model="goalFormTargetAmount"
                type="number"
                step="0.01"
                min="1"
                max="999999999"
                placeholder="np. 3500"
                class="custom-ion-input"
                required
              />
            </div>

            <div class="form-group flex-1" v-if="!isEditingGoal">
              <label class="form-label" for="goal-initial-deposit">Wpłata na start</label>
              <ion-input aria-label="Wpłata na start"
                id="goal-initial-deposit"
                v-model="goalFormInitialDeposit"
                type="number"
                step="0.01"
                min="0"
                placeholder="np. 200 (opcjonalnie)"
                class="custom-ion-input"
              />
            </div>
          </div>

          <!-- Category Selection -->
          <div class="form-group">
            <span class="form-label">Kategoria</span>
            <div class="category-select-scroll" role="group" aria-label="Kategoria nowej skarbonki">
              <button
                v-for="cat in categoryFilters.slice(1)"
                :key="cat.key"
                type="button"
                class="cat-chip"
                :aria-pressed="goalFormCategory === cat.key"
                @click="handleSelectCategory(cat.key)"
              >
                <ion-icon class="dn-pastel-icon" :icon="cat.icon" />
                <span>{{ cat.label }}</span>
              </button>
            </div>
          </div>

          <!-- Icon Selection -->
          <div class="form-group">
            <span class="form-label">Ikona</span>
            <div class="icon-selector-grid" role="group" aria-label="Ikona skarbonki">
              <button
                v-for="ico in availableIcons"
                :key="ico.key"
                type="button"
                class="icon-pick-btn"
                :aria-label="ico.label"
                :aria-pressed="goalFormIcon === ico.key"
                @click="goalFormIcon = ico.key"
              >
                <ion-icon :icon="ico.component" />
              </button>
            </div>
          </div>

          <!-- Color Preset -->
          <div class="form-group">
            <span class="form-label">Kolor skarbonki</span>
            <div class="color-picker-row" role="group" aria-label="Kolor skarbonki">
              <button
                v-for="color in goalColors"
                :key="color.value"
                type="button"
                class="color-circle dn-button-preview"
                :style="{ '--swatch': color.value }"
                :aria-label="color.label"
                :aria-pressed="goalFormColor === color.value"
                @click="goalFormColor = color.value"
              >
                <ion-icon v-if="goalFormColor === color.value" :icon="ioniconsCheckmarkOutline" aria-hidden="true" />
              </button>
            </div>
          </div>

          <!-- Target Date (Optional) -->
          <div class="form-group">
            <label class="form-label" for="goal-target-date">Termin realizacji (opcjonalnie)</label>
            <ion-input aria-label="Termin realizacji"
              id="goal-target-date"
              v-model="goalFormTargetDate"
              type="date"
              class="custom-ion-input"
            />
          </div>

          <button
            type="submit"
            class="dn-button-primary submit-btn"
            :disabled="isSavingGoal"
          >
            <ion-spinner v-if="isSavingGoal" name="crescent" style="width: 18px; height: 18px;" />
            <ion-icon v-else :icon="ioniconsCheckmarkOutline" />
            <span>{{ isEditingGoal ? 'Zapisz zmiany' : 'Utwórz skarbonkę' }}</span>
          </button>
        </form>
      </ion-content>
    </ion-modal>

    <!-- 2. MODAL: WPŁATA / WYPŁATA (DEPOSIT) -->
    <ion-modal
      :is-open="isDepositModalOpen"
      @didDismiss="closeDepositModal"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--savings"
      :expand-to-scroll="false"
      :breakpoints="[0, 0.78, 1]"
      :initial-breakpoint="0.78"
      :handle="true"
      data-no-swipe="true"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="savings" tile />
              <h2 class="dn-form-sheet-title">{{ isWithdrawal ? 'Wypłata ze skarbonki' : 'Wpłata do skarbonki' }}</h2>
            </div>
            <div class="modal-header-actions">
              <button
                type="button"
                class="dn-form-sheet-close"
                @click="closeDepositModal"
                aria-label="Zamknij"
              >
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding modal-form-content">
        <form @submit.prevent="handleSaveDeposit" class="deposit-form" v-if="activeGoalForAction">
          <div class="deposit-goal-name-badge">
            <span>{{ activeGoalForAction.title }}</span>
          </div>

          <!-- Current Status Snapshot -->
          <div class="deposit-status-box" :class="{ 'is-withdraw': isWithdrawal }">
            <div class="deposit-status-item">
              <span class="box-label">Obecny stan</span>
              <span class="box-val">{{ formatMoney(activeGoalForAction.current_amount) }} zł</span>
            </div>
            <div class="deposit-status-arrow">
              <ion-icon :icon="isWithdrawal ? ioniconsArrowDownOutline : ioniconsArrowUpOutline" aria-hidden="true" />
            </div>
            <div class="deposit-status-item text-right">
              <span class="box-label">Po operacji</span>
              <span class="box-val highlighted">
                {{ formatMoney(projectedAmount) }} zł
              </span>
            </div>
          </div>

          <!-- Quick presets pills -->
          <div class="deposit-quick-row">
            <span class="quick-title">Szybkie kwoty</span>
            <div class="quick-chips">
              <button
                type="button"
                v-for="preset in [20, 50, 100, 200, 500]"
                :key="preset"
                class="quick-preset-btn"
                :aria-pressed="depositAmount === preset.toString()"
                @click="depositAmount = preset.toString()"
              >
                {{ preset }} zł
              </button>
            </div>
          </div>

          <!-- Amount Input -->
          <div class="form-group">
            <label class="form-label" for="deposit-amount">
              {{ isWithdrawal ? 'Kwota wypłaty (PLN) *' : 'Kwota wpłaty (PLN) *' }}
            </label>
            <ion-input :aria-label="isWithdrawal ? 'Kwota wypłaty w PLN' : 'Kwota wpłaty w PLN'"
              id="deposit-amount"
              v-model="depositAmount"
              type="number"
              step="0.01"
              min="0.01"
              max="999999999"
              placeholder="np. 100"
              class="custom-ion-input large-amount-input"
              required
            />
          </div>

          <!-- Note Input -->
          <div class="form-group">
            <label class="form-label" for="deposit-note">Krótka notatka (opcjonalnie)</label>
            <ion-input aria-label="Notatka do wpłaty"
              id="deposit-note"
              v-model="depositNote"
              maxlength="150"
              placeholder="np. Premia"
              class="custom-ion-input"
              :clear-input="true"
            />
          </div>

          <!-- Toggle Withdrawal Option -->
          <div class="withdraw-toggle-row">
            <button
              type="button"
              class="toggle-link-btn"
              @click="isWithdrawal = !isWithdrawal"
            >
              <ion-icon :icon="isWithdrawal ? ioniconsCashOutline : ioniconsArrowUndoOutline" />
              <span>{{ isWithdrawal ? 'Zmień na wpłatę' : 'Chcę wypłacić środki z tej skarbonki' }}</span>
            </button>
          </div>

          <button
            type="submit"
            class="dn-button-primary submit-btn"
            :class="{ 'is-withdraw': isWithdrawal }"
            :disabled="isSavingDeposit"
          >
            <ion-spinner v-if="isSavingDeposit" name="crescent" style="width: 18px; height: 18px;" />
            <ion-icon v-else :icon="isWithdrawal ? ioniconsArrowDownOutline : ioniconsCashOutline" />
            <span>{{ isWithdrawal ? 'Zatwierdź wypłatę' : 'Wpłać środki' }}</span>
          </button>
        </form>
      </ion-content>
    </ion-modal>

    <!-- 3. MODAL: HISTORIA WPŁAT -->
    <ion-modal
      :is-open="isHistoryModalOpen"
      @didDismiss="closeHistoryModal"
      class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--savings"
      :breakpoints="[0, 0.82, 1]"
      :initial-breakpoint="0.82"
      :handle="true"
      data-no-swipe="true"
    >
      <ion-header class="dn-form-sheet-header ion-no-border">
        <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
        <ion-toolbar>
          <div class="dn-form-sheet-heading">
            <div class="dn-form-sheet-title-row">
              <DuoNestIcon name="savings" tile />
              <h2 class="dn-form-sheet-title">Historia skarbonki</h2>
            </div>
            <div class="modal-header-actions">
              <button
                type="button"
                class="dn-form-sheet-close"
                @click="closeHistoryModal"
                aria-label="Zamknij"
              >
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </div>
        </ion-toolbar>
      </ion-header>

      <ion-content class="ion-padding history-content">
        <div class="history-goal-header" v-if="activeGoalForAction">
          <span class="history-goal-badge">{{ activeGoalForAction.title }}</span>
        </div>

        <div v-if="activeGoalContributions.length === 0" class="empty-history">
          <p>Brak wpisów w historii tej skarbonki.</p>
        </div>
        <div v-else class="history-list">
          <div
            v-for="contrib in activeGoalContributions"
            :key="contrib.id"
            class="history-item"
          >
            <div class="history-item-left">
              <div class="user-avatar-dot" :style="{ background: getUserColor(contrib.user_id) }">
                <ion-icon :icon="ioniconsPersonOutline" />
              </div>
              <div class="history-details">
                <div class="history-author-row">
                  <span class="author-name">{{ getUserName(contrib.user_id) }}</span>
                  <span class="history-date">{{ formatDate(contrib.created_at) }}</span>
                </div>
                <p class="history-note" v-if="contrib.note">{{ contrib.note }}</p>
              </div>
            </div>

            <div class="history-item-right">
              <span
                class="history-amount"
                :class="{ positive: contrib.amount > 0, negative: contrib.amount < 0 }"
              >
                {{ contrib.amount > 0 ? '+' : '' }}{{ formatMoney(contrib.amount) }} zł
              </span>
              <button
                v-if="canDeleteContribution(contrib)"
                type="button"
                class="delete-contrib-btn"
                @click="handleDeleteContribution(contrib)"
                title="Usuń wpis"
                aria-label="Usuń wpis"
              >
                <ion-icon :icon="ioniconsTrashOutline" />
              </button>
            </div>
          </div>
        </div>
      </ion-content>
    </ion-modal>

    <!-- 4. ACTION SHEET: OPCJE CELU -->
    <DuoActionSheet
      section="savings"
      :is-open="isActionSheetOpen"
      plain-buttons
      :title="activeGoalForAction?.title || 'Opcje skarbonki'"
      subtitle="Zarządzaj tą skarbonką lub zmień jej stan"
      :buttons="goalActionButtons"
      @dismiss="isActionSheetOpen = false"
    />
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import type { SavingsGoal, SavingsContribution } from '~/types/duo'
import { useConfirm } from '~/composables/useConfirm'
import { playNotificationChime } from '~/composables/usePushNotifications'

// Icons from ionicons/icons
import {
  addOutline as ioniconsAddOutline,
  walletOutline as ioniconsWalletOutline,
  checkmarkCircle as ioniconsCheckmarkCircle,
  timeOutline as ioniconsTimeOutline,
  ellipsisHorizontalOutline as ioniconsEllipsisHorizontalOutline,
  createOutline as ioniconsCreateOutline,
  closeOutline as ioniconsCloseOutline,
  checkmarkOutline as ioniconsCheckmarkOutline,
  cashOutline as ioniconsCashOutline,
  arrowDownOutline as ioniconsArrowDownOutline,
  arrowUpOutline as ioniconsArrowUpOutline,
  arrowUndoOutline as ioniconsArrowUndoOutline,
  personOutline as ioniconsPersonOutline,
  trashOutline as ioniconsTrashOutline,
  airplaneOutline as ioniconsAirplaneOutline,
  homeOutline as ioniconsHomeOutline,
  laptopOutline as ioniconsLaptopOutline,
  heartOutline as ioniconsHeartOutline,
  shieldCheckmarkOutline as ioniconsShieldCheckmarkOutline,
  sparklesOutline as ioniconsSparklesOutline,
  carOutline as ioniconsCarOutline,
  giftOutline as ioniconsGiftOutline
} from 'ionicons/icons'

const {
  savingsGoals,
  savingsContributions,
  currentUser,
  partnerUser,
  partnerDisplayName,
  addSavingsGoal,
  updateSavingsGoal,
  deleteSavingsGoal,
  addSavingsContribution,
  deleteSavingsContribution,
  getUserAccentColor,
  triggerToast
} = useDuoState()

const deletingGoalIds = ref<Set<string>>(new Set())

const { confirm } = useConfirm()
// Categories definition
const categoryFilters = [
  { key: 'all', label: 'Wszystkie', icon: ioniconsWalletOutline },
  { key: 'travel', label: 'Podróże', icon: ioniconsAirplaneOutline },
  { key: 'home', label: 'Dom', icon: ioniconsHomeOutline },
  { key: 'gadget', label: 'Sprzęt', icon: ioniconsLaptopOutline },
  { key: 'date', label: 'Randki', icon: ioniconsHeartOutline },
  { key: 'emergency', label: 'Poduszka', icon: ioniconsShieldCheckmarkOutline },
  { key: 'other', label: 'Inne', icon: ioniconsSparklesOutline }
]

const availableIcons = [
  { key: 'airplane', label: 'Samolot', component: ioniconsAirplaneOutline },
  { key: 'home', label: 'Dom', component: ioniconsHomeOutline },
  { key: 'gadget', label: 'Laptop', component: ioniconsLaptopOutline },
  { key: 'date', label: 'Serce', component: ioniconsHeartOutline },
  { key: 'shield', label: 'Tarcza', component: ioniconsShieldCheckmarkOutline },
  { key: 'sparkles', label: 'Iskierki', component: ioniconsSparklesOutline },
  { key: 'car', label: 'Samochód', component: ioniconsCarOutline },
  { key: 'gift', label: 'Prezent', component: ioniconsGiftOutline }
]

const defaultGoalColor = '#8999e5'
const availableColors = [
  { value: defaultGoalColor, label: 'Lawendowo-niebieski' },
  { value: '#66b9eb', label: 'Błękitny' },
  { value: '#b395ed', label: 'Lawendowy' },
  { value: '#f080b3', label: 'Różowy' },
  { value: '#fa9976', label: 'Brzoskwiniowy' },
  { value: '#e9a934', label: 'Miodowy' }
]

// State filters
const selectedCategoryFilter = ref('all')
const statusFilter = ref<'active' | 'completed' | 'all'>('active')

const totalCurrentSaved = computed(() => {
  return savingsGoals.value.reduce((sum, g) => sum + (Number(g.current_amount) || 0), 0)
})

const totalTargetAmount = computed(() => {
  return savingsGoals.value.reduce((sum, g) => sum + (Number(g.target_amount) || 0), 0)
})

const overallProgressPct = computed(() => {
  if (totalTargetAmount.value <= 0) return 0
  const pct = Math.round((totalCurrentSaved.value / totalTargetAmount.value) * 100)
  return Math.min(100, Math.max(0, pct))
})

const filteredGoals = computed(() => {
  return savingsGoals.value.filter(goal => {
    // Category check
    if (selectedCategoryFilter.value !== 'all' && goal.category !== selectedCategoryFilter.value) {
      return false
    }
    // Status check
    if (statusFilter.value === 'active' && goal.is_completed) return false
    if (statusFilter.value === 'completed' && !goal.is_completed) return false
    return true
  })
})

// Helpers
const formatMoney = (val: number | string | undefined | null) => {
  const num = Number(val) || 0
  return new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(num)
}

const formatDate = (dateStr: string) => {
  try {
    const d = new Date(dateStr)
    return new Intl.DateTimeFormat('pl-PL', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d)
  } catch (_) {
    return dateStr
  }
}

const formatDaysLeft = (targetDateStr: string) => {
  try {
    const target = new Date(targetDateStr).getTime()
    const now = new Date().setHours(0, 0, 0, 0)
    const diffDays = Math.ceil((target - now) / (1000 * 60 * 60 * 24))
    if (diffDays < 0) return 'Termin minął'
    if (diffDays === 0) return 'Dziś termin'
    if (diffDays === 1) return 'Jutro'
    if (diffDays <= 30) return `za ${diffDays} dni`
    const months = Math.round(diffDays / 30)
    return `za ~${months} mies.`
  } catch (_) {
    return targetDateStr
  }
}

const calculateGoalPct = (goal: SavingsGoal) => {
  if (!goal.target_amount || goal.target_amount <= 0) return 0
  const pct = Math.round((goal.current_amount / goal.target_amount) * 100)
  return Math.min(100, Math.max(0, pct))
}

const getCategoryLabel = (catKey: string) => {
  const found = categoryFilters.find(c => c.key === catKey)
  return found ? found.label : 'Inne'
}

const getIconComponent = (iconKey: string) => {
  const found = availableIcons.find(i => i.key === iconKey)
  return found ? found.component : ioniconsAirplaneOutline
}

const getUserName = (userId: string | null | undefined) => {
  if (!userId) return 'DuoNest'
  if (userId === currentUser.value?.id) return currentUser.value.name || 'Ty'
  if (userId === partnerUser.value?.id) return partnerDisplayName.value
  return 'Nieznane konto'
}

const getUserColor = (userId: string | null | undefined) => {
  return getUserAccentColor(userId)
}

const getGoalContributionsCount = (goalId: string) => {
  return savingsContributions.value.filter(c => c.goal_id === goalId).length
}

const getGoalLatestContribution = (goalId: string) => {
  const contribs = savingsContributions.value.filter(c => c.goal_id === goalId)
  return contribs.length > 0 ? contribs[0] : null
}

// --------------------------------------------------------------------------
// MODAL STATE: CREATE / EDIT GOAL
// --------------------------------------------------------------------------
const isGoalModalOpen = ref(false)
const isEditingGoal = ref(false)
const editingGoalId = ref<string | null>(null)
const goalFormTitle = ref('')
const goalFormTargetAmount = ref('')
const goalFormInitialDeposit = ref('')
const goalFormCategory = ref<SavingsGoal['category']>('travel')
const goalFormIcon = ref('airplane')
const goalFormColor = ref(defaultGoalColor)
const goalColors = computed(() => {
  const savedColor = savingsGoals.value.find(goal => goal.id === editingGoalId.value)?.color
  return savedColor && !availableColors.some(color => color.value === savedColor)
    ? [...availableColors, { value: savedColor, label: 'Dotychczasowy kolor' }]
    : availableColors
})
const goalFormTargetDate = ref('')
const isSavingGoal = ref(false)

const openAddModal = () => {
  isEditingGoal.value = false
  editingGoalId.value = null
  goalFormTitle.value = ''
  goalFormTargetAmount.value = ''
  goalFormInitialDeposit.value = ''
  goalFormCategory.value = 'travel'
  goalFormIcon.value = 'airplane'
  goalFormColor.value = defaultGoalColor
  goalFormTargetDate.value = ''
  isGoalModalOpen.value = true
}

const openEditModal = (goal: SavingsGoal) => {
  isEditingGoal.value = true
  editingGoalId.value = goal.id
  goalFormTitle.value = goal.title
  goalFormTargetAmount.value = goal.target_amount.toString()
  goalFormInitialDeposit.value = ''
  goalFormCategory.value = goal.category
  goalFormIcon.value = goal.icon || 'airplane'
  goalFormColor.value = goal.color || defaultGoalColor
  goalFormTargetDate.value = goal.target_date || ''
  isGoalModalOpen.value = true
}

const closeGoalModal = () => {
  isGoalModalOpen.value = false
}

const handleSelectCategory = (catKey: string) => {
  goalFormCategory.value = catKey as any
  if (catKey === 'travel') goalFormIcon.value = 'airplane'
  else if (catKey === 'home') goalFormIcon.value = 'home'
  else if (catKey === 'gadget') goalFormIcon.value = 'gadget'
  else if (catKey === 'date') goalFormIcon.value = 'date'
  else if (catKey === 'emergency') goalFormIcon.value = 'shield'
  else goalFormIcon.value = 'sparkles'
}

const handleSaveGoal = async () => {
  if (isSavingGoal.value) return
  const cleanTitle = goalFormTitle.value.trim().slice(0, 100)
  if (!cleanTitle) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(40)
    triggerToast('Wpisz nazwę celu lub skarbonki', { type: 'warning' })
    return
  }
  const targetNum = parseFloat(goalFormTargetAmount.value)
  if (isNaN(targetNum) || targetNum <= 0) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(40)
    triggerToast('Wpisz kwotę docelową większą niż 0 zł', { type: 'warning' })
    return
  }

  isSavingGoal.value = true
  try {
    if (isEditingGoal.value && editingGoalId.value) {
      const saved = await updateSavingsGoal(editingGoalId.value, {
        title: cleanTitle,
        target_amount: targetNum,
        category: goalFormCategory.value,
        icon: goalFormIcon.value,
        color: goalFormColor.value,
        target_date: goalFormTargetDate.value || null
      })
      if (!saved) return
    } else {
      const initialDep = parseFloat(goalFormInitialDeposit.value) || 0
      const saved = await addSavingsGoal({
        title: cleanTitle,
        target_amount: targetNum,
        initial_deposit: initialDep,
        category: goalFormCategory.value,
        icon: goalFormIcon.value,
        color: goalFormColor.value,
        target_date: goalFormTargetDate.value || null
      })
      if (!saved) return
    }
    closeGoalModal()
  } finally {
    isSavingGoal.value = false
  }
}

// --------------------------------------------------------------------------
// MODAL STATE: DEPOSIT / WITHDRAW
// --------------------------------------------------------------------------
const isDepositModalOpen = ref(false)
const activeGoalForAction = ref<SavingsGoal | null>(null)
const depositAmount = ref('')
const depositNote = ref('')
const isWithdrawal = ref(false)
const isSavingDeposit = ref(false)

const openDepositModal = (goal: SavingsGoal) => {
  activeGoalForAction.value = goal
  depositAmount.value = ''
  depositNote.value = ''
  isWithdrawal.value = false
  isDepositModalOpen.value = true
}

const closeDepositModal = () => {
  isDepositModalOpen.value = false
}

const projectedAmount = computed(() => {
  if (!activeGoalForAction.value) return 0
  const cur = activeGoalForAction.value.current_amount || 0
  const inputAmt = parseFloat(depositAmount.value) || 0
  if (isWithdrawal.value) {
    return Math.max(0, cur - inputAmt)
  }
  return cur + inputAmt
})

const handleSaveDeposit = async () => {
  if (isSavingDeposit.value || !activeGoalForAction.value) return
  const amt = parseFloat(depositAmount.value)
  if (isNaN(amt) || amt <= 0) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(40)
    triggerToast('Wpisz kwotę większą niż 0 zł', { type: 'warning' })
    return
  }
  if (isWithdrawal.value && amt > (activeGoalForAction.value.current_amount || 0)) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(40)
    triggerToast('Kwota wypłaty przekracza aktualny stan skarbonki', { type: 'warning' })
    return
  }

  const effectiveAmt = isWithdrawal.value ? -amt : amt
  const goalBefore = activeGoalForAction.value
  const willComplete = !isWithdrawal.value && (goalBefore.current_amount + amt >= goalBefore.target_amount)

  isSavingDeposit.value = true
  try {
    const success = await addSavingsContribution(goalBefore.id, effectiveAmt, depositNote.value)
    if (success) {
      if (willComplete) {
        playNotificationChime()
      }
      closeDepositModal()
    }
  } finally {
    isSavingDeposit.value = false
  }
}

// --------------------------------------------------------------------------
// MODAL STATE: HISTORY
// --------------------------------------------------------------------------
const isHistoryModalOpen = ref(false)

const openHistoryModal = (goal: SavingsGoal) => {
  activeGoalForAction.value = goal
  isHistoryModalOpen.value = true
}

const closeHistoryModal = () => {
  isHistoryModalOpen.value = false
}

const activeGoalContributions = computed(() => {
  if (!activeGoalForAction.value) return []
  return savingsContributions.value.filter(c => c.goal_id === activeGoalForAction.value!.id)
})

const canDeleteContribution = (entry: SavingsContribution) =>
  entry.user_id === currentUser.value.id || entry.user_id === currentUser.value.auth_user_id

const handleDeleteContribution = async (contrib: SavingsContribution) => {
  if (!canDeleteContribution(contrib)) return
  const confirmed = await confirm({
    title: 'Usuń wpis z historii',
    message: `Czy na pewno chcesz usunąć wpis na kwotę ${formatMoney(contrib.amount)} zł? Stan skarbonki zostanie odpowiednio skorygowany.`,
    confirmText: 'Usuń wpis',
    cancelText: 'Anuluj',
    type: 'danger'
  })
  if (!confirmed) return
  await deleteSavingsContribution(contrib.id)
}

// --------------------------------------------------------------------------
// ACTION SHEET: MORE GOAL OPTIONS
// --------------------------------------------------------------------------
const isActionSheetOpen = ref(false)

const openGoalActions = (goal: SavingsGoal) => {
  activeGoalForAction.value = goal
  isActionSheetOpen.value = true
}

const goalActionButtons = computed(() => [
  {
    text: 'Wpłać lub wypłać środki',
    description: 'Zmień aktualną kwotę oszczędności w tej skarbonce',
    icon: ioniconsAddOutline,
    handler: () => {
      if (activeGoalForAction.value) openDepositModal(activeGoalForAction.value)
    }
  },
  {
    text: 'Zobacz historię operacji',
    description: 'Przeglądaj wszystkie wpłaty i wypłaty w tej skarbonce',
    icon: ioniconsTimeOutline,
    handler: () => {
      if (activeGoalForAction.value) openHistoryModal(activeGoalForAction.value)
    }
  },
  {
    text: 'Edytuj skarbonkę',
    description: 'Zmień kwotę docelową, nazwę, kategorię lub termin',
    icon: ioniconsCreateOutline,
    handler: () => {
      if (activeGoalForAction.value) openEditModal(activeGoalForAction.value)
    }
  },
  {
    text: 'Usuń skarbonkę',
    description: 'Bezpowrotnie skasuj ten cel wraz z historią',
    role: 'destructive',
    danger: true,
    icon: ioniconsTrashOutline,
    handler: async () => {
      if (!activeGoalForAction.value) return
      const target = activeGoalForAction.value
      const confirmed = await confirm({
        title: 'Usuń skarbonkę',
        message: `Czy na pewno chcesz bezpowrotnie usunąć skarbonkę "${target.title}" oraz całą jej historię wpłat?`,
        confirmText: 'Usuń cel',
        cancelText: 'Anuluj',
        type: 'danger'
      })
      if (confirmed) {
        if (deletingGoalIds.value.has(target.id)) return
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate([10, 30, 10])
        }
        deletingGoalIds.value.add(target.id)
        setTimeout(async () => {
          try {
            await deleteSavingsGoal(target.id)
          } finally {
            deletingGoalIds.value.delete(target.id)
          }
        }, 240)
      }
    }
  },
  {
    text: 'Anuluj',
    role: 'cancel',
    icon: ioniconsCloseOutline
  }
])

const handleRefresh = async (event: any) => {
  try {
    const { initFirebaseSync } = useDuoState()
    await initFirebaseSync(true)
  } catch (_) {
  } finally {
    event.target.complete()
  }
}
</script>

<style scoped>
.savings-content {
  --background: var(--dn-canvas);
  --padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
}

.savings-container {
  display: grid;
  gap: 12px;
  max-width: 740px;
  margin-inline: auto;
  padding: 14px clamp(12px, 4vw, 24px) 20px;
}

.savings-summary-hero {
  display: grid;
  gap: 14px;
  justify-items: start;
  padding: clamp(16px, 5vw, 24px);
  border: 1px solid color-mix(in srgb, var(--dn-icon-periwinkle) 26%, var(--dn-bg));
  border-radius: 30px 30px 22px 30px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--dn-icon-periwinkle) var(--dn-tint-share), var(--dn-bg)), var(--dn-bg));
}

.hero-title-row { display: flex; align-items: center; gap: 12px; }
.hero-title-row .nest-icon { font-size: 23px; background: var(--dn-bg); }
.hero-title-row h1 {
  margin: 0;
  font: 600 clamp(30px, 8vw, 42px)/1.08 var(--dn-serif);
  letter-spacing: -0.035em;
}

.hero-progress-section {
  justify-self: stretch;
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  background: var(--dn-bg);
}

.hero-balance-sub,
.hero-progress-header { color: var(--dn-muted); font-size: 13px; }
.hero-balance-val {
  margin: 0;
  color: var(--dn-ink);
  font: 600 clamp(26px, 8vw, 36px)/1.12 var(--dn-serif);
  overflow-wrap: anywhere;
}
.hero-balance-val small { font: 650 12px var(--ion-font-family); color: var(--dn-muted); }
.hero-progress-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.hero-progress-header strong { color: var(--dn-ink); }
.new-goal-btn { margin: 0; min-height: 44px; padding-inline: 16px; font-size: 14px; }

.savings-progress {
  appearance: none;
  display: block;
  width: 100%;
  height: 7px;
  margin-block: 5px;
  overflow: hidden;
  border: 0;
  border-radius: 999px;
  background: var(--progress-track, var(--dn-accent));
}
.savings-progress::-webkit-progress-bar { background: var(--progress-track, var(--dn-accent)); }
.savings-progress::-webkit-progress-value { background: var(--progress-fill, var(--dn-icon-periwinkle)); border-radius: 999px; }
.savings-progress::-moz-progress-bar { background: var(--progress-fill, var(--dn-icon-periwinkle)); border-radius: 999px; }

.savings-status,
.quick-chips,
.category-select-scroll {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.filter-scroll {
  display: flex;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
  padding: 3px 2px 10px;
  scrollbar-width: thin;
  scrollbar-color: var(--dn-accent-press) transparent;
}
.status-pill,
.filter-pill,
.cat-chip,
.quick-preset-btn {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 38px;
  padding: 4px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}
.filter-pill { flex: none; white-space: nowrap; }
.filter-pill ion-icon,

.hero-pct-pill {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  min-height: 20px;
  padding-inline: 4px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 11px;
  font-weight: 700;
}

.empty-state-card {
  display: grid;
  justify-items: center;
  gap: 8px;
  margin: 0;
  padding: 24px 16px;
  border-radius: 22px;
  text-align: center;
}
.empty-icon-wrap { font-size: 25px; }
.empty-title { margin: 0; font-size: 16px; }

.goals-grid { display: grid; gap: 12px; }
@media (min-width: 690px) {
  .goals-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.goal-card {
  --goal-tint: color-mix(in srgb, var(--goal-color) var(--dn-tint-share), var(--dn-bg));
  --goal-ink: color-mix(in srgb, var(--goal-color) 65%, var(--dn-ink));
  --progress-fill: color-mix(in srgb, var(--goal-color) 62%, var(--dn-bg));
  --progress-track: var(--goal-tint);
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  margin: 0;
  padding: 13px;
  border: 1px solid var(--dn-line);
  border-radius: 24px;
  background: var(--dn-bg);
  box-shadow: none;
}
.goal-card.is-completed {
  --progress-fill: var(--dn-icon-periwinkle);
  --progress-track: color-mix(in srgb, var(--dn-icon-periwinkle) var(--dn-tint-share), var(--dn-bg));
}
.goal-header {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
}
.goal-icon-box {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--goal-tint);
  color: var(--goal-ink);
  font-size: 21px;
}
.goal-title { margin: 0; color: var(--dn-ink); font-size: 16px; font-weight: 750; overflow-wrap: anywhere; }
.goal-title-row,
.goal-meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.goal-meta-row { margin-top: 4px; }
.meta-tag,
.badge-completed {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  border-radius: 7px;
  background: var(--goal-tint);
  color: var(--dn-ink-soft);
  font-size: 11px;
  font-weight: 650;
}
.date-tag { background: var(--dn-soft); }
.badge-completed { background: color-mix(in srgb, var(--dn-icon-mint) var(--dn-tint-share), var(--dn-bg)); }
.badge-completed ion-icon { color: color-mix(in srgb, var(--dn-icon-mint) 70%, var(--dn-ink)); }

.goal-menu-btn,
.delete-contrib-btn {
  --dn-button-surface: var(--dn-button-state, transparent);
  --dn-button-ink: var(--dn-muted);
  display: grid;
  place-items: center;
  width: 40px;
  height: 44px;
  padding: 0;
  border-radius: 14px;
  font-size: 20px;
  cursor: pointer;
}

.goal-progress-wrap {
  display: grid;
  gap: 3px;
  padding: 11px 12px;
  border-radius: 15px;
  background: var(--dn-canvas);
}
.goal-amounts-row,
.goal-progress-sub { display: flex; justify-content: space-between; align-items: end; gap: 6px; }
.goal-amounts-row > div { min-width: 0; }
.current-amt-label,
.target-amt-label,
.goal-progress-sub { color: var(--dn-muted); font-size: 12px; }
.current-amt-value,
.target-amt-value { color: var(--dn-ink); font-size: 17px; font-weight: 750; overflow-wrap: anywhere; }
.target-amt-value { font-size: 15px; }
.current-amt-value small,
.target-amt-value small { margin-inline-start: 4px; font-size: 11px; color: var(--dn-muted); }
.missing-text { text-align: end; }

.goal-recent-contrib {
  display: flex;
  align-items: baseline;
  gap: 7px;
  color: var(--dn-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.contrib-user-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; }
.contrib-snapshot-text strong { color: var(--dn-ink); }

.goal-actions-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: auto;
}
.goal-actions-row button {
  min-height: 44px;
  margin: 0;
  padding-inline: 7px;
  font-size: 13px;
  font-weight: 650;
}
.goal-actions-row ion-icon { flex: none; }
.goal-action-secondary { --dn-button-surface: var(--dn-button-state, var(--dn-accent)); }

.modal-form-content,
.history-content { --background: var(--dn-canvas); }
.goal-form,
.deposit-form { display: grid; gap: 14px; padding-bottom: 20px; }
.form-row-2 { display: flex; gap: 8px; }
.flex-1 { flex: 1; min-width: 0; }

.custom-ion-input {
  --background: var(--dn-bg);
  --padding-start: 12px;
  --padding-end: 10px;
  min-width: 0;
  min-height: 48px;
  border: 1px solid var(--dn-field-line);
  border-radius: 15px;
  overflow: hidden;
  color: var(--dn-ink);
  font-size: 16px;
}
.custom-ion-input:focus-within { border-color: var(--dn-accent-ink); box-shadow: 0 0 0 2px var(--dn-accent); }

.icon-selector-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.icon-pick-btn {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  display: grid;
  place-items: center;
  min-height: 44px;
  border: 1px solid var(--dn-line);
  border-radius: 13px;
  font-size: 20px;
  cursor: pointer;
}
.color-picker-row { display: flex; flex-wrap: wrap; gap: 8px; }
.color-circle {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 2px solid var(--dn-bg);
  border-radius: 50%;
  background: color-mix(in srgb, var(--swatch) 47%, var(--dn-bg));
  color: var(--dn-ink);
  box-shadow: 0 0 0 1px var(--dn-line);
  cursor: pointer;
}
.color-circle[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--dn-accent-ink); }
.color-circle:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 3px; }
.submit-btn { width: 100%; margin: 0; }

.deposit-goal-name-badge,
.history-goal-header {
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 15px;
  font-weight: 750;
  overflow-wrap: anywhere;
}
.deposit-status-box,
.history-item,
.empty-history {
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  background: var(--dn-bg);
}
.deposit-status-box { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 8px; }
.deposit-status-item { display: grid; gap: 3px; }
.box-label,
.quick-title,
.history-date,
.history-note { color: var(--dn-muted); font-size: 12px; }
.box-val { font-size: 17px; font-weight: 750; overflow-wrap: anywhere; }
.deposit-status-arrow,
.box-val.highlighted { color: #246c57; }
.deposit-status-box.is-withdraw .deposit-status-arrow,
.deposit-status-box.is-withdraw .box-val.highlighted { color: var(--dn-accent-ink); }
.deposit-quick-row { display: grid; gap: 5px; }
.withdraw-toggle-row { display: flex; justify-content: center; }
.toggle-link-btn {
  --dn-button-surface: var(--dn-button-state, transparent);
  --dn-button-ink: var(--dn-accent-ink);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 38px;
  padding-inline: 8px;
  border-radius: 999px;
  text-align: start;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}

.history-goal-header { margin-bottom: 12px; }
.empty-history { color: var(--dn-muted); text-align: center; font-size: 13px; }
.empty-history p { margin: 0; }
.history-list { display: grid; gap: 8px; padding-bottom: 16px; }
.history-item,
.history-item-left,
.history-item-right { display: flex; align-items: center; gap: 8px; }
.history-item { justify-content: space-between; flex-wrap: wrap; }
.history-item-left { min-width: 0; flex: 1 1 130px; }
.user-avatar-dot {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 11px;
  color: var(--dn-ink);
}
.history-details { min-width: 0; overflow-wrap: anywhere; }
.history-author-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 6px; }
.author-name { font-size: 13px; font-weight: 750; }
.history-note { margin: 3px 0 0; }
.history-item-right { margin-inline-start: auto; }
.history-amount { font-size: 14px; font-weight: 750; }
.history-amount.positive { color: #246c57; }
.history-amount.negative { color: var(--dn-accent-ink); }
.delete-contrib-btn { font-size: 16px; }
</style>
