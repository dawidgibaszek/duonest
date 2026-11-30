import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const source = process.argv[2]
if (!source || basename(source) !== 'scene.rml') {
  throw new Error('Usage: node scripts/build-pet-wardrobe-rig.mjs <duonest-pets/scene.rml>')
}

const project = dirname(resolve(source))
execFileSync('rive', [project, '--verify'], { stdio: 'inherit' })
execFileSync('rive', [project, '--publish=local'], { stdio: 'inherit' })
copyFileSync(join(project, 'build', 'duonest-pets.riv'), new URL('../assets/bunny-status.riv', import.meta.url))
