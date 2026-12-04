const { test } = require('node:test')
const assert = require('node:assert/strict')
const { avatarObjectPath } = require('../lib/profileAvatar')
const { normalizeProfileAvatar } = require('../lib/avatarImage')
const { avatarMimeTypeFromName, isAvatarMimeType } = require('../lib/avatarFormats')
const sharp = require('sharp')

const bucket = 'demo-duonest.firebasestorage.app'
const owner = 'owner-uid'
const path = `avatars/${owner}/avatar.jpg`

function storageUrl(version, name, object) {
  return `https://firebasestorage.googleapis.com/${version}/b/${encodeURIComponent(name)}/o/${encodeURIComponent(object)}?alt=media&token=old-download-token`
}

test('resolves managed avatars and Firebase download URLs saved by previous clients', () => {
  assert.equal(avatarObjectPath(path, owner, bucket), path)
  assert.equal(avatarObjectPath(`gs://${bucket}/${path}`, owner, bucket), path)
  assert.equal(avatarObjectPath(storageUrl('v0', bucket, path), owner, bucket), path)
  assert.equal(avatarObjectPath(storageUrl('v1', bucket, path), owner, bucket), path)
})

test('rejects legacy avatar URLs outside the owner path or configured bucket', () => {
  assert.equal(avatarObjectPath(storageUrl('v0', bucket, path), 'another-uid', bucket), null)
  assert.equal(avatarObjectPath(storageUrl('v0', 'another-bucket', path), owner, bucket), null)
  assert.equal(avatarObjectPath(storageUrl('v0', bucket, `avatars/${owner}/extra/avatar.jpg`), owner, bucket), null)
  const externalUrl = storageUrl('v0', bucket, path).replace('firebasestorage.googleapis.com', 'example.com')
  assert.equal(avatarObjectPath(externalUrl, owner, bucket), null)
})

test('decodes supported raster formats and writes bounded JPEG without metadata', async () => {
  const image = sharp({ create: { width: 1100, height: 24, channels: 3, background: '#ff00ff' } }).withMetadata()
  for (const [format, mime] of [
    ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
    ['avif', 'image/avif'], ['gif', 'image/gif'], ['tiff', 'image/tiff']
  ]) {
    const bytes = await image.clone().toFormat(format).toBuffer()
    const result = await normalizeProfileAvatar(bytes, mime)
    const metadata = await sharp(result).metadata()
    assert.equal(metadata.format, 'jpeg', format)
    assert.equal(metadata.width, 1024, format)
    assert.equal(metadata.exif, undefined, format)
    assert.equal(metadata.icc, undefined, format)
  }
})

test('rejects active formats, mismatched content and incomplete decoded images', async () => {
  for (const name of ['avatar.svg', 'avatar.svgz', 'avatar.html', 'avatar.pdf', 'avatar.jpg.js']) {
    assert.equal(avatarMimeTypeFromName(name), undefined)
  }
  assert.equal(avatarMimeTypeFromName('IMG_1234.HEIC'), 'image/heic')
  assert.equal(avatarMimeTypeFromName('portrait.PNG'), 'image/png')
  assert.equal(isAvatarMimeType('image/svg+xml'), false)
  await assert.rejects(normalizeProfileAvatar(Buffer.from('<svg></svg>'), 'image/png'), { status: 400 })
  await assert.rejects(normalizeProfileAvatar(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg'), { status: 400 })
})

test('rejects compressed photos that exceed the input pixel limit', async () => {
  const image = await sharp({ create: { width: 5001, height: 5000, channels: 3, background: '#ffffff' } }).png().toBuffer()
  await assert.rejects(normalizeProfileAvatar(image, 'image/png'), { status: 400 })
})
