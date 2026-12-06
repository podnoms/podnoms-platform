import { asc, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrackInput } from '~/lib/tracklist'
import { episodeTracks, siteSettings } from '~/server/db/schema'
import { syncTracklistClips, tracklistLibraryKey } from '~/server/tracklist-clips.server'
import { listOwnTracklist, saveTracklist } from '~/server/tracklist.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db } from '../helpers'

beforeEach(() => resetDb(db))
afterEach(() => vi.unstubAllGlobals())

type Call = { url: string; method: string; body: Record<string, unknown> | null }

// Stands in for podnoms-fingerprint: clips get an ID from their times.
function stubService(handler?: (call: Call) => Response | undefined) {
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
      const answer = handler?.(call)
      if (answer) return answer
      if (call.method === 'DELETE') return Response.json({ removing: 1 }, { status: 202 })
      return Response.json({ library: (call.body?.library as number) ?? 4, track: Number(call.body?.startSeconds) + 1000 })
    }),
  )
  return calls
}

const clipCalls = (calls: Call[]) => calls.filter((call) => call.url.endsWith('/prints/clip'))
const deletes = (calls: Call[]) => calls.filter((call) => call.method === 'DELETE').map((call) => new URL(call.url).pathname)

async function setUp(admin = true) {
  const user = await createUser({ isAdmin: admin })
  const show = await createShow(user.id)
  const episode = await createEpisode(show.id, { status: 'ready', durationSeconds: 3600 })
  return { user, episode }
}

const tracks: TrackInput[] = [
  { artist: 'Jazzuelle', title: 'Outcast', startSeconds: 0, endSeconds: 240, tuneId: false },
  { artist: 'Billy Lo', title: 'Do U Play Around', startSeconds: 507, endSeconds: null, tuneId: true },
  { artist: 'Mo’Cream', title: 'Do That Thang', startSeconds: 1667, endSeconds: 1900, tuneId: true },
]

async function save(userId: string, episodeId: string, list: TrackInput[]) {
  await saveTracklist(userId, episodeId, list)
  // The save's own sync, then one more turn to let it finish.
  await syncTracklistClips(episodeId, [])
}

describe('tracklist clips', () => {
  it('sends an admin’s marked tracks, each to the next one’s start or its end', async () => {
    const { user, episode } = await setUp()
    const calls = stubService()
    await save(user.id, episode.id, tracks)

    expect(clipCalls(calls).map((call) => call.body)).toEqual([
      {
        path: `audio/${episode.id}.mp3`,
        startSeconds: 507,
        endSeconds: 1667,
        artist: 'Billy Lo',
        title: 'Do U Play Around',
        name: 'From tracklists',
      },
      expect.objectContaining({ startSeconds: 1667, endSeconds: 1900, library: 4 }),
    ])
    const [setting] = await db.select().from(siteSettings).where(eq(siteSettings.key, tracklistLibraryKey))
    expect(setting?.value).toBe(4)
    expect((await listOwnTracklist(episode.id)).map((track) => track.tuneIdState)).toEqual([null, 'added', 'added'])
  })

  it('sends nothing again until a track changes, and removes clips no track has', async () => {
    const { user, episode } = await setUp()
    const calls = stubService()
    await save(user.id, episode.id, tracks)
    calls.length = 0

    await save(user.id, episode.id, tracks)
    expect(calls).toEqual([])

    // A new name sends it again, under the same clip; new times make another.
    const renamed = tracks.map((track, i) => (i === 1 ? { ...track, title: 'Do You Play Around' } : track))
    await save(user.id, episode.id, renamed)
    expect(clipCalls(calls).map((call) => call.body?.title)).toEqual(['Do You Play Around'])
    expect(deletes(calls)).toEqual([])
    calls.length = 0

    await save(user.id, episode.id, [renamed[0]!, renamed[1]!])
    // The last track's gone, and the one before now runs to the end.
    expect(clipCalls(calls).map((call) => call.body?.endSeconds)).toEqual([3600])
    expect(deletes(calls)).toEqual(['/prints/4/2667'])
  })

  it('ignores marks on others’ tracklists', async () => {
    const { user, episode } = await setUp(false)
    const calls = stubService()
    await save(user.id, episode.id, tracks)
    expect(calls).toEqual([])
    const rows = await db.select().from(episodeTracks).where(eq(episodeTracks.episodeId, episode.id))
    expect(rows.every((row) => !row.tuneId)).toBe(true)
  })

  it('starts a new library when the site’s was removed', async () => {
    const { user, episode } = await setUp()
    await db.insert(siteSettings).values({ key: tracklistLibraryKey, value: 9 })
    const calls = stubService((call) =>
      call.body?.library === 9 ? Response.json({ error: 'That library has been removed' }, { status: 410 }) : undefined,
    )
    await save(user.id, episode.id, [tracks[1]!])
    expect(clipCalls(calls).map((call) => call.body?.library)).toEqual([9, undefined])
    const [setting] = await db.select().from(siteSettings).where(eq(siteSettings.key, tracklistLibraryKey))
    expect(setting?.value).toBe(4)
  })

  it('records why a clip couldn’t be added', async () => {
    const { user, episode } = await setUp()
    stubService(() => Response.json({ error: 'Too short: a track needs 70 seconds or more' }, { status: 422 }))
    await save(user.id, episode.id, [{ ...tracks[1]!, endSeconds: 540 }])
    const [track] = await listOwnTracklist(episode.id)
    expect(track).toMatchObject({ tuneIdState: 'failed', tuneIdError: 'Too short: a track needs 70 seconds or more' })
    const rows = await db.select().from(episodeTracks).orderBy(asc(episodeTracks.position))
    expect(rows[0]!.tuneIdTrack).toBeNull()
  })
})
