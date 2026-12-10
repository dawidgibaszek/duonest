import { initializeDuoAnalytics, trackDuoScreen } from '~/composables/useDuoAnalytics'

const screens: Record<string, string> = {
  '/welcome': 'welcome', '/login': 'login', '/register': 'register', '/verify-email': 'verify_email',
  '/zasady-spolecznosci': 'community_terms', '/pairing': 'pairing', '/onboarding': 'onboarding',
  '/tabs/nest': 'nest', '/tabs/daily': 'daily', '/tabs/leisure': 'leisure', '/tabs/shopping': 'shopping', '/tabs/tasks': 'tasks',
  '/tabs/meals': 'meals', '/tabs/savings': 'savings', '/tabs/calendar': 'calendar',
  '/tabs/movies': 'movies', '/tabs/wishlist': 'wishlist', '/tabs/drawing': 'drawing'
}

export default defineNuxtPlugin(() => {
  void initializeDuoAnalytics()
  const router = useRouter()
  const report = ({ path, query }: Pick<typeof router.currentRoute.value, 'path' | 'query'>) => {
    const name = path === '/tabs/tasks' && query.view === 'pet' ? 'pet' : screens[path]
    trackDuoScreen(name)
  }
  router.afterEach((to, _from, failure) => { if (!failure) report(to) })
  report(router.currentRoute.value)
})
