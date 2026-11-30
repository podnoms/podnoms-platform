// Who's online: anyone with the site open (each tab holds the user's event
// stream, see user-stream.server.ts) or using the app recently (it polls
// rather than holding a stream, so it counts for a while after each
// request), unless they've chosen to appear offline (user.appearOffline).
// In memory, so it's per app instance, as the rest of the live state is.
import '@tanstack/react-start/server-only'
import { EventEmitter } from 'node:events'
import { eq, inArray } from 'drizzle-orm'
import { db } from '~/server/db/client.server'
import { users } from '~/server/db/schema'

// How long the app counts as being used after its last request.
export const appPresenceTtlMs = 60_000

// Open site streams per user.
const connections = new Map<string, number>()
// When each user's app stops counting.
const appUntil = new Map<string, number>()
// Whether each user we know to be connected has chosen to appear offline.
const hidden = new Map<string, boolean>()

const events = new EventEmitter()
events.setMaxListeners(0)

export type PresenceEvent = { userId: string; online: boolean }

// Whether they're on the site or the app, and showing it.
export function isOnline(userId: string, now = Date.now()) {
  if (hidden.get(userId)) return false
  return (connections.get(userId) ?? 0) > 0 || (appUntil.get(userId) ?? 0) > now
}

// Runs the change, telling listeners if it changed whether they're online.
function changing(userId: string, change: () => void) {
  const before = isOnline(userId)
  change()
  const after = isOnline(userId)
  if (before !== after) events.emit('presence', { userId, online: after } satisfies PresenceEvent)
}

// Whether they have the site open, or have used the app lately, whether or
// not they appear offline: for deciding whether to notify them.
export function hasSiteOpen(userId: string) {
  return (connections.get(userId) ?? 0) > 0
}

export function isUsingApp(userId: string, now = Date.now()) {
  return (appUntil.get(userId) ?? 0) > now
}

// A site tab opened the user's stream. Returns a function to call when it closes.
export function connect(userId: string, appearOffline: boolean) {
  changing(userId, () => {
    hidden.set(userId, appearOffline)
    connections.set(userId, (connections.get(userId) ?? 0) + 1)
  })
  let closed = false
  return () => {
    if (closed) return
    closed = true
    changing(userId, () => {
      const left = (connections.get(userId) ?? 1) - 1
      if (left > 0) connections.set(userId, left)
      else connections.delete(userId)
      forgetIfGone(userId)
    })
  }
}

// The app made a request for the user.
export function noteAppActive(userId: string, appearOffline: boolean, now = Date.now()) {
  changing(userId, () => {
    hidden.set(userId, appearOffline)
    appUntil.set(userId, now + appPresenceTtlMs)
  })
  startSweeping()
}

// They changed whether they appear offline.
export function setHidden(userId: string, appearOffline: boolean) {
  if (!connections.has(userId) && !appUntil.has(userId)) return
  changing(userId, () => hidden.set(userId, appearOffline))
}

function forgetIfGone(userId: string) {
  if (!connections.has(userId) && !appUntil.has(userId)) hidden.delete(userId)
}

// The app doesn't say when it's closed, so its users go offline as their
// time runs out, checked now and then.
let sweeper: ReturnType<typeof setInterval> | undefined
export function sweepAppPresence(now = Date.now()) {
  for (const [userId, until] of appUntil) {
    if (until > now) continue
    changing(userId, () => {
      appUntil.delete(userId)
      forgetIfGone(userId)
    })
  }
  if (appUntil.size === 0 && sweeper) {
    clearInterval(sweeper)
    sweeper = undefined
  }
}

function startSweeping() {
  if (sweeper) return
  sweeper = setInterval(() => sweepAppPresence(), 15_000)
  sweeper.unref?.()
}

export function subscribeToPresence(listener: (event: PresenceEvent) => void) {
  events.on('presence', listener)
  return () => {
    events.off('presence', listener)
  }
}

// Whether each of these users is online.
export function onlineMap(userIds: Iterable<string>) {
  const now = Date.now()
  return Object.fromEntries([...new Set(userIds)].map((id) => [id, isOnline(id, now)]))
}

export async function getAppearOffline(userId: string) {
  const [row] = await db.select({ value: users.appearOffline }).from(users).where(eq(users.id, userId)).limit(1)
  return row?.value ?? false
}

export async function setAppearOffline(userId: string, appearOffline: boolean) {
  await db.update(users).set({ appearOffline }).where(eq(users.id, userId))
  setHidden(userId, appearOffline)
}

// Whether each of these users is online, for a list loaded from the database.
export async function presenceOf(userIds: string[]) {
  if (!userIds.length) return {}
  // Users who appear offline aren't held in memory until they connect.
  const rows = await db.select({ id: users.id, hide: users.appearOffline }).from(users).where(inArray(users.id, userIds))
  const now = Date.now()
  return Object.fromEntries(rows.map((row) => [row.id, !row.hide && isOnline(row.id, now)]))
}

// For tests.
export function resetPresence() {
  connections.clear()
  appUntil.clear()
  hidden.clear()
  if (sweeper) clearInterval(sweeper)
  sweeper = undefined
}
