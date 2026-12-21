import type { Firestore, Transaction, DocumentSnapshot, DocumentData } from 'firebase-admin/firestore'
import { documentId, DuoDataError, requirePartnership, type PartnershipAccess } from './partnershipAccess'
import { managePetCare } from './petCareMutations'
import { managePetWardrobe } from './petWardrobeMutations'
import { saveMealRecipe } from './mealMutations'
import { MAX_TASK_POINTS, taskRewardPoints } from './taskPoints'
import { isTaskPending, isTaskRecurrenceInterval } from './taskSchedule'
import { availableRewardPoints, milestonePointCost, nonnegativePoints } from './rewardPoints'

function ownedDocument(snapshot: DocumentSnapshot, access: PartnershipAccess): DocumentData & { id: string } {
  const data = snapshot.data()
  if (!data || data.partnership_id !== access.partnershipId || data.deleted_at) {
    throw new DuoDataError(404, 'Element niedostępny.')
  }
  return { ...data, id: snapshot.id }
}

function desiredState(value: unknown) {
  if (typeof value !== 'boolean') throw new DuoDataError(400, 'Nieprawidłowy status.')
  return value
}

async function deleteTask(tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, now: string) {
  const ref = db.collection('tasks').doc(id)
  const task = (await tx.get(ref)).data()
  if (!task || task.partnership_id !== access.partnershipId) {
    throw new DuoDataError(404, 'Element niedostępny.')
  }
  // Keep awarded points and their source record for completed tasks.
  if (!task.deleted_at) tx.update(ref, { deleted_at: now })
  return { success: true }
}

function taskDate(value: unknown): string | null {
  if (value == null) return null
  if (typeof value !== 'string' || value.length !== 24 || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) {
    throw new DuoDataError(400, 'Sprawdź datę i godzinę zadania.')
  }
  return value
}

async function saveTask(
  tx: Transaction, db: Firestore, access: PartnershipAccess, id: string,
  input: Record<string, unknown>, now: string
) {
  const { title, description, assigned_to, is_recurring, recurrence_interval, points } = input
  if (typeof title !== 'string' || !title.trim() || title.length > 100 ||
      (description !== null && (typeof description !== 'string' || description.length > 500))) {
    throw new DuoDataError(400, 'Sprawdź nazwę i opis zadania.')
  }
  if (assigned_to !== null && (typeof assigned_to !== 'string' ||
      ![access.partnership.partner1_id, access.partnership.partner2_id].includes(assigned_to))) {
    throw new DuoDataError(400, 'Wybierz osobę z Twojej pary.')
  }
  if (typeof is_recurring !== 'boolean' || (is_recurring &&
      (typeof recurrence_interval !== 'string' || !isTaskRecurrenceInterval(recurrence_interval)))) {
    throw new DuoDataError(400, 'Wybierz poprawny przedział powtarzania.')
  }
  if (typeof points !== 'number' || !Number.isInteger(points) || points < 1 || points > MAX_TASK_POINTS) {
    throw new DuoDataError(400, 'Nieprawidłowa liczba punktów za zadanie.')
  }
  const ref = db.collection('tasks').doc(id)
  const task = input.action === 'tasks/create' ? null : ownedDocument(await tx.get(ref), access)
  const reminder_at = taskDate('reminder_at' in input ? input.reminder_at : task?.reminder_at)
  const deadline_at = taskDate('deadline_at' in input ? input.deadline_at : task?.deadline_at)
  if (deadline_at && deadline_at <= now) {
    throw new DuoDataError(400, 'Termin wykonania musi być w przyszłości.')
  }
  if (reminder_at && reminder_at <= now) {
    throw new DuoDataError(400, 'Wybierz przyszłą godzinę przypomnienia.')
  }
  if (reminder_at && deadline_at && reminder_at > deadline_at) {
    throw new DuoDataError(400, 'Przypomnienie nie może wypadać po terminie zadania.')
  }
  const changes = {
    reminder_at, deadline_at,
    title: title.trim(), description: typeof description === 'string' ? description.trim() || null : null, assigned_to, points,
    is_recurring, recurrence_interval: is_recurring ? recurrence_interval : 'none', updated_at: now
  }
  if (!task) {
    if (input.partnership_id !== access.partnershipId) throw new DuoDataError(403, 'Brak dostępu do Gniazdka.')
    const created = {
      ...changes, id, partnership_id: access.partnershipId, created_by: access.profileId, created_at: now,
      is_completed: false, completed_at: null, completed_by: null, points_awarded: 0
    }
    tx.create(ref, created)
    return { task: created }
  }
  const rescheduled = reminder_at !== (task.reminder_at ?? null)
  tx.update(ref, rescheduled ? { ...changes, reminder_sent_for: null } : changes)
  return { changes }
}

async function setTaskCompleted(
  tx: Transaction, db: Firestore, access: PartnershipAccess, id: string,
  completed: boolean, now: string, previousCompletion: unknown
) {
  const ref = db.collection('tasks').doc(id)
  const task = ownedDocument(await tx.get(ref), access)
  if (previousCompletion !== undefined && previousCompletion !== (task.completed_at ?? null)) {
    throw new DuoDataError(409, 'Stan zadania się zmienił. Spróbuj ponownie.')
  }
  const sameState = Boolean(task.is_completed) === completed
  const completingNextOccurrence = sameState && completed && previousCompletion !== undefined &&
    isTaskPending({
      is_completed: task.is_completed,
      is_recurring: task.is_recurring,
      recurrence_interval: task.recurrence_interval,
      completed_at: task.completed_at
    }, Date.parse(now))
  if (sameState && !completingNextOccurrence) return { task, points: nonnegativePoints(access.profile.points) }

  const members = [access.partnership.partner1_id, access.partnership.partner2_id]
  const previousScorer = members.includes(task.completed_by) ? task.completed_by : null
  const scorer = completed ? access.profileId : previousScorer
  const scorerRef = scorer ? db.collection('profiles').doc(scorer) : null
  const scorerData = scorer === access.profileId ? access.profile : scorerRef ? (await tx.get(scorerRef)).data() : null
  // Undo the original award, including older awards made under the 100-point limit.
  const awarded = completed ? taskRewardPoints(task.points) : Math.min(100, nonnegativePoints(task.points_awarded))
  const delta = completed ? awarded : -awarded
  const currentPoints = nonnegativePoints(access.profile.points)
  const updates = {
    is_completed: completed,
    completed_by: completed ? access.profileId : null,
    completed_at: completed ? now : null,
    points_awarded: completed ? awarded : 0
  }

  if (scorerRef && scorerData?.partnership_id === access.partnershipId) {
    tx.update(scorerRef, { points: Math.max(0, nonnegativePoints(scorerData.points) + delta) })
  }
  tx.update(ref, updates)
  return { task: { ...task, ...updates }, points: scorer === access.profileId ? Math.max(0, currentPoints + delta) : currentPoints }
}

async function setMilestoneCompleted(tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, completed: boolean, now: string) {
  const ref = db.collection('milestones').doc(id)
  const milestone = ownedDocument(await tx.get(ref), access)
  const spent = { ...access.partnership.reward_points_spent }
  if (Boolean(milestone.is_completed) === completed) return { milestone, spent }

  if (completed) {
    const { partner1_id, partner2_id } = access.partnership
    const partnerId = partner1_id === access.profileId ? partner2_id : partner1_id
    const members = [access.profileId, partnerId]
    const eligible = milestone.assigned_to ? members.filter(id => id === milestone.assigned_to) : members
    let remaining = milestonePointCost(milestone.target_points)
    if (!remaining) throw new DuoDataError(409, 'Nieprawidłowy koszt nagrody. Edytuj cel i spróbuj ponownie.')

    // Shared rewards use the claimant's points first, then the partner's balance.
    for (const profileId of eligible) {
      if (!remaining) break
      const profile = profileId === access.profileId
        ? access.profile
        : (await tx.get(db.collection('profiles').doc(profileId))).data()
      if (profile?.partnership_id !== access.partnershipId) continue
      const debit = Math.min(remaining, availableRewardPoints(profile.points, spent[profileId]))
      if (!debit) continue
      spent[profileId] = nonnegativePoints(spent[profileId]) + debit
      remaining -= debit
    }

    if (remaining) {
      throw new DuoDataError(409, 'Za mało punktów do odebrania nagrody.')
    }
    tx.update(db.collection('partnerships').doc(access.partnershipId), { reward_points_spent: spent })
  }

  const updates = { is_completed: completed, completed_at: completed ? now : null }
  tx.update(ref, updates)
  return { milestone: { ...milestone, ...updates }, spent }
}

const MAX_CENTS = 99_999_999_900

function cents(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new DuoDataError(400, 'Podaj poprawną kwotę.')
  const amount = Math.round(value * 100)
  if (Math.abs(amount) > MAX_CENTS) throw new DuoDataError(400, 'Kwota przekracza limit skarbonki.')
  return amount
}

function balanceFields(previous: Record<string, any>, balance: number, target: number, now: string) {
  if (balance < 0 || balance > MAX_CENTS) throw new DuoDataError(409, 'Operacja przekracza dostępne środki lub limit skarbonki.')
  const completed = balance >= target
  return {
    current_amount: balance / 100,
    is_completed: completed,
    completed_at: completed ? previous.completed_at || now : null,
    updated_at: now
  }
}

function goalMetadata(body: Record<string, any>, previous: Record<string, any> = {}) {
  const title = body.title === undefined ? previous.title : typeof body.title === 'string' ? body.title.trim().replace(/\s+/g, ' ').slice(0, 100) : ''
  if (!title) throw new DuoDataError(400, 'Podaj nazwę skarbonki.')
  const target = cents(body.target_amount ?? previous.target_amount)
  if (target < 100) throw new DuoDataError(400, 'Cel musi wynosić co najmniej 1.')
  const category = body.category ?? previous.category ?? 'travel'
  const currency = previous.currency ?? body.currency ?? 'PLN'
  const targetDate = body.target_date !== undefined ? body.target_date : previous.target_date ?? null
  const icon = body.icon ?? previous.icon ?? 'airplane'
  const color = body.color ?? previous.color ?? '#0284c7'
  return {
    title,
    target_amount: target / 100,
    category: ['travel', 'home', 'gadget', 'date', 'emergency', 'other'].includes(category) ? category : 'travel',
    currency: ['PLN', 'EUR', 'USD', 'GBP'].includes(currency) ? currency : 'PLN',
    target_date: typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? targetDate : null,
    icon: ['airplane', 'home', 'gadget', 'date', 'shield', 'sparkles', 'car', 'gift'].includes(icon) ? icon : 'airplane',
    color: typeof color === 'string' && /^#[a-f\d]{6}$/i.test(color) ? color : '#0284c7'
  }
}

async function existingBalance(tx: Transaction, db: Firestore, goal: Record<string, any>) {
  const entries = await tx.get(db.collection('savings_contributions').where('goal_id', '==', goal.id))
  const balance = entries.docs
    .filter(doc => doc.data().partnership_id === goal.partnership_id)
    .reduce((sum, doc) => sum + cents(doc.data().amount), 0)
  return balance
}

function contribution(access: PartnershipAccess, id: string, goalId: string, amount: number, note: unknown, now: string) {
  return {
    id, goal_id: goalId, partnership_id: access.partnershipId, user_id: access.profileId,
    amount: amount / 100,
    note: typeof note === 'string' ? note.trim().slice(0, 150) || null : null,
    created_at: now
  }
}

async function createSavingsGoal(tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, body: Record<string, any>, now: string) {
  if ('partnership_id' in body && body.partnership_id !== access.partnershipId) {
    throw new DuoDataError(403, 'Brak dostępu do Gniazdka.')
  }
  const ref = db.collection('savings_goals').doc(id)
  const snapshot = await tx.get(ref)
  if (snapshot.exists) {
    const goal = ownedDocument(snapshot, access)
    if (goal.created_by !== access.profileId) throw new DuoDataError(409, 'Identyfikator skarbonki jest już używany.')
    const entry = (await tx.get(db.collection('savings_contributions').doc(id))).data()
    return { goal, contribution: entry?.goal_id === id && entry.partnership_id === access.partnershipId ? entry : null }
  }
  const metadata = goalMetadata(body)
  const initial = cents(body.initial_deposit ?? 0)
  if (initial < 0 || initial > cents(metadata.target_amount)) throw new DuoDataError(400, 'Nieprawidłowa wpłata początkowa.')
  const goal = {
    ...metadata, ...balanceFields({}, initial, cents(metadata.target_amount), now),
    id, partnership_id: access.partnershipId, created_by: access.profileId, created_at: now
  }
  const entry = initial > 0 ? contribution(access, id, id, initial, 'Wpłata początkowa', now) : null
  tx.create(ref, goal)
  if (entry) tx.create(db.collection('savings_contributions').doc(entry.id), entry)
  return { goal, contribution: entry }
}

async function changeSavingsGoal(tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, action: string, body: Record<string, any>, now: string) {
  const ref = db.collection('savings_goals').doc(id)
  const snap = await tx.get(ref)
  if (action === 'savings/delete' && snap.data()?.partnership_id === access.partnershipId && snap.data()?.deleted_at) return { success: true }
  const goal = ownedDocument(snap, access)
  if (action === 'savings/delete') {
    tx.update(ref, { deleted_at: now })
    return { success: true }
  }
  const metadata = goalMetadata(body, goal)
  const balance = await existingBalance(tx, db, goal)
  const updates = { ...metadata, ...balanceFields(goal, Math.max(0, balance), cents(metadata.target_amount), now) }
  tx.update(ref, updates)
  return { goal: { ...goal, ...updates } }
}

async function changeContribution(tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, adding: boolean, body: Record<string, any>, now: string) {
  const ref = db.collection('savings_contributions').doc(id)
  const snap = await tx.get(ref)
  const old = snap.exists ? ownedDocument(snap, access) : null
  if (old && old.user_id !== access.profileId && old.user_id !== access.profile.auth_user_id) {
    throw new DuoDataError(403, 'Tylko autor może usunąć swój wpis.')
  }
  if (!adding && !old) return { success: true }

  const goalId = documentId(adding ? body.goalId : old?.goal_id)
  const goalRef = db.collection('savings_goals').doc(goalId)
  const goal = ownedDocument(await tx.get(goalRef), access)
  if (adding && old) {
    if (old.goal_id !== goalId) throw new DuoDataError(409, 'Identyfikator wpłaty jest już używany.')
    return { goal, contribution: old }
  }
  const delta = cents(adding ? body.amount : -old!.amount)
  if (delta === 0) throw new DuoDataError(400, 'Kwota musi być różna od zera.')
  const balance = await existingBalance(tx, db, goal)
  const updates = balanceFields(goal, balance + delta, cents(goal.target_amount), now)
  const entry = adding ? contribution(access, id, goalId, delta, body.note, now) : null
  if (entry) tx.create(ref, entry)
  else tx.delete(ref)
  tx.update(goalRef, updates)
  return { goal: { ...goal, ...updates }, contribution: entry }
}

export function mutateDuoData(db: Firestore, uid: string, body: Record<string, any>) {
  const id = documentId(body?.id)
  const now = new Date().toISOString()
  return db.runTransaction(async tx => {
    const access = await requirePartnership(tx, db, uid)
    switch (body.action) {
      case 'meals/save': return saveMealRecipe(tx, db, access, id, body.meal, now)
      case 'pet/read':
      case 'pet/update':
      case 'pet/fridge':
      case 'pet/buy-food':
      case 'pet/take-food':
      case 'pet/care': return managePetCare(tx, db, access, id, body)
      case 'pet/wardrobe':
      case 'pet/buy-accessory':
      case 'pet/equip': return managePetWardrobe(tx, db, access, id, body)
      case 'tasks/complete': return setTaskCompleted(tx, db, access, id, desiredState(body.completed), now, body.previousCompletion)
      case 'tasks/create':
      case 'tasks/edit': return saveTask(tx, db, access, id, body, now)
      case 'tasks/delete': return deleteTask(tx, db, access, id, now)
      case 'milestones/complete': return setMilestoneCompleted(tx, db, access, id, desiredState(body.completed), now)
      case 'savings/create': return createSavingsGoal(tx, db, access, id, body, now)
      case 'savings/update':
      case 'savings/delete': return changeSavingsGoal(tx, db, access, id, body.action, body, now)
      case 'savings/deposit':
      case 'savings/remove-deposit': return changeContribution(tx, db, access, id, body.action === 'savings/deposit', body, now)
      default: throw new DuoDataError(400, 'Nieznana operacja.')
    }
  })
}
