// Direct messages between users: one conversation per pair, each user with
// an inbox (/messages, and the app's). Who may start one is the recipient's
// choice (user.messagesFrom: everyone, owners of shows they follow, or no
// one; admins always may), and either may block the other. Once someone
// has written in a conversation, the other may always reply, unless one has
// blocked the other.
// - Excluded users (see setUserExcluded) can still write, but without being
//   told, their conversations are hidden from everyone else and no one is
//   notified about them.
// - Live updates go through each user's event stream (user-stream.server.ts);
//   the app polls. Recipients who aren't looking hear about it as they've
//   chosen (message-notifications.server.ts).
import '@tanstack/react-start/server-only'
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ChatGif } from '~/lib/gifs'
import type { MessagesFrom } from '~/lib/messages-schema'
import { db } from '~/server/db/client.server'
import { conversationMembers, conversations, directMessages, showFollows, shows, userBlocks, users } from '~/server/db/schema'
import { ExpiringStore } from '~/server/expiring-store.server'
import { publishMessageEvent } from '~/server/message-events.server'
import { notifyMessageRecipient } from '~/server/message-notifications.server'
import { presenceOf, setAppearOffline } from '~/server/presence.server'

// Messages loaded at a time, newest first, for scrolling back.
export const messagePageSize = 50
// The least time between one user's messages.
export const messageIntervalMs = 1000
// How many new conversations a user may start in a day.
export const newConversationsPerDay = 20

export type DirectMessage = {
  id: string
  conversationId: string
  senderId: string
  body: string
  gif: ChatGif | null
  createdAt: Date
}

export type CannotMessageReason = 'blocked' | 'not-allowed' | 'unavailable' | 'too-many'

export class CannotMessageError extends Error {
  constructor(readonly reason: CannotMessageReason) {
    super(
      reason === 'blocked'
        ? "You can't message this person"
        : reason === 'not-allowed'
          ? "This person isn't taking messages from you"
          : reason === 'too-many'
            ? "You've started a lot of conversations today. Try again tomorrow"
            : "This person can't be messaged",
    )
    this.name = 'CannotMessageError'
  }
}

export class MessageTooFastError extends Error {
  constructor() {
    super('Slow down a little')
    this.name = 'MessageTooFastError'
  }
}

export const pairKeyOf = (a: string, b: string) => [a, b].sort().join(':')

const messageColumns = {
  id: directMessages.id,
  conversationId: directMessages.conversationId,
  senderId: directMessages.senderId,
  body: directMessages.body,
  gif: directMessages.gif,
  createdAt: directMessages.createdAt,
}

const otherUserColumns = { id: users.id, name: users.name, slug: users.slug, image: users.image }

async function isBlockedEitherWay(a: string, b: string) {
  const [row] = await db
    .select({ blockerId: userBlocks.blockerId })
    .from(userBlocks)
    .where(
      or(
        and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)),
        and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a)),
      ),
    )
    .limit(1)
  return Boolean(row)
}

// Whether the recipient follows any of the sender's shows.
async function followsSendersShows(recipientId: string, senderId: string) {
  const [row] = await db
    .select({ showId: showFollows.showId })
    .from(showFollows)
    .innerJoin(shows, eq(shows.id, showFollows.showId))
    .where(and(eq(showFollows.userId, recipientId), eq(shows.userId, senderId)))
    .limit(1)
  return Boolean(row)
}

// Whether the recipient has written in the conversation, which lets the
// sender reply whatever the recipient's setting.
async function hasWritten(userId: string, conversationId: string) {
  const [row] = await db
    .select({ id: directMessages.id })
    .from(directMessages)
    .where(and(eq(directMessages.conversationId, conversationId), eq(directMessages.senderId, userId)))
    .limit(1)
  return Boolean(row)
}

// Why the sender may not message the recipient, or null if they may.
export async function cannotMessage(senderId: string, recipientId: string, conversationId?: string): Promise<CannotMessageReason | null> {
  if (senderId === recipientId) return 'unavailable'
  const rows = await db
    .select({ id: users.id, isAdmin: users.isAdmin, messagesFrom: users.messagesFrom, disabledAt: users.disabledAt, onHoldAt: users.onHoldAt })
    .from(users)
    .where(or(eq(users.id, senderId), eq(users.id, recipientId)))
  const sender = rows.find((row) => row.id === senderId)
  const recipient = rows.find((row) => row.id === recipientId)
  if (!sender || !recipient || recipient.disabledAt) return 'unavailable'
  if (await isBlockedEitherWay(senderId, recipientId)) return 'blocked'
  if (sender.isAdmin) return null
  if (conversationId && (await hasWritten(recipientId, conversationId))) return null
  if (recipient.messagesFrom === 'everyone') return null
  if (recipient.messagesFrom === 'following' && (await followsSendersShows(recipientId, senderId))) return null
  return 'not-allowed'
}

let startedToday = new ExpiringStore<number>(24 * 60 * 60 * 1000)

// The conversation between the two, started if there isn't one (and they
// may). Brings it back to the user's inbox if they'd removed it.
export async function startConversation(userId: string, otherId: string) {
  const pairKey = pairKeyOf(userId, otherId)
  const [existing] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.pairKey, pairKey)).limit(1)
  if (existing) {
    const reason = await cannotMessage(userId, otherId, existing.id)
    // Already there: it can still be opened to read, but not if blocked.
    if (reason === 'blocked' || reason === 'unavailable') throw new CannotMessageError(reason)
    await db
      .update(conversationMembers)
      .set({ hiddenAt: null })
      .where(and(eq(conversationMembers.conversationId, existing.id), eq(conversationMembers.userId, userId)))
    return { conversationId: existing.id }
  }
  const reason = await cannotMessage(userId, otherId)
  if (reason) throw new CannotMessageError(reason)
  const started = startedToday.get(userId) ?? 0
  if (started >= newConversationsPerDay) throw new CannotMessageError('too-many')
  const conversationId = await db.transaction(async (tx) => {
    const [conversation] = await tx
      .insert(conversations)
      .values({ pairKey })
      .onConflictDoNothing()
      .returning({ id: conversations.id })
    if (!conversation) {
      // Started by the other at the same moment.
      const [row] = await tx.select({ id: conversations.id }).from(conversations).where(eq(conversations.pairKey, pairKey))
      return row!.id
    }
    await tx.insert(conversationMembers).values([
      { conversationId: conversation.id, userId, lastReadAt: new Date() },
      { conversationId: conversation.id, userId: otherId },
    ])
    return conversation.id
  })
  startedToday.set(userId, started + 1)
  return { conversationId }
}

async function membersOf(conversationId: string) {
  return db
    .select({
      userId: conversationMembers.userId,
      lastReadAt: conversationMembers.lastReadAt,
      hiddenAt: conversationMembers.hiddenAt,
    })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId))
}

let lastMessageAt = new ExpiringStore<true>(messageIntervalMs)

// Sends a message, if the user is in the conversation and may still write
// to the other. Null if there's no such conversation of theirs.
export async function sendMessage(userId: string, conversationId: string, input: { body: string; gif?: ChatGif }) {
  const members = await membersOf(conversationId)
  const me = members.find((member) => member.userId === userId)
  const other = members.find((member) => member.userId !== userId)
  if (!me || !other) return null
  const reason = await cannotMessage(userId, other.userId, conversationId)
  if (reason) throw new CannotMessageError(reason)
  if (lastMessageAt.get(userId)) throw new MessageTooFastError()
  lastMessageAt.set(userId, true)

  const now = new Date()
  const message = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(directMessages)
      .values({ conversationId, senderId: userId, body: input.body, gif: input.gif ?? null, createdAt: now })
      .returning(messageColumns)
    await tx.update(conversations).set({ lastMessageAt: now }).where(eq(conversations.id, conversationId))
    await tx
      .update(conversationMembers)
      .set({ lastReadAt: now })
      .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)))
    return inserted!
  })
  publishMessageEvent({ type: 'message', conversationId, userIds: [userId, other.userId], message })
  // Whether they'd read everything before this, so they hear about each
  // spell of unread messages once in the notifications menu.
  const lastSeen = other.lastReadAt
  const [{ earlier } = { earlier: 0 }] = await db
    .select({ earlier: count() })
    .from(directMessages)
    .where(
      and(
        eq(directMessages.conversationId, conversationId),
        eq(directMessages.senderId, userId),
        ne(directMessages.id, message.id),
        lastSeen ? gt(directMessages.createdAt, lastSeen) : sql`true`,
      ),
    )
  notifyMessageRecipient({ message, senderId: userId, recipientId: other.userId, firstUnread: earlier === 0 })
  return message
}

// Marks the conversation read up to now. Returns whether there was anything unread.
export async function markConversationRead(userId: string, conversationId: string) {
  const now = new Date()
  const members = await membersOf(conversationId)
  const me = members.find((member) => member.userId === userId)
  if (!me) return false
  await db
    .update(conversationMembers)
    .set({ lastReadAt: now })
    .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)))
  publishMessageEvent({ type: 'read', conversationId, userIds: members.map((m) => m.userId), userId, readAt: now })
  return true
}

const me = alias(conversationMembers, 'me')
const them = alias(conversationMembers, 'them')

// Messages in the conversation the user hasn't read, since they last removed it.
const unreadCount = sql<number>`(
  select count(*) from ${directMessages}
  where ${directMessages.conversationId} = ${me.conversationId}
    and ${directMessages.senderId} <> ${me.userId}
    and ${directMessages.createdAt} > coalesce(${me.lastReadAt}, 'epoch'::timestamptz)
    and ${directMessages.createdAt} > coalesce(${me.hiddenAt}, 'epoch'::timestamptz)
)`.mapWith(Number)

// The user's conversations: on show to them (not removed, or written in
// since) and not with someone excluded.
const inInbox = (userId: string) =>
  and(
    eq(me.userId, userId),
    or(isNull(me.hiddenAt), gt(conversations.lastMessageAt, me.hiddenAt)),
    isNull(users.excludedAt),
  )

function conversationQuery(where: SQL | undefined) {
  return db
    .select({
      id: conversations.id,
      lastMessageAt: conversations.lastMessageAt,
      other: otherUserColumns,
      otherReadAt: them.lastReadAt,
      unread: unreadCount,
      hiddenAt: me.hiddenAt,
    })
    .from(me)
    .innerJoin(conversations, eq(conversations.id, me.conversationId))
    .innerJoin(them, and(eq(them.conversationId, me.conversationId), ne(them.userId, me.userId)))
    .innerJoin(users, eq(users.id, them.userId))
    .where(where)
}

// How many of the user's conversations have unread messages.
export async function unreadConversationCount(userId: string) {
  const rows = await db
    .select({ unread: unreadCount })
    .from(me)
    .innerJoin(conversations, eq(conversations.id, me.conversationId))
    .innerJoin(them, and(eq(them.conversationId, me.conversationId), ne(them.userId, me.userId)))
    .innerJoin(users, eq(users.id, them.userId))
    .where(inInbox(userId))
  return rows.filter((row) => row.unread > 0).length
}

// The user's inbox: their conversations, latest first, each with the other
// user (and whether they're online), its latest message and how many unread.
export async function listConversations(userId: string, { limit = 100 } = {}) {
  const rows = await conversationQuery(inInbox(userId)).orderBy(desc(conversations.lastMessageAt)).limit(limit)
  const ids = rows.map((row) => row.id)
  const latest = ids.length
    ? await db
        .selectDistinctOn([directMessages.conversationId], messageColumns)
        .from(directMessages)
        .where(inArray(directMessages.conversationId, ids))
        .orderBy(directMessages.conversationId, desc(directMessages.createdAt))
    : []
  const online = await presenceOf(rows.map((row) => row.other.id))
  return rows.map(({ hiddenAt, otherReadAt: _, ...row }) => {
    const last = latest.find((message) => message.conversationId === row.id) ?? null
    return {
      ...row,
      other: { ...row.other, online: online[row.other.id] ?? false },
      // Nothing from before they removed it.
      lastMessage: last && (!hiddenAt || last.createdAt > hiddenAt) ? last : null,
    }
  })
}

export type ConversationSummary = Awaited<ReturnType<typeof listConversations>>[number]

// One of the user's conversations with a page of its messages (the latest,
// or those before `before`), oldest first. Null if it isn't theirs.
export async function getConversation(userId: string, conversationId: string, before?: string) {
  // Removed conversations can still be opened directly, e.g. from a link.
  const [found] = await conversationQuery(
    and(eq(me.userId, userId), eq(conversations.id, conversationId), isNull(users.excludedAt)),
  ).limit(1)
  if (!found) return null

  let beforeAt: Date | null = null
  if (before) {
    const [anchor] = await db
      .select({ createdAt: directMessages.createdAt })
      .from(directMessages)
      .where(and(eq(directMessages.id, before), eq(directMessages.conversationId, conversationId)))
    beforeAt = anchor?.createdAt ?? null
  }
  const page = await db
    .select(messageColumns)
    .from(directMessages)
    .where(
      and(
        eq(directMessages.conversationId, conversationId),
        found.hiddenAt ? gt(directMessages.createdAt, found.hiddenAt) : undefined,
        beforeAt ? lt(directMessages.createdAt, beforeAt) : undefined,
      ),
    )
    .orderBy(desc(directMessages.createdAt), desc(directMessages.id))
    .limit(messagePageSize + 1)
  const hasMore = page.length > messagePageSize
  const messages = page.slice(0, messagePageSize).reverse()

  const [reason, blockedByMe, online] = await Promise.all([
    cannotMessage(userId, found.other.id, conversationId),
    db
      .select({ id: userBlocks.blockedId })
      .from(userBlocks)
      .where(and(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, found.other.id)))
      .limit(1)
      .then((rows) => rows.length > 0),
    presenceOf([found.other.id]),
  ])
  const { hiddenAt: _, ...conversation } = found
  return {
    ...conversation,
    other: { ...found.other, online: online[found.other.id] ?? false },
    // Why they can't write here now, if they can't.
    cannotReply: reason,
    blockedByMe,
    messages,
    hasMore,
  }
}

export type Conversation = NonNullable<Awaited<ReturnType<typeof getConversation>>>

// Deletes one of the user's own messages. Returns whether it did.
export async function deleteMessage(userId: string, messageId: string) {
  const [deleted] = await db
    .delete(directMessages)
    .where(and(eq(directMessages.id, messageId), eq(directMessages.senderId, userId)))
    .returning({ conversationId: directMessages.conversationId })
  if (!deleted) return false
  const members = await membersOf(deleted.conversationId)
  publishMessageEvent({ type: 'deleted', conversationId: deleted.conversationId, userIds: members.map((m) => m.userId), messageId })
  return true
}

// Takes the conversation out of the user's inbox until there's a new message.
export async function hideConversation(userId: string, conversationId: string) {
  const updated = await db
    .update(conversationMembers)
    .set({ hiddenAt: new Date(), lastReadAt: new Date() })
    .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)))
    .returning({ userId: conversationMembers.userId })
  return updated.length > 0
}

export async function setBlocked(userId: string, otherId: string, blocked: boolean) {
  if (userId === otherId) return false
  if (blocked) await db.insert(userBlocks).values({ blockerId: userId, blockedId: otherId }).onConflictDoNothing()
  else await db.delete(userBlocks).where(and(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, otherId)))
  return true
}

// Who the user has blocked, for their settings.
export async function listBlocked(userId: string) {
  return db
    .select({ ...otherUserColumns, blockedAt: userBlocks.createdAt })
    .from(userBlocks)
    .innerJoin(users, eq(users.id, userBlocks.blockedId))
    .where(eq(userBlocks.blockerId, userId))
    .orderBy(asc(users.name), asc(users.slug))
}

// Who may message them, and whether they appear offline.
export async function getMessagingPrefs(userId: string) {
  const [prefs] = await db
    .select({ messagesFrom: users.messagesFrom, appearOffline: users.appearOffline })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  return prefs ?? null
}

export async function updateMessagingPrefs(userId: string, prefs: { messagesFrom: MessagesFrom; appearOffline: boolean }) {
  await db.update(users).set({ messagesFrom: prefs.messagesFrom }).where(eq(users.id, userId))
  await setAppearOffline(userId, prefs.appearOffline)
  publishMessageEvent({ type: 'self', userIds: [userId], appearOffline: prefs.appearOffline })
}

export async function updateAppearOffline(userId: string, appearOffline: boolean) {
  await setAppearOffline(userId, appearOffline)
  publishMessageEvent({ type: 'self', userIds: [userId], appearOffline })
}

export async function getMessageNotificationPrefs(userId: string) {
  const [prefs] = await db
    .select({
      inboxMessages: users.inboxMessages,
      pushMessages: users.pushMessages,
      appPushMessages: users.appPushMessages,
      emailMessages: users.emailMessages,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  return prefs ?? null
}

export async function updateMessageNotificationPrefs(
  userId: string,
  prefs: { inboxMessages: boolean; pushMessages: boolean; appPushMessages: boolean; emailMessages: boolean },
) {
  await db.update(users).set(prefs).where(eq(users.id, userId))
}

// The other users in the user's conversations, whose presence their inbox shows.
export async function conversationPartnerIds(userId: string) {
  const rows = await db
    .select({ id: them.userId })
    .from(me)
    .innerJoin(them, and(eq(them.conversationId, me.conversationId), ne(them.userId, me.userId)))
    .innerJoin(conversations, eq(conversations.id, me.conversationId))
    .where(eq(me.userId, userId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(500)
  return rows.map((row) => row.id)
}

// Whether the viewer could start a conversation with this user, for the
// Message button on their profile.
export async function messageButtonFor(viewerId: string | null, userId: string) {
  if (!viewerId || viewerId === userId) return null
  const reason = await cannotMessage(viewerId, userId)
  const [existing] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.pairKey, pairKeyOf(viewerId, userId)))
    .limit(1)
  return { canMessage: reason === null || (existing !== undefined && reason !== 'blocked' && reason !== 'unavailable'), reason }
}

// For tests: forgets who has sent or started what lately.
export function resetMessageLimits() {
  startedToday = new ExpiringStore<number>(24 * 60 * 60 * 1000)
  lastMessageAt = new ExpiringStore<true>(messageIntervalMs)
}
