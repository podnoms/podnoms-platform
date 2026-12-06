// Runs before each test file, ahead of its imports, so src/env.ts sees these.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, vi } from 'vitest'

const env = process.env as Record<string, string | undefined>
// Never used to connect: the database client is replaced by an in-process one below.
env.DATABASE_URL = 'postgres://test:test@localhost:5432/test'
env.AUTH_SECRET = 'test-secret-that-is-at-least-32-characters-long'
// Each test file gets its own media folder.
const mediaDir = (env.MEDIA_DIR = mkdtempSync(join(tmpdir(), 'podnoms-test-')))
afterAll(() => rmSync(mediaDir, { recursive: true, force: true }))
env.YTDLP_PATH = resolve(import.meta.dirname, 'fixtures/fake-yt-dlp.mjs')
// Keep a developer's .env (which bun loads) out of the tests.
for (const name of ['SITE_URL', 'AUTH_GITHUB_ID', 'AUTH_GITHUB_SECRET', 'AUTH_GOOGLE_ID', 'AUTH_GOOGLE_SECRET', 'AUTH_FACEBOOK_ID', 'AUTH_FACEBOOK_SECRET', 'FFMPEG_PATH', 'FFPROBE_PATH', 'SENTRY_DSN', 'REDIS_URL', 'PEXELS_API_KEY', 'FLICKR_API_KEY', 'MAXMIND_ACCOUNT_ID', 'MAXMIND_LICENSE_KEY', 'PODCASTINDEX_API_KEY', 'PODCASTINDEX_API_SECRET', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_SECURE', 'EMAIL_FROM', 'CUSTOM_DOMAIN_TARGET', 'CUSTOM_DOMAIN_EDGE_HOST', 'TRAEFIK_TLS_ENTRYPOINT', 'TRAEFIK_HTTP_ENTRYPOINT', 'TRAEFIK_CONFIG_TOKEN', 'FETCHER_URL', 'FETCHER_SECRET', 'FINGERPRINT_URL', 'FINGERPRINT_SECRET', 'YTDLP_COOKIES_FILE', 'YTDLP_PIP', 'YTDLP_POT_PROVIDER_URL', 'KLIPY_API_KEY', 'GIPHY_API_KEY', 'AZURE_CONTENT_SAFETY_ENDPOINT', 'AZURE_CONTENT_SAFETY_KEY', 'CLOUDFLARE_ZONE_ID', 'CLOUDFLARE_API_TOKEN', 'PATREON_URL']) {
  delete env[name]
}
// Live broadcasts are on, with a MediaMTX that tests stand in for by mocking fetch.
env.LIVE_SECRET = 'test-live-secret-that-is-at-least-32-characters'
env.LIVE_API_URL = 'http://mediamtx.test:9997'
env.LIVE_HLS_URL = 'http://mediamtx.test:8888'
env.LIVE_RTMP_URL = 'rtmp://live.example.com/live'
// Track identification is on, with a podnoms-fingerprint that tests stand in
// for by mocking fetch.
env.FINGERPRINT_URL = 'http://fingerprint.test'
env.FINGERPRINT_SECRET = 'test-fingerprint-secret'
// Billing is set up, with fakes for the providers, but paid features stay off
// until a test turns them on.
env.STRIPE_SECRET_KEY = 'sk_test_fake'
env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fake'
env.STRIPE_PRICE_ID = 'price_test'
env.PATREON_CLIENT_ID = 'patreon-client'
env.PATREON_CLIENT_SECRET = 'patreon-secret'
env.PATREON_WEBHOOK_SECRET = 'patreon-webhook-secret'
env.PATREON_CAMPAIGN_ID = 'campaign-1'

// Server code gets a fresh, migrated, in-memory Postgres per test file. The
// factory only runs for files that (indirectly) import the database.
vi.mock('~/server/db/client.server', async () => {
  const { createTestDb } = await import('./db')
  return { db: await createTestDb() }
})
