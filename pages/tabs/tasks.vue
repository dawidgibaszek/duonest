<template>
  <ion-page class="section-page section-page--tasks">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack />
    </ion-header>

    <ion-content class="tasks-content">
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
          <button type="button" class="dn-button-primary new-task-btn" @click="showAddModal = true">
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

        <!-- ACTIVE TASKS LIST -->
        <div class="tasks-list-wrapper" v-if="filteredActiveTasks.length > 0">
          <h2 class="tasks-section-header">Do zrobienia <span class="task-count">{{ filteredActiveTasks.length }}</span></h2>
          <TransitionGroup name="dn-list" tag="div" class="tasks-transition-container">
            <ion-item-sliding
              v-for="task in filteredActiveTasks"
              :key="task.id"
              :class="{
                'dn-completing': completingTaskIds.has(task.id)
              }"
            >
              <!-- Swipe RIGHT gesture (side="start"): Complete task -->
              <ion-item-options side="start" @ionSwipe="handleSwipeCompleteTask(task)">
                <ion-item-option color="success" :expandable="true" @click="handleSwipeCompleteTask(task)">
                  <ion-icon slot="icon-only" :icon="ioniconsCheckmarkDoneOutline" />
                </ion-item-option>
              </ion-item-options>

              <ion-item
                class="task-item"
                lines="none"
              >
                <ion-checkbox :aria-label="`Oznacz jako zrobione: ${task.title}`"
                  slot="start"
                  :checked="task.is_completed || completingTaskIds.has(task.id)"
                  :class="{ 'dn-check-pop': completingTaskIds.has(task.id) }"
                  @ionChange="handleToggleTask(task)"
                />
                <ion-label>
                  <div class="task-title-row">
                    <span
                      class="task-title"
                      :class="{ 'dn-strike-animated': completingTaskIds.has(task.id) }"
                    >
                      {{ task.title }}
                    </span>
                    <span class="points-badge"><DuoNestIcon name="points" /> +{{ taskRewardPoints(task.points) }} pkt</span>
                  </div>

                  <p class="task-desc" v-if="task.description">{{ task.description }}</p>

                  <div class="task-tags-row">
                    <span class="tag-pill" :class="getAssigneeClass(task.assigned_to)">
                      <ion-icon :icon="getAssigneeIonicon(task.assigned_to)" aria-hidden="true" />
                      <span>{{ getAssigneeLabel(task.assigned_to) }}</span>
                    </span>

                    <!-- Recurring chore badge -->
                    <span class="tag-pill recurring-pill" v-if="task.is_recurring">
                      <ion-icon :icon="ioniconsRepeatOutline" aria-hidden="true" />
                      <span>{{ getRecurrenceLabel(task.recurrence_interval) }}</span>
                    </span>
                  </div>
                </ion-label>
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

        <div class="empty-state" v-else-if="filteredCompletedTasks.length === 0">
          <DuoNestIcon name="tasks" tile class="tasks-hero-icon" />
          <h2>{{ selectedSegment === 'all' ? 'Lista zadań jest pusta' : 'Brak zadań w tym widoku' }}</h2>
          <p>{{ selectedSegment === 'all' ? 'Dodaj pierwsze zadanie.' : 'Wybierz inny filtr lub dodaj zadanie.' }}</p>
        </div>

        <!-- COMPLETED TASKS -->
        <DuoNestDisclosure v-if="filteredCompletedTasks.length > 0" class="completed-tasks-wrapper">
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
                <ion-item-options side="start" @ionSwipe="handleSwipeRestoreTask(task)">
                  <ion-item-option color="primary" :expandable="true" @click="handleSwipeRestoreTask(task)">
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
                    @ionChange="handleToggleTask(task)"
                  />
                  <ion-label>
                    <div class="task-title-row">
                      <span class="task-title strike">{{ task.title }}</span>
                      <span class="points-badge completed-badge">+{{ task.points_awarded ?? task.points }} pkt</span>
                    </div>
                  </ion-label>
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

      <!-- MODAL DLA NOWEGO ZADANIA -->
      <ion-modal
        :is-open="showAddModal"
        @didDismiss="showAddModal = false"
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
                  <h3 class="dn-form-sheet-title">Nowe zadanie</h3>
                </div>
              </div>
              <button type="button" class="dn-form-sheet-close" @click="showAddModal = false" aria-label="Zamknij">
                <ion-icon :icon="ioniconsCloseOutline" />
              </button>
            </div>
          </ion-toolbar>
        </ion-header>

        <ion-content class="ion-padding task-form-content">
          <form @submit.prevent="handleCreateTask" class="modal-form">
            <div class="form-group">
              <label class="form-label">Nazwa zadania *</label>
              <ion-input aria-label="Nazwa zadania"
                v-model="newTaskTitle"
                maxlength="100"
                placeholder="np. Podlać kwiaty"
                class="modal-input"
              />
            </div>

            <div class="form-group">
              <label class="form-label">Opis lub dodatkowe uwagi</label>
              <ion-textarea aria-label="Opis zadania"
                v-model="newTaskDesc"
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
                  :aria-pressed="newTaskAssignee === currentUser?.id"
                  @click="newTaskAssignee = currentUser?.id || ''"
                >
                  <ion-icon class="dn-pastel-icon" :icon="ioniconsPersonOutline" />
                  <span>Dla mnie</span>
                </button>
                <button
                  type="button"
                  class="task-choice assignee-btn"
                  :aria-pressed="newTaskAssignee === (partnerUser?.id || 'partner')"
                  @click="newTaskAssignee = partnerUser?.id || 'partner'"
                >
                  <ion-icon class="dn-pastel-icon" data-tone="rose" :icon="ioniconsHeartOutline" />
                  <span>{{ partnerUser?.name || partnerTitle }}</span>
                </button>
                <button
                  type="button"
                  class="task-choice assignee-btn"
                  :aria-pressed="newTaskAssignee === null"
                  @click="newTaskAssignee = null"
                >
                  <ion-icon class="dn-pastel-icon" :icon="ioniconsPeopleOutline" />
                  <span>Wspólne</span>
                </button>
              </div>
            </div>

            <div class="form-group task-form-card">
              <div class="toggle-row">
                <div>
                  <span class="form-label">Zadanie cykliczne</span>
                  <span class="sub-label">Wraca na listę po wybranym czasie</span>
                </div>
                <ion-toggle aria-label="Automatyczne odnawianie" v-model="newTaskIsRecurring" color="primary" />
              </div>

              <div class="recurrence-options" role="group" aria-label="Częstotliwość powtarzania" v-if="newTaskIsRecurring">
                <button
                  type="button"
                  v-for="rec in recurrenceOptions"
                  :key="rec.value"
                  class="task-choice"
                  :aria-pressed="newTaskInterval === rec.value"
                  @click="newTaskInterval = rec.value"
                >
                  {{ rec.label }}
                </button>
              </div>

              <div v-if="newTaskIsRecurring && newTaskInterval === 'custom'" class="custom-interval-fields">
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
                  v-for="pts in [10, 15, 25, 40, MAX_TASK_POINTS]"
                  :key="pts"
                  class="task-choice"
                  :aria-pressed="newTaskPoints === pts"
                  @click="newTaskPoints = pts"
                >
                  +{{ pts }} pkt
                </button>
              </div>
            </div>

            <button type="submit" class="dn-button-primary submit-task-btn" :disabled="isSubmitting">
              <ion-spinner v-if="isSubmitting" name="crescent" style="width: 18px; height: 18px;" />
              <ion-icon v-else :icon="ioniconsCheckmarkOutline" />
              <span>Dodaj zadanie</span>
            </button>
          </form>
        </ion-content>
      </ion-modal>

    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useDuoState } from '~/composables/useDuoState'
import { MAX_TASK_POINTS, taskRewardPoints } from '~/functions/src/taskPoints'
import type { TaskItem } from '~/types/duo'
const {
  tasksList,
  currentUser,
  partnerUser,
  addTask,
  toggleTask,
  deleteTask,
  initFirebaseSync,
  triggerToast,
  partnerTitle,
  partnerDopelniacz
} = useDuoState()

const completingTaskIds = ref<Set<string>>(new Set())
const pendingTaskCount = computed(() => tasksList.value.filter(task => !task.is_completed).length)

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
const showAddModal = ref(false)

const newTaskTitle = ref('')
const newTaskDesc = ref('')
const newTaskAssignee = ref<string | null>(null)
const newTaskIsRecurring = ref(false)
const newTaskInterval = ref('weekly')
const customIntervalDays = ref(0)
const customIntervalHours = ref(0)
const customIntervalMinutes = ref(0)
const newTaskPoints = ref(15)
const isSubmitting = ref(false)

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
  if (hours) parts.push(formatPolishIntervalUnit(hours, 'godzina', 'godziny', 'godzin'))
  if (minutes) parts.push(formatPolishIntervalUnit(minutes, 'minuta', 'minuty', 'minut'))

  return parts.join(' i ')
}

const filteredActiveTasks = computed(() => {
  return tasksList.value.filter(task => {
    if (task.is_completed) return false
    return filterBySegment(task)
  })
})

const filteredCompletedTasks = computed(() => {
  return tasksList.value.filter(task => {
    if (!task.is_completed) return false
    return filterBySegment(task)
  })
})

const filterBySegment = (task: TaskItem) => {
  if (selectedSegment.value === 'all') return true
  if (selectedSegment.value === 'mine') return task.assigned_to === currentUser.value.id
  if (selectedSegment.value === 'partner') return task.assigned_to && task.assigned_to !== currentUser.value.id
  if (selectedSegment.value === 'shared') return task.assigned_to === null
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

const getAssigneeClass = (assignedTo?: string | null) => {
  if (!assignedTo) return 'tag-shared'
  if (assignedTo === currentUser.value.id) return 'tag-mine'
  return 'tag-partner'
}

const getRecurrenceLabel = (interval?: string | null) => {
  if (interval?.startsWith('custom:')) {
    const totalMinutes = Number(interval.slice('custom:'.length))
    return Number.isFinite(totalMinutes) && totalMinutes > 0
      ? `Co ${formatCustomInterval(totalMinutes)}`
      : 'Własny przedział'
  }

  switch (interval) {
    case 'daily': return 'Codziennie'
    case 'weekly': return 'Co tydzień'
    case 'biweekly': return 'Co 2 tyg.'
    case 'monthly': return 'Co miesiąc'
    default: return 'Cykliczne'
  }
}

const handleToggleTask = async (task: TaskItem) => {
  const willBeCompleted = !task.is_completed
  if (willBeCompleted) {
    completingTaskIds.value.add(task.id)
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(25)
    }
    await new Promise(resolve => setTimeout(resolve, 240))
    completingTaskIds.value.delete(task.id)
  }
  await toggleTask(task.id)
}

const handleCreateTask = async () => {
  if (isSubmitting.value) return
  const cleanTitle = newTaskTitle.value.trim().slice(0, 100)
  if (!cleanTitle) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(40)
    }
    triggerToast('Wpisz nazwę zadania przed zapisaniem', { type: 'warning' })
    return
  }

  if (newTaskIsRecurring.value && newTaskInterval.value === 'custom' && !isCustomIntervalValid.value) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(40)
    }
    triggerToast('Podaj poprawny czas dla niestandardowego powtarzania', { type: 'warning' })
    return
  }

  isSubmitting.value = true
  try {
    const cleanDesc = newTaskDesc.value.trim().slice(0, 500)
    const recurrenceInterval = newTaskInterval.value === 'custom'
      ? `custom:${customIntervalTotalMinutes.value}`
      : newTaskInterval.value

    const saved = await addTask(
      cleanTitle,
      cleanDesc,
      newTaskAssignee.value,
      newTaskIsRecurring.value,
      recurrenceInterval,
      newTaskPoints.value
    )
    if (!saved) return
    showAddModal.value = false
    newTaskTitle.value = ''
    newTaskDesc.value = ''
    newTaskAssignee.value = null
    newTaskIsRecurring.value = false
    newTaskInterval.value = 'weekly'
    customIntervalDays.value = 0
    customIntervalHours.value = 0
    customIntervalMinutes.value = 0
    newTaskPoints.value = 15
  } finally {
    isSubmitting.value = false
  }
}

const handleSwipeCompleteTask = async (task: TaskItem) => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(15)
  }
  await handleToggleTask(task)
}

const handleSwipeRestoreTask = async (task: TaskItem) => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(10)
  }
  await handleToggleTask(task)
}

const handleSwipeDeleteTask = async (id: string) => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate([10, 30, 10])
  }
  await deleteTask(id)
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

.task-count,
.points-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-height: 24px;
  padding-inline: 7px;
  border-radius: 999px;
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.task-count { min-width: 24px; }
.points-badge { flex: none; }
.completed-badge { background: var(--dn-soft); color: var(--dn-ink-soft); }

.tasks-transition-container { display: grid; gap: 7px; }
.tasks-transition-container ion-item-sliding {
  width: 100%;
  border: 1px solid var(--dn-line);
  border-radius: 19px;
  overflow: hidden;
}

.task-item {
  --background: var(--dn-bg);
  --padding-start: 10px;
  --inner-padding-end: 11px;
  --min-height: 64px;
}

.task-item.completed { --background: var(--dn-canvas); }

.task-item ion-checkbox {
  --size: 22px;
  --border-radius: 50%;
  --border-color: var(--dn-accent-press);
  margin-inline: 0 10px;
  min-width: 34px;
  height: 44px;
  justify-content: center;
}

.task-item ion-label {
  margin-block: 10px;
  min-width: 0;
  white-space: normal !important;
}

.task-title-row,
.task-tags-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 8px;
}

.task-title {
  flex: 1 1 115px;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.task-title.strike { text-decoration: line-through; color: var(--dn-muted); }
.task-item .task-desc {
  margin: 4px 0 0;
  color: var(--dn-muted);
  font-size: 13px;
  line-height: 1.4;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.task-tags-row { margin-top: 6px; }

.tag-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 3px 7px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--tag-color) var(--dn-tint-share), var(--dn-bg));
  color: var(--dn-ink-soft);
  font-size: 11px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.tag-pill ion-icon { flex: none; color: color-mix(in srgb, var(--tag-color) 68%, var(--dn-ink)); }
.tag-shared { --tag-color: var(--dn-icon-mint); }
.tag-mine { --tag-color: var(--dn-icon-sky); }
.tag-partner { --tag-color: var(--dn-icon-rose); }
.recurring-pill { --tag-color: var(--dn-icon-lilac); }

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
.modal-form { display: grid; gap: 14px; }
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
.toggle-row ion-toggle { flex: none; }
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
