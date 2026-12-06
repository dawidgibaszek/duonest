const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createCipheriv } = require('node:crypto')
const { processDecryptedHistoryTrip } = require('../utils/locationHistoryCrypto.ts')

// Independent WebCrypto reference for the native wire contract. The application opens native envelopes in the plugin.
async function openEnvelope(uid, trip, key) {
  const secret = await crypto.subtle.importKey('raw', Buffer.from(key.ownerKey, 'base64url'), 'AES-GCM', false, ['decrypt'])
  const additionalData = new TextEncoder().encode(
    `duonest.location.history.v2|${uid}|${trip.tripId}|${trip.owner.keyId}|owner`
  )
  const clear = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: Buffer.from(trip.owner.nonce, 'base64url'), additionalData, tagLength: 128
  }, secret, Buffer.from(trip.owner.ciphertext, 'base64url'))
  return new TextDecoder().decode(clear)
}

function sealedTrip() {
  const uid = 'synthetic-owner'
  const tripId = 'c0d26de8-e519-4dda-89f3-823ff0ef7896'
  const bytes = Buffer.alloc(32, 21)
  const nonce = Buffer.alloc(12, 4)
  const ownerKeyId = Buffer.alloc(16, 5).toString('base64url')
  const start = Date.now() - 150_000
  const points = Array.from({ length: 10 }, (_, index) =>
    [start + index * 10_000, 0, index * 0.00015, 5, 'walking', 0.9]
  )
  const cipher = createCipheriv('aes-256-gcm', bytes, nonce)
  cipher.setAAD(Buffer.from(`duonest.location.history.v2|${uid}|${tripId}|${ownerKeyId}|owner`))
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify({ version: 1, tripId, points })), cipher.final(), cipher.getAuthTag()
  ])
  return {
    uid, start,
    trip: { tripId, owner: { keyId: ownerKeyId, nonce: nonce.toString('base64url'), ciphertext: ciphertext.toString('base64url') } },
    key: { ownerKey: bytes.toString('base64url'), ownerKeyId }
  }
}

test('decrypts and processes an AES-GCM native-format route on the viewing device', async () => {
  const { uid, trip, key, start } = sealedTrip()
  const payload = await openEnvelope(uid, trip, key)
  const route = processDecryptedHistoryTrip(trip.tripId, payload)
  assert.equal(route.startedAt, start)
  assert.equal(route.activity, 'walking')
  assert.ok(route.distanceMeters > 100)
  assert.throws(() => processDecryptedHistoryTrip('other-trip', payload))
})

test('rejects ciphertext replay under another account or trip and detects tampering', async () => {
  const { uid, trip, key } = sealedTrip()
  await assert.rejects(openEnvelope('other-account', trip, key))
  await assert.rejects(openEnvelope(uid, { ...trip, tripId: '6801a5d5-1321-45fc-8bbb-fedf4bc4eae6' }, key))
  await assert.rejects(openEnvelope(uid, trip, { ...key, ownerKey: Buffer.alloc(32, 22).toString('base64url') }))
  const bytes = Buffer.from(trip.owner.ciphertext, 'base64url')
  bytes[0] ^= 1
  trip.owner.ciphertext = bytes.toString('base64url')
  await assert.rejects(openEnvelope(uid, trip, key))
})
