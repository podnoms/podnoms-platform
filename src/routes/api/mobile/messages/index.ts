import { createFileRoute } from '@tanstack/react-router'
import { mobileStartConversationSchema } from '~/lib/mobile-schema'
import { CannotMessageError, startConversation } from '~/server/messages.server'
import { mobileApiUserId } from '~/server/mobile-auth.server'
import { markAppPresence, mobileInbox } from '~/server/mobile-messages.server'

// The user's inbox (GET, polled while it's open), and starting a
// conversation with someone (POST { userId }, giving its id; an existing
// one's if there is one). 403 with the reason when they can't.
export const Route = createFileRoute('/api/mobile/messages/')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        await markAppPresence(userId)
        return Response.json(await mobileInbox(request, userId))
      },
      POST: async ({ request }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        const parsed = mobileStartConversationSchema.safeParse(await request.json().catch(() => null))
        if (!parsed.success) return new Response('Invalid request', { status: 400 })
        try {
          return Response.json(await startConversation(userId, parsed.data.userId), { status: 201 })
        } catch (error) {
          if (error instanceof CannotMessageError) return Response.json({ reason: error.reason, message: error.message }, { status: 403 })
          throw error
        }
      },
    },
  },
})
