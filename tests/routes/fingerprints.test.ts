// Browsers sending batches of fingerprints from /fingerprints.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { batchFile } from '~/lib/fingerprint/run'
import { Route as FingerprintsRoute } from '~/routes/api/track-id/fingerprints'
import { getSession } from '~/server/auth.server'
import { resetDb } from '../db'
import { callRoute, createUser, db } from '../helpers'

vi.mock('~/server/auth.server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/server/auth.server')>()),
  getSession: vi.fn(),
}))

beforeEach(async () => {
  await resetDb(db)
  vi.mocked(getSession).mockResolvedValue(null)
})
afterEach(() => vi.unstubAllGlobals())

const post = (body: BodyInit) =>
  callRoute(
    FingerprintsRoute,
    'POST',
    new Request('http://x/api/track-id/fingerprints', { method: 'POST', body, headers: { 'content-type': 'application/gzip' } }),
  )

const batch = () =>
  batchFile([{ id: 1, tdb: '1 2 3\n', prints: 1, duration: 200, artist: 'A', title: 'B', label: null }])

describe('POST /api/track-id/fingerprints', () => {
  it('needs a signed-in user', async () => {
    expect((await post(await batch())).status).toBe(401)
  })

  it('takes a batch into the user’s library', async () => {
    const user = await createUser()
    vi.mocked(getSession).mockResolvedValue({ user: { id: user.id }, expires: '' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ library: 3 })),
    )

    const response = await post(await batch())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ added: 1 })
  })

  it('refuses a body that isn’t a batch, or is too big', async () => {
    const user = await createUser()
    vi.mocked(getSession).mockResolvedValue({ user: { id: user.id }, expires: '' })

    expect((await post('nope')).status).toBe(422)
    expect((await post(new Uint8Array(17 * 1024 * 1024))).status).toBe(413)
  })
})
