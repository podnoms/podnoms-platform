import { describe, expect, it } from 'vitest'
import { fitBars, resample } from '~/lib/waveform'

describe('resample', () => {
  it('combines bars, and leaves fewer be', () => {
    expect(resample([0, 2, 4, 6], 2)).toEqual([1, 5])
    expect(resample([1, 2], 4)).toEqual([1, 2])
  })
})

describe('fitBars', () => {
  it('combines bars when there are more than fit', () => {
    expect(fitBars([0, 2, 4, 6], 2)).toEqual([1, 5])
  })

  it('stretches bars to fill the width when there are fewer', () => {
    expect(fitBars([0, 10], 3)).toEqual([0, 5, 10])
    expect(fitBars([7], 3)).toEqual([7, 7, 7])
    expect(fitBars([1, 2, 3], 7)).toHaveLength(7)
  })

  it('gives nothing for no room or no bars', () => {
    expect(fitBars([], 5)).toEqual([])
    expect(fitBars([1, 2], 0)).toEqual([])
  })
})
