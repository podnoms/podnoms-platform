// Admins' hand-named tracks, added to Tune ID's library: when an admin saves a
// tracklist, each track they've marked (`episode_track.tuneId`) has the
// stretch of the episode it plays in (`clipTimes`) fingerprinted by the
// service (POST /prints/clip), under the artist and title they gave it, so
// it's recognised in other mixes. Every clip goes into one library for the
// whole site, "From tracklists", whose ID is kept as `__tracklistLibrary` in
// site_settings; admins can remove it on the Tune ID tab like any other.
//
// A track's clip is sent again when its times or tags change (`tuneIdSentAs`)
// and taken out of the library when it's unmarked, changed or removed from
// the tracklist. Applying an Identify run's tracklist leaves clips as they are.
import '@tanstack/react-start/server-only'
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { clipTimes, type TuneIdState } from '~/lib/tracklist'
import { db } from '~/server/db/client.server'
import { episodes, episodeTracks, siteSettings } from '~/server/db/schema'
import { logger, reportError } from '~/server/logger.server'
import { internalKeyPrefix } from '~/server/site-settings.server'
import { callService, episodeFile, TrackIdError, trackIdEnabled } from '~/server/track-id.server'

export const tracklistLibraryKey = `${internalKeyPrefix}tracklistLibrary`
export const tracklistLibraryName = 'From tracklists'

type ClipRow = {
  artist: string | null
  title: string
  startSeconds: number | null
  endSeconds: number | null
}

// What a track's clip is sent as: when it changes, it's sent again.
export function clipKey(rows: ClipRow[], index: number, duration: number | null) {
  const times = clipTimes(rows, index, duration)
  if (!times) return null
  const row = rows[index]!
  return JSON.stringify([times.startSeconds, times.endSeconds, row.artist?.trim() || null, row.title.trim()])
}

// Where a marked track's clip is, as its owner sees it.
export function tuneIdState(
  rows: (ClipRow & { tuneId: boolean; tuneIdSentAs: string | null; tuneIdError: string | null })[],
  index: number,
  duration: number | null,
): TuneIdState | null {
  const row = rows[index]!
  if (!row.tuneId) return null
  if (row.tuneIdSentAs && row.tuneIdSentAs === clipKey(rows, index, duration)) return 'added'
  return row.tuneIdError ? 'failed' : 'pending'
}

async function libraryId() {
  const [row] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, tracklistLibraryKey))
  return typeof row?.value === 'number' ? row.value : null
}

async function setLibraryId(id: number) {
  await db
    .insert(siteSettings)
    .values({ key: tracklistLibraryKey, value: id })
    .onConflictDoUpdate({ target: siteSettings.key, set: { value: id } })
}

const clipSchema = z.object({ library: z.number().int(), track: z.number().int() })

// Sends one clip, into the site's library, starting a new one if there's none
// or it was removed.
async function sendClip(path: string, clip: { startSeconds: number; endSeconds: number; artist: string | null; title: string }) {
  const library = await libraryId()
  const send = (into: number | null) =>
    callService('/prints/clip', { path, ...clip, name: tracklistLibraryName, ...(into ? { library: into } : {}) }, 120_000)
  const answer = await send(library).catch((error: unknown) => {
    if (library && error instanceof TrackIdError && error.status === 410) return send(null)
    throw error
  })
  const sent = clipSchema.parse(answer)
  if (sent.library !== library) await setLibraryId(sent.library)
  return sent.track
}

async function removeClip(track: number) {
  const library = await libraryId()
  if (!library) return
  await callService(`/prints/${library}/${track}`, null, 30_000, 'DELETE').catch((error: unknown) => {
    // Already gone with its library.
    if (!(error instanceof TrackIdError && error.status === 404)) throw error
  })
}

// One episode's clips at a time, in the order its tracklist was saved.
const syncing = new Map<string, Promise<void>>()

// After a tracklist's saved: sends the marked tracks' clips that aren't in the
// library as they are now, and removes `previous` clips no track has any more.
export function syncTracklistClips(episodeId: string, previous: number[]) {
  const next = (syncing.get(episodeId) ?? Promise.resolve())
    .then(() => sync(episodeId, previous))
    .catch((error: unknown) => reportError(error, { episodeId, msg: 'Adding tracklist clips to Tune ID failed' }))
  syncing.set(episodeId, next)
  void next.finally(() => syncing.get(episodeId) === next && syncing.delete(episodeId))
  return next
}

async function sync(episodeId: string, previous: number[]) {
  if (!trackIdEnabled()) return
  const rows = await db
    .select()
    .from(episodeTracks)
    .where(eq(episodeTracks.episodeId, episodeId))
    .orderBy(asc(episodeTracks.position))
  const [episode] = await db.select({ duration: episodes.durationSeconds }).from(episodes).where(eq(episodes.id, episodeId))
  const duration = episode?.duration ?? null
  const kept = new Set<number>()
  let path: string | null = null

  for (const [index, row] of rows.entries()) {
    if (!row.tuneId) continue
    const key = clipKey(rows, index, duration)
    if (row.tuneIdSentAs && row.tuneIdSentAs === key) {
      if (row.tuneIdTrack) kept.add(row.tuneIdTrack)
      continue
    }
    const times = clipTimes(rows, index, duration)
    if (!times || !key) {
      await db.update(episodeTracks).set({ tuneIdError: 'Needs a start time' }).where(eq(episodeTracks.id, row.id))
      continue
    }
    try {
      path ??= (await episodeFile(episodeId)).path
      const track = await sendClip(path, { ...times, artist: row.artist, title: row.title })
      kept.add(track)
      await db
        .update(episodeTracks)
        .set({ tuneIdTrack: track, tuneIdSentAs: key, tuneIdError: null })
        .where(eq(episodeTracks.id, row.id))
      logger.info({ episodeId, track, ...times }, 'Tracklist clip added to Tune ID')
    } catch (error) {
      if (!(error instanceof TrackIdError && error.status === 422)) reportError(error, { episodeId, msg: 'Tracklist clip failed' })
      const reason = error instanceof TrackIdError && error.status === 422 ? error.message : 'Couldn’t be added. Save again to retry.'
      await db.update(episodeTracks).set({ tuneIdError: reason }).where(eq(episodeTracks.id, row.id))
    }
  }

  for (const track of new Set(previous)) {
    if (kept.has(track)) continue
    await removeClip(track).catch((error: unknown) => reportError(error, { episodeId, track, msg: 'Removing a tracklist clip failed' }))
  }
}
