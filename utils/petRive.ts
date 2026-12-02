import type { RiveFile } from '@rive-app/canvas-lite'
import wasmUrl from '@rive-app/canvas-lite/rive.wasm?url'
import fallbackWasmUrl from '@rive-app/canvas-lite/rive_fallback.wasm?url'
import rabbitRigUrl from '~/assets/bunny-status.riv?url'
import catRigUrl from '~/assets/duonest-cat.riv?url'
import dogRigUrl from '~/assets/duonest-dog.riv?url'
import rabbitPreviewUrl from '~/assets/pet-previews/rabbit.webp?url'
import catPreviewUrl from '~/assets/pet-previews/cat.webp?url'
import dogPreviewUrl from '~/assets/pet-previews/dog.webp?url'
import type { PetSpecies } from '~/functions/src/petSpecies'

const rigUrls = { rabbit: rabbitRigUrl, cat: catRigUrl, dog: dogRigUrl } satisfies Record<PetSpecies, string>
export const petPreviewUrls = { rabbit: rabbitPreviewUrl, cat: catPreviewUrl, dog: dogPreviewUrl } satisfies Record<PetSpecies, string>
const rigs = new Map<PetSpecies, Promise<RiveFile>>()
let runtime: Promise<typeof import('@rive-app/canvas-lite')> | undefined
let previewsStarted = false

export function loadPetRiveRuntime() {
  runtime ??= import('@rive-app/canvas-lite').then(module => {
    module.RuntimeLoader.setWasmUrl(wasmUrl)
    module.RuntimeLoader.setWasmFallbackUrl(fallbackWasmUrl)
    return module
  })
  return runtime
}

export function loadPetRig(species: PetSpecies) {
  const cached = rigs.get(species)
  if (cached) return cached
  const rig = loadPetRiveRuntime().then(({ RiveFile }) => new Promise<RiveFile>((resolve, reject) => {
    const file = new RiveFile({
      src: rigUrls[species],
      onLoad: () => {
        // Keep a reference for the cache when the last player closes.
        file.getInstance()
        resolve(file)
      },
      onLoadError: () => reject(new Error('Pet rig could not be loaded'))
    })
    void file.init().catch(reject)
  })).catch(error => {
    rigs.delete(species)
    throw error
  })
  rigs.set(species, rig)
  return rig
}

export function preloadPetRigs(primary: PetSpecies) {
  if (!previewsStarted) {
    previewsStarted = true
    for (const url of Object.values(petPreviewUrls)) {
      const preview = new Image()
      preview.src = url
    }
  }
  return loadPetRig(primary).catch(() => undefined).then(() =>
    Promise.allSettled((Object.keys(rigUrls) as PetSpecies[])
      .filter(species => species !== primary).map(loadPetRig))
  )
}
