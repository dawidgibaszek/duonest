import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const source = process.argv[2]
if (!source) throw new Error('Usage: node scripts/build-pet-wardrobe-runtime.mjs <directory containing the three Rive projects>')

const projects = { rabbit: 'duonest-pets', cat: 'duonest-cat', dog: 'duonest-dog' }
const output = new URL('../assets/pet-wardrobe-runtime/', import.meta.url)
const slotCount = 31
// Species-specific artwork shares the existing palette slots. Keep the
// 31-color contract so already released clients can use an updated rig.
const additionalFurColors = {
  rabbit: {},
  cat: {
    12000: 18, 12001: 18, 12002: 18, // Forehead stripes
    12003: 10, 12004: 11, 12005: 10, 12006: 11, // Pointed ears
    12007: 10, 12008: 11 // Curled tail
  },
  dog: {
    12000: 12, // Eye patch
    12001: 2, 12002: 18, 12003: 11, // Right folded ear
    12004: 2, 12005: 18, 12006: 11 // Left folded ear
  }
}

function runtimeScene(original, species) {
  const scene = original.replace(/\r\n/g, '\n')
  const layer = scene.match(/^[ \t]*<StateMachineLayer name="Fur palette">[\s\S]*?<\/StateMachineLayer>\n/m)?.[0]
  if (!layer) throw new Error('The original fur palette state machine layer is missing.')
  const animations = layer.matchAll(/<BlendAnimation1D animationId="([^"]+)" value="(\d+)"/g)
  let runtime = scene.replace(layer, '')
  const palettes = new Map()
  for (const [, id, index] of animations) {
    const animation = runtime.match(new RegExp(`^[ \\t]*<LinearAnimation id="${id}"[^>]*>[\\s\\S]*?<\\/LinearAnimation>\\n`, 'm'))?.[0]
    if (!animation) throw new Error(`The fur palette animation ${id} is missing.`)
    const palette = new Map([...animation.matchAll(/<KeyedObject objectId="0:(60\d\d)"><KeyedProperty property="colorValue"><KeyFrameColor value="(FF[\da-f]{6})"/gi)]
      .map(([, key, color]) => [Number(key), color.toUpperCase()]))
    if (palette.size !== slotCount) throw new Error(`The original fur palette animation ${id} is incomplete.`)
    palettes.set(index, palette)
    runtime = runtime.replace(animation, '')
  }

  function bindFurColor(colorId, slot) {
    const shape = new RegExp(`(<SolidColor[^>]* id="0:${colorId}"[^>]*?)\\s*/>`)
    if (!shape.test(runtime)) throw new Error(`The fur color shape 0:${colorId} is missing in ${species}.`)
    runtime = runtime.replace(shape, `$1><DataBindContext sourcePathIds="0:400-0:${26000 + slot}" propertyKey="37" /></SolidColor>`)
  }

  const properties = []
  for (let slot = 0; slot < slotCount; slot++) {
    const propertyId = `0:${26000 + slot}`
    if (runtime.includes(propertyId)) throw new Error(`Fur property ID ${propertyId} is already in use.`)
    bindFurColor(6000 + slot, slot)
    properties.push(`        <ViewModelPropertyColor name="furColor${slot}" id="${propertyId}" />`)
  }
  for (const [colorId, slot] of Object.entries(additionalFurColors[species])) {
    bindFurColor(colorId, slot)
  }
  const oldProperty = /^[ \t]*<ViewModelPropertyNumber name="furPalette" id="0:421"\s*\/>/m
  const oldDefault = /^[ \t]*<ViewModelInstanceNumber viewModelPropertyId="0:421" propertyValue="(\d+)"\s*\/>/gm
  if (!oldProperty.test(runtime) || !runtime.match(oldDefault)) throw new Error('The original fur palette view model is missing.')
  return runtime.replace(oldProperty, properties.join('\n')).replace(oldDefault, (_, index) => {
    const palette = palettes.get(index)
    if (!palette) throw new Error(`The original view model palette ${index} is missing.`)
    return Array.from({ length: slotCount }, (_, slot) =>
      `            <ViewModelInstanceColor viewModelPropertyId="0:${26000 + slot}" propertyValue="${palette.get(6000 + slot)}" />`).join('\n')
  })
}

function runRive(project, operation) {
  const result = spawnSync('rive', [project, operation], { encoding: 'utf8' })
  for (const line of `${result.stdout ?? ''}\n${result.stderr ?? ''}`.split(/\r?\n/)) {
    if (line && !line.startsWith('Signed in as ')) console.log(line)
  }
  if (result.status !== 0) throw result.error ?? new Error(`Rive failed while running ${operation}.`)
}

const temp = resolve(tmpdir())
const workspace = mkdtempSync(join(temp, 'duonest-rive-'))
try {
  for (const [species, project] of Object.entries(projects)) {
    const input = join(source, project)
    const build = join(workspace, project)
    mkdirSync(build)
    copyFileSync(join(input, 'rive.yaml'), join(build, 'rive.yaml'))
    writeFileSync(join(build, 'scene.rml'), runtimeScene(readFileSync(join(input, 'scene.rml'), 'utf8'), species))
    runRive(build, '--verify')
    runRive(build, '--publish=local')
  }
  mkdirSync(output, { recursive: true })
  for (const [species, project] of Object.entries(projects)) {
    copyFileSync(join(workspace, project, 'build', `${project}.riv`), new URL(`${species}.riv`, output))
  }
} finally {
  if (workspace.startsWith(join(temp, 'duonest-rive-')) && !workspace.slice(temp.length + 1).includes(sep)) {
    rmSync(workspace, { recursive: true, force: true })
  }
}
