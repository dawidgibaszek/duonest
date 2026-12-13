const assert = require('node:assert/strict')
const { test } = require('node:test')
const fetcher = require('../lib/safeExternalFetch')
const { parseProductPage, processScrape } = require('../lib/wishlistScraper')

const page = 'https://store.example/products/red-shoes'
const json = (body, type = 'application/ld+json') =>
  `<script data-test="product" TYPE='${type}'>${JSON.stringify(body)}</script>`

test('prefers the main product and resolves named offer and image metadata', () => {
  const result = parseProductPage('<meta content="/assets/store-logo.svg" property="og:image">' + json({
    '@graph': [
      { '@type': 'Product', name: 'Socks', url: '/products/socks', image: '/socks.jpg', offers: { price: 5 } },
      { '@type': 'WebPage', mainEntity: { '@id': '#main' } },
      { '@type': ['Thing', 'https://schema.org/Product'], '@id': '#main', name: 'Red Shoes',
        image: { '@id': '#photo' }, offers: [{ '@id': '#offer' }] },
      { '@type': 'ImageObject', '@id': '#photo', contentUrl: '../red.avif' },
      { '@type': 'Offer', '@id': '#offer', priceSpecification: { price: '1.299,90', priceCurrency: 'EUR' } }
    ]
  }), page)
  assert.equal(result.title, 'Red Shoes')
  assert.equal(result.price, '1299.90')
  assert.equal(result.currency, 'EUR')
  assert.equal(result.imageUrl, 'https://store.example/red.avif')
})

test('reads text microdata and the highest resolution matching gallery photo', () => {
  const result = parseProductPage(`
    <h1>Red Shoes</h1>
    <span itemprop='price'>1&nbsp;299,50 zł</span>
    <img alt="Shoes" DATA-SRCSET="small.webp 300w, large.webp 1200w" class="product-gallery" src="/placeholder.svg">
  `, page)
  assert.equal(result.price, '1299.50')
  assert.equal(result.currency, 'PLN')
  assert.equal(result.imageUrl, 'https://store.example/products/large.webp')
})

test('reads the matching hydrated product rather than the first price in the store state', () => {
  const result = parseProductPage('<h1>Red Shoes</h1>' + json({
    props: { recommended: { title: 'Socks', images: ['/socks.webp'], price: 5 },
      selected: { title: 'Red Shoes', featuredImage: { url: '/new-red.webp' }, currentPrice: { amount: '59.95', currencyCode: 'CAD' } } }
  }, 'application/json'), page)
  assert.equal(result.price, '59.95')
  assert.equal(result.currency, 'CAD')
  assert.equal(result.imageUrl, 'https://store.example/new-red.webp')
})

test('resolves a redirected Shopify variant using its price and image', async t => {
  const input = 'https://short.example/red-shoes'
  const variant = page + '?variant=123'
  const fetch = t.mock.method(fetcher, 'fetchPublicUrl', async url => {
    if (String(url) === input) return new Response('', { status: 302, headers: { location: variant } })
    if (String(url) === variant) {
      return new Response('<h1>Red Shoes</h1><script>Shopify.shop = "store"; Shopify.currency = {"active":"GBP"};</script>')
    }
    assert.equal(String(url), page + '.js')
    return Response.json({ title: 'Red Shoes', price: 1000, featured_image: '/main.jpg',
      variants: [{ id: 123, price: 2500, featured_image: { src: '/variant.jpg' } }] })
  })

  const result = await processScrape(input)
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(result.data.price, '25.00')
  assert.equal(result.data.currency, 'GBP')
  assert.equal(result.data.image_url, 'https://store.example/variant.jpg')
  assert.equal(result.data.url, input)
})

test('leaves unavailable fields empty and does not return the store logo as a product photo', async t => {
  t.mock.method(fetcher, 'fetchPublicUrl', async () => new Response('<h1>Red Shoes</h1><meta property="og:image" content="/assets/logo.png">'))
  const result = await processScrape(page)
  assert.equal(result.data.title, 'Red Shoes')
  assert.equal(result.data.price, null)
  assert.equal(result.data.image_url, null)
  assert.ok(result.notice)
})

test('rejects local hosts before making a request or returning an image', async t => {
  assert.equal(parseProductPage(
    '<meta property="og:image" content="http://localhost/photo.jpg">',
    page
  ).imageUrl, null)
  const fetch = t.mock.method(fetcher, 'fetchPublicUrl', async () => {
    throw new Error('A local host must never be fetched')
  })
  for (const url of ['http://localhost/item', 'http://store.internal/item', 'http://192.168.1.1/item']) {
    const result = await processScrape(url)
    assert.equal(result.success, false)
  }
  assert.equal(fetch.mock.callCount(), 0)
})
