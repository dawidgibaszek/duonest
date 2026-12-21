const assert = require('node:assert/strict')
const { test } = require('node:test')
const formatter = require('../lib/groqRecipeFormatter')
const external = require('../lib/safeExternalFetch')
const { processRecipeImport } = require('../lib/recipeScraper')

const video = 'https://www.tiktok.com/@kuchnia/video/1234567890123456789'
const shortLink = 'https://vm.tiktok.com/ZTest1/'
const caption = 'Makaron z pomidorami #przepis\nSkładniki:\n200 g makaronu\nPrzygotowanie:\nUgotuj makaron.'

function response(body = '', status = 200, headers = {}) {
  return new Response(body, { status, headers })
}

test('reads the public caption after resolving a short TikTok share URL', async t => {
  const post = { id: video.split('/').pop(), desc: caption, author: { uniqueId: 'kuchnia' } }
  const payload = { __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: post } } } }
  const request = t.mock.method(external, 'fetchPublicUrl', async url => {
    if (url.href === shortLink) return response('', 302, { location: video + '?share=tracking' })
    assert.equal(url.href, video)
    return response('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">' + JSON.stringify(payload) + '</script>')
  })
  const format = t.mock.method(formatter, 'formatRecipeWithGroq', async (recipe, budget) => {
    assert.ok(budget > 0 && budget <= 8500)
    return recipe
  })

  const result = await processRecipeImport(shortLink, true)
  assert.equal(result.success, true)
  assert.equal(result.recipe.recipeUrl, video)
  assert.equal(result.recipe.title, 'Makaron z pomidorami')
  assert.equal(result.recipe.instructions, caption)
  assert.deepEqual(result.recipe.ingredients, [{ name: '200 g makaronu' }])
  assert.equal(request.mock.callCount(), 2)
  assert.equal(format.mock.callCount(), 1)
})

test('uses TikWM without sending a recipe to Groq when consent is absent', async t => {
  t.mock.method(external, 'fetchPublicUrl', async url => {
    if (typeof url !== 'string') return response('', 403)
    if (url.startsWith('https://www.tikwm.com/')) {
      return Response.json({ code: 0, data: { title: caption, cover: '/cover.jpg' } })
    }
    return Response.json({ embed_type: 'video' })
  })
  const format = t.mock.method(formatter, 'formatRecipeWithGroq', async recipe => recipe)
  const result = await processRecipeImport(video)
  assert.equal(result.success, true)
  assert.equal(result.recipe.instructions, caption)
  assert.equal(result.recipe.imageUrl, 'https://www.tikwm.com/cover.jpg')
  assert.equal(format.mock.callCount(), 0)
})

test('reports missing captions when TikWM is throttled and oEmbed only returns a player', async t => {
  t.mock.method(external, 'fetchPublicUrl', async url => {
    if (typeof url !== 'string') return response('', 403)
    if (url.startsWith('https://www.tikwm.com/')) return Response.json({ code: -1, msg: 'Rate limited' })
    return Response.json({ html: '<iframe></iframe>', embed_type: 'video' })
  })
  const format = t.mock.method(formatter, 'formatRecipeWithGroq', async recipe => recipe)
  const result = await processRecipeImport(video)
  assert.equal(result.success, false)
  assert.equal(result.errorCode, 'video_unavailable')
  assert.equal(result.error, 'Sprawdź, czy film jest publiczny i zawiera opis przepisu.')
  assert.equal(format.mock.callCount(), 0)
})
