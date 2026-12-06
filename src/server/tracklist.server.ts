// Episode tracklists: the tracks played in an episode, mostly mixes, in the
// order its owner put them. Saved whole from the manage page's editor, so the
// order is just the list's.
import '@tanstack/react-start/server-only'
import { and, asc, eq } from 'drizzle-orm'
import { db } from '~/server/db/client.server'
import { episodes, episodeTracks, shows } from '~/server/db/schema'
import type { Track, TrackInput } from '~/lib/tracklist'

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

// Replaces the episode's tracklist with these tracks, in this order; an empty
// list removes it. Resolves to whether the episode was the user's.
export async function saveTracklist(userId: string, episodeId: string, tracks: TrackInput[]) {
  const [own] = await db
    .select({ id: episodes.id })
    .from(episodes)
    .innerJoin(shows, and(eq(shows.id, episodes.showId), eq(shows.userId, userId)))
    .where(eq(episodes.id, episodeId))
    .limit(1)
  if (!own) return false
  await replaceTracklist(episodeId, tracks)
  return true
}

// Makes these the episode's tracks, whoever's it is: callers check.
export async function replaceTracklist(episodeId: string, tracks: TrackInput[]) {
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
      })),
    )
  })
}
