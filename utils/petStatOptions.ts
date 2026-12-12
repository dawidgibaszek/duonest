import { flashOutline, happyOutline, heartOutline, restaurantOutline, sparklesOutline, waterOutline } from 'ionicons/icons'

export const petStatOptions = [
  { id: 'hunger', label: 'Najedzenie', icon: restaurantOutline, tone: 'peach' },
  { id: 'hydration', label: 'Nawodnienie', icon: waterOutline, tone: 'sky' },
  { id: 'hygiene', label: 'Higiena', icon: sparklesOutline, tone: 'mint' },
  { id: 'happiness', label: 'Szczęście', icon: happyOutline, tone: 'lilac' },
  { id: 'energy', label: 'Energia', icon: flashOutline, tone: 'periwinkle' },
  { id: 'health', label: 'Zdrowie', icon: heartOutline, tone: 'rose' }
] as const
