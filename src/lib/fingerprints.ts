import { z } from 'zod'

// Fingerprinting music in the browser for Tune ID's library (/fingerprints,
// fingerprints.server.ts). The page sends what it makes in batches, each a
// podnoms-prints file of its own.
export const fingerprintBatchMaxTracks = 50
export const fingerprintBatchMaxBytes = 16 * 1024 * 1024

// Asking which tracks the library already has, by Panako's IDs for them.
export const knownFingerprintsMax = 2000
export const knownFingerprintsSchema = z.object({
  ids: z
    .array(
      z
        .number()
        .int()
        .positive()
        .max(2 ** 31 - 1),
    )
    .max(knownFingerprintsMax),
})

export const fingerprintLibrarySchema = z.object({ libraryId: z.number().int().positive() })

// The browser fingerprinter's files, as podnoms-fingerprint serves them.
export const fingerprintAssetPattern = /^(worker\.js(\.map)?|wasm\/(decoder|gaborator)\.(mjs|wasm))$/

// Where the page loads the worker from: versioned, so it can be cached for good.
export const fingerprintWorkerPath = (version: string) => `/fingerprint/${version}/worker.js`

// The music the page fingerprints, by extension (what the decoder reads).
export const fingerprintAudioExtensions = ['mp3', 'flac', 'wav', 'aif', 'aiff', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma', 'alac', 'w64']
