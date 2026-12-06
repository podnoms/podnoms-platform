import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { imageModerationSchema } from '~/lib/image-moderation'
import { resolveReportSchema } from '~/lib/report-schema'
import { fingerprintLibrarySchema } from '~/lib/fingerprints'
import { tuneIdEngineSchema } from '~/lib/track-id'
import {
  complimentaryAccessSchema,
  emailSettingsSchema,
  siteSettingsSchema,
  testEmailSchema,
  userChannelLimitSchema,
  userDisabledSchema,
  userExcludedSchema,
  userOnHoldSchema,
} from '~/lib/site-settings-schema'
import {
  endCooldown,
  getAdminOverview,
  saveEmailSettings,
  saveImageModeration,
  saveSiteSettings,
  saveTuneIdEngine,
  sendTestEmail,
  setUserChannelLimit,
  setUserDisabled,
  setUserExcluded,
  setUserOnHold,
} from '~/server/admin.server'
import { getAdminUserDetail } from '~/server/admin-users.server'
import { getSession } from '~/server/auth.server'
import { resolveReport } from '~/server/reports.server'
import { setComplimentaryAccess } from '~/server/subscriptions.server'
import { applyTrackIdRun, latestTrackIdRun, listTrackIdRuns, startTrackIdRun } from '~/server/track-id-runs.server'
import { adminTrackIdLibrary, removeFingerprintLibrary } from '~/server/fingerprints.server'
import { isAdmin } from '~/server/users.server'

async function requireAdmin() {
  const session = await getSession(getRequest())
  if (!session?.user?.id) throw new Error('You need to be signed in')
  if (!(await isAdmin(session.user.id))) throw new Error('Admins only')
  return session.user.id
}

export const fetchAdminOverview = createServerFn({ method: 'GET' }).handler(async () => {
  await requireAdmin()
  return getAdminOverview()
})

export const fetchAdminUser = createServerFn({ method: 'GET' })
  .validator(z.object({ userId: z.string().min(1) }))
  .handler(async ({ data }) => {
    await requireAdmin()
    const detail = await getAdminUserDetail(data.userId)
    if (!detail) throw notFound()
    return detail
  })

export const saveAdminSettings = createServerFn({ method: 'POST' })
  .validator(siteSettingsSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    await saveSiteSettings(data)
  })

export const saveAdminEmailSettings = createServerFn({ method: 'POST' })
  .validator(emailSettingsSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await saveEmailSettings(data))) throw new Error('Email is set by environment variables on this site')
  })

export const sendAdminTestEmail = createServerFn({ method: 'POST' })
  .validator(testEmailSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    return sendTestEmail(data.to, data.settings)
  })

export const saveUserChannelLimit = createServerFn({ method: 'POST' })
  .validator(userChannelLimitSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await setUserChannelLimit(data.userId, data.limit))) throw notFound()
  })

export const saveComplimentaryAccess = createServerFn({ method: 'POST' })
  .validator(complimentaryAccessSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await setComplimentaryAccess(data.userId, data.complimentary))) throw notFound()
  })

export const saveUserDisabled = createServerFn({ method: 'POST' })
  .validator(userDisabledSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await setUserDisabled(data.userId, data.disabled))) throw notFound()
  })

export const saveUserExcluded = createServerFn({ method: 'POST' })
  .validator(userExcludedSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await setUserExcluded(data.userId, data.excluded))) throw notFound()
  })

export const saveUserOnHold = createServerFn({ method: 'POST' })
  .validator(userOnHoldSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await setUserOnHold(data.userId, data.reason))) throw notFound()
  })

export const endPlatformCooldown = createServerFn({ method: 'POST' })
  .validator(z.object({ platform: z.enum(['youtube', 'mixcloud', 'soundcloud', 'other']) }))
  .handler(async ({ data }) => {
    await requireAdmin()
    endCooldown(data.platform)
  })

export const saveAdminImageModeration = createServerFn({ method: 'POST' })
  .validator(imageModerationSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    await saveImageModeration(data)
  })

// Returns whether the image was purged from Cloudflare's cache (null when
// there's no Cloudflare to purge).
export const resolveAdminReport = createServerFn({ method: 'POST' })
  .validator(resolveReportSchema)
  .handler(async ({ data }) => {
    const adminId = await requireAdmin()
    const result = await resolveReport(adminId, data.reportId, data.resolution)
    if (!result) throw notFound()
    return result
  })

export const saveAdminTuneIdEngine = createServerFn({ method: 'POST' })
  .validator(tuneIdEngineSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    await saveTuneIdEngine(data.engine)
  })

// Tune ID's library on its own, to follow an upload being added to the index.
export const fetchAdminTrackIdLibrary = createServerFn({ method: 'GET' }).handler(async () => {
  await requireAdmin()
  return adminTrackIdLibrary()
})

// Takes a library out of Tune ID's (see removeFingerprintLibrary).
export const removeAdminFingerprintLibrary = createServerFn({ method: 'POST' })
  .validator(fingerprintLibrarySchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    await removeFingerprintLibrary(data.libraryId)
    return adminTrackIdLibrary()
  })

const episodeIdSchema = z.object({ episodeId: z.string().min(1) })

// Starts identifying a mix's tracks (see track-id-runs.server.ts), returning
// its run as the episode page shows it.
export const startAdminTrackIdRun = createServerFn({ method: 'POST' })
  .validator(episodeIdSchema)
  .handler(async ({ data }) => {
    await startTrackIdRun(await requireAdmin(), data.episodeId)
    return latestTrackIdRun(data.episodeId)
  })

// The episode's latest run, to follow one under way.
export const fetchAdminTrackIdRun = createServerFn({ method: 'GET' })
  .validator(episodeIdSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    return latestTrackIdRun(data.episodeId)
  })

export const fetchAdminTrackIdRuns = createServerFn({ method: 'GET' }).handler(async () => {
  await requireAdmin()
  return listTrackIdRuns()
})

// Makes a run's tracks the episode's tracklist, replacing it.
export const applyAdminTrackIdRun = createServerFn({ method: 'POST' })
  .validator(z.object({ runId: z.string().min(1) }))
  .handler(async ({ data }) => {
    await requireAdmin()
    if (!(await applyTrackIdRun(data.runId))) throw new Error('That run has no tracks to use')
  })
