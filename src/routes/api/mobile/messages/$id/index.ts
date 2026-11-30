import { createFileRoute } from '@tanstack/react-router'
import { directMessageSchema } from '~/lib/messages-schema'
import { CannotMessageError, hideConversation, MessageTooFastError, sendMessage } from '~/server/messages.server'
import { mobileApiUserId } from '~/server/mobile-auth.server'
import { markAppPresence, mobileConversation, mobileDirectMessage } from '~/server/mobile-messages.server'

// A conversation: its messages (GET, ?before=<message id> for older ones;
// polled while it's open), sending one (POST { body?, gif? }; 403 with the
// reason if they can't write to them, 429 if too fast), and removing it from
// the inbox (DELETE).
export const Route = createFileRoute('/api/mobile/messages/$id/')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        await markAppPresence(userId)
        const before = new URL(request.url).searchParams.get('before') ?? undefined
        const conversation = await mobileConversation(request, userId, params.id, before)
        if (!conversation) return new Response('Not found', { status: 404 })
        return Response.json(conversation)
      },
      POST: async ({ request, params }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        const parsed = directMessageSchema.safeParse(await request.json().catch(() => null))
        if (!parsed.success) return new Response(parsed.error.issues[0]?.message ?? 'Invalid message', { status: 400 })
        try {
          const message = await sendMessage(userId, params.id, { body: parsed.data.body, gif: parsed.data.gif })
          if (!message) return new Response('Not found', { status: 404 })
          return Response.json(mobileDirectMessage(userId, message), { status: 201 })
        } catch (error) {
          if (error instanceof CannotMessageError) return Response.json({ reason: error.reason, message: error.message }, { status: 403 })
          if (error instanceof MessageTooFastError) return new Response(error.message, { status: 429 })
          throw error
        }
      },
      DELETE: async ({ request, params }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        if (!(await hideConversation(userId, params.id))) return new Response('Not found', { status: 404 })
        return new Response(null, { status: 204 })
      },
    },
  },
})
