function notification(title: string, body: string, url: `/tabs/${string}`, category: string) {
  return { title, body, url, category }
}

// Payload flags can decide whether to notify. The push text and route are fixed.
export function formatPartnerAction(action: string, data?: any) {
  switch (action) {
    case 'NUDGE_SEND':
      return notification('Nowy gest', 'Zajrzyj do Gniazdka, żeby go zobaczyć.', '/tabs/nest', 'nudges')
    case 'MOOD_UPDATE':
      return notification('Nowy nastrój', 'W Gniazdku czeka aktualizacja nastroju.', '/tabs/nest', 'mood')
    case 'SHOPPING_ADD':
      return notification('Lista zakupów', 'Na liście zakupów jest nowa pozycja.', '/tabs/shopping', 'shopping')
    case 'SHOPPING_TOGGLE':
      if (!data?.is_completed) return null
      return notification('Lista zakupów', 'Jedna z pozycji została odhaczona.', '/tabs/shopping', 'shopping')
    case 'TASK_ADD':
      return notification('Nowe zadanie', 'Na wspólnej liście czeka nowe zadanie.', '/tabs/tasks', 'tasks')
    case 'TASK_TOGGLE':
      if (!data?.is_completed) return null
      return notification('Zadanie ukończone', 'Zobacz postęp na liście zadań.', '/tabs/tasks', 'tasks')
    case 'EVENT_ADD':
      return notification('Nowy plan', 'W kalendarzu pojawił się nowy plan.', '/tabs/calendar', 'calendar')
    case 'EVENT_UPDATE':
      return notification('Zmiana w kalendarzu', 'Zajrzyj do kalendarza, żeby zobaczyć zmiany.', '/tabs/calendar', 'calendar')
    case 'EVENT_TOGGLE_COMPLETED':
      if (!data?.is_completed) return null
      return notification('Plan zrealizowany', 'Zobacz aktualizację we wspólnym kalendarzu.', '/tabs/calendar', 'calendar')
    case 'WISHLIST_ADD':
      if (data?.is_visible_to_partner === false) return null
      return notification('Lista życzeń', 'Na wspólnej liście czeka nowe życzenie.', '/tabs/wishlist', 'wishlist')
    case 'WISHLIST_UPDATE':
      if (data?.item?.is_visible_to_partner === false || data?.updates?.is_visible_to_partner === false) return null
      return notification('Lista życzeń', 'Zobacz zmiany na wspólnej liście.', '/tabs/wishlist', 'wishlist')
    case 'WISHLIST_TOGGLE':
    case 'WISHLIST_TOGGLE_COMPLETED':
      if (!data?.is_completed || data?.is_visible_to_partner === false) return null
      return notification('Życzenie spełnione', 'Zajrzyj na wspólną listę życzeń.', '/tabs/wishlist', 'wishlist')
    case 'MOVIE_ADD':
      return notification('Kino we dwoje', 'Na liście filmów pojawiła się nowa propozycja.', '/tabs/movies', 'wishlist')
    case 'MOVIE_UPDATE':
      return notification('Kino we dwoje', 'Na liście filmów są zmiany.', '/tabs/movies', 'wishlist')
    case 'MOVIE_TOGGLE_WATCHED':
      if (data?.status !== 'watched') return null
      return notification('Seans odhaczony', 'Zobacz aktualizację na liście filmów.', '/tabs/movies', 'wishlist')
    case 'MILESTONE_CLAIM':
      return notification('Nagroda odblokowana', 'Zobacz nagrodę w Gniazdku.', '/tabs/nest', 'tasks')
    case 'MEAL_ADD':
      return notification('Nowy posiłek', 'W planerze pojawił się nowy posiłek.', '/tabs/meals', 'meals')
    case 'MEAL_UPDATE':
      return notification('Zmiana w planerze posiłków', 'Zobacz zaktualizowany plan posiłków.', '/tabs/meals', 'meals')
    case 'MEAL_TOGGLE':
    case 'MEAL_TOGGLE_COMPLETED':
      if (!data?.is_completed) return null
      return notification('Posiłek odhaczony', 'Zobacz aktualizację w planerze posiłków.', '/tabs/meals', 'meals')
    case 'SAVINGS_GOAL_ADD':
      return notification('Nowy cel oszczędnościowy', 'Zajrzyj do wspólnej skarbonki.', '/tabs/savings', 'savings')
    case 'SAVINGS_CONTRIBUTION_ADD': {
      if (data?.isCompleted) {
        return notification('Cel osiągnięty', 'Zobacz postęp we wspólnej skarbonce.', '/tabs/savings', 'savings')
      }
      const amount = Number(data?.contribution?.amount ?? data?.amount ?? 0)
      if (!(amount > 0 || amount < 0)) return null
      return notification('Nowa operacja w skarbonce', 'Otwórz skarbonkę, żeby zobaczyć szczegóły.', '/tabs/savings', 'savings')
    }
    case 'SAVINGS_GOAL_UPDATE':
      return notification('Zmiana w skarbonce', 'Zobacz aktualizację celu we wspólnej skarbonce.', '/tabs/savings', 'savings')
    case 'DOODLE_SAVE':
      return notification('Nowy rysunek', 'Zobacz w Gniazdku.', '/tabs/nest', 'nudges')
    default:
      return null
  }
}
