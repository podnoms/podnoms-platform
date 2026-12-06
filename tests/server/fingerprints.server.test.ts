import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { batchFile, type FingerprintedTrack } from '~/lib/fingerprint/run'
import { fingerprintLibraries } from '~/server/db/schema'
import {
  adminTrackIdLibrary,
  batchTrackCount,
  knownFingerprints,
  receiveFingerprints,
  removeFingerprintLibrary,
} from '~/server/fingerprints.server'
import { updateSiteSettings } from '~/server/site-settings.server'
import { UploadError } from '~/server/uploads.server'
import { resetDb } from '../db'
import { createUser, db } from '../helpers'

beforeEach(() => resetDb(db))
afterEach(() => vi.unstubAllGlobals())

type Call = { url: string; method: string; body: Record<string, unknown> | null }

// Stands in for podnoms-fingerprint, answering each request with the handler.
function stubService(handler: (call: Call) => Response) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const call = {
        url: String(input),
        method: init.method ?? 'GET',
        body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      }
      calls.push(call)
      return handler(call)
    }),
  )
  return calls
}

const track = (id: number): FingerprintedTrack => ({
  id,
  tdb: `${id} 1 2 3\n`,
  prints: 1,
  duration: 200,
  artist: 'Artist',
  title: `Track ${id}`,
  label: null,
})

const batchOf = async (count: number, from = 1) =>
  new Uint8Array(await (await batchFile(Array.from({ length: count }, (_, i) => track(from + i)))).arrayBuffer())

const libraryOf = async (userId: string) =>
  (await db.select().from(fingerprintLibraries).where(eq(fingerprintLibraries.userId, userId)))[0]

describe('batches', () => {
  it('counts the tracks a batch lists', async () => {
    expect(batchTrackCount(await batchOf(3))).toBe(3)
  })

  it('refuses something that isn’t a batch', () => {
    expect(() => batchTrackCount(new Uint8Array([1, 2, 3]))).toThrow(UploadError)
  })
})

describe('receiving fingerprints', () => {
  it('makes the user’s library with their first batch and adds to it after', async () => {
    const user = await createUser({ slug: 'dj-ox' })
    const calls = stubService(() => Response.json({ library: 7 }))

    expect(await receiveFingerprints(user.id, await batchOf(3))).toEqual({ added: 3 })
    expect(await receiveFingerprints(user.id, await batchOf(2, 10))).toEqual({ added: 2 })

    expect(calls.map((call) => call.body)).toMatchObject([
      { name: '@dj-ox', path: expect.stringMatching(/^track-id\//) },
      { name: '@dj-ox', library: 7 },
    ])
    expect(calls[0]!.body).not.toHaveProperty('library')
    expect(await libraryOf(user.id)).toMatchObject({ serviceLibraryId: 7, tracks: 5, tracksToday: 5 })
  })

  it('stops at the day’s limit', async () => {
    await updateSiteSettings({ fingerprintTracksPerDay: 4 })
    const user = await createUser()
    stubService(() => Response.json({ library: 1 }))

    try {
      await receiveFingerprints(user.id, await batchOf(3))
      await expect(receiveFingerprints(user.id, await batchOf(2, 10))).rejects.toMatchObject({ status: 429 })
      expect(await libraryOf(user.id)).toMatchObject({ tracks: 3 })
    } finally {
      // Settings are cached apart from the database.
      await updateSiteSettings({ fingerprintTracksPerDay: 10_000 })
    }
  })

  it('passes on why the service refused a batch', async () => {
    const user = await createUser()
    stubService(() => Response.json({ error: 'Track 1 has no prints' }, { status: 422 }))

    await expect(receiveFingerprints(user.id, await batchOf(1))).rejects.toMatchObject({
      status: 422,
      message: 'Track 1 has no prints',
    })
    expect(await libraryOf(user.id)).toBeUndefined()
  })

  it('starts a new library when an admin removed theirs', async () => {
    const user = await createUser()
    let removed = false
    const calls = stubService((call) => {
      if (removed && call.body?.library) return Response.json({ error: 'That library has been removed' }, { status: 422 })
      return Response.json({ library: removed ? 9 : 4 })
    })

    await receiveFingerprints(user.id, await batchOf(3))
    removed = true
    await receiveFingerprints(user.id, await batchOf(2, 10))

    expect(calls.at(-1)!.body).not.toHaveProperty('library')
    expect(await libraryOf(user.id)).toMatchObject({ serviceLibraryId: 9, tracks: 2 })
  })

  it('refuses batches with too many tracks', async () => {
    const user = await createUser()
    stubService(() => Response.json({ library: 1 }))
    await expect(receiveFingerprints(user.id, await batchOf(51))).rejects.toMatchObject({ status: 413 })
  })
})

describe('the library', () => {
  it('asks which tracks it has, once each', async () => {
    const calls = stubService(() => Response.json({ known: [2] }))
    expect(await knownFingerprints([1, 2, 2, 3])).toEqual([2])
    expect(calls[0]).toMatchObject({ url: 'http://fingerprint.test/prints/known', body: { ids: [1, 2, 3] } })
  })

  it('names each library’s owner for admins, and removes one', async () => {
    const user = await createUser({ name: 'Ox', slug: 'ox' })
    const library = (id: number, name: string) => ({
      id,
      name,
      added_at: 1_764_547_200,
      tracks: 3,
      state: 'ready',
      stored: 3,
      error: null,
    })
    const calls = stubService((call) => {
      if (call.url.endsWith('/library'))
        return Response.json({ tracks: 6, libraries: [library(5, '@ox'), library(6, 'Crates')] })
      if (call.method === 'DELETE') return Response.json({ removing: 5 }, { status: 202 })
      return Response.json({ library: 5 })
    })
    await receiveFingerprints(user.id, await batchOf(3))

    expect((await adminTrackIdLibrary())!.libraries).toMatchObject([
      { id: 5, owner: { userId: user.id, name: 'Ox', slug: 'ox' } },
      { id: 6, owner: null },
    ])

    await removeFingerprintLibrary(5)
    expect(calls.at(-1)).toMatchObject({ url: 'http://fingerprint.test/prints/5', method: 'DELETE' })
    expect(await libraryOf(user.id)).toBeUndefined()
  })
})
