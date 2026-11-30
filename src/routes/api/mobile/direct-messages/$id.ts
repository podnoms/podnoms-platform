import { createFileRoute } from '@tanstack/react-router'
import { deleteMessage } from '~/server/messages.server'
import { mobileApiUserId } from '~/server/mobile-auth.server'

// Deletes one of the user's own direct messages.
export const Route = createFileRoute('/api/mobile/direct-messages/$id')({
  server: {
    handlers: {
      DELETE: async ({ request, params }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        if (!(await deleteMessage(userId, params.id))) return new Response('Not found', { status: 404 })
        return new Response(null, { status: 204 })
      },
    },
  },
})
