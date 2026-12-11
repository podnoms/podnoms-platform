import { describe, expect, it } from 'vitest'
import { currentTrackIndex, parseClock, tracklistRows, clipTimes, gapMiddle, parseTracklistText, trackSchema } from '~/lib/tracklist'

describe('parseClock', () => {
  it('reads m:ss, mm:ss and h:mm:ss', () => {
    expect(parseClock('1:05')).toBe(65)
    expect(parseClock(' 12:30 ')).toBe(750)
    expect(parseClock('2:00:10')).toBe(7210)
    expect(parseClock('75:00')).toBe(4500)
  })

  it('refuses anything else', () => {
    for (const text of ['', '90', '1:5', '1:60', '1:60:00', 'abc', '1:02:03:04']) expect(parseClock(text)).toBeNull()
  })
})

describe('parseTracklistText', () => {
  it('reads the usual ways of writing a tracklist', () => {
    const text = [
      '00:00 Bicep - Glue',
      '',
      '2. Floating Points – Silhouettes (I, II & III) [12:30]',
      '[1:02:10 - 1:06:45] Four Tet - Baby',
      'Unknown ID',
      '  (1:10:00) Overmono | So U Kno  ',
    ].join('\n')
    expect(parseTracklistText(text)).toEqual([
      { artist: 'Bicep', title: 'Glue', startSeconds: 0, endSeconds: null },
      { artist: 'Floating Points', title: 'Silhouettes (I, II & III)', startSeconds: 750, endSeconds: null },
      { artist: 'Four Tet', title: 'Baby', startSeconds: 3730, endSeconds: 4005 },
      { artist: null, title: 'Unknown ID', startSeconds: null, endSeconds: null },
      { artist: null, title: 'Overmono | So U Kno', startSeconds: 4200, endSeconds: null },
    ])
  })

  it('keeps hyphens inside names', () => {
    expect(parseTracklistText('Jay-Z - 99 Problems')).toEqual([
      { artist: 'Jay-Z', title: '99 Problems', startSeconds: null, endSeconds: null },
    ])
  })

  it('ignores an end before the start', () => {
    expect(parseTracklistText('10:00 A - B 05:00')[0]).toMatchObject({ startSeconds: 600, endSeconds: null })
  })

  it('makes tracks the schema accepts', () => {
    for (const track of parseTracklistText('00:00 Bicep - Glue\n5:00 - 9:00 X - Y'))
      expect(trackSchema.safeParse(track).success).toBe(true)
  })
})

describe('currentTrackIndex', () => {
  const tracks = [
    { startSeconds: 0, endSeconds: null },
    { startSeconds: 300, endSeconds: 500 },
    { startSeconds: null, endSeconds: null },
    { startSeconds: 600, endSeconds: null },
  ]

  it('is the track that started most recently', () => {
    expect(currentTrackIndex(tracks, 0)).toBe(0)
    expect(currentTrackIndex(tracks, 299)).toBe(0)
    expect(currentTrackIndex(tracks, 300)).toBe(1)
    expect(currentTrackIndex(tracks, 3000)).toBe(3)
  })

  it('is none after a track ends and before the next', () => {
    expect(currentTrackIndex(tracks, 550)).toBeNull()
  })

  it('goes by time, not list order', () => {
    expect(currentTrackIndex([{ startSeconds: 600, endSeconds: null }, { startSeconds: 0, endSeconds: null }], 100)).toBe(1)
  })

  it('is none without times', () => {
    expect(currentTrackIndex([{ startSeconds: null, endSeconds: null }], 100)).toBeNull()
  })
})

describe('tracklistRows', () => {
  const track = (startSeconds: number | null, endSeconds: number | null) => ({ startSeconds, endSeconds })

  it('puts a gap where a track ends before the next starts', () => {
    const rows = tracklistRows([track(0, 500), track(500, 900), track(1660, 1900)])
    expect(rows.map((row) => (row.kind === 'gap' ? ['gap', row.startSeconds, row.endSeconds, row.before] : row.number))).toEqual([
      1,
      2,
      ['gap', 900, 1660, 2],
      3,
    ])
  })

  it('starts at 0:00, with a gap before a first track that starts later', () => {
    const rows = tracklistRows([track(481, 811), track(811, 1215)])
    expect(rows.map((row) => (row.kind === 'gap' ? ['gap', row.startSeconds, row.endSeconds, row.before] : row.number))).toEqual([
      ['gap', 0, 481, 0],
      1,
      2,
    ])
    expect(tracklistRows([track(0, 300)]).map((row) => row.kind)).toEqual(['track'])
  })

  it('leaves tracks without end times as they are', () => {
    const rows = tracklistRows([track(0, null), track(300, null), track(null, null)])
    expect(rows.map((row) => row.kind)).toEqual(['track', 'track', 'track'])
  })
})

describe('clipTimes', () => {
  const track = (startSeconds: number | null, endSeconds: number | null = null) => ({ startSeconds, endSeconds })

  it('runs to the track’s end, the next start or the episode’s end', () => {
    const tracks = [track(600), track(0, 240), track(1200, 1500), track(null)]
    expect(clipTimes(tracks, 1, 3600)).toEqual({ startSeconds: 0, endSeconds: 240 })
    expect(clipTimes(tracks, 0, 3600)).toEqual({ startSeconds: 600, endSeconds: 1200 })
    expect(clipTimes(tracks, 2, 3600)).toEqual({ startSeconds: 1200, endSeconds: 1500 })
    expect(clipTimes([track(1200)], 0, 3600.7)).toEqual({ startSeconds: 1200, endSeconds: 3600 })
    expect(clipTimes([track(1200)], 0, null)).toBeNull()
    expect(clipTimes(tracks, 3, 3600)).toBeNull()
  })
})

describe('gapMiddle', () => {
  it('closes a gap at its middle, so both tracks meet there', () => {
    expect(gapMiddle(600, 630)).toBe(615)
    expect(gapMiddle(600, 631)).toBe(616)
    const tracks = [
      { startSeconds: 0, endSeconds: gapMiddle(600, 630) },
      { startSeconds: gapMiddle(600, 630), endSeconds: null },
    ]
    expect(tracklistRows(tracks).map((row) => row.kind)).toEqual(['track', 'track'])
  })
})
