// Helper to format partner actions into Polish titles, bodies, and URLs
import { resolveGrammaticalGender, v } from './duoGrammar'
import { moodDisplay } from './moods'

export function formatPartnerAction(
  action: string,
  data: any,
  senderName: string,
  senderGender?: string | null,
  senderGrammar?: string | null
): { title: string; body: string; url: string; category: string } | null {
  const g = resolveGrammaticalGender(senderGender, senderGrammar)
  const defaultTitle = g === 'female' ? 'Twoja partnerka' : (g === 'neutral' || g === 'impersonal') ? 'Osoba partnerska' : 'Twój partner'
  const name = senderName || defaultTitle
  const verbGrammar = !senderName && g === 'neutral' ? 'impersonal' : g

  const subjectVerb = (verb: string) => {
    const inflected = v(verb, verbGrammar)
    return verbGrammar === 'impersonal'
      ? inflected.charAt(0).toUpperCase() + inflected.slice(1)
      : `${name} ${inflected}`
  }

  switch (action) {
    case 'NUDGE_SEND': {
      const type = String(data?.nudge_type || 'love').toLowerCase()
      const message = typeof data?.message === 'string' ? data.message.trim().slice(0, 140) : ''
      let label = 'Drobny gest'
      if (type === 'anger') label = 'Złość'
      else if (/hug|przytulas/.test(type)) label = 'Uścisk'
      else if (/kiss|buziak/.test(type)) label = 'Buziak'
      else if (/tea|herbat/.test(type)) label = 'Herbatka'
      else if (/massage|masa[żz]/.test(type)) label = 'Masaż'
      else if (/love|kocham/.test(type)) label = 'Kocham Cię'
      else if (/touch|puk/.test(type)) label = 'Puknięcie'
      else if (/miss|tęsk/.test(type)) label = 'Tęsknię'
      const sender = senderName.trim()
      return {
        title: sender ? `${label} - ${sender}` : label,
        body: message === label ? '' : message,
        url: '/tabs/nest',
        category: 'nudges'
      }
    }

    case 'MOOD_UPDATE': {
      const { label } = moodDisplay(data?.mood)
      const note = data?.note ? ` („${data.note}”)` : ''
      return {
        title: `${subjectVerb('zaktualizował')} nastrój`,
        body: `Aktualny nastrój: ${label}${note}`,
        url: '/tabs/nest',
        category: 'mood'
      }
    }

    case 'SHOPPING_ADD': {
      const itemName = data?.title || data?.name || 'nową pozycję'
      return {
        title: `Lista zakupów`,
        body: `${subjectVerb('dodał')} do listy: ${itemName}`,
        url: '/tabs/shopping',
        category: 'shopping'
      }
    }

    case 'SHOPPING_TOGGLE': {
      if (data?.is_completed) {
        const itemName = data?.title || data?.name || 'pozycję'
        return {
          title: `Zakupy we dwoje`,
        body: `${subjectVerb('kupił')} i ${v('odhaczył', verbGrammar)}: ${itemName}`,
          url: '/tabs/shopping',
          category: 'shopping'
        }
      }
      return null
    }

    case 'TASK_ADD': {
      const taskTitle = data?.title || 'nowe zadanie'
      const pts = data?.points ? ` (+${data.points} pkt)` : ''
      return {
        title: `Nowy obowiązek domowy`,
        body: `${subjectVerb('dodał')} zadanie: ${taskTitle}${pts}`,
        url: '/tabs/tasks',
        category: 'tasks'
      }
    }

    case 'TASK_TOGGLE': {
      if (data?.is_completed) {
        const taskTitle = data?.title || 'zadanie'
        const pts = data?.points ? ` (+${data.points} pkt)` : ''
        return {
          title: `Zadanie ukończone!`,
          body: `${subjectVerb('zrealizował')}: ${taskTitle}${pts}!`,
          url: '/tabs/tasks',
          category: 'tasks'
        }
      }
      return null
    }

    case 'EVENT_ADD': {
      const evtTitle = data?.title || 'wspólne plany'
      return {
        title: `Wspólny terminarz`,
        body: `${subjectVerb('zaplanował')}: ${evtTitle}`,
        url: '/tabs/calendar',
        category: 'calendar'
      }
    }

    case 'EVENT_UPDATE': {
      const evtTitle = data?.updates?.title || 'wspólny plan'
      return {
        title: `Wspólny terminarz`,
        body: `${subjectVerb('zmienił')} szczegóły planu: ${evtTitle}`,
        url: '/tabs/calendar',
        category: 'calendar'
      }
    }

    case 'EVENT_TOGGLE_COMPLETED': {
      if (data?.is_completed) {
        const evtTitle = data?.title || 'plan'
        return {
          title: `Plan zrealizowany!`,
          body: `${subjectVerb('oznaczył')} plan jako zrealizowany: ${evtTitle}`,
          url: '/tabs/calendar',
          category: 'calendar'
        }
      }
      return null
    }

    case 'WISHLIST_ADD': {
      if (data?.is_visible_to_partner === false) return null
      const wishTitle = data?.title || 'nowe marzenie'
      return {
        title: `Wishlista i marzenia`,
        body: `${subjectVerb('dodał')} nowe marzenie: ${wishTitle}`,
        url: '/tabs/wishlist',
        category: 'wishlist'
      }
    }

    case 'WISHLIST_UPDATE': {
      if (data?.item?.is_visible_to_partner === false || data?.updates?.is_visible_to_partner === false) return null
      const wishTitle = data?.updates?.title || data?.item?.title || 'marzenie'
      return {
        title: `Wishlista i marzenia`,
        body: `${subjectVerb('zaktualizował')} marzenie: ${wishTitle}`,
        url: '/tabs/wishlist',
        category: 'wishlist'
      }
    }

    case 'WISHLIST_TOGGLE':
    case 'WISHLIST_TOGGLE_COMPLETED': {
      if (data?.is_visible_to_partner === false) return null
      if (data?.is_completed) {
        const wishTitle = data?.title || 'marzenie'
        return {
          title: `Marzenie spełnione!`,
          body: `${subjectVerb('spełnił')} Wasze marzenie: ${wishTitle}!`,
          url: '/tabs/wishlist',
          category: 'wishlist'
        }
      }
      return null
    }

    case 'MOVIE_ADD': {
      const movieTitle = data?.title || 'nowy seans'
      return {
        title: `Kino we dwoje`,
        body: `${subjectVerb('dodał')} do listy filmów: ${movieTitle}`,
        url: '/tabs/movies',
        category: 'wishlist'
      }
    }

    case 'MOVIE_UPDATE': {
      const movieTitle = data?.title || 'listę filmów'
      return {
        title: `Kino we dwoje`,
        body: `${subjectVerb('zaktualizował')} film: ${movieTitle}`,
        url: '/tabs/movies',
        category: 'wishlist'
      }
    }

    case 'MOVIE_TOGGLE_WATCHED': {
      if (data?.status === 'watched') {
        const movieTitle = data?.title || 'seans'
        return {
          title: `Obejrzane we dwoje!`,
          body: `${subjectVerb('oznaczył')} film jako obejrzany: ${movieTitle}`,
          url: '/tabs/movies',
          category: 'wishlist'
        }
      }
      return null
    }

    case 'MILESTONE_CLAIM': {
      const milestoneTitle = data?.title || 'wspólny cel'
      return {
        title: `Nagroda odblokowana!`,
        body: `${subjectVerb('odebrał')} Wasz cel: ${milestoneTitle}!`,
        url: '/tabs/nest',
        category: 'tasks'
      }
    }

    case 'MEAL_ADD': {
      const mealTitle = data?.titlePl || data?.title || 'nowy posiłek'
      return {
        title: `Planer obiadów`,
        body: `${subjectVerb('zaplanował')} obiad: ${mealTitle}`,
        url: '/tabs/meals',
        category: 'meals'
      }
    }

    case 'MEAL_UPDATE': {
      const mealTitle = data?.titlePl || data?.title || 'posiłek'
      return {
        title: `Planer obiadów`,
        body: `${subjectVerb('zaktualizował')} obiad: ${mealTitle}`,
        url: '/tabs/meals',
        category: 'meals'
      }
    }

    case 'MEAL_TOGGLE':
    case 'MEAL_TOGGLE_COMPLETED': {
      if (data?.is_completed) {
        const mealTitle = data?.titlePl || data?.title || 'dzisiejszy obiad'
        return {
          title: `Smacznego! Obiad gotowy`,
          body: `${subjectVerb('oznaczył')} obiad „${mealTitle}” jako zjedzony!`,
          url: '/tabs/meals',
          category: 'meals'
        }
      }
      return null
    }

    case 'SAVINGS_GOAL_ADD': {
      const goalTitle = data?.title || 'nowy cel'
      const target = data?.target_amount ? ` (${data.target_amount} zł)` : ''
      return {
        title: `Nowa skarbonka!`,
        body: `${subjectVerb('utworzył')} cel: ${goalTitle}${target}`,
        url: '/tabs/savings',
        category: 'savings'
      }
    }

    case 'SAVINGS_CONTRIBUTION_ADD': {
      const goalTitle = data?.goalTitle || data?.title || 'wspólny cel'
      const amount = Number(data?.contribution?.amount ?? data?.amount ?? 0)
      const isCompleted = Boolean(data?.isCompleted)
      const newCurrent = data?.newCurrentAmount !== undefined ? ` (uzbierano ${data.newCurrentAmount} zł)` : ''

      if (isCompleted) {
        return {
          title: `Cel zrealizowany!`,
          body: `Gratulacje! Razem osiągnęliście cel: ${goalTitle}!`,
          url: '/tabs/savings',
          category: 'savings'
        }
      }

      if (amount > 0) {
        return {
          title: `Wpłata do skarbonki!`,
          body: `${subjectVerb('dorzucił')} +${amount} zł na cel: ${goalTitle}${newCurrent}`,
          url: '/tabs/savings',
          category: 'savings'
        }
      } else if (amount < 0) {
        return {
          title: `Wypłata ze skarbonki`,
          body: `${subjectVerb('wypłacił')} ${Math.abs(amount)} zł ze skarbonki: ${goalTitle}`,
          url: '/tabs/savings',
          category: 'savings'
        }
      }
      return null
    }

    case 'SAVINGS_GOAL_UPDATE': {
      const goalTitle = data?.updates?.title || data?.title || 'skarbonkę'
      return {
        title: `Skarbonka zaktualizowana`,
        body: `${subjectVerb('zaktualizował')} cel: ${goalTitle}`,
        url: '/tabs/savings',
        category: 'savings'
      }
    }

    case 'DOODLE_SAVE':
      return {
        title: 'Rysunek dla Ciebie',
        body: 'W Gniazdku czeka na Ciebie rysunek.',
        url: '/tabs/nest',
        category: 'nudges'
      }

    default:
      return null
  }
}
