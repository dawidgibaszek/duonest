const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { connectFirestoreEmulator, deleteField, doc, FieldPath, getDocFromServer, getFirestore: clientFirestore, setDoc, updateDoc } = require('firebase/firestore')
const { normalizeTmdbItem } = require('../lib/tmdb')

const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const projectId = 'demo-duonest-movies'

test('movies list accepts full TMDB records only from an active member with accepted terms', {
  skip: !emulator && 'Requires the local Firestore emulator with DuoNest rules'
}, async t => {
  const uid = randomUUID()
  const profile = randomUUID()
  const partner = randomUUID()
  const nest = randomUUID()
  const admin = initializeApp({ projectId }, uid)
  const db = getFirestore(admin)
  const client = initializeClient({ projectId }, uid)
  const firestore = clientFirestore(client)
  connectFirestoreEmulator(firestore, emulator[1], Number(emulator[2]), { mockUserToken: { sub: uid } })
  t.after(() => Promise.all([deleteClient(client), deleteApp(admin)]))
  await Promise.all([
    db.doc(`members/${uid}`).set({ profile_id: profile, partnership_id: nest }),
    db.doc(`profiles/${profile}`).set({ auth_user_id: uid, partnership_id: nest }),
    db.doc(`partnerships/${nest}`).set({ partner1_id: profile, partner2_id: partner })
  ])

  // Match useMovies.addMovie, including legacy fields, and FirebaseBridge.insert's merge.
  function record(type) {
    const now = new Date().toISOString()
    const item = normalizeTmdbItem({
      ...(type === 'movie' ? { title: 'Film', release_date: '2025-01-02' } : { name: 'Serial', first_air_date: '2025-03-04' }),
      id: 123, media_type: type, genre_ids: [18, 35], poster_path: '/poster.jpg',
      backdrop_path: '/backdrop.jpg', overview: 'Krótki opis', vote_average: 7.6
    })
    return {
      ...item, id: `movie_${randomUUID()}`, partnership_id: nest, added_by: profile, status: 'planned',
      target_date: null, watched_at: null, reviews: {}, last_watched_season: null, last_watched_episode: null,
      created_at: now, updated_at: now, year: Number(item.release_year), genre: item.genres[0],
      poster_url: item.poster_path, description: item.overview, runtime_minutes: null, streaming_platform: null
    }
  }
  const ref = data => doc(firestore, 'movies', data.id)
  const save = data => setDoc(ref(data), data, { merge: true })
  const denied = { code: 'permission-denied' }
  await assert.rejects(save(record('movie')), denied)
  await db.doc(`community_terms/${uid}`).set({ version: 1 })
  for (const type of ['movie', 'tv']) {
    await t.test(`saves and reads back a planned ${type}`, async () => {
      const data = record(type)
      await save(data)
      assert.deepEqual((await getDocFromServer(ref(data))).data(), data)
      const progress = type === 'movie' ? { watch_progress_minutes: 20 } : { last_watched_season: 1, last_watched_episode: 2 }
      await updateDoc(ref(data), { status: 'watching', ...progress, last_watched_at: data.created_at })
      const review = { user_id: profile, rating: 9, comment: 'Polecam', author_name: 'Ola', reviewed_at: data.created_at }
      await updateDoc(ref(data), new FieldPath('reviews', profile), review, 'updated_at', data.created_at)
      const saved = (await getDocFromServer(ref(data))).data()
      assert.deepEqual(saved.reviews[profile], review)
      assert.equal(saved.status, 'watching')
      for (const [field, value] of Object.entries(progress)) assert.equal(saved[field], value)
      await assert.rejects(updateDoc(ref(data), new FieldPath('reviews', partner), { ...review, user_id: partner }), denied)
      await assert.rejects(updateDoc(ref(data), { added_by: partner }), denied)
      await assert.rejects(updateDoc(ref(data), { overview: 'x'.repeat(2001) }), denied)
      await assert.rejects(updateDoc(ref(data), { title: ['wrong type'] }), denied)
      await assert.rejects(updateDoc(ref(data), { title: 'kill yourself' }), denied)
      await updateDoc(ref(data), { overview: deleteField() })
      assert.equal((await getDocFromServer(ref(data))).get('overview'), undefined)
    })
  }
  await t.test('saves a manually entered movie with optional metadata absent', async () => {
    const data = {
      ...record('movie'), tmdb_id: null, vote_average: null, original_title: null,
      genres: null, genre: null, year: null, release_year: null, poster_path: null,
      poster_url: null, backdrop_path: null, overview: null, description: null
    }
    await save(data)
    assert.deepEqual((await getDocFromServer(ref(data))).data(), data)
  })
  await t.test('validates a fully populated record without exhausting the rule expression budget', async () => {
    const text = length => 'x'.repeat(length)
    const at = new Date().toISOString()
    const data = {
      ...record('tv'), title: text(160), original_title: text(160), status: 'watched',
      genre: text(40), genres: Array(12).fill(text(40)), streaming_platform: text(100),
      overview: text(2000), description: text(2000), poster_path: text(2048),
      backdrop_path: text(2048), poster_url: text(2048), target_date: at, watched_at: at,
      last_watched_at: at, last_watched_season: 2, last_watched_episode: 3,
      runtime_minutes: 55, watch_progress_minutes: 55
    }
    await save(data)
    assert.deepEqual((await getDocFromServer(ref(data))).data(), data)
  })
  await assert.rejects(save({ ...record('movie'), added_by: partner }), denied)
  await assert.rejects(save({ ...record('tv'), partnership_id: randomUUID() }), denied)
  await assert.rejects(save({ ...record('movie'), title: 'x'.repeat(161) }), denied)
  await assert.rejects(save({ ...record('tv'), genres: ['x'.repeat(41)] }), denied)
  await assert.rejects(save({ ...record('tv'), tmdb_id: '123' }), denied)
  await assert.rejects(save({ ...record('tv'), title: 123 }), denied)
  await assert.rejects(save({ ...record('movie'), description: 'kill yourself' }), denied)
  await assert.rejects(save({ ...record('movie'), unexpected: 'field' }), denied)
  await assert.rejects(save({ ...record('movie'), reviews: { [partner]: { rating: 10 } } }), denied)
})
