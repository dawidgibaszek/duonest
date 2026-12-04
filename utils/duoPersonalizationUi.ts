import {
  brushOutline, calendarClearOutline, cartOutline, filmOutline, giftOutline,
  happyOutline, heartOutline, homeOutline, listCircle, musicalNotesOutline, pawOutline, restaurantOutline,
  starOutline, trophyOutline, walletOutline, appsOutline, locationOutline
} from 'ionicons/icons'
import type { DuoFeature, NestCard } from './duoPersonalization'

export const FEATURE_DETAILS: Record<DuoFeature, { label: string; icon: string; description: string }> = {
  shopping: { label: 'Zakupy', icon: cartOutline, description: 'Twórzcie wspólną listę i odhaczajcie produkty podczas zakupów.' },
  tasks: { label: 'Zadania', icon: listCircle, description: 'Dzielcie się obowiązkami i zbierajcie punkty za wykonane zadania.' },
  meals: { label: 'Obiady', icon: restaurantOutline, description: 'Planujcie obiady i zapisujcie ulubione przepisy w jednym miejscu.' },
  savings: { label: 'Skarbonki', icon: walletOutline, description: 'Ustalajcie cele oszczędnościowe i zapisujcie wpłaty, by śledzić postępy.' },
  pet: { label: 'Zwierzak', icon: pawOutline, description: 'Karmcie wspólnego zwierzaka, bawcie się z nim i dobierajcie mu ubrania.' },
  calendar: { label: 'Terminarz', icon: calendarClearOutline, description: 'Zapisujcie randki, wizyty i inne wspólne plany w kalendarzu.' },
  movies: { label: 'Filmy i seriale', icon: filmOutline, description: 'Twórzcie wspólną listę filmów i seriali do obejrzenia.' },
  wishlist: { label: 'Lista życzeń', icon: giftOutline, description: 'Zapisujcie pomysły na prezenty i rzeczy, o których marzycie.' },
  drawing: { label: 'Archiwum rysunków', icon: brushOutline, description: 'Wracajcie do wysłanych i otrzymanych rysunków, wybierając dzień w kalendarzu.' }
}

export const NEST_CARD_DETAILS: Record<NestCard, { label: string; icon: string; description: string }> = {
  summary: { label: 'Podsumowanie relacji', icon: homeOutline, description: 'Czas razem i poziom Gniazdka' },
  points: { label: 'Punkty', icon: starOutline, description: 'Podział punktów za zadania' },
  rewards: { label: 'Cele i nagrody', icon: trophyOutline, description: 'Wspólne cele i ich postęp' },
  mood: { label: 'Nastrój', icon: happyOutline, description: 'Samopoczucie i ostatnia notatka' },
  music: { label: 'Muzyka', icon: musicalNotesOutline, description: 'Udostępniona aktywność muzyczna' },
  gestures: { label: 'Drobny gest', icon: heartOutline, description: 'Szybki sposób na okazanie bliskości' },
  today: { label: 'Plan dnia', icon: calendarClearOutline, description: 'Zadania i wydarzenia w tym tygodniu' },
  doodle: { label: 'Rysunki dla siebie nawzajem', icon: brushOutline, description: 'Otrzymany rysunek i miejsce do rysowania dla drugiej osoby' },
  shortcuts: { label: 'Skróty', icon: appsOutline, description: 'Szybki dostęp do wybranych zakładek' },
  location: { label: 'Lokalizacja', icon: locationOutline, description: 'Odległość i ostatnia udostępniona pozycja' }
}
