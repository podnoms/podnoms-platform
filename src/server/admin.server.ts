// The admin page: site-wide download and email settings, the state of the
// download throttle, each user's channel import limit, moderation (how
// strict the image check is, and reports) and Tune ID (its engine and
// library). Callers check isAdmin.
import '@tanstack/react-start/server-only'
import { and, asc, count, eq, exists } from 'drizzle-orm'
import { env } from '~/env'
import type { Platform } from '~/lib/platforms'
import type { EmailSettingsInput, SiteSettingsInput } from '~/lib/site-settings-schema'
import { listAdminShows } from '~/server/admin-shows.server'
import { db } from '~/server/db/client.server'
import { channels, shows, subscriptions, users } from '~/server/db/schema'
import { clearCooldown, pump, throttleStatus } from '~/server/download-throttle.server'
import { fetcherHealth } from '~/server/fetcher.server'
import { configFromSettings, getEmailConfig, getEmailStatus, sendEmail, updateEmailSettings } from '~/server/email.server'
import { testEmail } from '~/server/emails.server'
import type { ImageModerationLimits } from '~/lib/image-moderation'
import type { TuneIdEngine } from '~/lib/track-id'
import { imageModerationEnabled } from '~/server/image-moderation.server'
import { cloudflare, listOpenReports } from '~/server/reports.server'
import { getSiteSettings, updateSiteSettings } from '~/server/site-settings.server'
import { getBranding } from '~/server/branding.server'
import { listTrackIdRuns } from '~/server/track-id-runs.server'
import { adminTrackIdLibrary } from '~/server/fingerprints.server'
import { trackIdEnabled } from '~/server/track-id.server'

export async function getAdminOverview() {
  const [settings, fetcher, reports, showRows, trackIdPrints, trackIdRunRows, userRows] = await Promise.all([
    getSiteSettings(),
    fetcherHealth(),
    listOpenReports(),
    listAdminShows(),
    adminTrackIdLibrary(),
    listTrackIdRuns(),
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        slug: users.slug,
        isAdmin: users.isAdmin,
        disabledAt: users.disabledAt,
        onHoldAt: users.onHoldAt,
        onHoldReason: users.onHoldReason,
        excludedAt: users.excludedAt,
        channelEpisodeLimit: users.channelEpisodeLimit,
        complimentaryAccess: users.complimentaryAccess,
        subscribed: exists(
          db
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(and(eq(subscriptions.userId, users.id), eq(subscriptions.active, true))),
        ).mapWith(Boolean),
        channels: count(channels.id),
      })
      .from(users)
      .leftJoin(shows, eq(shows.userId, users.id))
      .leftJoin(channels, eq(channels.showId, shows.id))
      .groupBy(users.id)
      .orderBy(asc(users.email)),
  ])
  return {
    // Only the download settings: email has its own section, without the password.
    settings: {
      downloadConcurrency: settings.downloadConcurrency,
      perPlatformConcurrency: settings.perPlatformConcurrency,
      downloadDelaySeconds: settings.downloadDelaySeconds,
      channelCheckHours: settings.channelCheckHours,
      downloadRateLimit: settings.downloadRateLimit,
    },
    email: await getEmailStatus(),
    throttle: throttleStatus(),
    // The remote fetcher's state, or null when yt-dlp runs here.
    fetcher,
    users: userRows,
    // Every show, with where its episodes came from.
    shows: showRows,
    // Channels are only checked by the job queue.
    jobsRunning: Boolean(env.REDIS_URL),
    moderation: {
      // Whether images are checked at all (Azure Content Safety is set up).
      checking: imageModerationEnabled(),
      limits: settings.imageModeration,
      // Whether removed images can be purged from Cloudflare's cache.
      purging: Boolean(cloudflare.zoneId && cloudflare.token),
      reports,
    },
    trackId: {
      // Whether the track identifier is set up (FINGERPRINT_URL).
      enabled: trackIdEnabled(),
      engine: settings.tuneIdEngine,
      // Its library from uploaded prints, or null if it can't be reached.
      library: trackIdPrints,
      // Mixes admins have had identified, newest first.
      runs: trackIdRunRows,
    },
  }
}

export async function saveSiteSettings(input: SiteSettingsInput) {
  await updateSiteSettings(input)
  // More slots, or a shorter delay, can let waiting downloads start now.
  void pump()
}

export async function saveTuneIdEngine(engine: TuneIdEngine) {
  await updateSiteSettings({ tuneIdEngine: engine })
}

export async function saveImageModeration(limits: ImageModerationLimits) {
  await updateSiteSettings({ imageModeration: limits })
}

export async function setUserChannelLimit(userId: string, limit: number) {
  const updated = await db.update(users).set({ channelEpisodeLimit: limit }).where(eq(users.id, userId)).returning({ id: users.id })
  return updated.length > 0
}

// Disables or re-enables an account. A disabled account can't sign in or use
// the app, and is signed out everywhere on its next request (see getSession and
// mobileUserId); its shows stay as they are. Admins can't be disabled.
export async function setUserDisabled(userId: string, disabled: boolean) {
  const updated = await db
    .update(users)
    .set({ disabledAt: disabled ? new Date() : null })
    .where(and(eq(users.id, userId), eq(users.isAdmin, false)))
    .returning({ id: users.id })
  return updated.length > 0
}

// Excludes a user, or stops excluding them. Their profile, shows, episodes,
// playlists and broadcasts are then hidden from everyone else, everywhere on
// the site and app (see isPublicShow in shows.server.ts), without them being
// told: they see everything as before. Their feeds and custom domains keep
// working. Admins can't be excluded.
export async function setUserExcluded(userId: string, excluded: boolean) {
  const updated = await db
    .update(users)
    .set({ excludedAt: excluded ? new Date() : null })
    .where(and(eq(users.id, userId), eq(users.isAdmin, false)))
    .returning({ id: users.id })
  return updated.length > 0
}

// Puts an account on hold, with the reason the user is shown, or takes it off
// (a null reason). An account on hold is signed out everywhere, like a disabled
// one (see getSession and mobileUserId), but signing in shows the user why
// instead of an error. Its shows stay as they are. Admins can't be put on hold.
export async function setUserOnHold(userId: string, reason: string | null) {
  const updated = await db
    .update(users)
    .set(reason === null ? { onHoldAt: null, onHoldReason: null } : { onHoldAt: new Date(), onHoldReason: reason })
    .where(and(eq(users.id, userId), eq(users.isAdmin, false)))
    .returning({ id: users.id })
  return updated.length > 0
}

export function endCooldown(platform: Platform) {
  clearCooldown(platform)
}

export const saveEmailSettings = (input: EmailSettingsInput) => updateEmailSettings(input)

// Sends a test email, with the settings as entered (saved or not) unless the
// environment sets the server. Returns the server's error, for the admin to see.
export async function sendTestEmail(to: string, settings?: EmailSettingsInput) {
  const config = env.SMTP_HOST || !settings ? await getEmailConfig() : await configFromSettings(settings)
  if (!config) return { ok: false as const, error: 'Enter an SMTP host and a from address first.' }
  try {
    await sendEmail({ to, ...testEmail((await getBranding()).name) }, config)
    return { ok: true as const }
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
  }
}
