import { createFileRoute } from '@tanstack/react-router'
import { getSession } from '~/server/auth.server'
import { receivePrintsPart } from '~/server/track-id.server'
import { UploadError } from '~/server/uploads.server'
import { isAdmin } from '~/server/users.server'

// A prints file for Tune ID's library, from the admin page's Tune ID tab: the
// raw body is one part of it, sent in parts as /api/uploads takes them, with
// the library's name in `filename` (see receivePrintsPart).
export const Route = createFileRoute('/api/track-id/prints')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const session = await getSession(request)
        if (!session?.user?.id) return new Response('You need to be signed in', { status: 401 })
        if (!(await isAdmin(session.user.id))) return new Response('Admins only', { status: 403 })
        if (!request.body) return new Response('No file was sent', { status: 400 })

        const params = new URLSearchParams(new URL(request.url).search)
        try {
          const part = {
            uploadId: params.get('uploadId') || undefined,
            offset: Number(params.get('offset') ?? 0),
            size: Number(params.get('size')),
            name: params.get('filename') ?? '',
          }
          return Response.json(await receivePrintsPart(request.body, part))
        } catch (error) {
          if (error instanceof UploadError) return new Response(error.message, { status: error.status })
          throw error
        }
      },
    },
  },
})
