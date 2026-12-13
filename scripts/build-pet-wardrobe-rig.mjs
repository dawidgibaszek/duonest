import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const source = process.argv[2]
if (!source || basename(source) !== 'scene.rml') {
  throw new Error('Usage: node scripts/build-pet-wardrobe-rig.mjs <duonest-pets/scene.rml>')
}

const project = dirname(resolve(source))
const projectName = basename(project)
const asset = { 'duonest-pets': 'bunny-status.riv', 'duonest-cat': 'duonest-cat.riv', 'duonest-dog': 'duonest-dog.riv' }[projectName]
if (!asset) throw new Error('Unknown pet rig project: ' + projectName)
execFileSync('rive', [project, '--verify'], { stdio: 'inherit' })
execFileSync('rive', [project, '--publish=local'], { stdio: 'inherit' })
copyFileSync(join(project, 'build', projectName + '.riv'), new URL('../tools/pet-assets/rigs/' + asset, import.meta.url))
