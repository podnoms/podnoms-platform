import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { MusicFile } from '~/lib/fingerprint/folder'
import { Batcher, batchFile, plan, toFingerprint, workerCount, type FingerprintedTrack } from '~/lib/fingerprint/run'
import { fileKey } from '~/lib/fingerprint/state'
import { tar } from '~/lib/fingerprint/tar'

const file = (path: string): MusicFile => ({ path, size: 100, lastModified: 1, file: async () => new File([], path) })
const track = (id: number, tdb = 'x'): FingerprintedTrack => ({
  id,
  tdb,
  prints: 1,
  duration: 1,
  artist: null,
  title: String(id),
  label: null,
})

describe('workers', () => {
  it('uses all cores but one, up to 8, and two per GB of memory', () => {
    expect(workerCount(1)).toBe(1)
    expect(workerCount(4)).toBe(3)
    expect(workerCount(32)).toBe(8)
    expect(workerCount(16, 2)).toBe(4)
    expect(workerCount(16, 0.25)).toBe(1)
  })
})

describe('carrying on', () => {
  it('sorts files into failed, with an ID and still to read', () => {
    const [a, b, c] = [file('a.mp3'), file('b.mp3'), file('c.mp3')]
    const saved = new Map([
      [fileKey(a), { failed: 'Couldn’t be read' }],
      [fileKey(b), { id: 42 }],
    ])
    const { failed, withId, needId } = plan([a, b, c], saved)
    expect(failed).toEqual([{ path: 'a.mp3', reason: 'Couldn’t be read' }])
    expect(withId).toEqual([{ file: b, id: 42 }])
    expect(needId).toEqual([c])
  })

  it('counts an edited file as new', () => {
    const a = file('a.mp3')
    const saved = new Map([[fileKey(a), { id: 1 }]])
    expect(plan([{ ...a, size: 101 }], saved).needId).toHaveLength(1)
  })

  it('fingerprints one file per ID the library doesn’t have', () => {
    const entries = [1, 2, 2, 3].map((id, i) => ({ file: file(`${i}.mp3`), id }))
    const { files, skipped } = toFingerprint(entries, new Set([3]))
    expect(files.map((entry) => entry.id)).toEqual([1, 2])
    expect(skipped).toBe(2)
  })
})

describe('batches', () => {
  it('closes a batch at its track count', () => {
    const batcher = new Batcher(2)
    expect(batcher.add(track(1))).toBeNull()
    expect(batcher.add(track(2))?.map((t) => t.id)).toEqual([1, 2])
    expect(batcher.size).toBe(0)
  })

  it('closes a batch before prints would take it over its size', () => {
    const batcher = new Batcher(10, 10)
    expect(batcher.add(track(1, '123456'))).toBeNull()
    expect(batcher.add(track(2, '123456'))?.map((t) => t.id)).toEqual([1])
    expect(batcher.take().map((t) => t.id)).toEqual([2])
  })

  it('packs a podnoms-prints file', async () => {
    const packed = gunzipSync(new Uint8Array(await (await batchFile([track(7, '7 1 2\n')])).arrayBuffer()))
    const files = untar(packed)
    expect(JSON.parse(files['manifest.json']!)).toMatchObject({
      format: 'podnoms-prints',
      version: 1,
      tracks: [{ id: 7, title: '7', artist: null, label: null, duration: 1 }],
    })
    expect(files['prints/7.tdb']).toBe('7 1 2\n')
  })
})

describe('tar', () => {
  it('pads files to whole blocks with a valid checksum', async () => {
    const bytes = new Uint8Array(await tar([{ name: 'a.txt', data: new TextEncoder().encode('hi') }]).arrayBuffer())
    expect(bytes.length).toBe(512 + 512 + 1024)
    const header = bytes.subarray(0, 512)
    const stored = Number.parseInt(new TextDecoder().decode(header.subarray(148, 155)), 8)
    const sum = header.reduce((total, byte, at) => total + (at >= 148 && at < 156 ? 32 : byte), 0)
    expect(stored).toBe(sum)
  })
})

function untar(bytes: Uint8Array) {
  const files: Record<string, string> = {}
  const text = new TextDecoder()
  for (let at = 0; at + 512 <= bytes.length; ) {
    const header = bytes.subarray(at, at + 512)
    if (header.every((byte) => byte === 0)) break
    const name = text.decode(header.subarray(0, 100)).replace(/\0.*$/s, '')
    const size = Number.parseInt(text.decode(header.subarray(124, 136)).replace(/\0.*$/s, ''), 8)
    files[name] = text.decode(bytes.subarray(at + 512, at + 512 + size))
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}
