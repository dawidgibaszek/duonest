import { translateAppError } from '~/utils/errorTranslator'
import { trackDuoEvent } from '~/composables/useDuoAnalytics'
import { taskRewardPoints } from '~/functions/src/taskPoints'
import { isTaskPending } from '~/functions/src/taskSchedule'
import { getFirebaseBridge } from '../useFirebaseBridge'
import { tasksList, currentUser, partnership } from './state'
import { newDocumentId, saveToStorage } from './utils'
import type { TaskEdit, TaskItem } from '~/types/duo'

export function useTasks(options: {
  triggerToast: (msg: string, opts?: any) => void
  broadcastToPartner: (action: string, data: any) => void
}) {
  const getDb = () => getFirebaseBridge()

  const syncTasksToStorage = () => {
    saveToStorage('duonest_tasks', tasksList.value)
  }

  const addTask = async (
    title: string, description = '', assignedTo: string | null = null,
    isRecurring = false, recurrenceInterval = 'weekly', points = 15
  ) => {
    const pid = partnership.value?.id
    if (!title.trim() || !pid) return null

    const newTask: TaskItem = {
      id: newDocumentId('task_'),
      partnership_id: pid,
      title: title.trim(),
      description: description.trim() || null,
      assigned_to: assignedTo,
      due_date: new Date(Date.now() + 86_400_000).toISOString(),
      is_recurring: isRecurring,
      recurrence_interval: isRecurring ? recurrenceInterval : 'none',
      is_completed: false,
      completed_at: null,
      points: taskRewardPoints(Math.round(Number(points) || 15)),
      points_awarded: 0,
      created_by: currentUser.value.id,
      completed_by: null,
      created_at: new Date().toISOString()
    }
    try {
      const { error } = await getDb().from('tasks').insert(newTask)
      if (error) throw error
      if (partnership.value?.id !== pid) return null
      if (!tasksList.value.some(task => task.id === newTask.id)) tasksList.value.unshift(newTask)
      syncTasksToStorage()
      options.broadcastToPartner('TASK_ADD', newTask)
      options.triggerToast('Dodano zadanie')
      trackDuoEvent('duo_task_added')
      return newTask
    } catch {
      options.triggerToast('Nie dodano zadania.', { type: 'warning' })
      return null
    }
  }

  const toggleTask = async (id: string, completed?: boolean) => {
    const task = tasksList.value.find(t => t.id === id)
    if (!task) return

    const profileId = currentUser.value.id
    const partnershipId = partnership.value?.id
    const wasCompleted = task.is_completed
    const previousCompletion = task.completed_at ?? null
    try {
      const result = await getDb().callApi<{ task: TaskItem; points: number }>('/api/duo/mutate', {
        action: 'tasks/complete', id, completed: completed ?? isTaskPending(task, Date.now()), previousCompletion
      })
      if (currentUser.value.id !== profileId || partnership.value?.id !== partnershipId) return false

      const updated = tasksList.value.find(item => item.id === id)
      if (updated) Object.assign(updated, result.task)
      currentUser.value.points = result.points
      syncTasksToStorage()
      saveToStorage('duonest_current_user', currentUser.value)

      if (result.task.is_completed !== wasCompleted || (result.task.completed_at ?? null) !== previousCompletion) {
        options.broadcastToPartner('TASK_TOGGLE', result.task)
        if (result.task.is_completed) {
          trackDuoEvent('duo_task_completed')
          options.triggerToast(`Zadanie ukończone! +${result.task.points_awarded} pkt`, { type: 'points' })
        }
      }
      return true
    } catch (error) {
      options.triggerToast(translateAppError(error, 'Nie zapisano zadania. Spróbuj ponownie.'), { type: 'warning' })
      return false
    }
  }

  const editTask = async (id: string, details: TaskEdit) => {
    const pid = partnership.value?.id
    if (!pid || !tasksList.value.some(task => task.id === id && task.partnership_id === pid)) return false

    try {
      const { changes } = await getDb().callApi<{ changes: TaskEdit }>('/api/duo/mutate', { action: 'tasks/edit', id, ...details })
      if (partnership.value?.id !== pid) return false

      const task = tasksList.value.find(item => item.id === id)
      if (task) Object.assign(task, changes)
      syncTasksToStorage()
      options.triggerToast('Zapisano zadanie')
      return true
    } catch (error) {
      options.triggerToast(translateAppError(error, 'Nie udało się zapisać zadania. Spróbuj ponownie.'), { type: 'warning' })
      return false
    }
  }

  const deleteTask = async (id: string) => {
    const pid = partnership.value?.id
    if (!pid || !tasksList.value.some(task => task.id === id)) return false
    try {
      await getDb().callApi('/api/duo/mutate', { action: 'tasks/delete', id })
      if (partnership.value?.id !== pid) return false
      tasksList.value = tasksList.value.filter(task => task.id !== id)
      syncTasksToStorage()
      options.broadcastToPartner('TASK_DELETE', { id })
      options.triggerToast('Usunięto zadanie')
      return true
    } catch {
      options.triggerToast('Nie udało się usunąć zadania.', { type: 'warning' })
      return false
    }
  }

  return {
    addTask,
    toggleTask,
    editTask,
    deleteTask
  }
}
