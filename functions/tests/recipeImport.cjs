const assert = require('node:assert/strict')
const { test } = require('node:test')
const { handleMealsImport } = require('../lib/mealsCore')
const { formatRecipeWithGroq } = require('../lib/groqRecipeFormatter')
const external = require('../lib/safeExternalFetch')

test('imports video metadata after a YouTube share link redirects to its video page', async t => {
  const share = 'https://youtu.be/abcd1234'
  const watch = 'https://www.youtube.com/watch?v=abcd1234'
  const image = 'https://i.ytimg.com/vi/abcd1234/hqdefault.jpg'
  const requests = t.mock.method(external, 'fetchPublicUrl', async (url, options) => {
    assert.ok(options.timeoutMs > 0 && options.timeoutMs <= 6000)
    if (url.pathname === '/oembed') {
      assert.equal(url.searchParams.get('url'), share)
      assert.equal(options.maxBytes, 128_000)
      return Response.json({ title: 'Makaron z pomidorami', author_name: 'Kuchnia', thumbnail_url: image })
    }
    assert.equal(options.maxBytes, 2_000_000)
    if (url.href === share) return new Response(null, { status: 302, headers: { location: watch } })
    assert.equal(url.href, watch)
    return new Response('<meta property="og:description" content="Składniki:\n200 g makaronu\nPrzygotowanie:\nUgotuj makaron.">')
  })

  const result = await handleMealsImport({ url: share })
  assert.equal(result.success, true)
  assert.equal(result.recipe.recipeUrl, share)
  assert.equal(result.recipe.title, 'Makaron z pomidorami')
  assert.equal(result.recipe.imageUrl, image)
  assert.deepEqual(result.recipe.ingredients, [{ name: '200 g makaronu' }])
  assert.equal(requests.mock.callCount(), 3)
})

test('keeps available metadata when the YouTube page redirects outside the supported platform', async t => {
  const requests = t.mock.method(external, 'fetchPublicUrl', async url => {
    if (url.pathname === '/oembed') {
      return Response.json({ title: 'Domowa zupa', thumbnail_url: 'data:image/png;base64,abc' })
    }
    return new Response(null, { status: 302, headers: { location: 'https://other.example/recipe' } })
  })

  const result = await handleMealsImport({ url: 'http://www.youtube.com/shorts/abcd1234' })
  assert.equal(result.success, true)
  assert.equal(result.recipe.title, 'Domowa zupa')
  assert.equal(result.recipe.sourceName, 'YouTube Shorts')
  assert.equal(result.recipe.recipeUrl, 'https://www.youtube.com/shorts/abcd1234')
  assert.equal(result.recipe.imageUrl, undefined)
  assert.equal(requests.mock.callCount(), 2)
})

test('keeps a single timeout across website redirects', async t => {
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const requests = t.mock.method(external, 'fetchPublicUrl', async (url, options) => {
    assert.equal(options.timeoutMs, 8000)
    now += 8000
    return new Response(null, { status: 302, headers: { location: '/recipe' } })
  })

  const result = await handleMealsImport({ url: 'https://publisher.example/recipe-link' })
  assert.equal(result.success, false)
  assert.equal(result.errorCode, 'timeout')
  assert.equal(requests.mock.callCount(), 1)
})

test('resolves a relative recipe photo against the final website URL', async t => {
  t.mock.method(external, 'fetchPublicUrl', async url => {
    if (url === 'https://publisher.example/recipe-link') {
      return new Response(null, { status: 302, headers: { location: '/recipes/soup' } })
    }
    assert.equal(url, 'https://publisher.example/recipes/soup')
    return new Response(
      '<meta property="og:title" content="Domowa zupa"><meta property="og:image" content="soup.jpg">',
      { headers: { 'content-type': 'text/html' } }
    )
  })

  const result = await handleMealsImport({ url: 'https://publisher.example/recipe-link' })
  assert.equal(result.success, true)
  assert.equal(result.recipe.imageUrl, 'https://publisher.example/recipes/soup.jpg')
})

test('falls back to the original recipe when the formatter returns an oversized response', async t => {
  const previous = process.env.GROQ_API_KEY
  process.env.GROQ_API_KEY = 'synthetic-key'
  t.after(() => {
    if (previous === undefined) delete process.env.GROQ_API_KEY
    else process.env.GROQ_API_KEY = previous
  })

  const log = t.mock.method(console, 'warn', () => {})
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions')
    assert.equal(options.redirect, 'error')
    return new Response(new Uint8Array(256_001))
  })
  const original = { title: 'Domowa zupa', ingredients: [] }

  assert.equal(await formatRecipeWithGroq(original), original)
  assert.equal(request.mock.callCount(), 2)
  // Failures log the error type without including the provider's raw response.
  assert.deepEqual(log.mock.calls[0].arguments, ['[Groq AI] Attempt failed:', 'Error'])
})
