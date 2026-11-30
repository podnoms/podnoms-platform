// Telling users about direct messages they haven't seen, as each chooses
// (/settings/notifications): the notifications menu (once for each spell of
// unread messages in a conversation), a desktop notification while they
// don't have the site open, the app's while they aren't using it, and an
// email if a message is still unread after a while and they aren't on the
// site. Nothing from excluded users (see messages.server.ts). Waiting emails
// are timers in memory, lost if the app restarts.
import '@tanstack/react-start/server-only'
import { and, eq, gt, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { sendAppPush } from '~/server/app-push.server'
import { getBranding } from '~/server/branding.server'
import { db } from '~/server/db/client.server'
import { conversationMembers, directMessages, users } from '~/server/db/schema'
import { emailEnabled, emailOrigin, sendEmail } from '~/server/email.server'
import { unreadMessagesEmail } from '~/server/emails.server'
import { recordNotification } from '~/server/inbox.server'
import { reportError } from '~/server/logger.server'
import type { DirectMessage } from '~/server/messages.server'
import { hasSiteOpen, isUsingApp } from '~/server/presence.server'
import { sendPush } from '~/server/push.server'

// How long a message waits unread before it's emailed about.
export const messageEmailDelayMs = 10 * 60_000

const excerptLength = 140
const excerpt = (text: string) => (text.length > excerptLength ? `${text.slice(0, excerptLength - 1).trimEnd()}…` : text)

export const conversationPath = (conversationId: string) => `/messages/${conversationId}`

const link = (path: string) => {
  const origin = emailOrigin()
  return origin ? new URL(path, origin).toString() : null
}

async function tell(input: { message: DirectMessage; senderId: string; recipientId: string; firstUnread: boolean }) {
  const { message, senderId, recipientId, firstUnread } = input
  const [[sender], [recipient]] = await Promise.all([
    db
      .select({ name: users.name, slug: users.slug, image: users.image, excludedAt: users.excludedAt })
      .from(users)
      .where(eq(users.id, senderId))
      .limit(1),
    db
      .select({
        inbox: users.inboxMessages,
        push: users.pushMessages,
        appPush: users.appPushMessages,
        email: users.emailMessages,
      })
      .from(users)
      .where(eq(users.id, recipientId))
      .limit(1),
  ])
  if (!sender || !recipient || sender.excludedAt) return

  const senderName = sender.name?.trim() || `@${sender.slug}`
  const text = excerpt(message.body) || 'Sent a GIF'
  const path = conversationPath(message.conversationId)

  if (recipient.inbox && firstUnread) {
    await recordNotification([recipientId], {
      kind: 'message',
      title: `${senderName} sent you a message`,
      body: text,
      url: path,
      image: sender.image,
    })
  }
  if (recipient.push && !hasSiteOpen(recipientId)) {
    // Tagged by conversation, so a newer one replaces the last.
    await sendPush([recipientId], { title: senderName, body: text, url: path, icon: sender.image, tag: `messages-${message.conversationId}` })
  }
  if (recipient.appPush && !isUsingApp(recipientId)) {
    await sendAppPush([recipientId], { title: senderName, body: text, path, channel: 'messages' })
  }
  if (recipient.email) scheduleEmail(recipientId)
}

// For a message just sent. Never gets in the way of sending it.
export function notifyMessageRecipient(input: { message: DirectMessage; senderId: string; recipientId: string; firstUnread: boolean }) {
  void tell(input).catch((error: unknown) =>
    reportError(error, { msg: 'Notifying about a message failed', conversationId: input.message.conversationId }),
  )
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>()

function scheduleEmail(userId: string) {
  if (waiting.has(userId)) return
  const timer = setTimeout(() => {
    waiting.delete(userId)
    void emailUnreadMessages(userId).catch((error: unknown) => reportError(error, { msg: 'Emailing about messages failed', userId }))
  }, messageEmailDelayMs)
  timer.unref?.()
  waiting.set(userId, timer)
}

const sender = alias(users, 'sender')

// Emails the user about conversations with messages unread for a while that
// they haven't been emailed about since they last read them, unless they're
// on the site, where they can see them. Returns how many conversations it
// covered.
export async function emailUnreadMessages(userId: string, now = new Date()) {
  if (hasSiteOpen(userId) || !(await emailEnabled())) return 0
  const [user] = await db
    .select({ email: users.email, wants: users.emailMessages })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  if (!user?.email || !user.wants) return 0

  const olderThan = new Date(now.getTime() - messageEmailDelayMs)
  const unread = await db
    .select({
      conversationId: directMessages.conversationId,
      body: directMessages.body,
      createdAt: directMessages.createdAt,
      senderName: sender.name,
      senderSlug: sender.slug,
    })
    .from(conversationMembers)
    .innerJoin(directMessages, eq(directMessages.conversationId, conversationMembers.conversationId))
    .innerJoin(sender, eq(sender.id, directMessages.senderId))
    .where(
      and(
        eq(conversationMembers.userId, userId),
        ne(directMessages.senderId, userId),
        isNull(sender.excludedAt),
        gt(directMessages.createdAt, sql`coalesce(${conversationMembers.lastReadAt}, 'epoch'::timestamptz)`),
        gt(directMessages.createdAt, sql`coalesce(${conversationMembers.hiddenAt}, 'epoch'::timestamptz)`),
        // Not emailed about since they last read it.
        or(isNull(conversationMembers.emailedAt), lte(conversationMembers.emailedAt, sql`coalesce(${conversationMembers.lastReadAt}, 'epoch'::timestamptz)`)),
      ),
    )
    .orderBy(directMessages.createdAt)
  // Only once one has been waiting long enough.
  if (!unread.some((message) => message.createdAt <= olderThan)) {
    if (unread.length) scheduleEmail(userId)
    return 0
  }

  const byConversation = new Map<string, { senderName: string; excerpt: string; count: number }>()
  for (const message of unread) {
    const entry = byConversation.get(message.conversationId)
    const excerptText = excerpt(message.body) || 'Sent a GIF'
    if (entry) {
      entry.count++
      entry.excerpt = excerptText
    } else {
      byConversation.set(message.conversationId, {
        senderName: message.senderName?.trim() || `@${message.senderSlug}`,
        excerpt: excerptText,
        count: 1,
      })
    }
  }
  const ids = [...byConversation.keys()]
  await sendEmail({
    to: user.email,
    ...unreadMessagesEmail(
      [...byConversation.values()],
      link(ids.length === 1 ? conversationPath(ids[0]!) : '/messages'),
      link('/settings/notifications'),
      (await getBranding()).name,
    ),
  })
  for (const conversationId of ids) {
    await db
      .update(conversationMembers)
      .set({ emailedAt: now })
      .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)))
  }
  return ids.length
}

// For tests: drops waiting emails.
export function clearWaitingMessageEmails() {
  for (const timer of waiting.values()) clearTimeout(timer)
  waiting.clear()
}
