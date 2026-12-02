// Combines a waveform's bars (see waveforms.server.ts) into `count` of them,
// or leaves them be if there are no more than that.
export function resample(values: number[], count: number) {
  if (count <= 0 || values.length === 0) return []
  if (values.length <= count) return values
  return Array.from({ length: count }, (_, bar) => {
    const start = Math.floor((bar * values.length) / count)
    const end = Math.max(start + 1, Math.floor(((bar + 1) * values.length) / count))
    let sum = 0
    for (let i = start; i < end; i++) sum += values[i]!
    return sum / (end - start)
  })
}

// Exactly `count` bars from a waveform, to fill the space it's drawn in:
// combined as resample does when there are more, or stretched between
// neighbours when there are fewer, so a wide waveform doesn't stop short
// of its end (where the played part, measured across the whole width,
// would then run ahead of the bars).
export function fitBars(values: number[], count: number) {
  if (count <= 0 || values.length === 0) return []
  if (values.length >= count) return resample(values, count)
  if (values.length === 1) return Array.from({ length: count }, () => values[0]!)
  return Array.from({ length: count }, (_, bar) => {
    const at = count === 1 ? 0 : (bar * (values.length - 1)) / (count - 1)
    const low = Math.floor(at)
    const high = Math.min(values.length - 1, low + 1)
    return values[low]! + (values[high]! - values[low]!) * (at - low)
  })
}
