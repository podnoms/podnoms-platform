import { createFileRoute } from '@tanstack/react-router'
import { getSession } from '~/server/auth.server'
import { eventStreamHeaders } from '~/server/episode-stream.server'
import { userEventStream } from '~/server/user-stream.server'

// The signed-in user's own server-sent events: direct messages and the
// presence of the people they talk to (see user-stream.server.ts). Holding it
// open is what shows them as online.
export const Route = createFileRoute('/api/me/events')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = (await getSession(request))?.user?.id
        if (!userId) return new Response('You need to be signed in', { status: 401 })
        return new Response(userEventStream(userId, request.signal), { headers: eventStreamHeaders })
      },
    },
  },
})
