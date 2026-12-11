import { z } from 'zod'

// Tune ID's engines (see track-id.server.ts): Panako matches the site's own
// fingerprinted library; Shazam knows most released music but limits how
// often it's asked.
export const tuneIdEngines = ['panako', 'shazam'] as const
export type TuneIdEngine = (typeof tuneIdEngines)[number]
export const tuneIdEngineNames: Record<TuneIdEngine, string> = { panako: 'Panako', shazam: 'Shazam' }

export const tuneIdEngineSchema = z.object({ engine: z.enum(tuneIdEngines) })

// podnoms-fingerprint's image, which makes prints files with its `prints` command.
export const printsImage = 'ghcr.io/fergalmoran/podnoms-fingerprint'

// A prints file: a library's fingerprints and tags, made with podnoms-fingerprint's
// `prints` command. Around 140 KB a track, so this is tens of thousands of tracks.
export const maxPrintsBytes = 8 * 1024 * 1024 * 1024
export const printsLibraryNameMaxLength = 200

// How far a found track is taken to reach past where it was matched. Panako
// only matches a track where it plays on its own, so a mix's transitions come
// out as gaps between tracks.
export const transitionReachSeconds = 75
// What's left in the middle of a longer gap is only shown as unknown when it's
// at least this long; anything shorter is a long transition, not a track.
export const minUnknownSeconds = 60

// Found tracks with the gaps between them closed up to `transitionReachSeconds`
// from each side: a gap that short is a transition, split at its middle (the
// outgoing track until halfway, then the incoming one), as is one that would
// leave less than `minUnknownSeconds` between them, while a longer one keeps
// its middle, where something that wasn't found is playing. Tracks are
// in the order they play, as identifying gives them.
export function bridgeTransitions<T extends { startSeconds: number | null; endSeconds: number | null }>(
  tracks: T[],
): T[] {
  const bridged = tracks.map((track) => ({ ...track }))
  for (let index = 1; index < bridged.length; index++) {
    const before = bridged[index - 1]!
    const after = bridged[index]!
    if (before.endSeconds == null || after.startSeconds == null) continue
    const gap = after.startSeconds - before.endSeconds
    if (gap <= 0) continue
    const reach = gap - 2 * transitionReachSeconds < minUnknownSeconds ? gap / 2 : transitionReachSeconds
    before.endSeconds += Math.floor(reach)
    after.startSeconds -= Math.ceil(reach)
  }
  return bridged
}

// What a run's Panako matching left unknown is asked of Shazam, when whoever
// started the run has paid access: one lookup per this much of each stretch,
// at its middle. Shazam listens to the 32 s from where it's asked.
export const shazamProbeSeconds = 240
const shazamListenSeconds = 32

export type Stretch = { startSeconds: number; endSeconds: number }

// The stretches of the episode that found tracks leave unknown, as they'd be
// shown (after bridgeTransitions): between tracks, before the first and after
// the last, each at least `minUnknownSeconds` long.
export function unknownStretches(
  tracks: { startSeconds: number | null; endSeconds: number | null }[],
  durationSeconds: number | null,
): Stretch[] {
  const placed = bridgeTransitions(tracks).filter(
    (track): track is typeof track & { startSeconds: number } => track.startSeconds != null,
  )
  const stretches: Stretch[] = []
  const add = (startSeconds: number, endSeconds: number) => {
    if (endSeconds - startSeconds >= minUnknownSeconds) stretches.push({ startSeconds, endSeconds })
  }
  if (placed.length === 0) {
    if (durationSeconds) add(0, durationSeconds)
    return stretches
  }
  add(0, placed[0]!.startSeconds - transitionReachSeconds)
  let from = placed[0]!.endSeconds ?? placed[0]!.startSeconds
  for (const track of placed.slice(1)) {
    add(from, track.startSeconds)
    from = Math.max(from, track.endSeconds ?? track.startSeconds)
  }
  if (durationSeconds) add(from + transitionReachSeconds, durationSeconds)
  return stretches
}

// Where to ask Shazam about each stretch: split into parts of about
// `shazamProbeSeconds`, each asked about at its middle, and taken to be
// whatever's heard there.
export function shazamProbes(stretches: Stretch[]): (Stretch & { atSeconds: number })[] {
  return stretches.flatMap(({ startSeconds, endSeconds }) => {
    const length = endSeconds - startSeconds
    const parts = Math.max(1, Math.round(length / shazamProbeSeconds))
    return Array.from({ length: parts }, (_, index) => {
      const start = Math.round(startSeconds + (index * length) / parts)
      const end = Math.round(startSeconds + ((index + 1) * length) / parts)
      const atSeconds = Math.max(start, Math.round((start + end - shazamListenSeconds) / 2))
      return { startSeconds: start, endSeconds: end, atSeconds }
    })
  })
}

// Loosely the same track: the first artist and the title without its mix
// or version, as Panako's library and Shazam name them differently.
const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[([].*$/, '')
    .replace(/ - .*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
const artistKey = (artist: string | null) =>
  artist ? nameKey(artist.split(/,|&| feat\.? | ft\.? | x /i)[0]!) : null
export function sameTrack(
  a: { artist: string | null; title: string },
  b: { artist: string | null; title: string },
) {
  if (nameKey(a.title) !== nameKey(b.title)) return false
  const [artistA, artistB] = [artistKey(a.artist), artistKey(b.artist)]
  return !artistA || !artistB || artistA === artistB
}

// Found tracks with what Shazam heard in the stretches between them, in the
// order they play. A stretch where Shazam heard the track beside it makes
// that track longer, and neighbouring stretches where it heard the same
// track are one.
export function withShazamTracks<
  T extends { artist: string | null; title: string; startSeconds: number; endSeconds: number | null },
>(tracks: T[], heard: (Stretch & { artist: string | null; title: string })[], make: (found: Stretch & { artist: string | null; title: string }) => T): T[] {
  const result = tracks.map((track) => ({ ...track }))
  for (const found of [...heard].sort((a, b) => a.startSeconds - b.startSeconds)) {
    const at = result.findIndex((track) => track.startSeconds >= found.endSeconds)
    const index = at === -1 ? result.length : at
    const before = result[index - 1]
    const after = result[index]
    if (before && sameTrack(before, found)) {
      before.endSeconds = Math.max(before.endSeconds ?? before.startSeconds, found.endSeconds)
    } else if (after && sameTrack(after, found)) {
      after.startSeconds = Math.min(after.startSeconds, found.startSeconds)
    } else {
      result.splice(index, 0, make(found))
    }
  }
  return result
}
