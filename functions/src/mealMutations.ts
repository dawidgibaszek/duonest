import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { DuoDataError, type PartnershipAccess } from './partnershipAccess'
import { httpUrl } from './httpUrl'

export const MAX_MEAL_INGREDIENTS = 50

function invalidRecipe(): never {
  throw new DuoDataError(400, 'Przepis zawiera nieprawidłowe lub za długie dane.')
}

function recipeText(value: unknown, limit: number) {
  if (value == null) return ''
  if (typeof value !== 'string' || value.length > limit) invalidRecipe()
  return value
}

function recipeUrl(value: unknown) {
  const text = recipeText(value, 2048).trim()
  if (!text) return ''
  const url = httpUrl(text)
  if (!url) throw new DuoDataError(400, 'Podaj poprawny adres HTTP lub HTTPS w przepisie.')
  return url
}

export async function saveMealRecipe(
  tx: Transaction, db: Firestore, access: PartnershipAccess, id: string, input: unknown, now: string
) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalidRecipe()
  const body = input as Record<string, unknown>
  if (body.partnership_id !== access.partnershipId) throw new DuoDataError(403, 'Brak dostępu do Gniazdka.')
  const title = recipeText(body.title, 100).trim()
  const date = recipeText(body.date, 10)
  const source = recipeText(body.source, 10)
  if (!title || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) ||
    !['custom', 'api', 'import'].includes(source) || !Array.isArray(body.ingredients)) invalidRecipe()
  if (body.ingredients.length > MAX_MEAL_INGREDIENTS) {
    throw new DuoDataError(400, `Przepis może mieć maksymalnie ${MAX_MEAL_INGREDIENTS} składników.`)
  }
  const ingredients = body.ingredients.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalidRecipe()
    return {
      name: recipeText(value.name, 100),
      measure: recipeText(value.measure, 80),
      amount: recipeText(value.amount, 30),
      unit: recipeText(value.unit, 30),
      is_in_shopping_list: value.is_in_shopping_list === true
    }
  })
  const ref = db.collection('meals').doc(id)
  const old = (await tx.get(ref)).data()
  if (old && old.partnership_id !== access.partnershipId) throw new DuoDataError(404, 'Przepis jest niedostępny.')
  const meal = {
    id, partnership_id: access.partnershipId, title, date, source, ingredients,
    day_name: recipeText(body.day_name, 40),
    titlePl: recipeText(body.titlePl, 100),
    category: recipeText(body.category, 100),
    area: recipeText(body.area, 100),
    cook_id: recipeText(body.cook_id, 160) || 'me',
    image_url: recipeUrl(body.image_url),
    api_id: recipeText(body.api_id, 160),
    instructions: recipeText(body.instructions, 3000),
    youtube_url: recipeUrl(body.youtube_url),
    recipe_url: recipeUrl(body.recipe_url),
    is_completed: date ? false : old?.is_completed === true,
    completed_at: date ? null : old?.completed_at ?? null,
    is_saved_recipe: true,
    created_by: old?.created_by || access.profileId,
    created_at: old?.created_at || now,
    updated_at: now
  }
  tx.set(ref, meal, { merge: true })
  return meal
}
