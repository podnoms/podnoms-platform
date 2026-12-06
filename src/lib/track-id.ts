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
