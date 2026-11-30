import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sendAppPush } from '~/server/app-push.server'
import { conversationMembers, users } from '~/server/db/schema'
import { renderEmail, type EmailMessage } from '~/server/emails.server'
import { listNotifications } from '~/server/inbox.server'
import { clearWaitingMessageEmails, emailUnreadMessages, messageEmailDelayMs } from '~/server/message-notifications.server'
import { markConversationRead, resetMessageLimits, sendMessage, startConversation } from '~/server/messages.server'
import { connect, noteAppActive, resetPresence } from '~/server/presence.server'
import { sendPush } from '~/server/push.server'
import { resetDb } from '../db'
import { createUser, db } from '../helpers'

const email = vi.hoisted(() => ({
  enabled: true,
  sendEmail: vi.fn(async (_email: EmailMessage & { to: string }) => {}),
}))
vi.mock('~/server/email.server', () => ({
  emailEnabled: async () => email.enabled,
  emailOrigin: () => 'https://pods.example',
  sendEmail: email.sendEmail,
}))
vi.mock('~/server/push.server', () => ({ sendPush: vi.fn() }))
vi.mock('~/server/app-push.server', () => ({ sendAppPush: vi.fn() }))

beforeEach(async () => {
  await resetDb(db)
  resetMessageLimits()
  resetPresence()
  clearWaitingMessageEmails()
  email.enabled = true
  email.sendEmail.mockReset()
  vi.mocked(sendPush).mockReset()
  vi.mocked(sendAppPush).mockReset()
})

// Lets the fire-and-forget notifying finish.
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

async function conversation() {
  const ann = await createUser({ name: 'Ann', slug: 'ann', email: 'ann@example.com' })
  const bob = await createUser({ name: 'Bob', slug: 'bob', email: 'bob@example.com' })
  const { conversationId } = await startConversation(ann.id, bob.id)
  const send = async (from: string, body: string) => {
    resetMessageLimits()
    const message = await sendMessage(from, conversationId, { body })
    await settle()
    return message!
  }
  return { ann, bob, conversationId, send }
}

describe('message notifications', () => {
  it('puts it in the notifications menu once until read, and pushes each while away', async () => {
    const { ann, bob, conversationId, send } = await conversation()
    await send(ann.id, 'Hello')
    await send(ann.id, 'Hello again')

    const { items } = await listNotifications(bob.id)
    expect(items.map((item) => [item.kind, item.title, item.url])).toEqual([
      ['message', 'Ann sent you a message', `/messages/${conversationId}`],
    ])
    expect(vi.mocked(sendPush).mock.calls.map(([to, message]) => [to, message.title, message.body, message.tag])).toEqual([
      [[bob.id], 'Ann', 'Hello', `messages-${conversationId}`],
      [[bob.id], 'Ann', 'Hello again', `messages-${conversationId}`],
    ])
    expect(vi.mocked(sendAppPush).mock.calls.map(([to, message]) => [to, message.channel, message.path])).toHaveLength(2)

    await markConversationRead(bob.id, conversationId)
    await send(ann.id, 'And again')
    expect((await listNotifications(bob.id)).items).toHaveLength(2)
  })

  it("doesn't push to a desktop with the site open, nor the app while it's in use", async () => {
    const { ann, bob, send } = await conversation()
    connect(bob.id, false)
    noteAppActive(bob.id, false)
    await send(ann.id, 'Hello')
    expect(sendPush).not.toHaveBeenCalled()
    expect(sendAppPush).not.toHaveBeenCalled()
  })

  it('follows their choices', async () => {
    const { ann, bob, send } = await conversation()
    await db
      .update(users)
      .set({ inboxMessages: false, pushMessages: false, appPushMessages: false })
      .where(eq(users.id, bob.id))
    await send(ann.id, 'Hello')
    expect((await listNotifications(bob.id)).items).toEqual([])
    expect(sendPush).not.toHaveBeenCalled()
    expect(sendAppPush).not.toHaveBeenCalled()
  })

  it('says nothing about messages from excluded users', async () => {
    const { ann, bob, send } = await conversation()
    await db.update(users).set({ excludedAt: new Date() }).where(eq(users.id, ann.id))
    await send(ann.id, 'Hello')
    expect((await listNotifications(bob.id)).items).toEqual([])
    expect(sendPush).not.toHaveBeenCalled()
  })
})

describe('emails about unread messages', () => {
  it('emails once a message has waited, once until they read it', async () => {
    // Only Date is faked, so the database and timers carry on as usual.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const { ann, bob, conversationId, send } = await conversation()
      await send(ann.id, 'First')
      await send(ann.id, 'Second')
      // Not yet: nothing has waited long enough.
      expect(await emailUnreadMessages(bob.id)).toBe(0)

      vi.setSystemTime(Date.now() + messageEmailDelayMs + 1000)
      expect(await emailUnreadMessages(bob.id)).toBe(1)
      const [sent] = email.sendEmail.mock.calls[0]!
      expect(sent.to).toBe('bob@example.com')
      expect(sent.subject).toBe('Ann sent you 2 messages')
      const { text } = await renderEmail(sent, 'https://pods.example')
      expect(text).toContain('Second')
      expect(text).toContain(`https://pods.example/messages/${conversationId}`)

      // Not again for the same unread messages.
      vi.setSystemTime(Date.now() + messageEmailDelayMs)
      expect(await emailUnreadMessages(bob.id)).toBe(0)
      // Once read, a new spell can be emailed.
      vi.setSystemTime(Date.now() + 1000)
      await markConversationRead(bob.id, conversationId)
      vi.setSystemTime(Date.now() + 1000)
      await send(ann.id, 'Third')
      vi.setSystemTime(Date.now() + messageEmailDelayMs + 1000)
      expect(await emailUnreadMessages(bob.id)).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("doesn't email someone on the site, who doesn't want it, or when email isn't set up", async () => {
    const { ann, bob, send } = await conversation()
    await send(ann.id, 'Hello')
    const later = new Date(Date.now() + messageEmailDelayMs + 1000)
    const close = connect(bob.id, false)
    expect(await emailUnreadMessages(bob.id, later)).toBe(0)
    close()
    email.enabled = false
    expect(await emailUnreadMessages(bob.id, later)).toBe(0)
    email.enabled = true
    await db.update(users).set({ emailMessages: false }).where(eq(users.id, bob.id))
    expect(await emailUnreadMessages(bob.id, later)).toBe(0)
    expect(email.sendEmail).not.toHaveBeenCalled()
    const [member] = await db.select().from(conversationMembers).where(eq(conversationMembers.userId, bob.id))
    expect(member!.emailedAt).toBeNull()
  })
})
