import { describe, expect, it } from 'vitest'
import {
  bridgeTransitions,
  minUnknownSeconds,
  sameTrack,
  shazamProbes,
  transitionReachSeconds,
  unknownStretches,
  withShazamTracks,
} from '~/lib/track-id'
import { currentTrackIndex } from '~/lib/tracklist'

const span = (startSeconds: number | null, endSeconds: number | null) => ({ startSeconds, endSeconds })

describe('bridgeTransitions', () => {
  it('splits a transition at its middle', () => {
    expect(bridgeTransitions([span(61, 302), span(381, 583), span(608, 843)])).toEqual([
      span(61, 341),
      span(341, 595),
      span(595, 843),
    ])
  })

  it('leaves the middle of a long gap, where something unfound is playing', () => {
    const [before, after] = bridgeTransitions([span(0, 300), span(700, 900)])
    expect(before!.endSeconds).toBe(300 + transitionReachSeconds)
    expect(after!.startSeconds).toBe(700 - transitionReachSeconds)
    const tracks = [before!, after!]
    expect(currentTrackIndex(tracks, 360)).toBe(0)
    expect(currentTrackIndex(tracks, 500)).toBeNull()
    expect(currentTrackIndex(tracks, 640)).toBe(1)
  })

  it('closes a gap that would leave less than a minute unknown at its middle', () => {
    const gap = 2 * transitionReachSeconds + minUnknownSeconds - 1
    expect(bridgeTransitions([span(0, 100), span(100 + gap, 600)])).toEqual([
      span(0, 100 + Math.floor(gap / 2)),
      span(100 + Math.floor(gap / 2), 600),
    ])
    const [before, after] = bridgeTransitions([span(0, 100), span(100 + gap + 1, 600)])
    expect(after!.startSeconds! - before!.endSeconds!).toBe(minUnknownSeconds)
  })

  it('leaves overlaps, open ends and the tracks it was given alone', () => {
    const tracks = [span(100, 200), span(198, null), span(400, 600)]
    expect(bridgeTransitions(tracks)).toEqual([span(100, 200), span(198, null), span(400, 600)])
    const given = [span(0, 10), span(20, 30)]
    bridgeTransitions(given)
    expect(given).toEqual([span(0, 10), span(20, 30)])
  })

  it('keeps the tracks’ other fields', () => {
    expect(bridgeTransitions([{ title: 'Ox', ...span(0, 10) }, { title: 'Ix', ...span(20, 30) }])).toEqual([
      { title: 'Ox', ...span(0, 15) },
      { title: 'Ix', ...span(15, 30) },
    ])
  })
})

describe('unknownStretches', () => {
  it('finds what bridging leaves unknown, before, between and after the tracks', () => {
    expect(unknownStretches([span(600, 900), span(1500, 1800), span(1900, 2000)], 3000)).toEqual([
      { startSeconds: 0, endSeconds: 600 - transitionReachSeconds },
      { startSeconds: 900 + transitionReachSeconds, endSeconds: 1500 - transitionReachSeconds },
      { startSeconds: 2000 + transitionReachSeconds, endSeconds: 3000 },
    ])
  })

  it('leaves out stretches under a minute', () => {
    expect(unknownStretches([span(100, 900)], 1000)).toEqual([])
  })

  it('is the whole episode when nothing was found', () => {
    expect(unknownStretches([], 3600)).toEqual([{ startSeconds: 0, endSeconds: 3600 }])
    expect(unknownStretches([], null)).toEqual([])
  })
})

describe('shazamProbes', () => {
  it('asks about a short stretch once, at its middle', () => {
    expect(shazamProbes([{ startSeconds: 100, endSeconds: 300 }])).toEqual([{ startSeconds: 100, endSeconds: 300, atSeconds: 184 }])
  })

  it('splits a long stretch into parts of about four minutes', () => {
    const probes = shazamProbes([{ startSeconds: 0, endSeconds: 1200 }])
    expect(probes.map((probe) => [probe.startSeconds, probe.endSeconds])).toEqual([
      [0, 240],
      [240, 480],
      [480, 720],
      [720, 960],
      [960, 1200],
    ])
  })
})

describe('sameTrack', () => {
  it('matches names that differ only in their mix or extra artists', () => {
    expect(sameTrack({ artist: 'Willie Graff, Tuccillo', title: 'Rise Rhythm - Original Mix' }, { artist: 'Willie Graff & Tuccillo', title: 'Rise Rhythm' })).toBe(true)
    expect(sameTrack({ artist: null, title: 'Palace (Will Saul Remix)' }, { artist: 'Cortney Tidwell', title: 'Palace' })).toBe(true)
    expect(sameTrack({ artist: 'Omar', title: 'Lay It Down' }, { artist: 'Omar', title: 'Feeling You' })).toBe(false)
  })
})

describe('withShazamTracks', () => {
  const track = (title: string, startSeconds: number, endSeconds: number) => ({ artist: 'A', title, startSeconds, endSeconds })
  const make = (found: { artist: string | null; title: string; startSeconds: number; endSeconds: number }) => found

  it('puts what was heard between the tracks, joining parts that heard the same', () => {
    const result = withShazamTracks(
      [track('One', 0, 300), track('Four', 1500, 1800)],
      [track('Two', 375, 600), track('Two', 600, 800), track('Three', 800, 1425)],
      make,
    )
    expect(result).toEqual([track('One', 0, 300), track('Two', 375, 800), track('Three', 800, 1425), track('Four', 1500, 1800)])
  })

  it('makes a neighbour longer when it was heard still playing', () => {
    const result = withShazamTracks([track('One', 0, 300), track('Two', 1500, 1800)], [track('One', 375, 700), track('Two', 1100, 1425)], make)
    expect(result).toEqual([track('One', 0, 700), track('Two', 1100, 1800)])
  })
})
