// Server functions for an episode's tracklist (see tracklist.server.ts). It's
// read with the episode's pages (fetchMyEpisode, fetchEpisodePage).
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { saveTracklistSchema } from '~/lib/tracklist'
import { getSession } from '~/server/auth.server'
import { tuneEpisodeAt } from '~/server/track-id.server'
import { saveTracklist } from '~/server/tracklist.server'

async function requireUserId() {
  const session = await getSession(getRequest())
  const userId = session?.user?.id
  if (!userId) throw new Error('You need to be signed in')
  return userId
}

export const saveMyTracklist = createServerFn({ method: 'POST' })
  .validator(saveTracklistSchema)
  .handler(async ({ data }) => {
    if (!(await saveTracklist(await requireUserId(), data.episodeId, data.tracks))) throw notFound()
  })

// What's playing at a point in the user's episode (see tuneEpisodeAt).
export const tuneMyEpisode = createServerFn({ method: 'POST' })
  .validator(z.object({ episodeId: z.string().min(1), seconds: z.number().min(0) }))
  .handler(async ({ data }) => tuneEpisodeAt(await requireUserId(), data.episodeId, data.seconds))
