import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { createListPreview } from '../utils/listPreview'
import { resetWriteFeedback, savingChanges, trackWrite } from '../utils/writeFeedback'

function fixture() {
  const row = { partnership_id: 'pair', id: 'one', title: 'One', done: false }
  const source = ref([row, { ...row, id: 'two' }])
  const preview = createListPreview(source, () => 'pair')
  const saved: boolean[][] = []
  const persist = () => saved.push(source.value.map(item => item.done))
  return { row, source, preview, saved, persist }
}

test('a preview is immediate and stays out of concurrent saves until confirmed', async () => {
  const { row, source, preview, saved, persist } = fixture()
  const request = Promise.withResolvers<void>()
  const result = preview.save(row, { done: true }, () => request.promise, persist)
  assert.equal(preview.rows.value[0].done, true)
  assert.equal(source.value[0].done, false)
  assert.equal(preview.busy(row.id), true)
  assert.equal(await preview.save(row, { done: false }, () => assert.fail('duplicate'), persist), false)
  await preview.save(source.value[1], { done: true }, async () => {}, persist)
  assert.deepEqual(saved, [[false, true]])
  request.resolve()
  assert.equal(await result, true)
  assert.deepEqual(saved, [[false, true], [true, true]])
  assert.equal(preview.busy(row.id), false)
})

test('rejected changes reveal the latest partner edit and never recreate a removed row', async () => {
  const { row, source, preview, saved, persist } = fixture()
  const request = Promise.withResolvers<void>()
  const result = preview.save(row, { done: true }, () => request.promise, persist)
  source.value = [{ ...row, title: 'Partner edit' }]
  assert.equal(preview.rows.value[0].title, 'Partner edit')
  assert.equal(preview.rows.value[0].done, true)
  request.reject(new Error('denied'))
  await assert.rejects(result, /denied/)
  assert.deepEqual(preview.rows.value, [{ ...row, title: 'Partner edit' }])
  assert.deepEqual(saved, [])
  await preview.save(row, { done: true }, async () => { source.value = [] }, persist)
  assert.deepEqual(preview.rows.value, [])
})

test('a late response from a previous login cannot clear a new preview', async () => {
  const { row, source, preview, saved, persist } = fixture()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const previous = preview.save(row, { done: true }, () => first.promise, persist)
  preview.clear()
  const next = preview.save(row, { title: 'Current' }, () => second.promise, persist)
  first.resolve()
  assert.equal(await previous, false)
  assert.equal(preview.busy(row.id), true)
  assert.deepEqual(saved, [])
  second.resolve()
  assert.equal(await next, true)
  assert.deepEqual(source.value[0], { ...row, title: 'Current' })
})

test('save indicator skips fast writes and isolates overlapping operations and sessions', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(resetWriteFeedback)
  await trackWrite(Promise.resolve())
  t.mock.timers.tick(500)
  assert.equal(savingChanges.value, false)
  const old = Promise.withResolvers<void>()
  const beforeLogout = trackWrite(old.promise)
  resetWriteFeedback()
  const first = Promise.withResolvers<void>()
  const last = Promise.withResolvers<void>()
  const a = trackWrite(first.promise)
  const b = trackWrite(last.promise)
  t.mock.timers.tick(400)
  assert.equal(savingChanges.value, true)
  old.resolve()
  first.resolve()
  await Promise.all([beforeLogout, a])
  assert.equal(savingChanges.value, true)
  last.reject(new Error('rejected'))
  await assert.rejects(b, /rejected/)
  assert.equal(savingChanges.value, false)
})
