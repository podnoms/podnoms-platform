// Identifying the tracks in an episode, through podnoms-fingerprint (a separate
// project, /srv/dev/podnoms/podnoms-fingerprint). It reads files from
// MEDIA_DIR itself (mounted read-only), so only paths are sent.
//
// - Tune ID, the owner's button on an episode, asks what's playing at a point
//   with the engine the admin chose (`tuneIdEngine`): Panako, matching the
//   site's own fingerprinted library, which copes with DJs' tempo changes; or
//   Shazam (through ShazamIO, unofficial and rate limited).
// - The library is fingerprints, never audio. Signed-in users fingerprint
//   their music on /fingerprints, in the browser with the service's own code
//   (see fingerprints.server.ts); admins can also upload a prints file made
//   with the service's `prints` command on the admin page's Tune ID tab, which
//   stages it here for the service to load.
// - identifyEpisodeTracks makes a whole tracklist with Panako, which admins run
//   on an episode as a job (see track-id-runs.server.ts); when whoever started
//   it has paid access, fillGapsWithShazam then asks Shazam about what Panako
//   left unknown.
import '@tanstack/react-start/server-only'
import { randomUUID } from 'node:crypto'
import { access, rm, stat } from 'node:fs/promises'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { env } from '~/env'
import {
  maxPrintsBytes,
  printsLibraryNameMaxLength,
  shazamProbes,
  unknownStretches,
  withShazamTracks,
  type Stretch,
} from '~/lib/track-id'
import { trackFieldMaxLength } from '~/lib/tracklist'
import { db } from '~/server/db/client.server'
import { episodes, shows, type IdentifiedTrackRow } from '~/server/db/schema'
import { logger } from '~/server/logger.server'
import { getSiteSettings } from '~/server/site-settings.server'
import {
  ensureTrackIdDir,
  episodeAudioPath,
  episodeMasterPath,
  stagedPrintsMediaPath,
  stagedPrintsPath,
} from '~/server/storage.server'
import { receiveFile, UploadError } from '~/server/uploads.server'

const config = {
  url: env.FINGERPRINT_URL?.replace(/\/$/, '') ?? null,
  secret: env.FINGERPRINT_SECRET ?? null,
}
if (config.url && !config.secret) throw new Error('FINGERPRINT_URL is set, but FINGERPRINT_SECRET is not')

export const trackIdEnabled = () => config.url !== null

// A long mix takes about a minute; this leaves room for a queue.
const identifyTimeoutMs = 15 * 60_000
// Shazam is asked up to three times, each given 20 s; Panako takes a few seconds.
const tuneTimeoutMs = 120_000
// Checking and unpacking a large prints file; adding it to the index happens after.
const printsTimeoutMs = 10 * 60_000

export class TrackIdError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

// The ready episode (the owner's, if `ownerId` is given), with the path of its
// audio inside MEDIA_DIR as the service is given it: its master as it came, or
// its MP3 for episodes made before masters were kept.
export async function episodeFile(episodeId: string, ownerId?: string) {
  if (!config.url) throw new TrackIdError('Track identification isn’t set up')
  const [episode] = await db
    .select({ id: episodes.id, status: episodes.status, durationSeconds: episodes.durationSeconds })
    .from(episodes)
    .innerJoin(shows, and(eq(shows.id, episodes.showId), ownerId ? eq(shows.userId, ownerId) : undefined))
    .where(eq(episodes.id, episodeId))
    .limit(1)
  if (!episode) throw new TrackIdError('Episode not found')
  if (episode.status !== 'ready') throw new TrackIdError('The episode isn’t ready yet')
  const hasMaster = await access(episodeMasterPath(episode.id)).then(
    () => true,
    () => false,
  )
  if (!hasMaster) episodeAudioPath(episode.id) // checks the ID
  return { episode, path: hasMaster ? `masters/${episode.id}.mka` : `audio/${episode.id}.mp3` }
}

// The service's answer to a request. A refusal carries its `error`, which for
// a bad prints file is said for the admin.
export async function callService(endpoint: string, body: object | null, timeout: number, method?: 'DELETE') {
  if (!config.url) throw new TrackIdError('Track identification isn’t set up')
  const response = await fetch(`${config.url}${endpoint}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${config.secret}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  }).catch((error: unknown) => {
    throw new TrackIdError(`Couldn’t reach the track identifier: ${error instanceof Error ? error.message : error}`)
  })
  const json = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (!response.ok) {
    const reason = typeof json?.error === 'string' ? json.error : `The track identifier failed (${response.status})`
    throw new TrackIdError(reason, response.status)
  }
  return json as unknown
}

const identifySchema = z.object({
  tracks: z.array(
    z.object({
      artist: z.string().nullable(),
      title: z.string(),
      startSeconds: z.number(),
      endSeconds: z.number(),
      score: z.number(),
      tempo: z.number(),
    }),
  ),
})

// A track found in a mix: always placed, with how sure the match was and the
// track's speed in the mix against the original, as a percentage change.
export type IdentifiedTrack = IdentifiedTrackRow

// The service's answer to /identify, which it sends a line of JSON at a time:
// how far into the mix it has got (`at`, in seconds), then the tracks or why
// it failed.
async function streamIdentify(path: string, onAt: (seconds: number) => void) {
  if (!config.url) throw new TrackIdError('Track identification isn’t set up')
  const response = await fetch(`${config.url}/identify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, stream: true }),
    signal: AbortSignal.timeout(identifyTimeoutMs),
  }).catch((error: unknown) => {
    throw new TrackIdError(`Couldn’t reach the track identifier: ${error instanceof Error ? error.message : error}`)
  })
  if (!response.ok || !response.body) {
    const json = (await response.json().catch(() => null)) as { error?: unknown } | null
    const reason = typeof json?.error === 'string' ? json.error : `The track identifier failed (${response.status})`
    throw new TrackIdError(reason, response.status)
  }
  // The answer, once a line holds it.
  const read = (line: string) => {
    if (!line.trim()) return null
    const message = JSON.parse(line) as { at?: unknown; error?: unknown; tracks?: unknown }
    if (typeof message.at === 'number') onAt(message.at)
    else if (typeof message.error === 'string') throw new TrackIdError(message.error)
    else if (message.tracks) return message
    return null
  }
  let buffered = ''
  const decoder = new TextDecoder()
  try {
    for await (const chunk of response.body) {
      buffered += decoder.decode(chunk, { stream: true })
      let end: number
      while ((end = buffered.indexOf('\n')) >= 0) {
        const answer = read(buffered.slice(0, end))
        if (answer) return answer
        buffered = buffered.slice(end + 1)
      }
    }
    const answer = read(buffered + decoder.decode())
    if (answer) return answer
  } catch (error) {
    if (error instanceof TrackIdError) throw error
    throw new TrackIdError(`Lost the track identifier: ${error instanceof Error ? error.message : error}`)
  }
  throw new TrackIdError('The track identifier stopped without an answer')
}

// The tracks found in the episode, in the order they play. Takes a minute or
// so for a long mix, and more when the service is busy with another.
// `onProgress` is told how much of the episode has been gone through (0 to 1)
// as it goes, when its length is known.
export async function identifyEpisodeTracks(
  episodeId: string,
  onProgress?: (fraction: number) => void,
): Promise<IdentifiedTrack[]> {
  const { episode, path } = await episodeFile(episodeId)
  const length = episode.durationSeconds
  const { tracks } = identifySchema.parse(
    await streamIdentify(path, (seconds) => {
      if (onProgress && length) onProgress(Math.min(1, Math.max(0, seconds / length)))
    }),
  )

  const end = episode.durationSeconds ?? Infinity
  return tracks
    .filter((track) => track.startSeconds < end && track.title.trim())
    .map((track) => {
      const startSeconds = Math.max(0, Math.round(track.startSeconds))
      const endSeconds = Math.min(Math.round(track.endSeconds), Math.floor(end))
      return {
        artist: track.artist?.trim().slice(0, trackFieldMaxLength) || null,
        title: track.title.trim().slice(0, trackFieldMaxLength),
        startSeconds,
        endSeconds: endSeconds > startSeconds ? endSeconds : null,
        score: track.score,
        tempo: track.tempo,
      }
    })
}

const tuneSchema = z.object({
  match: z
    .object({
      title: z.string().nullable(),
      artist: z.string().nullable(),
      label: z.string().nullable(),
      // Shazam's; Panako's library has neither.
      coverArt: z.url().nullable(),
      url: z.url().nullable(),
    })
    .nullable(),
})

export type TuneMatch = NonNullable<z.infer<typeof tuneSchema>['match']>

// What's playing around this point in the user's episode, or null, by the
// engine the admin chose: a check for the owner, never saved. `busy` while
// Shazam is rate limiting the service, which lasts a few minutes.
export async function tuneEpisodeAt(
  userId: string,
  episodeId: string,
  seconds: number,
): Promise<{ match: TuneMatch | null; busy?: true }> {
  const { path } = await episodeFile(episodeId, userId)
  const { tuneIdEngine: engine } = await getSiteSettings()
  try {
    return tuneSchema.parse(
      await callService('/tune', { path, startSeconds: Math.max(0, Math.floor(seconds)), engine }, tuneTimeoutMs),
    )
  } catch (error) {
    if (error instanceof TrackIdError && error.status === 503) return { match: null, busy: true }
    throw error
  }
}

// Asking Shazam about a run's unknown stretches. It refuses lookups for
// minutes after a handful, so they're spaced out, and a refusal is waited
// out, until `budgetMs` has gone (which keeps a run well inside staleRunMs);
// stretches not asked about by then stay unknown. Changed by tests.
export const shazamPacing = { pauseMs: 5_000, busyWaitMs: 3 * 60_000, budgetMs: 15 * 60_000 }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// What Shazam hears around this point of the file, or null; 'busy' while it's
// refusing us.
async function shazamAt(path: string, seconds: number): Promise<TuneMatch | null | 'busy'> {
  try {
    const { match } = tuneSchema.parse(
      await callService('/tune', { path, startSeconds: Math.max(0, Math.floor(seconds)), engine: 'shazam' }, tuneTimeoutMs),
    )
    return match
  } catch (error) {
    if (error instanceof TrackIdError && error.status === 503) return 'busy'
    throw error
  }
}

// The run's found tracks with what Shazam hears in the stretches they leave
// unknown (see unknownStretches), marked as Shazam's. `onProgress` is told
// how many of the lookups are done (0 to 1). Shazam failing leaves the
// stretches unknown rather than failing the run.
export async function fillGapsWithShazam(
  episodeId: string,
  tracks: IdentifiedTrack[],
  onProgress?: (fraction: number) => void,
): Promise<IdentifiedTrack[]> {
  const { episode, path } = await episodeFile(episodeId)
  const probes = shazamProbes(unknownStretches(tracks, episode.durationSeconds))
  if (probes.length === 0) return tracks
  const deadline = Date.now() + shazamPacing.budgetMs
  const heard: (Stretch & { artist: string | null; title: string })[] = []
  let asked = 0
  try {
    for (const [index, probe] of probes.entries()) {
      let match: TuneMatch | null | 'busy' = 'busy'
      while (match === 'busy') {
        if (Date.now() >= deadline) {
          logger.warn({ episodeId, asked, of: probes.length }, 'Ran out of time asking Shazam about a mix')
          return withShazam(tracks, heard)
        }
        if (asked > 0) await sleep(shazamPacing.pauseMs)
        match = await shazamAt(path, probe.atSeconds)
        if (match === 'busy') await sleep(Math.min(shazamPacing.busyWaitMs, Math.max(0, deadline - Date.now())))
        asked++
      }
      const title = match?.title?.trim().slice(0, trackFieldMaxLength)
      if (title) {
        const artist = match!.artist?.trim().slice(0, trackFieldMaxLength) || null
        heard.push({ startSeconds: probe.startSeconds, endSeconds: probe.endSeconds, artist, title })
      }
      onProgress?.((index + 1) / probes.length)
    }
  } catch (error) {
    logger.warn({ episodeId, err: error }, 'Asking Shazam about a mix failed')
  }
  return withShazam(tracks, heard)
}

const withShazam = (tracks: IdentifiedTrack[], heard: (Stretch & { artist: string | null; title: string })[]) =>
  withShazamTracks(tracks, heard, (found) => ({ ...found, score: 0, tempo: 0, source: 'shazam' as const }))

const librarySchema = z.object({
  tracks: z.number(),
  libraries: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      added_at: z.number(),
      tracks: z.number(),
      state: z.enum(['loading', 'ready', 'failed', 'removing']),
      stored: z.number(),
      error: z.string().nullable(),
    }),
  ),
})

export type PrintsLibrary = {
  id: number
  name: string
  addedAt: string
  tracks: number
  // `removing` while an admin's removal takes its tracks out of the index.
  state: 'loading' | 'ready' | 'failed' | 'removing'
  // How many of its tracks have been added to the index so far.
  stored: number
  error: string | null
}

// The tracks the service has from uploaded prints, and each upload, newest
// first; null when it can't be reached.
export async function trackIdLibrary(): Promise<{ tracks: number; libraries: PrintsLibrary[] } | null> {
  if (!config.url) return null
  try {
    const { tracks, libraries } = librarySchema.parse(await callService('/library', null, 5_000))
    return {
      tracks,
      libraries: libraries.map(({ added_at, ...library }) => ({
        ...library,
        addedAt: new Date(added_at * 1000).toISOString(),
      })),
    }
  } catch {
    return null
  }
}

export type PrintsPart = {
  // Missing for the first part; the response to it gives the ID for the rest.
  uploadId?: string
  // Where this part starts in the file, and the size of the whole file.
  offset: number
  size: number
  // What to call the library, for the admin.
  name: string
}

const uploadIdPattern = /^[0-9a-f-]{36}$/

// Receives one part of a prints file, sent in parts as with episode uploads
// (see saveUploadPart). Once the last part is in, the service checks the file
// and keeps its prints, and the file is deleted here; the service then adds
// them to its index in the background. A file it can't use is refused with
// its reason (422).
export async function receivePrintsPart(
  body: ReadableStream<Uint8Array>,
  part: PrintsPart,
): Promise<{ uploadId: string; received: number } | { library: number }> {
  if (!config.url) throw new UploadError('Track identification isn’t set up', 503)
  const { offset, size } = part
  const name = part.name.trim().slice(0, printsLibraryNameMaxLength)
  if (!name) throw new UploadError('Give the library a name', 400)
  if (!Number.isSafeInteger(size) || size <= 0) throw new UploadError('That file is empty', 400)
  if (size > maxPrintsBytes) throw new UploadError('That file is too big to upload', 413)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) throw new UploadError('Invalid upload offset', 400)

  let uploadId = part.uploadId
  if (!uploadId) {
    if (offset > 0) throw new UploadError('Invalid upload offset', 400)
    uploadId = randomUUID()
    await ensureTrackIdDir()
  } else if (!uploadIdPattern.test(uploadId)) {
    throw new UploadError('Invalid upload', 400)
  }

  const path = stagedPrintsPath(uploadId)
  if (offset > 0) {
    const current = await stat(path).then(
      (s) => s.size,
      () => null,
    )
    if (current === null) throw new UploadError('That upload has expired. Please try again.', 404)
    if (current < offset) throw new UploadError('Part of the upload is missing. Please try again.', 409)
  }
  const received = offset + (await receiveFile(body, path, size - offset, offset))
  if (received < size) return { uploadId, received }

  try {
    const { library } = z
      .object({ library: z.number() })
      .parse(await callService('/prints', { path: stagedPrintsMediaPath(uploadId), name }, printsTimeoutMs))
    return { library }
  } catch (error) {
    if (error instanceof TrackIdError && error.status === 422) throw new UploadError(error.message, 422)
    throw error
  } finally {
    await rm(path, { force: true })
  }
}
