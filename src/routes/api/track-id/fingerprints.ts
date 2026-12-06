import { createFileRoute } from '@tanstack/react-router'
import { fingerprintBatchMaxBytes } from '~/lib/fingerprints'
import { getSession } from '~/server/auth.server'
import { receiveFingerprints } from '~/server/fingerprints.server'
import { UploadError } from '~/server/uploads.server'

// One batch of the fingerprints a signed-in user's browser made on
// /fingerprints: a podnoms-prints .tar.gz as the raw body (see
// receiveFingerprints).
export const Route = createFileRoute('/api/track-id/fingerprints')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const session = await getSession(request)
        if (!session?.user?.id) return new Response('You need to be signed in', { status: 401 })
        const declared = Number(request.headers.get('content-length') ?? 0)
        if (declared > fingerprintBatchMaxBytes) return new Response('That batch is too big', { status: 413 })
        try {
          const batch = await readAtMost(request, fingerprintBatchMaxBytes)
          return Response.json(await receiveFingerprints(session.user.id, batch))
        } catch (error) {
          if (error instanceof UploadError) return new Response(error.message, { status: error.status })
          throw error
        }
      },
    },
  },
})

// The body, refused once it's over `max` bytes whatever Content-Length said.
async function readAtMost(request: Request, max: number) {
  if (!request.body) throw new UploadError('Nothing was sent', 400)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > max) throw new UploadError('That batch is too big', 413)
    parts.push(part)
  }
  const body = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    body.set(part, at)
    at += part.length
  }
  return body
}
