// Episode tracklists: the tracks played in an episode, mostly mixes, in the
// order its owner put them. Saved whole from the manage page's editor, so the
// order is just the list's.
import '@tanstack/react-start/server-only'
import { and, asc, eq } from 'drizzle-orm'
import { db } from '~/server/db/client.server'
import { episodes, episodeTracks, shows } from '~/server/db/schema'
import type { Track, TrackInput, TuneIdState } from '~/lib/tracklist'
import { clipKey, syncTracklistClips, tuneIdState } from '~/server/tracklist-clips.server'
import { isAdmin } from '~/server/users.server'

// The episode's tracks, in order. Callers check the viewer may see the episode.
export async function listTracklist(episodeId: string): Promise<Track[]> {
  return db
    .select({
      id: episodeTracks.id,
      artist: episodeTracks.artist,
      title: episodeTracks.title,
      startSeconds: episodeTracks.startSeconds,
      endSeconds: episodeTracks.endSeconds,
    })
    .from(episodeTracks)
    .where(eq(episodeTracks.episodeId, episodeId))
    .orderBy(asc(episodeTracks.position))
}

export type OwnTrack = Track & { tuneId: boolean; tuneIdState: TuneIdState | null; tuneIdError: string | null }

// The episode's tracks for its owner's manage page: with, for admins' marked
// tracks, where they are in Tune ID's library.
export async function listOwnTracklist(episodeId: string): Promise<OwnTrack[]> {
  const [rows, [episode]] = await Promise.all([
    db.select().from(episodeTracks).where(eq(episodeTracks.episodeId, episodeId)).orderBy(asc(episodeTracks.position)),
    db.select({ duration: episodes.durationSeconds }).from(episodes).where(eq(episodes.id, episodeId)),
  ])
  return rows.map((row, index) => {
    const state = tuneIdState(rows, index, episode?.duration ?? null)
    return {
      id: row.id,
      artist: row.artist,
      title: row.title,
      startSeconds: row.startSeconds,
      endSeconds: row.endSeconds,
      tuneId: row.tuneId,
      tuneIdState: state,
      tuneIdError: state === 'failed' ? row.tuneIdError : null,
    }
  })
}

// Replaces the episode's tracklist with these tracks, in this order; an empty
// list removes it. An admin's marked tracks are then added to Tune ID's library
// in the background (see tracklist-clips.server.ts). Resolves to whether the
// episode was the user's.
export async function saveTracklist(userId: string, episodeId: string, tracks: TrackInput[]) {
  const [own] = await db
    .select({ id: episodes.id, duration: episodes.durationSeconds })
    .from(episodes)
    .innerJoin(shows, and(eq(shows.id, episodes.showId), eq(shows.userId, userId)))
    .where(eq(episodes.id, episodeId))
    .limit(1)
  if (!own) return false
  const admin = await isAdmin(userId)
  const before = await db
    .select({ tuneIdTrack: episodeTracks.tuneIdTrack, tuneIdSentAs: episodeTracks.tuneIdSentAs })
    .from(episodeTracks)
    .where(eq(episodeTracks.episodeId, episodeId))
  // A marked track whose clip is in the library as it is now keeps it.
  const sent = new Map(before.flatMap((row) => (row.tuneIdSentAs && row.tuneIdTrack ? [[row.tuneIdSentAs, row.tuneIdTrack]] : [])))
  const marked = tracks.map((track, index) => {
    const tuneId = admin && Boolean(track.tuneId)
    const key = tuneId ? clipKey(tracks, index, own.duration) : null
    const tuneIdTrack = key ? sent.get(key) : undefined
    return { ...track, tuneId, tuneIdTrack: tuneIdTrack ?? null, tuneIdSentAs: tuneIdTrack ? key : null }
  })
  await replaceTracklist(episodeId, marked)
  const previous = before.flatMap((row) => (row.tuneIdTrack ? [row.tuneIdTrack] : []))
  if (marked.some((track) => track.tuneId) || previous.length) void syncTracklistClips(episodeId, previous)
  return true
}

// Makes these the episode's tracks, whoever's it is: callers check.
export async function replaceTracklist(
  episodeId: string,
  tracks: (TrackInput & { tuneIdTrack?: number | null; tuneIdSentAs?: string | null })[],
) {
  await db.transaction(async (tx) => {
    await tx.delete(episodeTracks).where(eq(episodeTracks.episodeId, episodeId))
    if (tracks.length === 0) return
    await tx.insert(episodeTracks).values(
      tracks.map((track, position) => ({
        episodeId,
        position,
        artist: track.artist?.trim() || null,
        title: track.title.trim(),
        startSeconds: track.startSeconds,
        endSeconds: track.endSeconds,
        tuneId: track.tuneId ?? false,
        tuneIdTrack: track.tuneIdTrack ?? null,
        tuneIdSentAs: track.tuneIdSentAs ?? null,
      })),
    )
  })
}
