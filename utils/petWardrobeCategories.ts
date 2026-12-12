import {
  colorPaletteOutline, eyeOutline, happyOutline, handLeftOutline, handRightOutline, pawOutline, shirtOutline
} from 'ionicons/icons'
import { PET_WARDROBE_SLOTS, type PetWardrobeSlot } from '~/functions/src/petWardrobe'

function outlineIcon(path: string) {
  return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}
export const petCategoryIcons = {
  pet_fur: colorPaletteOutline,
  pet_headwear: outlineIcon('M6 15.4l1.6-7.1c.2-1 1-1.6 2-1.6h4.8c1 0 1.8.6 2 1.6l1.6 7.1M6.8 12h10.4M6.1 14.1c-2.4.5-3.6 1.2-3.6 2.3C2.5 18 6.7 19 12 19s9.5-1 9.5-2.6c0-1.1-1.2-1.8-3.6-2.3M6 15.4c3.7.9 8.3.9 12 0'),
  pet_eyewear: eyeOutline,
  pet_face: outlineIcon('M6 8.6c2.2-.2 3.8-1.2 6-1.6 2.2.4 3.8 1.4 6 1.6v5.1c0 2.3-3 4-6 4.8-3-.8-6-2.5-6-4.8V8.6ZM6 9H4a2 2 0 0 0-2 2v.7A2.3 2.3 0 0 0 4.3 14H6m12-5h2a2 2 0 0 1 2 2v.7a2.3 2.3 0 0 1-2.3 2.3H18m-9-2.5h6m-6 2.7h6'),
  pet_expression: happyOutline,
  pet_neckwear: outlineIcon('M10.4 13.1a10 10 0 0 1-6.9-3.2L6 5.7c2.9 2.5 8.4 2.5 11.4 0l2.5 4.2a8.5 8.5 0 0 1-3.8 2.5m-5.7.7 1.7-1.7 3 .1 1 1-2.2 1.8-3.5-1.2Zm.4.4-1.7 5.2 3.7 1.1 1.1-5.6m1.5-1.1 4.1 3.7-2.6 2.5-3.3-4'),
  clothes: shirtOutline, pet_left_shoe: pawOutline, pet_right_shoe: pawOutline,
  pet_left_held_item: handLeftOutline, pet_right_held_item: handRightOutline
} satisfies Record<PetWardrobeSlot, string>
export const petCategoryNames = {
  ...PET_WARDROBE_SLOTS, pet_left_held_item: 'Lewa łapka', pet_right_held_item: 'Prawa łapka'
}
