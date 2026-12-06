import { describe, expect, it } from 'vitest'
import { bridgeTransitions, minUnknownSeconds, transitionReachSeconds } from '~/lib/track-id'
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
