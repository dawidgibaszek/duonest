export const PET_SPECIES = {
  rabbit: {
    label: 'Królik',
    assetFile: 'bunny-status.riv',
    rigPath: 'pet-wardrobe/rig/bunny-v13.riv',
    artboard: 'Briar',
    stateMachine: 'Briar Care'
  },
  cat: {
    label: 'Kot',
    assetFile: 'duonest-cat.riv',
    rigPath: 'pet-wardrobe/rig/duonest-cat.riv',
    artboard: 'Briar',
    stateMachine: 'Briar Care'
  },
  dog: {
    label: 'Pies',
    assetFile: 'duonest-dog.riv',
    rigPath: 'pet-wardrobe/rig/duonest-dog.riv',
    artboard: 'Briar',
    stateMachine: 'Briar Care'
  }
} as const

export type PetSpecies = keyof typeof PET_SPECIES
export const DEFAULT_PET_SPECIES: PetSpecies = 'rabbit'
export type PetSpeciesOption = { id: PetSpecies; label: string }

export function isPetSpecies(value: unknown): value is PetSpecies {
  return typeof value === 'string' && Object.hasOwn(PET_SPECIES, value)
}

export function resolvePetSpecies(value: unknown): PetSpecies {
  return isPetSpecies(value) ? value : DEFAULT_PET_SPECIES
}

export function listPetSpecies(): PetSpeciesOption[] {
  return (Object.keys(PET_SPECIES) as PetSpecies[]).map(id => ({ id, label: PET_SPECIES[id].label }))
}
