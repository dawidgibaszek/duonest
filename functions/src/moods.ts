export const MOOD_CHOICES = [
  { id: 'happy', label: 'Radość' },
  { id: 'calm', label: 'Spokój' },
  { id: 'excited', label: 'Ekscytacja' },
  { id: 'tender', label: 'Czułość' },
  { id: 'sad', label: 'Smutek' },
  { id: 'angry', label: 'Złość' },
  { id: 'afraid', label: 'Lęk' },
  { id: 'ashamed', label: 'Wstyd' }
] as const

export type MoodId = typeof MOOD_CHOICES[number]['id']

type MoodDisplay = { label: string; face: MoodId | null }
const legacyMoods = new Map<string, MoodDisplay>([
  ['great', { label: 'Świetny nastrój', face: 'happy' }],
  ['loved', { label: 'Bliskość', face: 'tender' }],
  ['romantic', { label: 'Romantycznie', face: 'tender' }],
  ['cozy', { label: 'Przytulnie', face: 'calm' }],
  ['tired', { label: 'Zmęczenie', face: null }],
  ['stressed', { label: 'Potrzeba wsparcia', face: null }]
])

export function moodDisplay(id?: string | null): MoodDisplay {
  const choice = MOOD_CHOICES.find(mood => mood.id === id)
  if (choice) return { label: choice.label, face: choice.id }
  return legacyMoods.get(id ?? '') ?? { label: 'Brak informacji o nastroju', face: null }
}
