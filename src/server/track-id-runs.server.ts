// Identifying a whole mix's tracks, which admins start on an episode's page
// (not run automatically yet). Each run is a row in track_id_run, worked by
// the `track-id` job (inline, in the background, without Redis): the service
// matches the episode against its library with Panako, which takes a minute or
// so for a long mix. What it finds is only kept on the run; an admin looks it
// over on the admin page's Tune ID tab and can make it the episode's
// tracklist, replacing what's there. A run that finds tracks becomes the
// tracklist by itself when that replaces nothing anyone wrote (see
// tracklistIsFree). When whoever started the run has paid access (admins
// do), what Panako left unknown is then asked of Shazam (fillGapsWithShazam).
import '@tanstack/react-start/server-only'
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { bridgeTransitions } from '~/lib/track-id'
import type { TrackInput } from '~/lib/tracklist'
import { db } from '~/server/db/client.server'
import { episodes, shows, trackIdRuns, users, type IdentifiedTrackRow } from '~/server/db/schema'
import { logger, reportError } from '~/server/logger.server'
import { showRefColumns } from '~/server/shows.server'
import { hasPaidAccess } from '~/server/subscriptions.server'
import { fillGapsWithShazam, identifyEpisodeTracks, TrackIdError } from '~/server/track-id.server'
import { listTracklist, replaceTracklist } from '~/server/tracklist.server'

// A run still queued or running after this was interrupted (a restart, or a
// lost job), and can be started again.
export const staleRunMs = 30 * 60_000

export type TrackIdRunStatus = 'queued' | 'running' | 'done' | 'failed'

// How far each run under way has got (0 to 1), kept in memory like episodes'
// processing progress: only one app instance runs jobs.
const progress = new Map<string, number>()

const isStale = (run: { status: TrackIdRunStatus; createdAt: Date }, now = Date.now()) =>
  (run.status === 'queued' || run.status === 'running') && now - run.createdAt.getTime() > staleRunMs

// As it's shown: an interrupted run has failed, one running says how far it
// has got, and what was found has its transitions bridged (it's kept as it
// was matched).
function present<
  T extends {
    id: string
    status: TrackIdRunStatus
    createdAt: Date
    error: string | null
    tracks: IdentifiedTrackRow[] | null
  },
>(run: T) {
  const tracks = run.tracks && bridgeTransitions(run.tracks)
  if (isStale(run)) return { ...run, tracks, status: 'failed' as const, error: 'Interrupted', progress: null }
  return { ...run, tracks, progress: run.status === 'running' ? (progress.get(run.id) ?? 0) : null }
}

// Starts identifying the episode's tracks, or returns the run already under
// way for it. The episode must be ready.
export async function startTrackIdRun(adminId: string, episodeId: string) {
  const [episode] = await db.select({ status: episodes.status }).from(episodes).where(eq(episodes.id, episodeId)).limit(1)
  if (!episode) throw new TrackIdError('Episode not found')
  if (episode.status !== 'ready') throw new TrackIdError('The episode isn’t ready yet')

  const [current] = await db
    .select()
    .from(trackIdRuns)
    .where(and(eq(trackIdRuns.episodeId, episodeId), inArray(trackIdRuns.status, ['queued', 'running'])))
    .orderBy(desc(trackIdRuns.createdAt))
    .limit(1)
  if (current && !isStale(current)) return current

  const [run] = await db.insert(trackIdRuns).values({ episodeId, requestedBy: adminId }).returning()
  // Imported here, as the job queue needs this module.
  const { queueJob } = await import('~/server/jobs.server')
  if (!(await queueJob('track-id', { runId: run!.id }, { attempts: 1 }))) {
    void runTrackIdJob(run!.id).catch((error: unknown) => reportError(error, { runId: run!.id, msg: 'Track ID run failed' }))
  }
  return run!
}

// The `track-id` job: works the run, recording what was found or why it failed.
export async function runTrackIdJob(runId: string) {
  const [run] = await db
    .update(trackIdRuns)
    .set({ status: 'running', startedAt: new Date() })
    .where(and(eq(trackIdRuns.id, runId), eq(trackIdRuns.status, 'queued')))
    .returning()
  if (!run) return { skipped: true }
  try {
    progress.set(runId, 0)
    // Panako's matching is most of the progress shown, Shazam's lookups the rest.
    const withShazam = run.requestedBy !== null && (await hasPaidAccess(run.requestedBy))
    const panakoShare = withShazam ? 0.8 : 1
    const matched = await identifyEpisodeTracks(run.episodeId, (fraction) =>
      progress.set(runId, fraction * panakoShare),
    )
    const tracks = withShazam
      ? await fillGapsWithShazam(run.episodeId, matched, (fraction) =>
          progress.set(runId, panakoShare + fraction * (1 - panakoShare)),
        )
      : matched
    await db
      .update(trackIdRuns)
      .set({ status: 'done', tracks, finishedAt: new Date() })
      .where(eq(trackIdRuns.id, runId))
    const applied = tracks.length > 0 && (await tracklistIsFree(run.episodeId)) && (await applyTrackIdRun(runId))
    logger.info({ runId, episodeId: run.episodeId, tracks: tracks.length, fromShazam: tracks.length - matched.length, applied }, 'Identified a mix’s tracks')
    return { tracks: tracks.length, applied }
  } catch (error) {
    const message = error instanceof TrackIdError ? error.message : 'Something went wrong identifying the tracks'
    await db
      .update(trackIdRuns)
      .set({ status: 'failed', error: message, finishedAt: new Date() })
      .where(eq(trackIdRuns.id, runId))
    if (!(error instanceof TrackIdError)) reportError(error, { runId, msg: 'Track ID run failed' })
    else logger.warn({ runId, err: error }, 'Track ID run failed')
    return { failed: message }
  } finally {
    progress.delete(runId)
  }
}

// The episode's latest run, for its page, with what it found once it's done
// (which admins see as the episode plays).
export async function latestTrackIdRun(episodeId: string) {
  const [run] = await db
    .select({
      id: trackIdRuns.id,
      status: trackIdRuns.status,
      tracks: trackIdRuns.tracks,
      error: trackIdRuns.error,
      createdAt: trackIdRuns.createdAt,
      appliedAt: trackIdRuns.appliedAt,
    })
    .from(trackIdRuns)
    .where(eq(trackIdRuns.episodeId, episodeId))
    .orderBy(desc(trackIdRuns.createdAt))
    .limit(1)
  if (!run) return null
  const { tracks, ...rest } = present(run)
  return { ...rest, tracks: rest.status === 'done' ? (tracks ?? []) : null, found: tracks?.length ?? null }
}

export type TrackIdRunSummary = NonNullable<Awaited<ReturnType<typeof latestTrackIdRun>>>

// The latest runs, newest first, with their episodes, for the Tune ID tab.
export async function listTrackIdRuns(limit = 50) {
  const rows = await db
    .select({
      id: trackIdRuns.id,
      status: trackIdRuns.status,
      tracks: trackIdRuns.tracks,
      error: trackIdRuns.error,
      createdAt: trackIdRuns.createdAt,
      startedAt: trackIdRuns.startedAt,
      finishedAt: trackIdRuns.finishedAt,
      appliedAt: trackIdRuns.appliedAt,
      episodeId: episodes.id,
      episodeTitle: episodes.title,
      episodeSlug: episodes.slug,
      showTitle: shows.title,
      ...showRefColumns,
    })
    .from(trackIdRuns)
    .innerJoin(episodes, eq(episodes.id, trackIdRuns.episodeId))
    .innerJoin(shows, eq(shows.id, episodes.showId))
    .innerJoin(users, eq(users.id, shows.userId))
    .orderBy(desc(trackIdRuns.createdAt))
    .limit(limit)
  return rows.map(present)
}

export type TrackIdRunRow = Awaited<ReturnType<typeof listTrackIdRuns>>[number]

// A run's tracks as the tracklist they make.
const tracklistOf = (tracks: IdentifiedTrackRow[]) =>
  bridgeTransitions(tracks).map(({ artist, title, startSeconds, endSeconds }) => ({
    artist,
    title,
    startSeconds,
    endSeconds,
  }))

const sameTracks = (a: TrackInput[], b: TrackInput[]) =>
  a.length === b.length &&
  a.every(
    (track, index) =>
      (track.artist?.trim() || null) === (b[index]!.artist?.trim() || null) &&
      track.title.trim() === b[index]!.title.trim() &&
      track.startSeconds === b[index]!.startSeconds &&
      track.endSeconds === b[index]!.endSeconds,
  )

// Whether a run may make the episode's tracklist without asking: it has none,
// or the one an earlier run made, untouched since. A tracklist anyone wrote or
// edited is only replaced by an admin choosing to on the Tune ID tab.
export async function tracklistIsFree(episodeId: string) {
  const current = await listTracklist(episodeId)
  if (current.length === 0) return true
  const [made] = await db
    .select({ tracks: trackIdRuns.tracks })
    .from(trackIdRuns)
    .where(and(eq(trackIdRuns.episodeId, episodeId), isNotNull(trackIdRuns.appliedAt)))
    .orderBy(desc(trackIdRuns.appliedAt))
    .limit(1)
  return Boolean(made?.tracks && sameTracks(current, tracklistOf(made.tracks)))
}

// Makes a finished run's tracks the episode's tracklist, replacing it. False
// if the run isn't finished or found nothing.
export async function applyTrackIdRun(runId: string) {
  const [run] = await db.select().from(trackIdRuns).where(eq(trackIdRuns.id, runId)).limit(1)
  if (!run || run.status !== 'done' || !run.tracks?.length) return false
  await replaceTracklist(run.episodeId, tracklistOf(run.tracks))
  await db.update(trackIdRuns).set({ appliedAt: new Date() }).where(eq(trackIdRuns.id, runId))
  return true
}
