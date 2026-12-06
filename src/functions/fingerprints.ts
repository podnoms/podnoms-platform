// Server functions for /fingerprints, where signed-in users fingerprint their
// music for Tune ID's library (see fingerprints.server.ts). Batches go to
// /api/track-id/fingerprints, as raw bodies.
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { knownFingerprintsSchema } from '~/lib/fingerprints'
import { getSession } from '~/server/auth.server'
import { fingerprintsVersion, knownFingerprints, myFingerprints } from '~/server/fingerprints.server'
import { trackIdEnabled } from '~/server/track-id.server'

async function requireUserId() {
  const session = await getSession(getRequest())
  const userId = session?.user?.id
  if (!userId) throw new Error('You need to be signed in')
  return userId
}

// What the page needs: whether fingerprinting is on, the fingerprinter's
// version (null while the service can't be reached), how many tracks the user
// has added, and their ID (which keeps what the browser remembers apart).
export const fetchFingerprintsPage = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return {
    userId,
    enabled: trackIdEnabled(),
    version: await fingerprintsVersion(),
    ...(await myFingerprints(userId)),
  }
})

export const checkKnownFingerprints = createServerFn({ method: 'POST' })
  .validator(knownFingerprintsSchema)
  .handler(async ({ data }) => {
    await requireUserId()
    return knownFingerprints(data.ids)
  })
