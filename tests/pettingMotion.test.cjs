const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { parse } = require('vue/compiler-sfc')

const playwright = join(__dirname, '../tools/agent/browser-mcp/node_modules/playwright')

test('a stroked pet sinks from its current height without hovering or rising again', {
  skip: !existsSync(playwright) && 'Install the local browser MCP dependencies'
}, async t => {
  const browser = await require(playwright).chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ reducedMotion: 'no-preference' })
  const source = readFileSync(join(__dirname, '../components/DuoPetPetting.vue'), 'utf8')
  const { descriptor } = parse(source)
  await page.setContent(`<div class="petting-hole" style="width:110px;height:145px;--petting-motion:1;--petting-hide-duration:200ms">
    <div class="petting-rise"><button class="petting-target" data-kind="pet"><img class="petting-head"></button></div>
  </div>`)
  await page.addStyleTag({ content: descriptor.styles.map(style => style.content).join('\n') })

  for (const phase of ['entering', 'visible', 'hiding']) {
    const samples = await page.evaluate(async phase => {
      const button = document.querySelector('button')
      const head = button.querySelector('img')
      button.disabled = false
      button.className = 'petting-target'
      await new Promise(requestAnimationFrame)
      const [rise] = head.getAnimations()
      rise.currentTime = phase === 'entering' ? 65 : rise.effect.getTiming().duration
      if (phase === 'hiding') {
        button.classList.add('is-hiding')
        button.getAnimations()[0].currentTime = 60
      }
      const rim = button.parentElement.getBoundingClientRect().bottom
      const visible = () => Math.max(0, rim - head.getBoundingClientRect().top)
      const heights = [visible()]
      button.disabled = true
      button.classList.add('is-stroked')
      const start = performance.now()
      while (performance.now() - start < 340) {
        await new Promise(requestAnimationFrame)
        heights.push(visible())
      }
      return heights
    }, phase)
    assert.ok(samples[0] > 0, phase)
    assert.ok(samples.every((height, i) => !i || height <= samples[i - 1] + 0.5), phase)
    assert.ok(samples.at(-1) < 1, phase)
  }
})
