import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { episodes, episodeTracks } from '~/server/db/schema'
import { listTracklist, saveTracklist } from '~/server/tracklist.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db } from '../helpers'

beforeEach(() => resetDb(db))

async function setup() {
  const owner = await createUser()
  const show = await createShow(owner.id)
  const episode = await createEpisode(show.id, { status: 'ready' })
  return { owner, episode }
}

const track = (title: string, startSeconds: number | null = null, artist: string | null = 'Artist') => ({
  artist,
  title,
  startSeconds,
  endSeconds: null,
})

describe('tracklists', () => {
  it('saves and lists tracks in the order given', async () => {
    const { owner, episode } = await setup()
    expect(await listTracklist(episode.id)).toEqual([])

    expect(await saveTracklist(owner.id, episode.id, [track('B', 300), track('A', 0), track('C')])).toBe(true)
    expect((await listTracklist(episode.id)).map((t) => t.title)).toEqual(['B', 'A', 'C'])

    // Saving again replaces it, reordered.
    await saveTracklist(owner.id, episode.id, [track('A', 0), track('B', 300)])
    expect(await listTracklist(episode.id)).toMatchObject([
      { artist: 'Artist', title: 'A', startSeconds: 0, endSeconds: null },
      { title: 'B', startSeconds: 300 },
    ])
  })

  it('stores a blank artist as none', async () => {
    const { owner, episode } = await setup()
    await saveTracklist(owner.id, episode.id, [track('Solo', null, '  ')])
    expect(await listTracklist(episode.id)).toMatchObject([{ artist: null, title: 'Solo' }])
  })

  it('removes the tracklist when saved empty', async () => {
    const { owner, episode } = await setup()
    await saveTracklist(owner.id, episode.id, [track('A')])
    await saveTracklist(owner.id, episode.id, [])
    expect(await listTracklist(episode.id)).toEqual([])
  })

  it("won't change someone else's episode", async () => {
    const { owner, episode } = await setup()
    const stranger = await createUser()
    await saveTracklist(owner.id, episode.id, [track('Mine')])
    expect(await saveTracklist(stranger.id, episode.id, [track('Theirs')])).toBe(false)
    expect((await listTracklist(episode.id)).map((t) => t.title)).toEqual(['Mine'])
  })

  it('goes with its episode', async () => {
    const { owner, episode } = await setup()
    await saveTracklist(owner.id, episode.id, [track('A')])
    await db.delete(episodes).where(eq(episodes.id, episode.id))
    expect(await db.select().from(episodeTracks)).toEqual([])
  })
})
