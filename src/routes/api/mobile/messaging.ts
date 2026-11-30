import { createFileRoute } from '@tanstack/react-router'
import { mobileBlockSchema } from '~/lib/mobile-schema'
import { messagingPrefsSchema } from '~/lib/messages-schema'
import { siteUrl } from '~/server/extension-api.server'
import { getMessagingPrefs, listBlocked, setBlocked, updateMessagingPrefs } from '~/server/messages.server'
import { mobileApiUserId } from '~/server/mobile-auth.server'

async function settings(request: Request, userId: string) {
  const [prefs, blocked] = await Promise.all([getMessagingPrefs(userId), listBlocked(userId)])
  return {
    messagesFrom: prefs?.messagesFrom ?? 'everyone',
    appearOffline: prefs?.appearOffline ?? false,
    blocked: blocked.map((user) => ({
      id: user.id,
      name: user.name,
      slug: user.slug,
      imageUrl: user.image && siteUrl(request, user.image),
    })),
  }
}

// Who may message the user and whether they appear offline (GET; POST {
// messagesFrom, appearOffline }), and blocking (PUT { userId, blocked }).
// Each gives the settings back as they now are.
export const Route = createFileRoute('/api/mobile/messaging')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        return Response.json(await settings(request, userId))
      },
      POST: async ({ request }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        const parsed = messagingPrefsSchema.safeParse(await request.json().catch(() => null))
        if (!parsed.success) return new Response('Invalid settings', { status: 400 })
        await updateMessagingPrefs(userId, parsed.data)
        return Response.json(await settings(request, userId))
      },
      PUT: async ({ request }) => {
        const userId = await mobileApiUserId(request)
        if (userId instanceof Response) return userId
        const parsed = mobileBlockSchema.safeParse(await request.json().catch(() => null))
        if (!parsed.success) return new Response('Invalid request', { status: 400 })
        await setBlocked(userId, parsed.data.userId, parsed.data.blocked)
        return Response.json(await settings(request, userId))
      },
    },
  },
})
