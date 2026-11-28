import {
  brushOutline, calendarClearOutline, cartOutline, filmOutline, giftOutline,
  happyOutline, heartOutline, homeOutline, listCircle, musicalNotesOutline, pawOutline, restaurantOutline,
  starOutline, trophyOutline, walletOutline, appsOutline, locationOutline
} from 'ionicons/icons'
import type { DuoFeature, NestCard } from './duoPersonalization'

export const FEATURE_DETAILS: Record<DuoFeature | 'drawing', { label: string; icon: string }> = {
  shopping: { label: 'Zakupy', icon: cartOutline },
  tasks: { label: 'Zadania', icon: listCircle },
  meals: { label: 'Obiady', icon: restaurantOutline },
  savings: { label: 'Skarbonki', icon: walletOutline },
  pet: { label: 'Zwierzak', icon: pawOutline },
  calendar: { label: 'Terminarz', icon: calendarClearOutline },
  movies: { label: 'Filmy i seriale', icon: filmOutline },
  wishlist: { label: 'Lista życzeń', icon: giftOutline },
  drawing: { label: 'Dzienny rysunek', icon: brushOutline }
}

export const NEST_CARD_DETAILS: Record<NestCard, { label: string; icon: string; description: string; compact?: true }> = {
  summary: { label: 'Podsumowanie relacji', icon: homeOutline, description: 'Czas razem i poziom Gniazdka' },
  points: { label: 'Punkty', icon: starOutline, description: 'Podział punktów za zadania', compact: true },
  rewards: { label: 'Cele i nagrody', icon: trophyOutline, description: 'Wspólne cele i ich postęp', compact: true },
  mood: { label: 'Nastrój', icon: happyOutline, description: 'Samopoczucie i ostatnia notatka', compact: true },
  music: { label: 'Muzyka', icon: musicalNotesOutline, description: 'Udostępniona aktywność muzyczna', compact: true },
  gestures: { label: 'Drobny gest', icon: heartOutline, description: 'Szybki sposób na okazanie bliskości' },
  today: { label: 'Plan dnia', icon: calendarClearOutline, description: 'Zadania i wydarzenia w tym tygodniu' },
  doodle: { label: 'Rysunki dla siebie nawzajem', icon: brushOutline, description: 'Otrzymany rysunek i miejsce do rysowania dla drugiej osoby' },
  shortcuts: { label: 'Skróty', icon: appsOutline, description: 'Szybki dostęp do wybranych zakładek' },
  location: { label: 'Lokalizacja', icon: locationOutline, description: 'Odległość i ostatnia udostępniona pozycja' }
}
