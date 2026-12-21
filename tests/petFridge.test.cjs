const { test } = require('node:test')
const assert = require('node:assert/strict')
const { origin, demoOnly, login } = require('./demoBrowser.cjs')

test('a confirmed food purchase is usable without a Firestore snapshot', demoOnly, async t => {
  const page = await login(t, { width: 360, height: 800 })
  await page.locator('#tab-btn-pet').click()
  await page.locator('button[aria-label="Jadalnia"]').click()

  // Only HTTP sees the purchase. Firestore keeps the previous demo data.
  const purchases = []
  const inventory = { pet_inventory_revision: 1001, pet_wallet: { coins: 40, diamonds: 2 }, pet_food_stock: {} }
  await page.route(origin + '/api/duo/mutate', route => {
    const request = route.request().postDataJSON()
    if (request.action === 'pet/fridge') {
      return route.fulfill({ json: {
        species: 'rabbit', inventory,
        items: [{ id: 'fruit', label: 'Jabłko', image: null, priceCoins: 3, effects: { hunger: 5 } }]
      } })
    }
    if (request.action !== 'pet/buy-food') return route.fallback()
    purchases.push(request.quantity)
    return route.fulfill({ json: { inventory: {
      pet_inventory_revision: 1002, pet_wallet: { coins: 31, diamonds: 2 }, pet_food_stock: { fruit: 3 }
    } } })
  })
  await page.locator('.briar-fridge').click()
  await page.locator('.fridge-stepper input').fill('3')
  await page.locator('.fridge-item .fridge-action').click()
  const confirmation = page.locator('.fridge-purchase')
  await confirmation.waitFor()
  assert.deepEqual(purchases, [3])
  assert.equal(await page.locator('.fridge-count').textContent(), '3')
  assert.equal((await page.locator('.fridge-balance').textContent()).trim(), '31')
  await confirmation.click()
  const portion = page.locator('.fridge-action.is-stock')
  await portion.waitFor()
  assert.equal(await portion.isEnabled(), true)
  assert.match(await page.locator('.fridge-quantity').innerText(), /3 szt/)
})
