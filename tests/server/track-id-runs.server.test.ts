import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trackIdRuns, users } from '~/server/db/schema'
import { episodeAudioPath } from '~/server/storage.server'
import { setPaidFeaturesEnforced } from '~/server/subscriptions.server'
import { shazamPacing } from '~/server/track-id.server'
import {
  applyTrackIdRun,
  latestTrackIdRun,
  listTrackIdRuns,
  runTrackIdJob,
  staleRunMs,
  startTrackIdRun,
} from '~/server/track-id-runs.server'
import { listTracklist, replaceTracklist } from '~/server/tracklist.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db } from '../helpers'

const pacing = { ...shazamPacing }
beforeEach(async () => {
  await resetDb(db)
  Object.assign(shazamPacing, { pauseMs: 0, busyWaitMs: 0 })
})
afterEach(() => {
  vi.unstubAllGlobals()
  Object.assign(shazamPacing, pacing)
})

const found = [
  { artist: 'Omega III', title: 'Ox', startSeconds: 12.4, endSeconds: 300.2, score: 120, tempo: 2 },
  { artist: null, title: 'Untitled', startSeconds: 300, endSeconds: 610, score: 64, tempo: -1 },
]

// Stands in for podnoms-fingerprint's /identify, and its /tune, which hears
// nothing unless `tune` says otherwise.
function stubIdentify(
  respond: () => Response | Promise<Response>,
  tune: (startSeconds: number) => Response | Promise<Response> = () => Response.json({ match: null }),
) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    url.endsWith('/tune') ? tune((JSON.parse(String(init!.body)) as { startSeconds: number }).startSeconds) : respond(),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const identifyCalls = (fetch: ReturnType<typeof stubIdentify>) =>
  fetch.mock.calls.filter(([url]) => url.endsWith('/identify'))
const tuneCalls = (fetch: ReturnType<typeof stubIdentify>) =>
  fetch.mock.calls
    .filter(([url]) => url.endsWith('/tune'))
    .map(([, init]) => JSON.parse(String(init!.body)) as { startSeconds: number; engine: string })

const heard = (artist: string, title: string) =>
  Response.json({ match: { artist, title, label: null, coverArt: null, url: null } })

async function setUp(status: 'ready' | 'pending' = 'ready') {
  const admin = await createUser({ isAdmin: true })
  const owner = await createUser()
  const show = await createShow(owner.id)
  const episode = await createEpisode(show.id, { status, durationSeconds: 3600 })
  const path = episodeAudioPath(episode.id)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'mp3')
  return { admin, episode }
}

// Without Redis the run is worked in the background; waits for it to finish.
async function settled(episodeId: string) {
  await vi.waitFor(async () => {
    const run = await latestTrackIdRun(episodeId)
    expect(run?.status).toMatch(/done|failed/)
  })
  return (await latestTrackIdRun(episodeId))!
}

describe('identifying a mix', () => {
  it('runs in the background and keeps what was found on the run', async () => {
    const { admin, episode } = await setUp()
    const fetch = stubIdentify(() => Response.json({ tracks: found }))

    const run = await startTrackIdRun(admin.id, episode.id)
    expect(run.status).toBe('queued')
    expect(await latestTrackIdRun(episode.id)).toMatchObject({ tracks: null })
    const latest = await settled(episode.id)
    expect(latest).toMatchObject({ status: 'done', found: 2 })
    // For the episode page, which admins hear them on as it plays.
    expect(latest.tracks).toMatchObject([{ title: 'Ox', startSeconds: 12 }, { title: 'Untitled', startSeconds: 300 }])
    expect(identifyCalls(fetch)).toHaveLength(1)

    const [row] = await listTrackIdRuns()
    expect(row).toMatchObject({ episodeTitle: episode.title, status: 'done' })
    expect(row!.tracks).toEqual([
      { artist: 'Omega III', title: 'Ox', startSeconds: 12, endSeconds: 300, score: 120, tempo: 2 },
      { artist: null, title: 'Untitled', startSeconds: 300, endSeconds: 610, score: 64, tempo: -1 },
    ])
    // With no tracklist, what was found becomes it.
    expect(latest.appliedAt).toBeInstanceOf(Date)
    expect(await listTracklist(episode.id)).toMatchObject([
      { artist: 'Omega III', title: 'Ox', startSeconds: 12, endSeconds: 300 },
      { artist: null, title: 'Untitled', startSeconds: 300, endSeconds: 610 },
    ])
  })

  it('leaves a tracklist someone wrote alone', async () => {
    const { admin, episode } = await setUp()
    const written = [{ artist: 'Someone', title: 'Their track', startSeconds: 0, endSeconds: null }]
    await replaceTracklist(episode.id, written)
    stubIdentify(() => Response.json({ tracks: found }))
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'done', found: 2, appliedAt: null })
    expect(await listTracklist(episode.id)).toMatchObject(written)
  })

  it('updates the tracklist an earlier run made, unless it has been edited since', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(() => Response.json({ tracks: [found[0]] }))
    await startTrackIdRun(admin.id, episode.id)
    await settled(episode.id)
    expect(await listTracklist(episode.id)).toHaveLength(1)

    // Identified again: the untouched tracklist is replaced.
    stubIdentify(() => Response.json({ tracks: found }))
    await startTrackIdRun(admin.id, episode.id)
    await vi.waitFor(async () => expect(await listTracklist(episode.id)).toHaveLength(2))

    // Edited by hand, then identified again: it stays.
    const [first, second] = await listTracklist(episode.id)
    await replaceTracklist(episode.id, [{ ...first!, title: 'Ox (fixed)' }, second!])
    await startTrackIdRun(admin.id, episode.id)
    await vi.waitFor(async () => {
      const runs = await db.select().from(trackIdRuns).where(eq(trackIdRuns.episodeId, episode.id))
      expect(runs.filter((run) => run.status === 'done')).toHaveLength(3)
    })
    expect((await listTracklist(episode.id))[0]).toMatchObject({ title: 'Ox (fixed)' })
  })

  it('says how far a run has got while the service works through the mix', async () => {
    const { admin, episode } = await setUp()
    // The service's lines arrive one at a time; the test lets each through.
    let send!: (line: object) => void
    let finish!: () => void
    const fetch = stubIdentify(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              send = (line) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`))
              finish = () => controller.close()
            },
          }),
          { headers: { 'Content-Type': 'application/x-ndjson' } },
        ),
    )
    await startTrackIdRun(admin.id, episode.id)
    await vi.waitFor(() => expect(send).toBeDefined())
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toMatchObject({ stream: true })

    send({ at: 0 })
    await vi.waitFor(async () => expect(await latestTrackIdRun(episode.id)).toMatchObject({ status: 'running', progress: 0 }))
    // A quarter of the way through; Panako's matching is 80% of the run, as
    // the admin who started it has Shazam asked about the gaps after.
    send({ at: 900 })
    await vi.waitFor(async () => expect((await latestTrackIdRun(episode.id))?.progress).toBe(0.2))
    const [row] = await listTrackIdRuns()
    expect(row?.progress).toBe(0.2)

    send({ tracks: found, seconds: 40 })
    finish()
    expect(await settled(episode.id)).toMatchObject({ status: 'done', found: 2, progress: null })
  })

  it('records an error the service sends part-way', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(() => new Response('{"at": 0}\n{"at": 300}\n{"error": "identification took too long"}\n'))
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'failed', error: 'identification took too long' })
  })

  it('fails a run whose answer is cut off', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(() => new Response('{"at": 0}\n'))
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'failed', error: 'The track identifier stopped without an answer' })
  })

  it('records why it failed', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(() => Response.json({ error: 'The library is empty' }, { status: 409 }))
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'failed', error: 'The library is empty' })
  })

  it('only runs on ready episodes', async () => {
    const { admin, episode } = await setUp('pending')
    await expect(startTrackIdRun(admin.id, episode.id)).rejects.toThrow('isn’t ready')
  })

  it('returns the run under way rather than starting another', async () => {
    const { admin, episode } = await setUp()
    const [current] = await db
      .insert(trackIdRuns)
      .values({ episodeId: episode.id, requestedBy: admin.id, status: 'running' })
      .returning()
    const fetch = stubIdentify(() => Response.json({ tracks: [] }))
    expect((await startTrackIdRun(admin.id, episode.id)).id).toBe(current!.id)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('treats a run left running too long as interrupted, and starts again', async () => {
    const { admin, episode } = await setUp()
    const [stale] = await db
      .insert(trackIdRuns)
      .values({
        episodeId: episode.id,
        requestedBy: admin.id,
        status: 'running',
        createdAt: new Date(Date.now() - staleRunMs - 60_000),
      })
      .returning()
    expect(await latestTrackIdRun(episode.id)).toMatchObject({ status: 'failed', error: 'Interrupted' })

    stubIdentify(() => Response.json({ tracks: found }))
    const run = await startTrackIdRun(admin.id, episode.id)
    expect(run.id).not.toBe(stale!.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'done' })
  })

  it('works a run only once', async () => {
    const { episode } = await setUp()
    const [run] = await db.insert(trackIdRuns).values({ episodeId: episode.id, status: 'done' }).returning()
    expect(await runTrackIdJob(run!.id)).toEqual({ skipped: true })
  })

  it('makes a finished run the episode’s tracklist, replacing it', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(() => Response.json({ tracks: found }))
    const run = await startTrackIdRun(admin.id, episode.id)
    await settled(episode.id)

    expect(await applyTrackIdRun(run.id)).toBe(true)
    expect(await listTracklist(episode.id)).toMatchObject([
      { artist: 'Omega III', title: 'Ox', startSeconds: 12, endSeconds: 300 },
      { artist: null, title: 'Untitled', startSeconds: 300, endSeconds: 610 },
    ])
    const [row] = await db.select().from(trackIdRuns).where(eq(trackIdRuns.id, run.id))
    expect(row!.appliedAt).toBeInstanceOf(Date)
  })

  it('won’t apply a run that found nothing or hasn’t finished', async () => {
    const { episode } = await setUp()
    const [running] = await db.insert(trackIdRuns).values({ episodeId: episode.id, status: 'running' }).returning()
    const [empty] = await db
      .insert(trackIdRuns)
      .values({ episodeId: episode.id, status: 'done', tracks: [] })
      .returning()
    expect(await applyTrackIdRun(running!.id)).toBe(false)
    expect(await applyTrackIdRun(empty!.id)).toBe(false)
  })
})

describe('asking Shazam about what Panako left unknown', () => {
  // Panako found two tracks with ten minutes between them: after bridging,
  // 375–825 is unknown. The hour-long episode's last 39 minutes are too.
  const gappy = [
    { artist: 'Omega III', title: 'Ox', startSeconds: 0, endSeconds: 300, score: 120, tempo: 0 },
    { artist: 'Lone', title: 'Echo', startSeconds: 900, endSeconds: 1200, score: 90, tempo: 1 },
  ]

  it('fills the gaps with what Shazam hears, marked as Shazam’s', async () => {
    const { admin, episode } = await setUp()
    const fetch = stubIdentify(
      () => Response.json({ tracks: gappy }),
      (at) => (at < 900 ? heard('Mystery Act', 'Found It') : Response.json({ match: null })),
    )
    await startTrackIdRun(admin.id, episode.id)
    const latest = await settled(episode.id)

    const asked = tuneCalls(fetch)
    expect(asked.every((call) => call.engine === 'shazam')).toBe(true)
    // The gap between the tracks in two parts, each at its middle, then the
    // rest of the episode in parts.
    expect(asked.slice(0, 2).map((call) => call.startSeconds)).toEqual([472, 697])
    expect(asked.length).toBeGreaterThan(5)

    // Both parts heard it, so it's one track, kept as the stretch it filled
    // (and shown with its transitions bridged).
    const [row] = await db.select().from(trackIdRuns)
    expect(row!.tracks![1]).toMatchObject({
      artist: 'Mystery Act',
      title: 'Found It',
      startSeconds: 375,
      endSeconds: 825,
      source: 'shazam',
    })
    expect(latest).toMatchObject({ status: 'done', found: 3 })
    expect((await listTracklist(episode.id)).map((track) => track.title)).toEqual(['Ox', 'Found It', 'Echo'])
  })

  it('makes a track longer when Shazam hears it still playing', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(
      () => Response.json({ tracks: gappy }),
      (at) => (at > 1200 && at < 1700 ? heard('Lone', 'Echo (Original Mix)') : Response.json({ match: null })),
    )
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'done', found: 2 })
    const [row] = await listTrackIdRuns()
    expect(row!.tracks![1]!.endSeconds).toBeGreaterThan(1200 + 75)
  })

  it('waits while Shazam refuses, then asks again', async () => {
    const { admin, episode } = await setUp()
    let refusals = 2
    const fetch = stubIdentify(
      () => Response.json({ tracks: [gappy[0]] }),
      () => (refusals-- > 0 ? Response.json({ error: 'busy' }, { status: 503 }) : heard('Someone', 'Something')),
    )
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'done' })
    const asked = tuneCalls(fetch)
    expect(asked[0]!.startSeconds).toBe(asked[2]!.startSeconds)
    const [row] = await listTrackIdRuns()
    expect(row!.tracks![1]).toMatchObject({ title: 'Something', source: 'shazam' })
  })

  it('keeps what Panako found when Shazam fails', async () => {
    const { admin, episode } = await setUp()
    stubIdentify(
      () => Response.json({ tracks: gappy }),
      () => Response.json({ error: 'Shazam failed: nope' }, { status: 502 }),
    )
    await startTrackIdRun(admin.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'done', found: 2 })
  })

  it('isn’t asked for runs started without paid access', async () => {
    const { episode } = await setUp()
    const listener = await createUser()
    await setPaidFeaturesEnforced(true)
    await db.update(users).set({ paidGraceUntil: null })
    const fetch = stubIdentify(() => Response.json({ tracks: gappy }))
    await startTrackIdRun(listener.id, episode.id)
    expect(await settled(episode.id)).toMatchObject({ status: 'done', found: 2 })
    expect(tuneCalls(fetch)).toHaveLength(0)
  })
})
