// Fingerprinting music in the browser for Tune ID's library. Any signed-in
// user can do it on /fingerprints: the page runs podnoms-fingerprint's own
// fingerprinter (a Web Worker with Panako's code and ffmpeg in WebAssembly,
// served from the service through /fingerprint/<version>/*), so the music
// never leaves their computer, only its fingerprints and tags. It asks which
// tracks the library already has (knownFingerprints) and sends the rest in
// batches (receiveFingerprints), all into one library per user in the service,
// recorded in fingerprint_library. Admins can remove anyone's.
import '@tanstack/react-start/server-only'
import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { env } from '~/env'
import {
  fingerprintAssetPattern,
  fingerprintBatchMaxBytes,
  fingerprintBatchMaxTracks,
  knownFingerprintsMax,
} from '~/lib/fingerprints'
import { db } from '~/server/db/client.server'
import { fingerprintLibraries, users } from '~/server/db/schema'
import { logger } from '~/server/logger.server'
import { getSiteSettings } from '~/server/site-settings.server'
import { ensureTrackIdDir, stagedPrintsMediaPath, stagedPrintsPath } from '~/server/storage.server'
import { callService, TrackIdError, trackIdEnabled, trackIdLibrary } from '~/server/track-id.server'
import { UploadError } from '~/server/uploads.server'

const serviceUrl = env.FINGERPRINT_URL?.replace(/\/$/, '') ?? null
// Checking and unpacking a batch is quick; adding it to the index happens after.
const batchTimeoutMs = 2 * 60_000

// ---- The fingerprinter's files ----

let version: { value: string | null; at: number } | null = null

// The version of the fingerprinter the service has (a hash of its files), or
// null when it hasn't one or can't be reached. Checked once a minute.
export async function fingerprintsVersion() {
  if (!trackIdEnabled()) return null
  if (version && Date.now() - version.at < 60_000) return version.value
  try {
    const health = z.object({ web: z.string().nullable().optional() }).parse(await callService('/health', null, 5_000))
    version = { value: health.web ?? null, at: Date.now() }
  } catch (error) {
    logger.warn({ err: error }, 'Couldn’t ask the track identifier for its fingerprinter')
    version = { value: null, at: Date.now() }
  }
  return version.value
}

const assetTypes: Record<string, string> = {
  js: 'text/javascript',
  mjs: 'text/javascript',
  wasm: 'application/wasm',
  map: 'application/json',
}

// One of the fingerprinter's files, for /fingerprint/<version>/<file>: only
// under the current version, which never changes, so it's cached for good.
export async function fingerprintAsset(requested: string, file: string) {
  if (!serviceUrl || !fingerprintAssetPattern.test(file)) return null
  if (requested !== (await fingerprintsVersion())) return null
  const response = await fetch(`${serviceUrl}/web/${file}`, {
    headers: { Authorization: `Bearer ${env.FINGERPRINT_SECRET}` },
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null)
  if (!response?.ok || !response.body) return null
  return new Response(response.body, {
    headers: {
      'Content-Type': assetTypes[file.split('.').pop()!] ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// ---- What the library has ----

// Those of `ids` that Tune ID's library already has, so the page needn't
// fingerprint them.
export async function knownFingerprints(ids: number[]) {
  const unique = [...new Set(ids)].slice(0, knownFingerprintsMax)
  if (unique.length === 0) return []
  const { known } = z.object({ known: z.array(z.number()) }).parse(await callService('/prints/known', { ids: unique }, 15_000))
  return known
}

// How many tracks the user has added.
export async function myFingerprints(userId: string) {
  const [row] = await db
    .select({ tracks: fingerprintLibraries.tracks })
    .from(fingerprintLibraries)
    .where(eq(fingerprintLibraries.userId, userId))
    .limit(1)
  return { tracks: row?.tracks ?? 0 }
}

// ---- Receiving batches ----

// The tracks a batch's manifest lists: it's a podnoms-prints .tar.gz, which
// the service checks in full; this only counts them, for the limits.
export function batchTrackCount(batch: Uint8Array) {
  let tar: Buffer
  try {
    tar = gunzipSync(batch, { maxOutputLength: 64 * 1024 * 1024 })
  } catch {
    throw new UploadError('That isn’t a prints batch', 422)
  }
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512)
    if (header.every((byte) => byte === 0)) break
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '')
    const size = Number.parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8)
    if (!Number.isSafeInteger(size)) break
    if (name === 'manifest.json') {
      try {
        const manifest = JSON.parse(tar.subarray(at + 512, at + 512 + size).toString('utf8')) as { tracks?: unknown }
        if (Array.isArray(manifest.tracks)) return manifest.tracks.length
      } catch {
        // Falls through to the refusal below.
      }
      break
    }
    at += 512 + Math.ceil(size / 512) * 512
  }
  throw new UploadError('That isn’t a prints batch', 422)
}

const today = () => new Date().toISOString().slice(0, 10)

// One user's batches are taken one at a time, so their first two can't each
// make a library. (Jobs and requests run in a single instance.)
const queues = new Map<string, Promise<unknown>>()

// Receives one batch of the user's fingerprints and hands it to the service,
// into their library (made with their first batch). Refused over the size or
// daily limits (413, 429), or when the service finds it no good (422).
export async function receiveFingerprints(userId: string, batch: Uint8Array) {
  if (!trackIdEnabled()) throw new UploadError('Track identification isn’t set up', 503)
  if (batch.length === 0) throw new UploadError('Nothing was sent', 400)
  if (batch.length > fingerprintBatchMaxBytes) throw new UploadError('That batch is too big', 413)
  const count = batchTrackCount(batch)
  if (count === 0) throw new UploadError('That batch has no tracks', 422)
  if (count > fingerprintBatchMaxTracks) throw new UploadError('That batch has too many tracks', 413)

  const previous = queues.get(userId) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(() => receive(userId, batch, count))
  queues.set(userId, run)
  try {
    return await run
  } finally {
    if (queues.get(userId) === run) queues.delete(userId)
  }
}

async function receive(userId: string, batch: Uint8Array, count: number) {
  const [user] = await db.select({ slug: users.slug }).from(users).where(eq(users.id, userId)).limit(1)
  if (!user) throw new UploadError('You need to be signed in', 401)
  const [mine] = await db.select().from(fingerprintLibraries).where(eq(fingerprintLibraries.userId, userId)).limit(1)
  const day = today()
  const sentToday = mine?.day === day ? mine.tracksToday : 0
  const { fingerprintTracksPerDay } = await getSiteSettings()
  if (sentToday + count > fingerprintTracksPerDay) {
    throw new UploadError('That’s as many tracks as can be added in a day. The rest can be added tomorrow.', 429)
  }

  await ensureTrackIdDir()
  const uploadId = randomUUID()
  await writeFile(stagedPrintsPath(uploadId), batch)
  let library: number
  try {
    library = await sendBatch(uploadId, `@${user.slug}`, mine?.serviceLibraryId)
  } catch (error) {
    // An admin removed it meanwhile: a new one is started.
    if (mine && error instanceof TrackIdError && error.status === 422 && /removed/.test(error.message)) {
      await db.delete(fingerprintLibraries).where(eq(fingerprintLibraries.userId, userId))
      library = await sendBatch(uploadId, `@${user.slug}`)
    } else if (error instanceof TrackIdError && error.status === 422) {
      throw new UploadError(error.message, 422)
    } else {
      throw error
    }
  } finally {
    await rm(stagedPrintsPath(uploadId), { force: true })
  }

  const kept = mine?.serviceLibraryId === library
  await db
    .insert(fingerprintLibraries)
    .values({ userId, serviceLibraryId: library, tracks: count, day, tracksToday: count })
    .onConflictDoUpdate({
      target: fingerprintLibraries.userId,
      set: {
        serviceLibraryId: library,
        tracks: kept ? mine.tracks + count : count,
        day,
        tracksToday: sentToday + count,
        updatedAt: new Date(),
      },
    })
  return { added: count }
}

async function sendBatch(uploadId: string, name: string, library?: number) {
  const body = { path: stagedPrintsMediaPath(uploadId), name, ...(library ? { library } : {}) }
  return z.object({ library: z.number() }).parse(await callService('/prints', body, batchTimeoutMs)).library
}

// ---- Admins ----

// Who each of the service's libraries is from, by its ID there (libraries an
// admin uploaded as a prints file aren't anyone's).
export async function fingerprintLibraryOwners(serviceLibraryIds: number[]) {
  if (serviceLibraryIds.length === 0) return {}
  const rows = await db
    .select({
      serviceLibraryId: fingerprintLibraries.serviceLibraryId,
      userId: users.id,
      name: users.name,
      slug: users.slug,
    })
    .from(fingerprintLibraries)
    .innerJoin(users, eq(users.id, fingerprintLibraries.userId))
    .where(inArray(fingerprintLibraries.serviceLibraryId, serviceLibraryIds))
  return Object.fromEntries(rows.map(({ serviceLibraryId, ...owner }) => [serviceLibraryId, owner]))
}

export type FingerprintLibraryOwner = { userId: string; name: string | null; slug: string }

// Tune ID's library, as the admin page shows it: each library with who it's
// from (null for prints files admins uploaded). Null when the service can't
// be reached.
export async function adminTrackIdLibrary() {
  const library = await trackIdLibrary()
  if (!library) return null
  const owners: Record<number, FingerprintLibraryOwner> = await fingerprintLibraryOwners(library.libraries.map((l) => l.id))
  return { ...library, libraries: library.libraries.map((l) => ({ ...l, owner: owners[l.id] ?? null })) }
}

export type AdminTrackIdLibrary = NonNullable<Awaited<ReturnType<typeof adminTrackIdLibrary>>>

// Takes a library out of Tune ID's: its tracks no other library has leave the
// index (in the background, in the service). Its owner, if it's someone's,
// starts a new one if they fingerprint more.
export async function removeFingerprintLibrary(serviceLibraryId: number) {
  await callService(`/prints/${serviceLibraryId}`, null, 30_000, 'DELETE')
  await db.delete(fingerprintLibraries).where(eq(fingerprintLibraries.serviceLibraryId, serviceLibraryId))
  logger.info({ serviceLibraryId }, 'Removed a fingerprint library')
}
