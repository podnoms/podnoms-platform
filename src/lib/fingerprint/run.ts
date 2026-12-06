// Fingerprinting a music folder on /fingerprints, in the browser. Work is done
// by podnoms-fingerprint's worker (loaded from /fingerprint/<version>/), a
// pool of them, which read the files themselves and give back only IDs,
// prints and tags:
//
// 1. Each file's ID (Panako's, from 64 KB of its middle), remembered here.
// 2. Which of those the library already has (checkKnownFingerprints); those,
//    and copies of a file, are skipped.
// 3. The rest fingerprinted, and sent in batches as they're made, so closing
//    the page loses only what's under way. Files that can't be read are
//    remembered, with why, and not tried again.
import type { MusicFile } from '~/lib/fingerprint/folder'
import { fileKey, type SavedFile } from '~/lib/fingerprint/state'
import { tarGz } from '~/lib/fingerprint/tar'
import { fingerprintBatchMaxBytes, fingerprintBatchMaxTracks, knownFingerprintsMax } from '~/lib/fingerprints'

export type FingerprintedTrack = {
  id: number
  tdb: string
  prints: number
  duration: number
  artist: string | null
  title: string
  label: string | null
}

export type Phase = 'checking' | 'fingerprinting' | 'paused' | 'done' | 'stopped' | 'failed'

export type Progress = {
  phase: Phase
  // Music files in the folder, and how many have their ID worked out.
  total: number
  checked: number
  // Skipped: the library has them already, or they're copies of another file.
  inLibrary: number
  // To fingerprint (once checked), how many of those are done (read or not),
  // and how many have been added to the library.
  toAdd: number
  fingerprinted: number
  added: number
  failed: { path: string; reason: string }[]
  musicBytes: number
  sentBytes: number
  error?: string
}

// ---- The plain parts, tested on their own ----

// How many workers: all cores but one, up to 8, and on a computer that says
// how much memory it has, two per GB (each holds a whole decoded track).
export function workerCount(cores = 4, memoryGb?: number) {
  const byCores = Math.max(1, Math.min(8, cores - 1))
  return memoryGb ? Math.max(1, Math.min(byCores, Math.floor(memoryGb * 2))) : byCores
}

// What's known of each file from earlier visits: whether it couldn't be read,
// its ID, or neither yet.
export function plan(files: MusicFile[], saved: Map<string, SavedFile>) {
  const failed: { path: string; reason: string }[] = []
  const needId: MusicFile[] = []
  const withId: { file: MusicFile; id: number }[] = []
  for (const file of files) {
    const known = saved.get(fileKey(file))
    if (known?.failed) failed.push({ path: file.path, reason: known.failed })
    else if (known?.id) withId.push({ file, id: known.id })
    else needId.push(file)
  }
  return { failed, needId, withId }
}

// The files to fingerprint: one per ID the library doesn't have yet.
export function toFingerprint(withId: { file: MusicFile; id: number }[], known: Set<number>) {
  const seen = new Set<number>()
  const files: { file: MusicFile; id: number }[] = []
  for (const entry of withId) {
    if (known.has(entry.id) || seen.has(entry.id)) continue
    seen.add(entry.id)
    files.push(entry)
  }
  return { files, skipped: withId.length - files.length }
}

// Tracks gathered into batches of up to `maxTracks`, or about `maxBytes` of
// prints (a long mix makes a lot), whichever comes first.
export class Batcher {
  private tracks: FingerprintedTrack[] = []
  private bytes = 0

  constructor(
    private readonly maxTracks = Math.min(25, fingerprintBatchMaxTracks),
    private readonly maxBytes = fingerprintBatchMaxBytes,
  ) {}

  get size() {
    return this.tracks.length
  }

  // Adds a track; returns the batch it completes, if it does.
  add(track: FingerprintedTrack) {
    const full = this.tracks.length > 0 && this.bytes + track.tdb.length > this.maxBytes
    const done = full ? this.take() : null
    this.tracks.push(track)
    this.bytes += track.tdb.length
    if (done) return done
    return this.tracks.length >= this.maxTracks || this.bytes >= this.maxBytes ? this.take() : null
  }

  take() {
    const batch = this.tracks
    this.tracks = []
    this.bytes = 0
    return batch
  }
}

const encoder = new TextEncoder()

// A batch as a podnoms-prints file (version 1), as the service loads them.
export function batchFile(tracks: FingerprintedTrack[]) {
  const manifest = {
    format: 'podnoms-prints',
    version: 1,
    createdAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    tracks: tracks.map(({ id, artist, title, label, duration }) => ({ id, artist, title, label, duration })),
  }
  return tarGz([
    { name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest)) },
    ...tracks.map((track) => ({ name: `prints/${track.id}.tdb`, data: encoder.encode(track.tdb) })),
  ])
}

// ---- The workers ----

type Job = { type: 'id' | 'print'; file: File }
type Reply = { key: number; ok: boolean; error?: string } & Partial<FingerprintedTrack>

export class WorkerFailed extends Error {}

// Workers that each take one job at a time.
class WorkerPool {
  private readonly idle: Worker[] = []
  private readonly waiting: ((worker: Worker) => void)[] = []
  private readonly all: Worker[] = []
  private readonly pending = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>()
  private nextKey = 0
  broken: Error | null = null

  constructor(url: string, count: number) {
    for (let i = 0; i < count; i++) {
      const worker = new Worker(url, { type: 'module' })
      worker.onmessage = (event: MessageEvent<Reply>) => {
        const job = this.pending.get(event.data.key)
        this.pending.delete(event.data.key)
        job?.resolve(event.data)
      }
      // A worker that can't load (a new version, or the network) stops the run.
      worker.onerror = (event) => {
        event.preventDefault()
        this.fail(new WorkerFailed('The fingerprinter didn’t load'))
      }
      this.all.push(worker)
      this.idle.push(worker)
    }
  }

  private fail(error: Error) {
    this.broken ??= error
    for (const job of this.pending.values()) job.reject(error)
    this.pending.clear()
  }

  async run(job: Job): Promise<Reply> {
    if (this.broken) throw this.broken
    const worker = this.idle.pop() ?? (await new Promise<Worker>((resolve) => this.waiting.push(resolve)))
    try {
      if (this.broken) throw this.broken
      const key = this.nextKey++
      return await new Promise<Reply>((resolve, reject) => {
        this.pending.set(key, { resolve, reject })
        worker.postMessage({ key, ...job })
      })
    } finally {
      const next = this.waiting.shift()
      if (next) next(worker)
      else this.idle.push(worker)
    }
  }

  terminate() {
    for (const worker of this.all) worker.terminate()
    this.fail(new WorkerFailed('Stopped'))
  }
}

// ---- A run ----

export type RunOptions = {
  workerUrl: string
  files: MusicFile[]
  saved: Map<string, SavedFile>
  workers: number
  known: (ids: number[]) => Promise<number[]>
  send: (batch: Blob) => Promise<void>
  remember: (files: [string, SavedFile][]) => Promise<unknown>
  onProgress: (progress: Progress) => void
}

// Why sending stopped the run, said as the page shows it.
export class SendError extends Error {}

export class FingerprintRun {
  private readonly progress: Progress
  private pool: WorkerPool | null = null
  private pausedUntil: { promise: Promise<void>; resume: () => void } | null = null
  private stopped = false
  private sending: Promise<void> = Promise.resolve()
  private unsent = 0
  private lastEmit = 0
  private emitTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: RunOptions) {
    this.progress = {
      phase: 'checking',
      total: options.files.length,
      checked: 0,
      inLibrary: 0,
      toAdd: 0,
      fingerprinted: 0,
      added: 0,
      failed: [],
      musicBytes: options.files.reduce((sum, file) => sum + file.size, 0),
      sentBytes: 0,
    }
  }

  // Shows progress at most four times a second, and always at the end.
  private emit(now = false) {
    if (this.emitTimer) clearTimeout(this.emitTimer)
    const wait = 250 - (Date.now() - this.lastEmit)
    if (now || wait <= 0) {
      this.lastEmit = Date.now()
      this.options.onProgress({ ...this.progress, failed: [...this.progress.failed] })
    } else {
      this.emitTimer = setTimeout(() => this.emit(true), wait)
    }
  }

  pause() {
    if (this.pausedUntil || this.finished) return
    let resume = () => {}
    const promise = new Promise<void>((resolve) => (resume = resolve))
    this.pausedUntil = { promise, resume }
    this.phaseBeforePause = this.progress.phase
    this.progress.phase = 'paused'
    this.emit(true)
  }

  private phaseBeforePause: Phase = 'checking'

  resume() {
    if (!this.pausedUntil) return
    this.progress.phase = this.phaseBeforePause
    this.pausedUntil.resume()
    this.pausedUntil = null
    this.emit(true)
  }

  stop() {
    if (this.finished) return
    this.stopped = true
    this.pausedUntil?.resume()
    this.pausedUntil = null
    this.pool?.terminate()
  }

  private get finished() {
    return ['done', 'stopped', 'failed'].includes(this.progress.phase)
  }

  private async whilePaused() {
    while (this.pausedUntil) await this.pausedUntil.promise
  }

  // Runs `work` over `items` on every worker at once, as they're free.
  private async each<T>(items: T[], work: (item: T) => Promise<void>) {
    let next = 0
    const lane = async () => {
      while (next < items.length && !this.stopped) {
        await this.whilePaused()
        if (this.stopped) return
        await work(items[next++]!)
      }
    }
    await Promise.all(Array.from({ length: this.options.workers }, lane))
  }

  async start() {
    const { files, saved } = this.options
    this.emit(true)
    this.pool = new WorkerPool(this.options.workerUrl, this.options.workers)
    try {
      const planned = plan(files, saved)
      this.progress.failed = planned.failed
      this.progress.checked = planned.failed.length + planned.withId.length
      const withId = [...planned.withId]
      let toRemember: [string, SavedFile][] = []
      const remember = async (force = false) => {
        if (toRemember.length >= 200 || (force && toRemember.length > 0)) {
          const chunk = toRemember
          toRemember = []
          await this.options.remember(chunk)
        }
      }

      await this.each(planned.needId, async (file) => {
        const reply = await this.pool!.run({ type: 'id', file: await file.file() }).catch((error: unknown) => {
          if (error instanceof WorkerFailed) throw error
          return { key: -1, ok: false, error: 'Couldn’t be read' } as Reply
        })
        if (reply.ok && reply.id) {
          withId.push({ file, id: reply.id })
          toRemember.push([fileKey(file), { id: reply.id }])
        } else {
          this.failed(file, reply.error ?? 'Couldn’t be read', toRemember)
        }
        this.progress.checked++
        this.emit()
        await remember()
      })
      await remember(true)
      if (this.stopped) return this.end('stopped')

      const known = new Set<number>()
      const ids = [...new Set(withId.map((entry) => entry.id))]
      for (let at = 0; at < ids.length; at += knownFingerprintsMax) {
        for (const id of await this.options.known(ids.slice(at, at + knownFingerprintsMax))) known.add(id)
      }
      const { files: toPrint, skipped } = toFingerprint(withId, known)
      this.progress.inLibrary = skipped
      this.progress.toAdd = toPrint.length
      if (!this.pausedUntil) this.progress.phase = 'fingerprinting'
      else this.phaseBeforePause = 'fingerprinting'
      this.emit(true)

      const batcher = new Batcher()
      const flushTimer = setInterval(() => {
        if (batcher.size > 0) this.queueSend(batcher.take())
      }, 60_000)
      try {
        await this.each(toPrint, async ({ file, id }) => {
          // Don't get far ahead of sending.
          while (this.unsent > 2 * fingerprintBatchMaxTracks) await this.sending
          const reply = await this.pool!.run({ type: 'print', file: await file.file() }).catch((error: unknown) => {
            if (error instanceof WorkerFailed) throw error
            return { key: -1, ok: false, error: 'Couldn’t be read' } as Reply
          })
          if (reply.ok && reply.tdb) {
            // The ID the worker found again, should the file have changed since.
            const track = { ...(reply as FingerprintedTrack), id: reply.id ?? id }
            this.unsent++
            const batch = batcher.add(track)
            if (batch) this.queueSend(batch)
          } else {
            this.failed(file, reply.error ?? 'Couldn’t be read', toRemember)
          }
          this.progress.fingerprinted++
          this.emit()
          await remember()
        })
      } finally {
        clearInterval(flushTimer)
        if (batcher.size > 0) this.queueSend(batcher.take())
        await remember(true)
      }
      await this.sending
      this.end(this.stopped ? 'stopped' : 'done')
    } catch (thrown) {
      // A batch that couldn't be sent stops the workers, whose jobs then fail
      // too: the send is what to report.
      const sendError = await this.sending.then(
        () => null,
        (error: unknown) => error,
      )
      const error = sendError ?? thrown
      const message =
        error instanceof SendError
          ? error.message
          : error instanceof WorkerFailed && !this.stopped
            ? 'The fingerprinter didn’t load. Reload the page to carry on.'
            : this.stopped
              ? undefined
              : 'Something went wrong. Reload the page to carry on.'
      this.end(message ? 'failed' : 'stopped', message)
    } finally {
      this.pool?.terminate()
    }
  }

  private failed(file: MusicFile, reason: string, toRemember: [string, SavedFile][]) {
    this.progress.failed.push({ path: file.path, reason })
    toRemember.push([fileKey(file), { failed: reason }])
  }

  // Sends batches one after another; a batch that can't be sent stops the run.
  private queueSend(batch: FingerprintedTrack[]) {
    this.sending = this.sending.then(async () => {
      const file = await batchFile(batch)
      await this.options.send(file)
      this.unsent -= batch.length
      this.progress.added += batch.length
      this.progress.sentBytes += file.size
      this.emit()
    })
    this.sending.catch(() => this.stop())
  }

  private end(phase: Phase, error?: string) {
    this.progress.phase = phase
    if (error) this.progress.error = error
    this.emit(true)
  }
}

// Sends a batch to the platform, trying a few times over a minute when the
// network or server falters. Limits and refusals stop the run, with why.
export async function sendBatch(batch: Blob, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch('/api/track-id/fingerprints', {
      method: 'POST',
      body: batch,
      headers: { 'Content-Type': 'application/gzip' },
    }).catch(() => null)
    if (response?.ok) return
    if (response && [401, 413, 422, 429].includes(response.status)) {
      const reason = response.status === 401 ? 'You’ve been signed out. Sign in to carry on.' : await response.text()
      throw new SendError(reason || 'The fingerprints weren’t taken')
    }
    if (attempt >= attempts) throw new SendError('Couldn’t send fingerprints. Check the connection and carry on later.')
    await new Promise((resolve) => setTimeout(resolve, 2000 * 3 ** (attempt - 1)))
  }
}
