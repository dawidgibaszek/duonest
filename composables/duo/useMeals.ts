import { translateAppError } from '~/utils/errorTranslator'
import { trackDuoEvent } from '~/composables/useDuoAnalytics'
import { getFirebaseBridge } from '../useFirebaseBridge'
import { mealsList, shoppingItems, currentUser, partnership } from './state'
import { newDocumentId, saveToStorage } from './utils'
import type { MealItem, MealIngredient, ShoppingItem } from '~/types/duo'

type MealInput = Pick<MealItem, 'title'> & Partial<Pick<MealItem,
  'date' | 'day_name' | 'category' | 'area' | 'cook_id' | 'image_url' | 'source' | 'api_id' |
  'ingredients' | 'instructions' | 'youtube_url' | 'recipe_url' | 'titlePl'
>>
type SavedRecipeKey = { key?: string; api_id?: string; title?: string; rawTitle?: string; titlePl?: string }

const lower = (value?: string) => value?.trim().toLocaleLowerCase('pl-PL') || ''
const limitedUrl = (value?: string) => value && value.length <= 2048 ? value : ''

const limitedIngredients = (ingredients: MealIngredient[]) => ingredients.map(ingredient => ({
  ...ingredient,
  name: ingredient.name.slice(0, 100),
  measure: ingredient.measure?.slice(0, 80),
  amount: ingredient.amount?.slice(0, 30),
  unit: ingredient.unit?.slice(0, 30)
}))
const matchesRecipe = (meal: MealItem, recipe: SavedRecipeKey) => {
  if (recipe.api_id) return Boolean(meal.api_id && String(meal.api_id) === String(recipe.api_id))
  if (meal.api_id) return false
  const titles = [recipe.rawTitle, recipe.title, recipe.titlePl].map(lower).filter(Boolean)
  return titles.includes(lower(meal.title)) || titles.includes(lower(meal.titlePl))
}

let refreshMealsInFlight = false

export function useMeals(options: {
  triggerToast: (msg: string, opts?: any) => void
  broadcastToPartner: (action: string, data: any) => void
}) {
  const getDb = () => getFirebaseBridge()
  const syncMeals = () => saveToStorage('duonest_meals', mealsList.value)
  const notifyFailure = () => options.triggerToast('Nie zapisano zmiany.', { type: 'warning' })

  const addMeal = async (input: MealInput): Promise<MealItem | null> => {
    const pid = partnership.value?.id
    const title = input?.title?.trim().slice(0, 100)
    if (!pid || !title) return null

    const date = input.date?.trim() || ''
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
    const current = mealsList.value.find(meal => meal.partnership_id === pid &&
      (date ? meal.date === date : !meal.date && matchesRecipe(meal, input)))
    const id = current?.id || (date ? `meal_${pid}_${date}` : newDocumentId('meal_'))
    const recipe = {
      partnership_id: pid,
      date,
      day_name: input.day_name || '',
      title,
      titlePl: input.titlePl?.slice(0, 100),
      category: input.category?.slice(0, 100) || '',
      area: input.area?.slice(0, 100) || '',
      cook_id: input.cook_id || 'me',
      image_url: limitedUrl(input.image_url?.trim()),
      source: input.source || 'custom',
      api_id: input.api_id ? String(input.api_id) : '',
      ingredients: limitedIngredients(input.ingredients || []),
      instructions: input.instructions?.slice(0, 3000) || '',
      youtube_url: limitedUrl(input.youtube_url),
      recipe_url: limitedUrl(input.recipe_url)
    }
    try {
      const meal = await getDb().callApi<MealItem>('/api/duo/mutate', { action: 'meals/save', id, meal: recipe })
      if (partnership.value?.id !== pid) return null
      mealsList.value = [meal, ...mealsList.value.filter(item => item.id !== meal.id)]
      syncMeals()
      options.broadcastToPartner(current ? 'MEAL_UPDATE' : 'MEAL_ADD', meal)
      options.triggerToast(date ? 'Zaplanowano obiad' : 'Zapisano przepis', { type: 'meals' })
      trackDuoEvent(date ? 'duo_meal_planned' : 'duo_recipe_saved')
      return meal
    } catch (error) {
      options.triggerToast(translateAppError(error, 'Nie zapisano przepisu. Spróbuj ponownie.'), { type: 'warning' })
      return null
    }
  }

  const persistMealUpdate = async (meal: MealItem, updates: Pick<MealItem, 'is_completed' | 'completed_at'>) => {
    try {
      const patch = { ...updates, updated_at: new Date().toISOString() }
      const { error } = await getDb().from('meals').update(patch).eq('id', meal.id)
      if (error) throw error
      if (partnership.value?.id !== meal.partnership_id) return false
      mealsList.value = mealsList.value.map(item => item.id === meal.id ? { ...item, ...patch } : item)
      syncMeals()
      return true
    } catch {
      notifyFailure()
      return false
    }
  }

  const toggleMealCompleted = async (id: string) => {
    const meal = mealsList.value.find(item => item.id === id)
    if (!meal) return false
    const is_completed = !meal.is_completed
    const completed_at = is_completed ? new Date().toISOString() : null
    if (!(await persistMealUpdate(meal, { is_completed, completed_at }))) return false
    options.broadcastToPartner('MEAL_TOGGLE', { id, is_completed, title: meal.title })
    if (is_completed) options.triggerToast('Obiad zjedzony', { type: 'meals' })
    return true
  }

  const deleteMeal = async (id: string) => {
    const pid = partnership.value?.id
    if (!pid || !mealsList.value.some(item => item.id === id && item.partnership_id === pid)) return false
    try {
      const { error } = await getDb().from('meals').delete().eq('id', id)
      if (error) throw error
      if (partnership.value?.id !== pid) return false
      mealsList.value = mealsList.value.filter(item => item.id !== id)
      syncMeals()
      options.triggerToast('Usunięto z planu')
      return true
    } catch {
      notifyFailure()
      return false
    }
  }

  const deleteSavedRecipe = async (recipe: SavedRecipeKey) => {
    const pid = partnership.value?.id
    if (!pid) return false
    const matches = mealsList.value.filter(item => item.partnership_id === pid && matchesRecipe(item, recipe))
    if (!matches.length) return false
    try {
      await getDb().commitSharedBatch('meals', matches.map(item =>
        item.date ? { id: item.id, updates: { is_saved_recipe: false } } : { id: item.id }
      ))
      if (partnership.value?.id !== pid) return false
      const ids = new Set(matches.map(item => item.id))
      mealsList.value = mealsList.value.filter(item => item.date || !ids.has(item.id))
        .map(item => ids.has(item.id) ? { ...item, is_saved_recipe: false } : item)
      syncMeals()
      options.triggerToast('Usunięto przepis z książki')
      return true
    } catch {
      notifyFailure()
      return false
    }
  }

  const addIngredientsToShopping = async (ingredients: MealIngredient[]) => {
    const pid = partnership.value?.id
    if (!pid) return false
    const items: ShoppingItem[] = ingredients.filter(ingredient => ingredient.name?.trim()).map(ingredient => ({
      id: newDocumentId('shop_'),
      partnership_id: pid,
      title: ingredient.name.trim().slice(0, 100),
      category: 'Spożywcze',
      quantity: (ingredient.measure || [ingredient.amount, ingredient.unit].filter(Boolean).join(' ')).slice(0, 30) || null,
      is_completed: false,
      added_by: currentUser.value.id,
      created_at: new Date().toISOString()
    }))
    if (!items.length) return false
    try {
      await getDb().commitSharedBatch('shopping_items', items.map(item => ({ id: item.id, insert: item })))
      if (partnership.value?.id !== pid) return false
      const known = new Set(shoppingItems.value.map(item => item.id))
      shoppingItems.value = [...items.filter(item => !known.has(item.id)), ...shoppingItems.value]
      saveToStorage('duonest_shopping', shoppingItems.value)
      options.triggerToast(`Dodano do zakupów: ${items.length}`, { type: 'shopping' })
      return true
    } catch {
      notifyFailure()
      return false
    }
  }

  const refreshMeals = async () => {
    if (refreshMealsInFlight) return
    const pid = partnership.value?.id
    if (!pid) return
    refreshMealsInFlight = true
    try {
      const { data, error } = await getDb().from('meals').eq('partnership_id', pid).order('date', { ascending: true })
      if (!error && data && partnership.value?.id === pid) {
        mealsList.value = data
        syncMeals()
      }
    } finally {
      refreshMealsInFlight = false
    }
  }

  return { addMeal, toggleMealCompleted, deleteMeal, deleteSavedRecipe, addIngredientsToShopping, refreshMeals }
}
