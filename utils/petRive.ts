import type { RiveFile } from '@rive-app/canvas-lite'
import { computed, shallowReactive, shallowRef } from 'vue'
import wasmUrl from '@rive-app/canvas-lite/rive.wasm?url'
import fallbackWasmUrl from '@rive-app/canvas-lite/rive_fallback.wasm?url'
import { PET_SPECIES, type PetSpecies } from '~/functions/src/petSpecies'
import { readPetFurColors, type PetFurColors } from '~/functions/src/petWardrobe'
import { usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'
import rabbitPreview from '~/assets/pet-previews/rabbit.webp'
import catPreview from '~/assets/pet-previews/cat.webp'
import dogPreview from '~/assets/pet-previews/dog.webp'
import rabbitHead from '~/assets/pet-previews/rabbit-head.webp'
import catHead from '~/assets/pet-previews/cat-head.webp'
import dogHead from '~/assets/pet-previews/dog-head.webp'

type PetRigManifest = {
  version: string
  shadeMap: [number, number][]
  legacyPalettes: Record<string, string[]>
  legacyStops: Record<string, PetFurColors>
}

const manifestPath = 'pet-wardrobe/runtime/manifest.json'
const manifest = shallowRef<PetRigManifest>()
const rigs = new Map<string, Promise<RiveFile>>()
const palettes = new Map<string, Promise<PetFurColors>>()
let pendingManifest: Promise<PetRigManifest> | undefined
let runtime: Promise<typeof import('@rive-app/canvas-lite')> | undefined
const speciesList = Object.keys(PET_SPECIES) as PetSpecies[]
const bundledPreviews = { rabbit: rabbitPreview, cat: catPreview, dog: dogPreview }
const bundledHeads = { rabbit: rabbitHead, cat: catHead, dog: dogHead }
export const petAppearanceFrames = shallowReactive(new Map<string, string>())

export function rememberPetAppearance(key: string, source: HTMLCanvasElement) {
  if (petAppearanceFrames.has(key)) return
  const preview = document.createElement('canvas')
  preview.width = preview.height = 192
  const context = preview.getContext('2d')
  if (!context) return
  context.drawImage(source, 0, 0, preview.width, preview.height)
  const image = preview.toDataURL('image/webp', .9)
  const oldest = petAppearanceFrames.keys().next().value
  if (petAppearanceFrames.size >= 12 && oldest !== undefined) petAppearanceFrames.delete(oldest)
  petAppearanceFrames.set(key, image)
}

export function loadPetRiveRuntime() {
  runtime ??= import('@rive-app/canvas-lite').then(module => {
    module.RuntimeLoader.setWasmUrl(wasmUrl)
    module.RuntimeLoader.setWasmFallbackUrl(fallbackWasmUrl)
    return module
  })
  return runtime
}

async function fetchPetJson(url: string, cache?: RequestCache) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), cache })
  if (!response.ok) throw new Error('Pet asset could not be loaded')
  return response.json()
}

function parseManifest(value: PetRigManifest) {
  if (!value || typeof value.version !== 'string' || !/^v[1-9]\d{0,7}$/.test(value.version) ||
      value.shadeMap?.length !== 31 || !value.legacyPalettes?.natural ||
      !Array.isArray(value.shadeMap) || !value.shadeMap.every(shade => Array.isArray(shade) && Number.isInteger(shade[0]) &&
        shade[0] >= 0 && shade[0] <= 2 && Number.isFinite(shade[1]) && shade[1] >= 0 && shade[1] <= 1) ||
      !Object.values(value.legacyPalettes).every(colors => Array.isArray(colors) && colors.length === 31 &&
        colors.every(color => typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)))) {
    throw new Error('Invalid pet rig manifest')
  }
  return value
}

function packedColor(color: string) {
  return 0xff000000 + Number.parseInt(color.slice(1), 16)
}

export function usePetRive() {
  const assetUrl = usePetWardrobeAssetUrl()

  function loadPetRigManifest() {
    if (manifest.value) return Promise.resolve(manifest.value)
    pendingManifest ??= fetchPetJson(assetUrl(manifestPath), 'no-store').then(parseManifest).then(value => {
      manifest.value = value
      return value
    }).finally(() => { pendingManifest = undefined })
    return pendingManifest
  }

  function runtimeAsset(path: string) {
    return manifest.value && assetUrl(`pet-wardrobe/runtime/${manifest.value.version}/${path}`)
  }

  function petPreviewUrl(species: PetSpecies, head = false) {
    return runtimeAsset(`${species}${head ? '-head' : ''}.webp`) ?? (head ? bundledHeads : bundledPreviews)[species]
  }

  function legacyFurPreviewUrl(species: PetSpecies, tone?: string) {
    if (!tone || tone === 'natural' || !Object.hasOwn(manifest.value?.legacyPalettes ?? {}, tone)) return
    return runtimeAsset(`fur/${species}-${tone}.webp`)
  }

  async function loadPetRig(species: PetSpecies) {
    await loadPetRigManifest()
    const url = runtimeAsset(`${species}.riv`)!
    const cached = rigs.get(url)
    if (cached) return cached
    const rig = Promise.all([loadPetRiveRuntime(), fetch(url, { signal: AbortSignal.timeout(15_000) }).then(response => {
      if (!response.ok) throw new Error('Pet rig could not be downloaded')
      return response.arrayBuffer()
    })]).then(([{ RiveFile }, buffer]) => new Promise<RiveFile>((resolve, reject) => {
      const file = new RiveFile({
        buffer,
        onLoad: () => {
          // Keep a reference for the cache when the last player closes.
          file.getInstance()
          resolve(file)
        },
        onLoadError: () => reject(new Error('Pet rig could not be loaded'))
      })
      void file.init().catch(reject)
    })).catch(error => {
      rigs.delete(url)
      throw error
    })
    rigs.set(url, rig)
    return rig
  }

  function readPetFurPalette(path: string) {
    const cached = palettes.get(path)
    if (cached) return cached
    const result = fetchPetJson(assetUrl(path)).then(value => {
      const colors = readPetFurColors(value)
      if (!colors) throw new Error('Invalid pet fur colors')
      return colors
    }).catch(error => {
      palettes.delete(path)
      throw error
    })
    if (palettes.size >= 128) {
      const oldest = palettes.keys().next().value
      if (oldest) palettes.delete(oldest)
    }
    palettes.set(path, result)
    return result
  }

  async function resolveFurColors(path?: string, tone?: string, draft?: PetFurColors | null) {
    const data = await loadPetRigManifest()
    const stops = draft === undefined && path ? await readPetFurPalette(path) : draft
    if (!stops) {
      const key = draft !== null && tone && Object.hasOwn(data.legacyPalettes, tone) ? tone : 'natural'
      return data.legacyPalettes[key]!.map(packedColor)
    }
    const rgb = stops.map(color => color.slice(1).match(/[\da-f]{2}/gi)!.map(channel => Number.parseInt(channel, 16)))
    return data.shadeMap.map(([first, ratio]) => {
      const a = rgb[first]!
      const b = rgb[first + 1]!
      const [r, g, blue] = a.map((channel, i) => Math.round(channel + (b[i]! - channel) * ratio))
      return 0xff000000 + r! * 65536 + g! * 256 + blue!
    })
  }

  async function preloadPetRigs(primary: PetSpecies) {
    await loadPetRig(primary).catch(() => undefined)
    await Promise.allSettled(speciesList.filter(species => species !== primary).map(loadPetRig))
  }

  const petPreviewUrls = computed(() => Object.fromEntries(speciesList.map(id => [id, petPreviewUrl(id)])))
  return { loadPetRig, loadPetRigManifest, petPreviewUrl, petPreviewUrls, bundledPreviews, legacyFurPreviewUrl, readPetFurPalette, resolveFurColors, preloadPetRigs }
}
