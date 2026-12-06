import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updateSiteSettings } from '~/server/site-settings.server'
import { episodeAudioPath, mediaDirs } from '~/server/storage.server'
import { receivePrintsPart, trackIdLibrary, tuneEpisodeAt } from '~/server/track-id.server'
import { UploadError } from '~/server/uploads.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db } from '../helpers'

beforeEach(() => resetDb(db))
afterEach(() => vi.unstubAllGlobals())

type Call = { url: string; method: string; body: Record<string, unknown> | null; auth: string | null }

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
        auth: new Headers(init.headers).get('authorization'),
      }
      calls.push(call)
      return handler(call)
    }),
  )
  return calls
}

const bodyOf = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })

async function readyEpisode() {
  const owner = await createUser()
  const show = await createShow(owner.id)
  const episode = await createEpisode(show.id, { status: 'ready' })
  const path = episodeAudioPath(episode.id)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'mp3')
  return { owner, episode }
}

describe('Tune ID', () => {
  it('asks with the engine the admin chose, at the whole second', async () => {
    const { owner, episode } = await readyEpisode()
    const match = { title: 'Ox', artist: 'Omega III', label: null, coverArt: null, url: null }
    const calls = stubService(() => Response.json({ match }))

    expect(await tuneEpisodeAt(owner.id, episode.id, 840.7)).toEqual({ match })
    expect(calls[0]).toMatchObject({
      url: 'http://fingerprint.test/tune',
      body: { path: `audio/${episode.id}.mp3`, startSeconds: 840, engine: 'panako' },
      auth: 'Bearer test-fingerprint-secret',
    })

    await updateSiteSettings({ tuneIdEngine: 'shazam' })
    await tuneEpisodeAt(owner.id, episode.id, 10)
    expect(calls[1]?.body).toMatchObject({ engine: 'shazam' })
  })

  it('says when Shazam is refusing lookups', async () => {
    const { owner, episode } = await readyEpisode()
    stubService(() => Response.json({ error: 'busy' }, { status: 503 }))
    expect(await tuneEpisodeAt(owner.id, episode.id, 0)).toEqual({ match: null, busy: true })
  })

  it("only looks at the user's own episodes", async () => {
    const { episode } = await readyEpisode()
    const other = await createUser()
    const calls = stubService(() => Response.json({ match: null }))
    await expect(tuneEpisodeAt(other.id, episode.id, 0)).rejects.toThrow('Episode not found')
    expect(calls).toHaveLength(0)
  })
})

describe('prints uploads', () => {
  const stagedFiles = () => readdir(mediaDirs.trackId).catch(() => [])

  it('stages the parts, hands the file to the service by its path, then deletes it', async () => {
    let staged: string[] = []
    const calls = stubService(() => Response.json({ library: 4 }, { status: 202 }))
    vi.mocked(fetch).mockImplementationOnce(async (...args) => {
      staged = await stagedFiles()
      return vi.mocked(fetch).getMockImplementation()!(...args)
    })

    const first = await receivePrintsPart(bodyOf('abcd'), { offset: 0, size: 6, name: ' House ' })
    expect(first).toMatchObject({ received: 4 })
    const uploadId = (first as { uploadId: string }).uploadId
    expect(calls).toHaveLength(0)

    expect(await receivePrintsPart(bodyOf('ef'), { uploadId, offset: 4, size: 6, name: 'House' })).toEqual({ library: 4 })
    expect(staged).toEqual([`${uploadId}.tar.gz`])
    expect(calls[0]).toMatchObject({
      url: 'http://fingerprint.test/prints',
      body: { path: `track-id/${uploadId}.tar.gz`, name: 'House' },
    })
    expect(await stagedFiles()).toEqual([])
  })

  it("passes on the service's reason for refusing a file, and deletes it", async () => {
    stubService(() => Response.json({ error: 'This isn’t a prints file' }, { status: 422 }))
    const refused = receivePrintsPart(bodyOf('nope'), { offset: 0, size: 4, name: 'House' })
    await expect(refused).rejects.toBeInstanceOf(UploadError)
    await expect(refused).rejects.toThrow('This isn’t a prints file')
    expect(await stagedFiles()).toEqual([])
  })

  it('needs a name and a sensible upload', async () => {
    stubService(() => Response.json({ library: 1 }))
    await expect(receivePrintsPart(bodyOf('x'), { offset: 0, size: 1, name: '  ' })).rejects.toThrow('Give the library a name')
    await expect(receivePrintsPart(bodyOf('x'), { uploadId: '../x', offset: 1, size: 2, name: 'A' })).rejects.toThrow('Invalid upload')
    await expect(
      receivePrintsPart(bodyOf('x'), { uploadId: '00000000-0000-0000-0000-000000000000', offset: 1, size: 2, name: 'A' }),
    ).rejects.toThrow('expired')
  })
})

describe('the library', () => {
  it("gives the service's uploads with ISO dates", async () => {
    stubService(() =>
      Response.json({
        tracks: 7,
        libraries: [{ id: 1, name: 'House', added_at: 1_800_000_000, tracks: 7, state: 'ready', stored: 7, error: null }],
      }),
    )
    expect(await trackIdLibrary()).toEqual({
      tracks: 7,
      libraries: [{ id: 1, name: 'House', addedAt: '2027-01-15T08:00:00.000Z', tracks: 7, state: 'ready', stored: 7, error: null }],
    })
  })

  it("is null when the service can't be reached", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('ECONNREFUSED'))))
    expect(await trackIdLibrary()).toBeNull()
  })
})
