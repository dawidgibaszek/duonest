import type { Firestore, Transaction, DocumentSnapshot } from 'firebase-admin/firestore'
import type { RequestHandler } from 'express'
import { calculatePetCare, getPetStatus, type PetCareState } from './petCare'
import { PET_SPECIES, resolvePetSpecies } from './petSpecies'
import { DuoDataError, requirePartnership } from './partnershipAccess'

export const MAX_PET_WIDGET_REQUEST_BYTES = 550_000
const MAX_PORTRAIT_LENGTH = 512_000

function appearance(nest: DocumentSnapshot) {
  const state = nest.get('pet_care') as PetCareState | undefined
  const species = resolvePetSpecies(state?.species)
  const revision = nest.get('pet_wardrobe_revision') ?? 0
  return { state, species, revision }
}

export async function readPetWidget(tx: Transaction, nest: DocumentSnapshot, profile: DocumentSnapshot) {
  const { state, species, revision } = appearance(nest)
  const features = profile.get('enabled_features')
  if (!state || Array.isArray(features) && !features.includes('pet')) return { pet: null, portrait: null }
  const status = getPetStatus(calculatePetCare(state, Date.now()).stats, state.sleeping)
  const name = nest.get('pet_name')
  const sleeping = Boolean(state.sleeping)
  const pose = await tx.get(nest.ref.collection('widget_pet_portraits').doc(sleeping ? 'asleep' : 'awake'))
  const matched = pose.get('species') === species && pose.get('revision') === revision
  return {
    pet: {
      name: (typeof name === 'string' && name.trim()) || PET_SPECIES[species].label,
      mood: status.label, animation: status.mood, sleeping, species, revision
    },
    portrait: matched ? { key: pose.get('key'), image: pose.get('image') } : null
  }
}

export function publishPetWidgetPortrait(db: Firestore): RequestHandler {
  return async (req, res) => {
    const user = (req as typeof req & { user: { uid: string } }).user
    const { partnershipId, species, revision, catalogRevision, sleeping, image } = req.body ?? {}
    if (typeof partnershipId !== 'string' || typeof species !== 'string' ||
        !Number.isSafeInteger(revision) || revision < 0 || typeof sleeping !== 'boolean' ||
        (catalogRevision !== undefined && (!Number.isSafeInteger(catalogRevision) || catalogRevision < 0)) ||
        typeof image !== 'string' || image.length > MAX_PORTRAIT_LENGTH || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
      return res.status(400).json({ error: 'invalid_pet_portrait' })
    }
    const png = Buffer.from(image, 'base64')
    if (png.length < 33 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
        png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== 384 || png.readUInt32BE(20) !== 384) {
      return res.status(400).json({ error: 'invalid_pet_portrait' })
    }
    try {
      const saved = await db.runTransaction(async tx => {
        const access = await requirePartnership(tx, db, user.uid)
        if (access.partnershipId !== partnershipId) throw new DuoDataError(403, 'Brak dostępu do zwierzaka.')
        const state = access.partnership.pet_care as PetCareState | undefined
        if (!state || resolvePetSpecies(state.species) !== species ||
            (access.partnership.pet_wardrobe_revision ?? 0) !== revision) return false
        const pose = sleeping ? 'asleep' : 'awake'
        const ref = db.collection('partnerships').doc(partnershipId).collection('widget_pet_portraits').doc(pose)
        const [existing, catalog] = await Promise.all([
          tx.get(ref), catalogRevision === undefined ? undefined : tx.get(db.doc('pet_wardrobe_meta/catalog'))
        ])
        if (catalog && (catalog.get('revision') ?? 0) !== catalogRevision) return false
        const baseKey = `remote:${species}:${revision}:${pose}`
        const key = catalogRevision === undefined ? baseKey : `${baseKey}:${catalogRevision}`
        const existingKey = existing.get('key') as string | undefined
        if (existingKey === key || (catalogRevision === undefined && existingKey?.startsWith(`${baseKey}:`))) return true
        tx.set(ref, { key, species, revision, image })
        return true
      })
      return res.json({ saved })
    } catch (error) {
      if (error instanceof DuoDataError) return res.status(error.status).json({ error: 'widget_access_denied' })
      return res.status(503).json({ error: 'widget_unavailable' })
    }
  }
}
