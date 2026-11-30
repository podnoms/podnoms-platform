import { createFileRoute } from '@tanstack/react-router'
import { markConversationRead } from '~/server/messages.server'
import { mobileApiUserId } from '~/server/mobile-auth.server'

// Marks the conversation read up to now, as the app shows it.
export const Route = createFileRoute('/api/mobile/messages/$id/read')({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        if (!(await markConversationRead(userId, params.id))) return new Response('Not found', { status: 404 })
        return new Response(null, { status: 204 })
      },
    },
  },
})
