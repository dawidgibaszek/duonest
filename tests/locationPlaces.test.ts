import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLocationPlace, maxLocationPlaceAddressLength, type LocationPlace } from '../shared/locationPlaces'

const place: LocationPlace = {
  id: '729be35c-224e-4224-9f31-ec1330953a62',
  name: 'Punkt testowy',
  kind: 'favorite',
  latitude: 52.23,
  longitude: 21.01,
  radius: 150
}

test('stored places can be read with or without an address', () => {
  assert.equal(isLocationPlace(place), true)
  assert.equal(isLocationPlace({ ...place, address: 'Plac Testowy 10, Warszawa' }), true)
})

test('stored places reject empty, invalid or oversized addresses', () => {
  assert.equal(isLocationPlace({ ...place, address: ' ' }), false)
  assert.equal(isLocationPlace({ ...place, address: 12 }), false)
  assert.equal(isLocationPlace({ ...place, address: 'a'.repeat(maxLocationPlaceAddressLength + 1) }), false)
})
