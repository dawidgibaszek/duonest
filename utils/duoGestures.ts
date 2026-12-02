export interface DuoGesturePreset {
  id: 'hug' | 'kiss' | 'anger' | 'tea' | 'love' | 'massage'
  title: string
  defaultMsg: string
}

export const DUO_GESTURE_PRESETS: DuoGesturePreset[] = [
  {
    id: 'hug',
    title: 'Uścisk',
    defaultMsg: 'Przytulam Cię!'
  },
  {
    id: 'kiss',
    title: 'Buziak',
    defaultMsg: 'Buziak dla Ciebie!'
  },
  {
    id: 'anger',
    title: 'Złość',
    defaultMsg: 'Potrzebuję chwili.'
  },
  {
    id: 'love',
    title: 'Kocham Cię',
    defaultMsg: 'Kocham Cię'
  },
  {
    id: 'massage',
    title: 'Masaż',
    defaultMsg: 'Masz ochotę na masaż?'
  }
]

const GESTURE_BY_ID = new Map<string, DuoGesturePreset>(
  DUO_GESTURE_PRESETS.map(preset => [preset.id, preset])
)
// Older apps and saved history can still send or display tea.
GESTURE_BY_ID.set('tea', {
  id: 'tea',
  title: 'Herbatka',
  defaultMsg: 'Herbatka dla Ciebie!'
})

export function getDuoGestureMeta(type?: string | null): {
  id: string
  title: string
  defaultMsg: string
} {
  const normalized = String(type || '').toLowerCase().trim()
  const found = GESTURE_BY_ID.get(normalized)
  if (found) return found
  return {
    id: normalized || 'love',
    title: 'Drobny gest',
    defaultMsg: 'Myślę o Tobie!'
  }
}

export function formatNudgeDateTime(iso?: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}
