import furPalettes from './petFurPalettes.json'

export const PET_FUR_PALETTES = furPalettes
export type LegacyPetFurTone = keyof typeof furPalettes

export function isLegacyPetFurTone(value: unknown): value is LegacyPetFurTone {
  return typeof value === 'string' && Object.hasOwn(furPalettes, value)
}
