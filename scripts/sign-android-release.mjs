import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const expectedSigner = '6d534d61fb58c2121c2ac9e55d4c8457d81ce29cae89279ad882ddb9e82d1cab'
const onWindows = process.platform === 'win32'

function run(program, args) {
  const result = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  if (result.status !== 0) throw new Error(`${basename(program)} failed during Android signing.`)
  return result.stdout
}

async function readSigningSecret() {
  const chunks = []
  let length = 0
  for await (const chunk of process.stdin) {
    length += chunk.length
    if (length > 65_536) throw new Error('Signing input exceeds Secret Manager limits.')
    chunks.push(chunk)
  }
  let value
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('Expected the Android release secret on standard input.')
  }
  if (value?.alias !== 'duonest-release' || !/^[0-9a-f]{64}$/.test(value.password) ||
      typeof value.pkcs12 !== 'string' || value.pkcs12.length === 0) {
    throw new Error('Unexpected Android signing secret format.')
  }
  return value
}

async function sign() {
  const [input, outputDirectory] = process.argv.slice(2)
  if (!input || !outputDirectory || !process.env.ANDROID_HOME || !process.env.JAVA_HOME) {
    throw new Error('Set ANDROID_HOME and JAVA_HOME and pass the unsigned APK and output directory.')
  }
  const apk = resolve(input)
  const sdk = join(process.env.ANDROID_HOME, 'build-tools', '36.0.0')
  const java = join(process.env.JAVA_HOME, 'bin', onWindows ? 'java.exe' : 'java')
  const apksigner = join(sdk, 'lib', 'apksigner.jar')
  const manifest = run(join(sdk, onWindows ? 'aapt.exe' : 'aapt'), ['dump', 'badging', apk])
  const [, build, version] = /^package: name='com\.belka\.duonest' versionCode='([1-9][0-9]*)' versionName='([0-9]+(?:\.[0-9]+)+)'/.exec(manifest) ?? []
  if (!build || /^application-debuggable/m.test(manifest)) throw new Error('Expected a non-debuggable DuoNest APK.')
  run(join(sdk, onWindows ? 'zipalign.exe' : 'zipalign'), ['-c', '-P', '16', '4', apk])

  const material = await readSigningSecret()
  const directory = await mkdtemp(join(tmpdir(), 'duonest-sign-'))
  const keystore = join(directory, 'release.p12')
  const passfile = join(directory, 'password')
  const artifact = join(directory, 'signed.apk')
  const output = resolve(outputDirectory, `DuoNest-${version}-${build}.apk`)
  try {
    await writeFile(keystore, Buffer.from(material.pkcs12, 'base64'), { flag: 'wx', mode: 0o600 })
    await writeFile(passfile, material.password + '\n', { flag: 'wx', mode: 0o600 })
    run(java, ['-jar', apksigner, 'sign', '--ks', keystore, '--ks-type', 'PKCS12', '--ks-key-alias', material.alias,
      '--ks-pass', `file:${passfile}`, '--out', artifact, apk])
    const verification = run(java, ['-jar', apksigner, 'verify', '--verbose', '--print-certs', artifact])
    const fingerprint = /^Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})/m.exec(verification)?.[1]
    if (fingerprint !== expectedSigner) throw new Error('APK was signed with an unexpected certificate.')
    await mkdir(dirname(output), { recursive: true })
    await copyFile(artifact, output, constants.COPYFILE_EXCL)
    const digest = createHash('sha256').update(await readFile(output)).digest('hex')
    console.log(`Verified ${output} (SHA-256 ${digest})`)
  } finally {
    for (const file of [keystore, passfile, artifact, artifact + '.idsig']) {
      await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error })
    }
    await rmdir(directory)
  }
}

sign().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
