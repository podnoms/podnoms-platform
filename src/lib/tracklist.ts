// Episode tracklists, shared by the editor on the episode's manage page, the public
// episode page and the server (see tracklist.server.ts).
import { z } from 'zod'

export const trackFieldMaxLength = 200
export const maxTracks = 500
// Longer than any episode; only there to keep nonsense out.
const maxSeconds = 48 * 3600

const seconds = z.number().int().min(0).max(maxSeconds).nullable()

export const trackSchema = z
  .object({
    artist: z.string().trim().max(trackFieldMaxLength).nullable(),
    title: z.string().trim().min(1, 'Give the track a name').max(trackFieldMaxLength),
    startSeconds: seconds,
    endSeconds: seconds,
    // An admin's choice to add the track to Tune ID's library (see tracklist-clips.server.ts).
    tuneId: z.boolean().optional(),
  })
  .refine((track) => track.startSeconds == null || track.endSeconds == null || track.endSeconds > track.startSeconds, {
    message: 'A track has to end after it starts',
    path: ['endSeconds'],
  })

export type TrackInput = z.infer<typeof trackSchema>

export const saveTracklistSchema = z.object({
  episodeId: z.string().min(1),
  tracks: z.array(trackSchema).max(maxTracks),
})

export type Track = TrackInput & { id: string }

// Where a track added to Tune ID is in Tune ID's library, for its owner.
export type TuneIdState = 'added' | 'pending' | 'failed'


// "1:05", "12:30" or "2:00:10" (and "75:00", for those who count in minutes)
// as seconds; null for anything else, blank included.
export function parseClock(text: string): number | null {
  const match = /^\s*(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\s*$/.exec(text)
  if (!match) return null
  const [, h, m, s] = match
  if (Number(s) > 59 || (h !== undefined && Number(m) > 59)) return null
  return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s)
}

const clockPattern = /\(?\[?\b(?:\d{1,2}:)?\d{1,3}:\d{2}\b\]?\)?/g
const numbering = /^\s*\d{1,3}[.)]\s+/
const separators = /^[\s\-–—|:.]+|[\s\-–—|:]+$/g
const artistTitle = /\s+[-–—]\s+/

// A tracklist pasted as text, one track to a line, as DJs and sites write them:
//   00:00 Artist - Title
//   1. Artist – Title [12:30]
//   [1:02:10 - 1:06:45] Artist - Title
//   Artist - Title
// A line's first time is where the track starts and a second one where it
// ends. Without " - ", the whole line is the title. Blank lines are skipped.
export function parseTracklistText(text: string): TrackInput[] {
  const tracks: TrackInput[] = []
  for (const line of text.split(/\r?\n/)) {
    const times = [...line.matchAll(clockPattern)].map((match) => parseClock(match[0].replace(/[[\]()]/g, '')))
    const rest = line.replace(clockPattern, ' ').replace(numbering, '').replace(separators, '').replace(/\s+/g, ' ')
    if (!rest) continue
    const split = artistTitle.exec(rest)
    const artist = split ? rest.slice(0, split.index).trim() : null
    const title = split ? rest.slice(split.index + split[0].length).trim() : rest
    const startSeconds = times[0] ?? null
    const end = times[1] ?? null
    tracks.push({
      artist: artist ? artist.slice(0, trackFieldMaxLength) : null,
      title: (title || rest).slice(0, trackFieldMaxLength),
      startSeconds,
      endSeconds: end !== null && startSeconds !== null && end > startSeconds ? end : null,
    })
    if (tracks.length === maxTracks) break
  }
  return tracks
}

// The track playing at this point: the one that started most recently, unless
// it has ended. Null before the first, after one ends, or when none have times.
export function currentTrackIndex(tracks: Pick<Track, 'startSeconds' | 'endSeconds'>[], position: number) {
  let current: number | null = null
  for (const [index, track] of tracks.entries()) {
    if (track.startSeconds == null || track.startSeconds > position) continue
    if (current === null || track.startSeconds >= tracks[current]!.startSeconds!) current = index
  }
  if (current === null) return null
  const end = tracks[current]!.endSeconds
  return end != null && position >= end ? null : current
}

// "Artist – Title", or the title alone.
export function trackName(track: Pick<Track, 'artist' | 'title'>) {
  return track.artist ? `${track.artist} – ${track.title}` : track.title
}

export type TracklistRow<T> =
  | { kind: 'track'; track: T; number: number; index: number }
  // `before`: the index of the track after the gap.
  | { kind: 'gap'; startSeconds: number; endSeconds: number; before: number }

// A tracklist as listeners see it: its tracks, numbered, with a gap wherever
// one track ends before the next starts, or before the first, where nothing's
// known, so it always starts at 0:00.
export function tracklistRows<T extends Pick<Track, 'startSeconds' | 'endSeconds'>>(tracks: T[]): TracklistRow<T>[] {
  const rows: TracklistRow<T>[] = []
  for (const [index, track] of tracks.entries()) {
    const before = tracks[index - 1]
    if (index === 0 && track.startSeconds != null && track.startSeconds > 0) {
      rows.push({ kind: 'gap', startSeconds: 0, endSeconds: track.startSeconds, before: 0 })
    } else if (before?.endSeconds != null && track.startSeconds != null && track.startSeconds > before.endSeconds) {
      rows.push({ kind: 'gap', startSeconds: before.endSeconds, endSeconds: track.startSeconds, before: index })
    }
    rows.push({ kind: 'track', track, number: index + 1, index })
  }
  return rows
}

// Where an Unknown gap is closed up, as identifying closes a transition
// (bridgeTransitions): the track before plays until its middle, the next one
// from there.
export function gapMiddle(startSeconds: number, endSeconds: number): number {
  return Math.round((startSeconds + endSeconds) / 2)
}

// The stretch of the episode a track plays in, for adding it to Tune ID: from
// its start to its end, or else the next track's start, or else the end of the
// episode. Null without a start.
export function clipTimes(
  tracks: Pick<Track, 'startSeconds' | 'endSeconds'>[],
  index: number,
  duration: number | null,
): { startSeconds: number; endSeconds: number } | null {
  const start = tracks[index]!.startSeconds
  if (start == null) return null
  const next = tracks.flatMap((track) => (track.startSeconds != null && track.startSeconds > start ? [track.startSeconds] : []))
  const end = tracks[index]!.endSeconds ?? (next.length ? Math.min(...next) : duration)
  return end != null && end > start ? { startSeconds: start, endSeconds: Math.floor(end) } : null
}
