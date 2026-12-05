import { z } from 'zod'

// Tune ID's engines (see track-id.server.ts): Panako matches the site's own
// fingerprinted library; Shazam knows most released music but limits how
// often it's asked.
export const tuneIdEngines = ['panako', 'shazam'] as const
export type TuneIdEngine = (typeof tuneIdEngines)[number]
export const tuneIdEngineNames: Record<TuneIdEngine, string> = { panako: 'Panako', shazam: 'Shazam' }

export const tuneIdEngineSchema = z.object({ engine: z.enum(tuneIdEngines) })

// A prints file: a library's fingerprints and tags, made with podnoms-fingerprint's
// `prints` command. Around 140 KB a track, so this is tens of thousands of tracks.
// podnoms-fingerprint's image, which makes prints files with its `prints` command.
export const printsImage = 'ghcr.io/fergalmoran/podnoms-fingerprint'

export const maxPrintsBytes = 8 * 1024 * 1024 * 1024
export const printsLibraryNameMaxLength = 200
