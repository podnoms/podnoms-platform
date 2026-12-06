import { createEnv } from '@t3-oss/env-core'
import { z } from 'zod'

// Validated environment variables. Server variables throw if read on the
// client; client variables must be prefixed with VITE_.
export const env = createEnv({
  server: {
    DATABASE_URL: z.url(),
    // Where all media (episode audio, images, uploads) is kept. Relative paths
    // are from the project root.
    MEDIA_DIR: z.string().default('media'),
    YTDLP_PATH: z.string().default('yt-dlp'),
    // A cookies.txt from a signed-in YouTube account, for when YouTube asks
    // yt-dlp to "confirm you're not a bot". yt-dlp writes refreshed cookies
    // back to it, so it must be writable.
    YTDLP_COOKIES_FILE: z.string().optional(),
    // pip in the virtualenv yt-dlp is installed in (/opt/yt-dlp/bin/pip in the
    // Docker image). When set, the ytdlp-update job keeps yt-dlp up to date
    // there, as YouTube changes often and an old yt-dlp is refused sooner.
    YTDLP_PIP: z.string().optional(),
    // A bgutil proof-of-origin token server (the bgutil-ytdlp-pot-provider
    // sidecar, e.g. http://bgutil-provider:4416). yt-dlp's bgutil plugin, in
    // the Docker image, gets YouTube PO tokens from it, which get past most of
    // YouTube's "confirm you're not a bot" checks without fresh cookies.
    YTDLP_POT_PROVIDER_URL: z.url().optional(),
    // The remote fetcher (see fetcher.server.ts), which runs yt-dlp on another
    // host, e.g. http://fetcher.tailnet:8080. Without it yt-dlp runs here.
    // FETCHER_SECRET is shared with it (its FETCHER_SECRET).
    FETCHER_URL: z.url().optional(),
    FETCHER_SECRET: z.string().min(16).optional(),
    // podnoms-fingerprint (see track-id.server.ts), which identifies the
    // tracks in a mix, e.g. http://fingerprint:8080. It reads MEDIA_DIR,
    // mounted read-only. Without it, "Identify tracks" isn't offered.
    // FINGERPRINT_SECRET is shared with it (its FINGERPRINT_SECRET).
    FINGERPRINT_URL: z.url().optional(),
    FINGERPRINT_SECRET: z.string().min(16).optional(),
    FFMPEG_PATH: z.string().default('ffmpeg'),
    FFPROBE_PATH: z.string().default('ffprobe'),
    AUTH_SECRET: z.string().min(32),
    // The site's public address, e.g. https://podnoms.com: for links in emails
    // sent in the background, and for every absolute URL when a proxy in front
    // of the app doesn't pass on the original protocol and host.
    // Sign-in (Auth.js) uses it too, so there's no AUTH_URL.
    SITE_URL: z.url().optional(),
    // OAuth providers are enabled only when both of their values are set.
    AUTH_GITHUB_ID: z.string().optional(),
    AUTH_GITHUB_SECRET: z.string().optional(),
    AUTH_GOOGLE_ID: z.string().optional(),
    AUTH_GOOGLE_SECRET: z.string().optional(),
    AUTH_FACEBOOK_ID: z.string().optional(),
    AUTH_FACEBOOK_SECRET: z.string().optional(),
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
    // Errors are sent to this Sentry-compatible DSN (e.g. a self-hosted
    // GlitchTip project) when it is set.
    SENTRY_DSN: z.url().optional(),
    // Redis for the job queue (see jobs.server.ts). Without it, scheduled jobs
    // such as the media clean-up don't run.
    REDIS_URL: z.url().optional(),
    // Keys for the "Random image" button on artwork (see
    // image-suggestions.server.ts): Pexels (pexels.com/api) is used if set,
    // then Flickr (needs a Pro account). Without either, photos come from
    // Wikimedia Commons, which needs no key.
    PEXELS_API_KEY: z.string().optional(),
    FLICKR_API_KEY: z.string().optional(),
    // A MaxMind account (free, from maxmind.com/en/geolite2/signup) for the
    // GeoLite2 database that places listeners by country, region and city.
    // Without them, activity is recorded without a location.
    MAXMIND_ACCOUNT_ID: z.string().optional(),
    MAXMIND_LICENSE_KEY: z.string().optional(),
    // Where signed-in users can donate, shown in the top nav's Donate menu.
    // Without either, there's no menu.
    KOFI_URL: z.url().optional(),
    BITCOIN_ADDRESS: z.string().optional(),
    // An invite link to the community Discord server, shown in the top nav.
    DISCORD_SERVER: z.url().optional(),
    // Public store listing or testing page for the mobile app. Leave unset
    // until a download is available; the landing page and sidebar hide it.
    MOBILE_APP_URL: z.url({ protocol: /^https?$/ }).optional(),
    // Search engines' site-ownership tokens (the content of their verification
    // meta tag), for Google Search Console and Bing Webmaster Tools.
    GOOGLE_SITE_VERIFICATION: z.string().optional(),
    BING_SITE_VERIFICATION: z.string().optional(),
    // A Podcast Index API key with write access (free, from api.podcastindex.org),
    // for submitting shows to it with one click. Without it, owners add
    // their feed on podcastindex.org themselves.
    PODCASTINDEX_API_KEY: z.string().optional(),
    PODCASTINDEX_API_SECRET: z.string().optional(),
    // An SMTP server for email (password resets, notifications). When
    // SMTP_HOST is set these are used, and the admin page's email settings
    // can't be changed; otherwise admins can enter them there.
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    // "true" for TLS from the start (usually port 465); otherwise STARTTLS is
    // used when the server offers it.
    SMTP_SECURE: z.stringbool().default(false),
    // Who emails come from, e.g. "podnoms <hello@podnoms.com>".
    EMAIL_FROM: z.string().optional(),
    // Custom domains (see custom-domains.server.ts). Owners point a CNAME at
    // this host; without it, SITE_URL's host is used.
    CUSTOM_DOMAIN_TARGET: z.string().optional(),
    // The server's public IPv4 address, for domains' roots, which can't have a
    // CNAME: owners then point an A record here. Without it, only subdomains work.
    CUSTOM_DOMAIN_IP: z.ipv4().optional(),
    // What owners' TXT records are named after: _<label>.<domain>, holding
    // <label>-verify=<token>. Changing it unverifies every domain at its next check.
    CUSTOM_DOMAIN_TXT_LABEL: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/, 'Use lower-case letters, digits and hyphens')
      .default('podnoms'),
    // The edge container that gets certificates for custom domains and passes
    // their traffic to the app, e.g. "podnoms-edge". Traefik is told (through
    // /api/traefik/config) to pass those domains' connections through to it.
    CUSTOM_DOMAIN_EDGE_HOST: z.string().optional(),
    TRAEFIK_TLS_ENTRYPOINT: z.string().default('websecure'),
    TRAEFIK_HTTP_ENTRYPOINT: z.string().default('web'),
    // When set, Traefik must send it as a bearer token to read /api/traefik/config.
    TRAEFIK_CONFIG_TOKEN: z.string().optional(),
    // Live broadcasts (see live.server.ts), streamed from OBS to a MediaMTX
    // server. Off unless all four are set. LIVE_SECRET is shared with
    // MediaMTX: it sends it to /api/live/auth, and the app sends it to read
    // the video. LIVE_API_URL and LIVE_HLS_URL are MediaMTX's API and HLS
    // addresses, which only the app needs to reach; LIVE_RTMP_URL is what
    // owners put in OBS, e.g. rtmp://live.podnoms.com/live.
    LIVE_SECRET: z.string().min(32).optional(),
    LIVE_API_URL: z.url().optional(),
    LIVE_HLS_URL: z.url().optional(),
    // GIFs in live chat (see src/lib/gifs.ts), from KLIPY (free key from
    // partner.klipy.com) or GIPHY (developers.giphy.com); KLIPY if both are
    // set, and no GIFs without either. Browsers use the key directly, as both
    // providers require, so it isn't secret.
    KLIPY_API_KEY: z.string().optional(),
    GIPHY_API_KEY: z.string().optional(),
    // Azure AI Content Safety (see image-moderation.server.ts), which checks
    // every image coming into the site; e.g.
    // https://<resource>.cognitiveservices.azure.com/ and one of its keys.
    // Images aren't checked unless both are set.
    AZURE_CONTENT_SAFETY_ENDPOINT: z.url().optional(),
    AZURE_CONTENT_SAFETY_KEY: z.string().optional(),
    // When the site is behind Cloudflare: its zone ID and an API token allowed
    // to purge its cache, so an image taken down from a report stops being
    // served from Cloudflare's cache at once (see reports.server.ts).
    CLOUDFLARE_ZONE_ID: z.string().optional(),
    CLOUDFLARE_API_TOKEN: z.string().optional(),
    // Stripe subscriptions (see stripe.server.ts). Admins can enter these on the
    // admin page instead; when STRIPE_SECRET_KEY is set these are used, and all
    // three are needed.
    // The webhook, at <site>/api/billing/stripe/webhook, needs the events
    // checkout.session.completed and customer.subscription.created, .updated
    // and .deleted. STRIPE_PRICE_ID is the recurring price people subscribe to.
    STRIPE_SECRET_KEY: z.string().optional(),
    STRIPE_WEBHOOK_SECRET: z.string().optional(),
    STRIPE_PRICE_ID: z.string().optional(),
    // Patreon pledges (see patreon.server.ts). Admins can enter these on the admin
    // page instead; when PATREON_CLIENT_ID is set these are used, and the first
    // four are needed.
    // The client is from patreon.com/portal/registration/register-clients, with
    // <site>/api/billing/patreon/callback as its redirect URI. The webhook, at
    // <site>/api/billing/patreon/webhook, needs the members:pledge:* triggers.
    // PATREON_URL is the page people pledge on.
    PATREON_CLIENT_ID: z.string().optional(),
    PATREON_CLIENT_SECRET: z.string().optional(),
    PATREON_WEBHOOK_SECRET: z.string().optional(),
    PATREON_CAMPAIGN_ID: z.string().optional(),
    PATREON_URL: z.url().optional(),
    // Uploading folders of audio from cloud storage (see
    // cloud-storage.server.ts); each is offered when both of its values are set.
    // Dropbox: an app from dropbox.com/developers/apps with the
    // files.metadata.read and files.content.read scopes and
    // <site>/api/cloud/dropbox/callback as a redirect URI.
    // Box: a "User Authentication (OAuth 2.0)" app from
    // app.box.com/developers/console with "Read all files and folders" and
    // <site>/api/cloud/box/callback as its redirect URI.
    DROPBOX_APP_KEY: z.string().optional(),
    DROPBOX_APP_SECRET: z.string().optional(),
    BOX_CLIENT_ID: z.string().optional(),
    BOX_CLIENT_SECRET: z.string().optional(),
    LIVE_RTMP_URL: z.string().regex(/^rtmps?:\/\//, 'Must be an rtmp:// or rtmps:// URL').optional(),
  },
  clientPrefix: 'VITE_',
  client: {},
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
})
