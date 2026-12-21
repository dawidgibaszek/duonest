<template>
  <ion-page class="section-page section-page--tasks">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack />
    </ion-header>

    <ion-content class="tasks-content dn-refreshable">
      <!-- Native Pull-To-Refresh -->
      <ion-refresher slot="fixed" @ionRefresh="handleRefresh($event)">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć..." refreshing-spinner="crescent" />
      </ion-refresher>

      <main class="tasks-tab-content">
        <header class="tasks-overview">
          <div>
            <DuoNestIcon name="tasks" tile class="tasks-hero-icon" />
            <h1>Zadania</h1>
            <p>Domowe obowiązki</p>
          </div>
          <div class="tasks-tally">
            <strong>{{ pendingTaskCount }}</strong>
            <span>Do zrobienia</span>
          </div>
          <button type="button" class="dn-button-primary new-task-btn" @click="openTaskForm()">
            <ion-icon :icon="ioniconsAddOutline" aria-hidden="true" />
            Dodaj zadanie
          </button>
        </header>

        <div class="tasks-assignee-filter" role="group" aria-label="Filtruj zadania według osoby" data-no-swipe>
          <button
            v-for="seg in taskSegments"
            :key="seg.value"
            type="button"
            class="task-choice"
            :aria-pressed="selectedSegment === seg.value"
            @click="selectedSegment = seg.value"
          >
            {{ seg.label }}
          </button>
        </div>

        <div v-for="section in taskSections" :key="section.title" class="tasks-list-wrapper">
          <h2 class="tasks-section-header">{{ section.title }} <span class="task-count">{{ section.tasks.length }}</span></h2>
          <TransitionGroup name="dn-list" tag="div" class="tasks-transition-container">
            <ion-item-sliding
              v-for="task in section.tasks"
              :key="task.id"
              :class="{
                'dn-completing': completingTaskIds.has(task.id)
              }"
            >
              <ion-item-options side="start" @ionSwipe="handleToggleTask(task, !section.waiting)">
                <ion-item-option :color="section.waiting ? 'primary' : 'success'" :expandable="true" @click="handleToggleTask(task, !section.waiting)">
                  <ion-icon slot="icon-only" :icon="section.waiting ? ioniconsArrowUndoOutline : ioniconsCheckmarkDoneOutline" />
                </ion-item-option>
              </ion-item-options>

              <ion-item
                class="task-item"
                :class="{ 'task-item--waiting': section.waiting }"
                lines="none"
              >
                <ion-checkbox :aria-label="`${section.waiting ? 'Przywróć zadanie' : 'Oznacz jako zrobione'}: ${task.title}`"
                  slot="start"
                  :checked="section.waiting || completingTaskIds.has(task.id)"
                  :disabled="busyTaskIds.has(task.id)"
                  :class="{ 'dn-check-pop': completingTaskIds.has(task.id) }"
                  @ionChange="handleToggleTask(task, !section.waiting, $event)"
                />
                <div class="task-body">
                  <div class="task-title-row">
                    <span
                      class="task-title"
                      :class="{ 'dn-strike-animated': completingTaskIds.has(task.id) }"
                    >
                      {{ task.title }}
                    </span>
                    <div class="task-actions">
                      <span class="task-points">
                        <ion-icon :icon="ioniconsStarOutline" aria-hidden="true" />
                        +{{ section.waiting ? (task.points_awarded ?? task.points) : taskRewardPoints(task.points) }} pkt
                      </span>
                      <button type="button" class="task-edit dn-local-button-colors" aria-haspopup="dialog"
                        :aria-label="`Edytuj zadanie: ${task.title}`" :disabled="busyTaskIds.has(task.id)"
                        @click="openTaskForm(task)">
                        <ion-icon :icon="ioniconsPencilOutline" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <p v-if="!section.waiting && task.description" class="task-desc">{{ task.description }}</p>

                  <div class="task-meta">
                    <span class="task-assignee">
                      <ion-icon :icon="getAssigneeIonicon(task.assigned_to)" aria-hidden="true" />
                      <span>{{ getAssigneeLabel(task.assigned_to) }}</span>
                    </span>

                    <span v-if="task.is_recurring" class="task-cycle">
                      <ion-icon :icon="ioniconsRepeatOutline" aria-hidden="true" />
                      <span>{{ getRecurrenceLabel(task.recurrence_interval) }}</span>
                    </span>
                  </div>

                  <div v-if="task.deadline_at || (task.reminder_at && !section.waiting)" class="task-meta">
                    <span v-if="task.deadline_at" class="task-assignee">
                      <ion-icon :icon="ioniconsCalendarOutline" aria-hidden="true" />
                      <span>Termin: <time :datetime="task.deadline_at">{{ formatTaskDate(task.deadline_at, true) }}</time></span>
                    </span>
                    <span v-if="task.reminder_at && !section.waiting" class="task-assignee">
                      <ion-icon :icon="ioniconsNotificationsOutline" aria-hidden="true" />
                      <span>Przypomnienie: <time :datetime="task.reminder_at">{{ formatTaskDate(task.reminder_at) }}</time></span>
                    </span>
                  </div>

                  <template v-if="section.waiting">
                    <div v-if="countdowns.has(task.id)" class="task-countdown" role="timer" aria-label="Czas do powtórzenia">
                      <span class="task-countdown-label">Powtórka za</span>
                      <div class="task-countdown-units">
                        <span v-for="unit in countdowns.get(task.id)" :key="unit.label" class="task-countdown-unit">
                          <strong>{{ unit.value }}</strong>
                          <span>{{ unit.label }}</span>
                        </span>
                      </div>
                    </div>
                    <p v-else class="task-desc">Termin powtórzenia niedostępny</p>
                  </template>
                </div>
              </ion-item>

              <!-- Swipe LEFT gesture (side="end"): Delete -->
              <ion-item-options side="end" @ionSwipe="handleSwipeDeleteTask(task.id)">
                <ion-item-option color="danger" :expandable="true" @click="handleSwipeDeleteTask(task.id)">
                  <ion-icon slot="icon-only" :icon="ioniconsTrashOutline" />
                </ion-item-option>
              </ion-item-options>
            </ion-item-sliding>
          </TransitionGroup>
        </div>

        <div class="empty-state" v-if="taskSections.length === 0 && filteredCompletedTasks.length === 0">
          <DuoNestIcon name="tasks" tile class="tasks-hero-icon" />
          <h2>{{ selectedSegment === 'all' ? 'Lista zadań jest pusta' : 'Brak zadań w tym widoku' }}</h2>
          <p>{{ selectedSegment === 'all' ? 'Dodaj pierwsze zadanie.' : 'Wybierz inny filtr lub dodaj zadanie.' }}</p>
        </div>

        <!-- COMPLETED TASKS -->
        <DuoNestDisclosure v-if="filteredCompletedTasks.length > 0" v-model:expanded="showCompleted" class="completed-tasks-wrapper">
          <template #summary>
            <DuoNestIcon name="tasks" tile />
            Ukończone <span class="task-count">{{ filteredCompletedTasks.length }}</span>
          </template>

          <div class="tasks-list-wrapper completed-list-wrapper">
            <TransitionGroup name="dn-list" tag="div" class="tasks-transition-container">
              <ion-item-sliding
                v-for="task in filteredCompletedTasks"
                :key="task.id"
              >
                <!-- Swipe RIGHT gesture (side="start"): Restore task -->
                <ion-item-options side="start" @ionSwipe="handleToggleTask(task, false)">
                  <ion-item-option color="primary" :expandable="true" @click="handleToggleTask(task, false)">
                    <ion-icon slot="icon-only" :icon="ioniconsArrowUndoOutline" />
                  </ion-item-option>
                </ion-item-options>

                <ion-item
                  class="task-item completed"
                  lines="none"
                >
                  <ion-checkbox :aria-label="`Przywróć zadanie: ${task.title}`"
                    slot="start"
                    :checked="true"
                    :disabled="busyTaskIds.has(task.id)"
                    @ionChange="handleToggleTask(task, false, $event)"
                  />
                  <div class="task-body">
                    <div class="task-title-row">
                      <span class="task-title strike">{{ task.title }}</span>
                      <div class="task-actions">
                        <span class="task-points">+{{ task.points_awarded ?? task.points }} pkt</span>
                        <button type="button" class="task-edit dn-local-button-colors" aria-haspopup="dialog"
                          :aria-label="`Edytuj zadanie: ${task.title}`" :disabled="busyTaskIds.has(task.id)"
                          @click="openTaskForm(task)">
                          <ion-icon :icon="ioniconsPencilOutline" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </ion-item>

                <!-- Swipe LEFT gesture (side="end"): Delete -->
                <ion-item-options side="end" @ionSwipe="handleSwipeDeleteTask(task.id)">
                  <ion-item-option color="danger" :expandable="true" @click="handleSwipeDeleteTask(task.id)">
                    <ion-icon slot="icon-only" :icon="ioniconsTrashOutline" />
                  </ion-item-option>
                </ion-item-options>
              </ion-item-sliding>
            </TransitionGroup>
          </div>
        </DuoNestDisclosure>
      </main>

      <ion-modal
        :is-open="showTaskModal"
        :can-dismiss="canDismissTaskForm"
        :aria-labelledby="taskFormTitleId"
        @didDismiss="closeTaskForm"
        class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--tasks"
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
                <DuoNestIcon name="tasks" tile class="tasks-sheet-icon" />
                <div class="dn-form-sheet-title-text">
                  <h3 :id="taskFormTitleId" class="dn-form-sheet-title">{{ editingTaskId ? 'Edytuj zadanie' : 'Nowe zadanie' }}</h3>
                </div>
              </div>
              <button type="button" class="dn-form-sheet-close" :disabled="isSubmitting" @click="showTaskModal = false" aria-label="Zamknij">
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </ion-toolbar>
        </ion-header>

        <ion-content class="ion-padding task-form-content">
          <form @submit.prevent="handleSaveTask" class="modal-form">
            <div class="form-group">
              <label class="form-label">Nazwa zadania *</label>
              <ion-input aria-label="Nazwa zadania"
                v-model="taskForm.title"
                maxlength="100"
                placeholder="np. Podlać kwiaty"
                class="modal-input"
              />
            </div>

            <div class="form-group">
              <label class="form-label">Opis lub dodatkowe uwagi</label>
              <ion-textarea aria-label="Opis zadania"
                v-model="taskForm.description"
                maxlength="500"
                placeholder="np. Płyn do szyb jest pod zlewem w kuchni"
                class="modal-input modal-textarea"
                :rows="2"
              />
            </div>

            <div class="form-group">
              <span class="form-label">Przypisanie</span>
              <div class="assignee-select-row" role="group" aria-label="Przypisanie zadania">
                <button
                  type="button"
                  class="task-choice assignee-btn"
                  :aria-pressed="taskForm.assignedTo === currentUser.id"
                  @click="taskForm.assignedTo = currentUser.id"
                >
                  <ion-icon class="dn-pastel-icon" :icon="ioniconsPersonOutline" />
                  <span>Dla mnie</span>
                </button>
                <button
                  type="button"
                  class="task-choice assignee-btn"
                  :aria-pressed="taskForm.assignedTo === partnerUser?.id"
                  :disabled="!partnerUser?.id"
                  @click="taskForm.assignedTo = partnerUser?.id ?? null"
                >
                  <ion-icon class="dn-pastel-icon" data-tone="rose" :icon="ioniconsHeartOutline" />
                  <span>{{ partnerUser?.name || partnerTitle }}</span>
                </button>
                <button
                  type="button"
                  class="task-choice assignee-btn"
                  :aria-pressed="taskForm.assignedTo === null"
                  @click="taskForm.assignedTo = null"
                >
                  <ion-icon class="dn-pastel-icon" :icon="ioniconsPeopleOutline" />
                  <span>Wspólne</span>
                </button>
              </div>
            </div>

            <fieldset class="task-form-card task-schedule">
              <legend class="form-label">Termin wykonania</legend>
              <div class="task-schedule-fields">
                <label>
                  <span class="sub-label">Data</span>
                  <input v-model="taskForm.deadlineDate" type="date" :min="minimumTaskDate" class="modal-input task-date-input" />
                </label>
                <label>
                  <span class="sub-label">Godzina (opcjonalna)</span>
                  <input v-model="taskForm.deadlineTime" type="time" class="modal-input task-date-input" />
                </label>
              </div>
              <button v-if="taskForm.deadlineDate || taskForm.deadlineTime" type="button" class="dn-button-link task-schedule-clear"
                @click="taskForm.deadlineDate = ''; taskForm.deadlineTime = ''">
                Wyczyść termin
              </button>
            </fieldset>

            <fieldset class="task-form-card task-schedule">
              <legend class="form-label">Przypomnienie</legend>
              <div class="task-schedule-fields">
                <label>
                  <span class="sub-label">Data</span>
                  <input v-model="taskForm.reminderDate" type="date" :min="minimumTaskDate" class="modal-input task-date-input" />
                </label>
                <label>
                  <span class="sub-label">Godzina</span>
                  <input v-model="taskForm.reminderTime" type="time" class="modal-input task-date-input" />
                </label>
              </div>
              <span class="sub-label">Jedno powiadomienie dla przypisanej osoby lub dla Was obojga przy wspólnym zadaniu.</span>
              <div v-if="showTaskPushControls && !taskPushReady" class="task-push-status">
                <span class="sub-label" role="status">{{ taskPushMessage }}</span>
                <button v-if="isPushSupported && pushPermission !== 'denied'" type="button" class="dn-button-secondary"
                  :disabled="isEnablingTaskPush || isPushSubscribing || isSubmitting" @click="enableTaskPush">
                  {{ isEnablingTaskPush ? 'Włączanie…' : 'Włącz powiadomienia o przypomnieniach' }}
                </button>
              </div>
              <button v-if="taskForm.reminderDate || taskForm.reminderTime" type="button" class="dn-button-link task-schedule-clear"
                @click="taskForm.reminderDate = ''; taskForm.reminderTime = ''">
                Wyczyść przypomnienie
              </button>
            </fieldset>

            <div class="form-group task-form-card">
              <div class="toggle-row">
                <div>
                  <span class="form-label">Zadanie cykliczne</span>
                  <span class="sub-label">Wraca na listę po wybranym czasie</span>
                </div>
                <ion-toggle aria-label="Automatyczne odnawianie" v-model="taskForm.isRecurring" />
              </div>

              <div class="recurrence-options" role="group" aria-label="Częstotliwość powtarzania" v-if="taskForm.isRecurring">
                <button
                  type="button"
                  v-for="rec in recurrenceOptions"
                  :key="rec.value"
                  class="task-choice"
                  :aria-pressed="taskForm.interval === rec.value"
                  @click="taskForm.interval = rec.value"
                >
                  {{ rec.label }}
                </button>
              </div>

              <div v-if="taskForm.isRecurring && taskForm.interval === 'custom'" class="custom-interval-fields">
                <label class="custom-interval-field">
                  <span>Dni</span>
                  <ion-input aria-label="Dni" v-model.number="customIntervalDays" type="number" min="0" max="3650" inputmode="numeric" class="modal-input" />
                </label>
                <label class="custom-interval-field">
                  <span>Godziny</span>
                  <ion-input aria-label="Godziny" v-model.number="customIntervalHours" type="number" min="0" max="23" inputmode="numeric" class="modal-input" />
                </label>
                <label class="custom-interval-field">
                  <span>Minuty</span>
                  <ion-input aria-label="Minuty" v-model.number="customIntervalMinutes" type="number" min="0" max="59" inputmode="numeric" class="modal-input" />
                </label>
                <span class="sub-label" :class="{ 'interval-error': !isCustomIntervalValid }">
                  {{ isCustomIntervalValid ? `Powtarzaj co ${formatCustomInterval(customIntervalTotalMinutes)}` : 'Ustaw przedział większy niż 0 minut.' }}
                </span>
              </div>
            </div>

            <div class="form-group task-form-card">
              <span class="form-label task-reward-label"><DuoNestIcon name="points" /> Punkty za wykonanie</span>
              <div class="points-selector-row" role="group" aria-label="Punkty za wykonanie">
                <button
                  type="button"
                  v-for="pts in pointOptions"
                  :key="pts"
                  class="task-choice"
                  :aria-pressed="taskForm.points === pts"
                  @click="taskForm.points = pts"
                >
                  +{{ pts }} pkt
                </button>
              </div>
              <span v-if="editingTask?.is_completed" class="sub-label">Zmiana punktów dotyczy kolejnych wykonań.</span>
            </div>

            <button type="submit" class="dn-button-primary submit-task-btn" :disabled="isSubmitting">
              <ion-spinner v-if="isSubmitting" name="crescent" style="width: 18px; height: 18px;" />
              <ion-icon v-else :icon="ioniconsCheckmarkOutline" />
              <span>{{ editingTaskId ? 'Zapisz zmiany' : 'Dodaj zadanie' }}</span>
            </button>
          </form>
        </ion-content>
      </ion-modal>

    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, reactive, useId, watch } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import { ionRefresh } from '~/utils/ionRefresh'
import { usePendingTasks } from '~/composables/duo/usePendingTasks'
import { usePushNotifications } from '~/composables/usePushNotifications'
import { MAX_TASK_POINTS, taskRewardPoints } from '~/functions/src/taskPoints'
import { customTaskMinutes, nextTaskOccurrence } from '~/functions/src/taskSchedule'
import type { TaskEdit, TaskItem } from '~/types/duo'
const {
  tasksList,
  currentUser,
  partnerUser,
  addTask,
  toggleTask,
  editTask,
  deleteTask,
  initFirebaseSync,
  triggerToast,
  partnerTitle,
  partnerDopelniacz
} = useDuoState()
const {
  isNativeApp: isNativePush, isSupported: isPushSupported, permission: pushPermission,
  isPushEnabled, isSubscribing: isPushSubscribing, nativeRegistered, webRegistered, pushSettings,
  requestPermission: requestPushPermission, toggleCategory: togglePushCategory
} = usePushNotifications()

const completingTaskIds = ref<Set<string>>(new Set())
const busyTaskIds = ref<Set<string>>(new Set())
const pendingTasks = usePendingTasks()
const pendingTaskCount = computed(() => pendingTasks.value.length)
const showCompleted = ref(false)

onMounted(async () => {
  try {
    await initFirebaseSync()
  } catch (_) {}
})

const selectedSegment = ref('all')
const taskSegments = computed(() => [
  { value: 'all', label: 'Wszystkie' },
  { value: 'mine', label: 'Moje' },
  { value: 'partner', label: partnerUser.value?.name || partnerDopelniacz.value },
  { value: 'shared', label: 'Wspólne' }
])
const showTaskModal = ref(false)
const editingTaskId = ref<string | null>(null)
const editingTask = computed(() => tasksList.value.find(task => task.id === editingTaskId.value))
const taskFormTitleId = useId()
const taskForm = reactive({
  title: '', description: '', assignedTo: null as string | null, isRecurring: false, interval: 'weekly', points: 15,
  deadlineDate: '', deadlineTime: '', reminderDate: '', reminderTime: ''
})
const customIntervalDays = ref(0)
const customIntervalHours = ref(0)
const customIntervalMinutes = ref(0)
const isSubmitting = ref(false)
const isEnablingTaskPush = ref(false)
const attemptedTaskPush = ref(false)
const receivesTaskReminder = computed(() => taskForm.assignedTo === null || taskForm.assignedTo === currentUser.value.id)
const showTaskPushControls = computed(() =>
  receivesTaskReminder.value && Date.parse(`${taskForm.reminderDate}T${taskForm.reminderTime}`) > Date.now()
)
const taskPushRegistered = computed(() => isNativePush.value ? nativeRegistered.value : webRegistered.value)
const taskPushReady = computed(() => isPushEnabled.value && pushPermission.value === 'granted' &&
  taskPushRegistered.value && pushSettings.taskReminders)
const taskPushMessage = computed(() => {
  if (!isPushSupported.value) return 'To urządzenie nie obsługuje powiadomień DuoNest.'
  if (pushPermission.value === 'denied') {
    return isNativePush.value
      ? 'Zezwól DuoNest na powiadomienia w ustawieniach urządzenia.'
      : 'Zezwól na powiadomienia w ustawieniach tej witryny w przeglądarce.'
  }
  if (!pushSettings.taskReminders) return 'Powiadomienia o przypomnieniach są wyłączone.'
  if (pushPermission.value === 'default') return 'Zezwól na powiadomienia, aby otrzymać przypomnienie na tym urządzeniu.'
  if (!isPushEnabled.value) return 'Powiadomienia na tym urządzeniu są wyłączone.'
  return 'Włącz powiadomienia, aby połączyć urządzenie z DuoNest.'
})

const enableTaskPush = async () => {
  if (isEnablingTaskPush.value || !isPushSupported.value || pushPermission.value === 'denied') return
  attemptedTaskPush.value = true
  isEnablingTaskPush.value = true
  try {
    const registered = pushPermission.value === 'granted' && isPushEnabled.value && taskPushRegistered.value
    if (registered || await requestPushPermission()) togglePushCategory('taskReminders', true)
  } catch {
    triggerToast('Nie udało się włączyć powiadomień.', { type: 'warning' })
  } finally {
    isEnablingTaskPush.value = false
  }
}
const canDismissTaskForm = async () => !isSubmitting.value
const pointOptions = computed(() => {
  const options = [10, 15, 25, 40, MAX_TASK_POINTS]
  if (editingTask.value) options.push(taskRewardPoints(editingTask.value.points))
  return [...new Set(options)].sort((a, b) => a - b)
})

const recurrenceOptions = [
  { value: 'daily', label: 'Codziennie' },
  { value: 'weekly', label: 'Co tydzień' },
  { value: 'biweekly', label: 'Co 2 tygodnie' },
  { value: 'monthly', label: 'Raz w miesiącu' },
  { value: 'custom', label: 'Własny' }
]

const customIntervalTotalMinutes = computed(() => {
  return Math.max(0, Number(customIntervalDays.value) || 0) * 1440
    + Math.max(0, Number(customIntervalHours.value) || 0) * 60
    + Math.max(0, Number(customIntervalMinutes.value) || 0)
})

const isCustomIntervalValid = computed(() => {
  return customIntervalTotalMinutes.value > 0
    && [customIntervalDays.value, customIntervalHours.value, customIntervalMinutes.value].every(value => Number.isInteger(Number(value)))
    && Number(customIntervalDays.value) >= 0
    && Number(customIntervalDays.value) <= 3650
    && Number(customIntervalHours.value) >= 0
    && Number(customIntervalHours.value) <= 23
    && Number(customIntervalMinutes.value) >= 0
    && Number(customIntervalMinutes.value) <= 59
})

const formatPolishIntervalUnit = (value: number, singular: string, plural: string, genitivePlural: string) => {
  const lastTwoDigits = value % 100
  if (value === 1) return `${value} ${singular}`
  if (lastTwoDigits >= 12 && lastTwoDigits <= 14) return `${value} ${genitivePlural}`
  const lastDigit = value % 10
  return `${value} ${lastDigit >= 2 && lastDigit <= 4 ? plural : genitivePlural}`
}

const formatCustomInterval = (totalMinutes: number) => {
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  const parts: string[] = []

  if (days) parts.push(formatPolishIntervalUnit(days, 'dzień', 'dni', 'dni'))
  if (hours) parts.push(formatPolishIntervalUnit(hours, 'godzinę', 'godziny', 'godzin'))
  if (minutes) parts.push(formatPolishIntervalUnit(minutes, 'minutę', 'minuty', 'minut'))

  return parts.join(' i ')
}

const waitingTasks = computed(() => {
  const pendingIds = new Set(pendingTasks.value.map(task => task.id))
  const deadlines = tasksList.value
    .filter(task => task.is_recurring && !pendingIds.has(task.id) && filterBySegment(task))
    .map(task => ({ task, nextAt: nextTaskOccurrence(task) ?? Infinity }))
  return deadlines.sort((a, b) => a.nextAt - b.nextAt)
})

const taskSections = computed(() => {
  return [
    { title: 'Do zrobienia', waiting: false, tasks: pendingTasks.value.filter(filterBySegment) },
    { title: 'Czekają na powtórzenie', waiting: true, tasks: waitingTasks.value.map(({ task }) => task) }
  ].filter(section => section.tasks.length > 0)
})

const filteredCompletedTasks = computed(() =>
  tasksList.value.filter(task => task.is_completed && !task.is_recurring && filterBySegment(task))
)

const filterBySegment = (task: TaskItem) => {
  if (selectedSegment.value === 'all') return true
  if (selectedSegment.value === 'mine') return task.assigned_to === currentUser.value.id
  if (selectedSegment.value === 'partner') return task.assigned_to && task.assigned_to !== currentUser.value.id
  if (selectedSegment.value === 'shared') return !task.assigned_to
  return true
}

const getAssigneeLabel = (assignedTo?: string | null) => {
  if (!assignedTo) return 'Wspólne'
  if (assignedTo === currentUser.value.id) return 'Moje'
  return partnerUser.value?.name || partnerDopelniacz.value
}

const getAssigneeIonicon = (assignedTo?: string | null) => {
  if (!assignedTo) return ioniconsPeopleOutline
  if (assignedTo === currentUser.value.id) return ioniconsPersonOutline
  return ioniconsHeartOutline
}

const getRecurrenceLabel = (interval?: string | null) => {
  const minutes = customTaskMinutes(interval)
  const frequency = minutes !== undefined
    ? `co ${formatCustomInterval(minutes)}`
    : recurrenceOptions.find(option => option.value === interval && option.value !== 'custom')?.label.toLowerCase()
  return frequency ? `Cykliczne · ${frequency}` : 'Cykliczne'
}

const route = useRoute()
const countdownNow = ref(Date.now())
const countdownUnits = [
  { label: 'dni', seconds: 86400 },
  { label: 'godz.', seconds: 3600 },
  { label: 'min', seconds: 60 },
  { label: 'sek.', seconds: 1 }
]
const countdowns = computed(() => {
  const result = new Map<string, { label: string; value: string }[]>()
  for (const { task, nextAt } of waitingTasks.value) {
    if (!Number.isFinite(nextAt)) continue
    let remaining = Math.max(0, Math.ceil((nextAt - countdownNow.value) / 1000))
    result.set(task.id, countdownUnits.map(({ label, seconds }) => {
      const value = Math.floor(remaining / seconds)
      remaining %= seconds
      return { label, value: String(value).padStart(2, '0') }
    }))
  }
  return result
})

const countdownActive = computed(() => route.path === '/tabs/tasks' && route.query.view !== 'pet' &&
  waitingTasks.value.some(({ nextAt }) => Number.isFinite(nextAt)))
onMounted(() => {
  watch(countdownActive, (active, _, onCleanup) => {
    if (!active) return
    let timer: ReturnType<typeof setInterval> | undefined
    const tick = () => { countdownNow.value = Date.now() }
    const updateVisibility = () => {
      clearInterval(timer)
      if (document.hidden) return
      tick()
      timer = setInterval(tick, 1000)
    }
    document.addEventListener('visibilitychange', updateVisibility)
    updateVisibility()
    onCleanup(() => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', updateVisibility)
    })
  }, { immediate: true })
})

const handleToggleTask = async (task: TaskItem, completed: boolean, event?: CustomEvent) => {
  if (busyTaskIds.value.has(task.id)) return
  busyTaskIds.value.add(task.id)
  const checkbox = event?.target as HTMLIonCheckboxElement | undefined
  try {
    if ('vibrate' in navigator) navigator.vibrate(completed ? 25 : 10)
    if (completed) {
      completingTaskIds.value.add(task.id)
      await new Promise(resolve => setTimeout(resolve, 240))
    }
    if (!await toggleTask(task.id, completed) && checkbox) checkbox.checked = !completed
  } finally {
    completingTaskIds.value.delete(task.id)
    busyTaskIds.value.delete(task.id)
  }
}

const isEndOfDay = (date: Date) => date.getHours() === 23 && date.getMinutes() === 59 &&
  date.getSeconds() === 59 && date.getMilliseconds() === 999
const formatTaskDate = (value: string, deadline = false) => {
  const date = new Date(value)
  return date.toLocaleString('pl-PL', {
    dateStyle: 'medium',
    timeStyle: deadline && isEndOfDay(date) ? undefined : 'short'
  })
}

const taskDateFields = (value?: string | null, deadline = false) => {
  const date = new Date(value ?? '')
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' }
  const pad = (part: number) => String(part).padStart(2, '0')
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: deadline && isEndOfDay(date) ? '' : `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
}

const taskDateIso = (date: string, time: string, previous?: string | null, deadline = false) => {
  if (!date) return null
  const original = taskDateFields(previous, deadline)
  if (previous && original.date === date && original.time === time) return previous
  const parsed = new Date(`${date}T${time || '23:59:59.999'}`)
  if (!Number.isFinite(parsed.getTime())) return null
  const parsedFields = taskDateFields(parsed.toISOString(), deadline)
  return parsedFields.date === date && parsedFields.time === time ? parsed.toISOString() : null
}

const minimumTaskDate = ref('')
const openTaskForm = (task?: TaskItem) => {
  if (showTaskModal.value || isSubmitting.value) return
  minimumTaskDate.value = taskDateFields(new Date().toISOString()).date
  const customMinutes = customTaskMinutes(task?.recurrence_interval)
  const preset = recurrenceOptions.find(option => option.value === task?.recurrence_interval && option.value !== 'custom')
  editingTaskId.value = task?.id ?? null
  taskForm.title = task?.title ?? ''
  taskForm.description = task?.description ?? ''
  taskForm.assignedTo = task?.assigned_to ?? null
  taskForm.isRecurring = task?.is_recurring ?? false
  taskForm.interval = customMinutes !== undefined ? 'custom' : preset?.value ?? 'weekly'
  taskForm.points = task ? taskRewardPoints(task.points) : 15
  const deadline = taskDateFields(task?.deadline_at, true)
  const reminder = taskDateFields(task?.reminder_at)
  taskForm.deadlineDate = deadline.date
  taskForm.deadlineTime = deadline.time
  taskForm.reminderDate = reminder.date
  taskForm.reminderTime = reminder.time
  attemptedTaskPush.value = false
  const minutes = Math.floor(customMinutes ?? 0)
  customIntervalDays.value = Math.floor(minutes / 1440)
  customIntervalHours.value = Math.floor((minutes % 1440) / 60)
  customIntervalMinutes.value = minutes % 60
  showTaskModal.value = true
}

const closeTaskForm = () => {
  showTaskModal.value = false
  editingTaskId.value = null
}

const handleSaveTask = async () => {
  if (isSubmitting.value) return
  const cleanTitle = taskForm.title.trim().slice(0, 100)
  if (!cleanTitle) {
    if ('vibrate' in navigator) navigator.vibrate(40)
    triggerToast('Wpisz nazwę zadania przed zapisaniem', { type: 'warning' })
    return
  }

  if (taskForm.isRecurring && taskForm.interval === 'custom' && !isCustomIntervalValid.value) {
    if ('vibrate' in navigator) navigator.vibrate(40)
    triggerToast('Podaj poprawny czas dla niestandardowego powtarzania', { type: 'warning' })
    return
  }

  const id = editingTaskId.value
  const previous = editingTask.value
  const deadline = taskDateIso(taskForm.deadlineDate, taskForm.deadlineTime, previous?.deadline_at, true)
  if ((taskForm.deadlineDate || taskForm.deadlineTime) && !deadline) {
    triggerToast('Podaj poprawną datę i godzinę terminu', { type: 'warning' })
    return
  }
  const reminder = taskDateIso(taskForm.reminderDate, taskForm.reminderTime, previous?.reminder_at)
  if ((taskForm.reminderDate || taskForm.reminderTime) && !reminder) {
    triggerToast('Podaj datę i godzinę przypomnienia', { type: 'warning' })
    return
  }
  const now = Date.now()
  if (deadline && Date.parse(deadline) <= now) {
    triggerToast('Termin wykonania musi być w przyszłości', { type: 'warning' })
    return
  }
  if (reminder && Date.parse(reminder) <= now) {
    triggerToast('Ustaw przypomnienie na przyszłość', { type: 'warning' })
    return
  }
  if (reminder && deadline && Date.parse(reminder) > Date.parse(deadline)) {
    triggerToast('Ustaw przypomnienie przed terminem wykonania lub na tę samą godzinę', { type: 'warning' })
    return
  }
  const recurrenceInterval = taskForm.interval === 'custom'
    ? `custom:${customIntervalTotalMinutes.value}`
    : taskForm.interval
  const details: TaskEdit = {
    title: cleanTitle,
    description: taskForm.description.trim().slice(0, 500) || null,
    assigned_to: taskForm.assignedTo,
    deadline_at: deadline,
    reminder_at: reminder,
    is_recurring: taskForm.isRecurring,
    recurrence_interval: taskForm.isRecurring ? recurrenceInterval : 'none',
    points: taskForm.points
  }
  isSubmitting.value = true
  let saved: boolean | TaskItem | null = false
  const needsTaskPush = reminder && Date.parse(reminder) > Date.now() && receivesTaskReminder.value &&
    (reminder !== previous?.reminder_at || taskForm.assignedTo !== previous?.assigned_to)
  try {
    if (needsTaskPush && !attemptedTaskPush.value && pushPermission.value === 'default' && pushSettings.taskReminders) {
      await enableTaskPush()
    }
    saved = id ? await editTask(id, details) : await addTask(details)
  } finally {
    isSubmitting.value = false
  }
  if (!saved) return
  if (needsTaskPush && !taskPushReady.value) {
    triggerToast('Zapisano zadanie. To urządzenie nie odbierze przypomnienia bez włączonych powiadomień.', { type: 'warning' })
  }
  if (id && !details.is_recurring && editingTask.value?.is_completed) showCompleted.value = true
  showTaskModal.value = false
}

const handleSwipeDeleteTask = async (id: string) => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate([10, 30, 10])
  }
  await deleteTask(id)
}

const handleRefresh = ionRefresh(() => initFirebaseSync().catch(() => undefined))
</script>

<style scoped>
.tasks-content,
.task-form-content { --background: var(--dn-canvas); }

.tasks-tab-content {
  display: grid;
  gap: 18px;
  max-width: 640px;
  margin-inline: auto;
  padding: 14px clamp(12px, 4vw, 24px) 18px;
}

.tasks-overview {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: clamp(16px, 5vw, 24px);
  border: 1px solid color-mix(in srgb, var(--dn-icon-mint) 24%, var(--dn-bg));
  border-radius: 30px 30px 22px 30px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--dn-icon-mint) var(--dn-tint-share), var(--dn-bg)), var(--dn-bg));
}

.tasks-overview h1 {
  margin: 7px 0 3px;
  font: 600 clamp(32px, 8vw, 42px)/1.02 var(--dn-serif);
  letter-spacing: -0.035em;
}

.tasks-overview p {
  margin: 0;
  color: var(--dn-muted);
  font-size: 13px;
}

.tasks-hero-icon { font-size: 23px; }
.tasks-overview .tasks-hero-icon { background: var(--dn-bg); }

.tasks-tally {
  display: grid;
  justify-items: center;
  gap: 4px;
  min-width: 80px;
  padding: 12px 8px;
  border: 1px solid color-mix(in srgb, var(--dn-icon-mint) 24%, var(--dn-bg));
  border-radius: 18px;
  background: var(--dn-bg);
  color: var(--dn-muted);
  font-size: 12px;
}

.tasks-tally strong {
  color: var(--dn-ink);
  font-size: 27px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.new-task-btn {
  grid-column: 1 / -1;
  justify-self: start;
  margin: 0;
}

.tasks-assignee-filter,
.recurrence-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.task-choice {
  --dn-button-surface: var(--dn-button-state, var(--dn-bg));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
  min-height: 40px;
  padding: 5px 11px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.tasks-section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px 4px;
  font-size: 18px;
  font-weight: 750;
  letter-spacing: -0.02em;
}

.task-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  min-height: 24px;
  padding-inline: 7px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 12px;
  font-weight: 700;
}

.tasks-transition-container { display: grid; gap: 8px; }
.tasks-transition-container ion-item-sliding {
  width: 100%;
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  overflow: hidden;
}

.task-item {
  --background: var(--dn-bg);
  --padding-start: 12px;
  --inner-padding-end: 14px;
  --min-height: 64px;
}
.task-item.completed { --background: var(--dn-canvas); }
.task-item--waiting { --background: color-mix(in srgb, var(--dn-icon-mint) 6%, var(--dn-bg)); }

.task-item ion-checkbox {
  --size: 21px;
  --border-radius: 50%;
  --border-color: var(--dn-accent-press);
  align-self: flex-start;
  margin-block: 4px 0;
  margin-inline: -7px 8px;
  min-width: 44px;
  height: 44px;
  justify-content: center;
}
.task-item.completed ion-checkbox { align-self: center; margin-block: 0; }

.task-body {
  display: grid;
  align-content: center;
  gap: 6px;
  padding-block: 12px;
  min-width: 0;
  width: 100%;
}

.task-title-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}
.task-title {
  color: var(--dn-ink);
  font-size: 16px;
  font-weight: 750;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.task-title.strike { text-decoration: line-through; color: var(--dn-muted); }
.task-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.task-points {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--dn-ink-soft);
  font-size: 12px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.task-points ion-icon { font-size: 14px; }
.task-edit {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-block: -6px;
  margin-inline-end: -6px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--dn-ink-soft);
  font-size: 17px;
  cursor: pointer;
}
.task-edit:not(:disabled):hover { background: var(--dn-soft); color: var(--dn-ink); }
.task-edit:focus-visible { outline: 2px solid var(--dn-accent-press); outline-offset: -2px; }
.task-edit:disabled { opacity: 0.6; cursor: default; }
@media (pointer: coarse) {
  .task-edit { width: 44px; height: 44px; margin-block: -10px; }
}

.task-item .task-desc {
  margin: 0;
  color: var(--dn-muted);
  font-size: 13px;
  line-height: 1.4;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.task-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.task-assignee,
.task-cycle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
  color: var(--dn-ink-soft);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.25;
  text-align: start;
}
.task-assignee span,
.task-cycle span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.task-meta ion-icon { flex: none; font-size: 14px; }
.task-cycle {
  padding: 2px 6px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--dn-icon-lilac) 12%, var(--dn-bg));
  font-size: 11px;
}
.task-meta .task-cycle ion-icon { font-size: 12px; }

.task-countdown {
  display: grid;
  align-items: center;
  gap: 8px 16px;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid var(--dn-line);
}
.task-countdown-label {
  color: var(--dn-ink-soft);
  font-size: 12px;
  font-weight: 700;
}
.task-countdown-units {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  max-width: 252px;
  font-variant-numeric: tabular-nums;
}
.task-countdown-unit {
  display: grid;
  gap: 3px;
  color: var(--dn-ink-soft);
  font-size: 11px;
}
.task-countdown-unit strong {
  color: var(--dn-ink);
  font-size: 20px;
  font-weight: 750;
  line-height: 1;
}
@media (min-width: 520px) {
  .task-countdown { grid-template-columns: max-content minmax(0, 252px); }
}

.completed-tasks-wrapper,
.empty-state {
  border: 1px solid var(--dn-line);
  border-radius: 22px;
  background: var(--dn-bg);
}
.completed-tasks-wrapper { padding-inline: 10px; }
.completed-tasks-wrapper :deep(.nest-disclosure-trigger) {
  min-height: 54px;
  padding-inline: 0 4px;
  font-size: 15px;
  font-weight: 700;
}
.completed-list-wrapper { padding-bottom: 10px; }

.empty-state {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 26px 16px;
  text-align: center;
}
.empty-state h2 { margin: 2px 0 0; font-size: 17px; }
.empty-state p { margin: 0; color: var(--dn-muted); font-size: 13px; }

.tasks-sheet-icon { font-size: 21px; }
.modal-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.modal-input {
  --background: var(--dn-bg);
  --padding-start: 12px;
  --padding-end: 12px;
  min-width: 0;
  min-height: 48px;
  border: 1px solid var(--dn-field-line);
  border-radius: 15px;
  overflow: hidden;
  font-size: 16px;
}

.modal-input:focus-within {
  border-color: var(--dn-accent-ink);
  box-shadow: 0 0 0 2px var(--dn-accent);
}

.modal-textarea { --padding-top: 10px; }
.task-schedule { display: grid; gap: 8px; min-width: 0; margin: 0; }
.task-schedule-fields {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 8px;
}
.task-schedule-fields label { display: grid; gap: 4px; min-width: 0; }
.task-date-input {
  box-sizing: border-box;
  width: 100%;
  padding-inline: 8px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-family: inherit;
}
.task-schedule-clear { justify-self: start; min-height: 44px; }
.task-push-status { display: grid; justify-items: start; gap: 8px; }
.assignee-select-row,
.points-selector-row,
.custom-interval-fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.assignee-btn { padding-inline: 5px; }
.assignee-btn ion-icon { flex: none; }
.assignee-btn span { min-width: 0; }
.task-form-card {
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  background: var(--dn-bg);
}

.toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.toggle-row ion-toggle {
  flex: none;
  --track-background-checked: var(--dn-accent-ink);
  --handle-background-checked: var(--dn-bg);
}
.toggle-row .form-label { margin-bottom: 3px; }
.sub-label { display: block; color: var(--dn-muted); font-size: 12px; }
.recurrence-options,
.custom-interval-fields { margin-top: 10px; }
.custom-interval-field {
  display: grid;
  gap: 5px;
  min-width: 0;
  color: var(--dn-muted);
  font-size: 12px;
}
.custom-interval-fields .sub-label { grid-column: 1 / -1; }
.interval-error { color: var(--dn-danger); }

.points-selector-row { grid-template-columns: repeat(auto-fit, minmax(52px, 1fr)); }
.points-selector-row .task-choice { padding-inline: 3px; }
.task-reward-label { display: flex; align-items: center; gap: 5px; }
.submit-task-btn { width: 100%; margin: 0; }
</style>
