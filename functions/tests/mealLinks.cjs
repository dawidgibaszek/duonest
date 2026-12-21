const assert = require('node:assert/strict')
const { test } = require('node:test')
const { httpUrl } = require('../lib/httpUrl')
const { saveMealRecipe } = require('../lib/mealMutations')

test('recipe and music URLs support absolute HTTP links and preserve encoded parameters', () => {
  for (const url of [
    'http://example.test/recipes/soup',
    'https://www.youtube.com/watch?v=recipe&list=cooking',
    'https://www.last.fm/music/Artist/_/Track',
    'https://open.spotify.com/track/1',
    'https://music.apple.com/pl/song/track/1',
    'https://music.youtube.com/watch?v=track',
    'https://listen.tidal.com/track/1'
  ]) assert.equal(httpUrl(url), url)
  assert.equal(httpUrl('  HTTPS://example.test/recipe card?q=a%26b  '), 'https://example.test/recipe%20card?q=a%26b')
})

test('URL validation excludes non-web URLs, credentials, malformed and oversized links', () => {
  for (const url of [
    undefined, 7, '', '/recipes/1', '//example.test/recipes/1', 'file:///recipe.pdf', 'mailto:kitchen@example.test',
    'https://', 'https://author:password@example.test/recipe', 'https:\\example.test', 'https://example.test/a\nb',
    'https://example.test/' + 'a'.repeat(2048)
  ]) assert.equal(httpUrl(url), undefined)
})

test('meal saves validate all three URL fields and preserve recipes without links', async () => {
  const ref = {}
  const writes = []
  const db = { collection: () => ({ doc: () => ref }) }
  const tx = { get: async () => ({ data: () => undefined }), set: (...args) => writes.push(args) }
  const access = { partnershipId: 'couple', profileId: 'person' }
  const payload = { partnership_id: 'couple', title: 'Zupa', source: 'import', ingredients: [] }
  const save = extra => saveMealRecipe(tx, db, access, 'recipe', { ...payload, ...extra }, '2026-12-21T12:00:00.000Z')

  for (const field of ['recipe_url', 'youtube_url', 'image_url']) {
    await assert.rejects(save({ [field]: 'file:///recipe.pdf' }), { status: 400 })
  }
  assert.equal(writes.length, 0)
  const empty = await save({})
  assert.equal(empty.recipe_url, '')
  assert.equal(empty.youtube_url, '')
  assert.equal(empty.image_url, '')
  const saved = await save({
    recipe_url: ' https://example.test/soup ',
    youtube_url: 'https://youtu.be/recipe',
    image_url: 'https://example.test/soup photo.jpg'
  })
  assert.equal(saved.recipe_url, 'https://example.test/soup')
  assert.equal(saved.youtube_url, 'https://youtu.be/recipe')
  assert.equal(saved.image_url, 'https://example.test/soup%20photo.jpg')
  assert.equal(writes.length, 2)
})
