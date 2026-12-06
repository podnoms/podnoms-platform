// A .tar.gz of named files: how a podnoms-prints file is packed (see
// podnoms-fingerprint's server/prints.py), made in the browser.
const encoder = new TextEncoder()

function header(name: string, size: number) {
  const h = new Uint8Array(512)
  const put = (text: string, at: number, length: number) => h.set(encoder.encode(text).subarray(0, length), at)
  const octal = (value: number, length: number) => value.toString(8).padStart(length - 1, '0')
  put(name, 0, 100)
  put(octal(0o644, 8), 100, 8)
  put(octal(0, 8), 108, 8)
  put(octal(0, 8), 116, 8)
  put(octal(size, 12), 124, 12)
  put(octal(Math.floor(Date.now() / 1000), 12), 136, 12)
  h.fill(32, 148, 156)
  put('0', 156, 1)
  put('ustar\u000000', 257, 8)
  let sum = 0
  for (const b of h) sum += b
  put(octal(sum, 7) + '\u0000', 148, 8)
  return h
}

export function tar(files: { name: string; data: Uint8Array }[]) {
  const parts: Uint8Array[] = []
  for (const file of files) {
    parts.push(header(file.name, file.data.length), file.data)
    const pad = (512 - (file.data.length % 512)) % 512
    if (pad) parts.push(new Uint8Array(pad))
  }
  parts.push(new Uint8Array(1024))
  return new Blob(parts as BlobPart[])
}

export async function tarGz(files: { name: string; data: Uint8Array }[]) {
  const stream = tar(files).stream().pipeThrough(new CompressionStream('gzip'))
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' })
}
