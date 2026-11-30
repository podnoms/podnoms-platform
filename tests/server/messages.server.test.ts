import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conversationMembers, directMessages, showFollows, users } from '~/server/db/schema'
import { subscribeToMessageEvents, type MessageEvent } from '~/server/message-events.server'
import {
  CannotMessageError,
  deleteMessage,
  getConversation,
  hideConversation,
  listConversations,
  markConversationRead,
  MessageTooFastError,
  messageButtonFor,
  newConversationsPerDay,
  resetMessageLimits,
  sendMessage,
  setBlocked,
  startConversation,
  unreadConversationCount,
  updateMessagingPrefs,
} from '~/server/messages.server'
import { notifyMessageRecipient } from '~/server/message-notifications.server'
import { connect, resetPresence } from '~/server/presence.server'
import { resetDb } from '../db'
import { createShow, createUser, db } from '../helpers'

vi.mock('~/server/message-notifications.server', () => ({ notifyMessageRecipient: vi.fn() }))

beforeEach(async () => {
  await resetDb(db)
  resetMessageLimits()
  resetPresence()
  vi.mocked(notifyMessageRecipient).mockClear()
})

// Each user may only send one a second.
async function send(userId: string, conversationId: string, body: string) {
  resetMessageLimits()
  return (await sendMessage(userId, conversationId, { body }))!
}

async function pair() {
  const ann = await createUser({ name: 'Ann', slug: 'ann' })
  const bob = await createUser({ name: 'Bob', slug: 'bob' })
  return { ann, bob }
}

describe('starting a conversation', () => {
  it('starts one per pair, whoever starts it', async () => {
    const { ann, bob } = await pair()
    const first = await startConversation(ann.id, bob.id)
    expect(await startConversation(bob.id, ann.id)).toEqual(first)
    expect(await startConversation(ann.id, bob.id)).toEqual(first)
  })

  it("follows the recipient's choice of who may", async () => {
    const { ann, bob } = await pair()
    await db.update(users).set({ messagesFrom: 'nobody' }).where(eq(users.id, bob.id))
    await expect(startConversation(ann.id, bob.id)).rejects.toMatchObject({ reason: 'not-allowed' })

    // Owners of shows they follow.
    await db.update(users).set({ messagesFrom: 'following' }).where(eq(users.id, bob.id))
    await expect(startConversation(ann.id, bob.id)).rejects.toBeInstanceOf(CannotMessageError)
    const show = await createShow(ann.id)
    await db.insert(showFollows).values({ userId: bob.id, showId: show.id })
    await expect(startConversation(ann.id, bob.id)).resolves.toHaveProperty('conversationId')
  })

  it('lets admins always start one', async () => {
    const { bob } = await pair()
    const admin = await createUser({ isAdmin: true })
    await db.update(users).set({ messagesFrom: 'nobody' }).where(eq(users.id, bob.id))
    await expect(startConversation(admin.id, bob.id)).resolves.toHaveProperty('conversationId')
  })

  it("isn't possible with yourself, a disabled account, or someone blocked either way", async () => {
    const { ann, bob } = await pair()
    await expect(startConversation(ann.id, ann.id)).rejects.toMatchObject({ reason: 'unavailable' })
    const disabled = await createUser({ disabledAt: new Date() })
    await expect(startConversation(ann.id, disabled.id)).rejects.toMatchObject({ reason: 'unavailable' })
    await setBlocked(bob.id, ann.id, true)
    await expect(startConversation(ann.id, bob.id)).rejects.toMatchObject({ reason: 'blocked' })
    await expect(startConversation(bob.id, ann.id)).rejects.toMatchObject({ reason: 'blocked' })
    await setBlocked(bob.id, ann.id, false)
    await expect(startConversation(ann.id, bob.id)).resolves.toHaveProperty('conversationId')
  })

  it('is limited to so many new ones a day', async () => {
    const ann = await createUser()
    for (let i = 0; i < newConversationsPerDay; i++) await startConversation(ann.id, (await createUser()).id)
    await expect(startConversation(ann.id, (await createUser()).id)).rejects.toMatchObject({ reason: 'too-many' })
  })

  it("says on a profile whether they can be messaged", async () => {
    const { ann, bob } = await pair()
    expect(await messageButtonFor(null, bob.id)).toBeNull()
    expect(await messageButtonFor(bob.id, bob.id)).toBeNull()
    expect(await messageButtonFor(ann.id, bob.id)).toMatchObject({ canMessage: true })
    await db.update(users).set({ messagesFrom: 'nobody' }).where(eq(users.id, bob.id))
    expect(await messageButtonFor(ann.id, bob.id)).toMatchObject({ canMessage: false, reason: 'not-allowed' })
  })
})

describe('sending messages', () => {
  let events: MessageEvent[] = []
  let unsubscribe = () => {}
  beforeEach(() => {
    events = []
    unsubscribe = subscribeToMessageEvents((event) => events.push(event))
  })
  afterEach(() => unsubscribe())

  it('sends to the other, live, and tells them once per spell of unread messages', async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    const hello = await send(ann.id, conversationId, 'Hello')
    expect(hello).toMatchObject({ conversationId, senderId: ann.id, body: 'Hello', gif: null })
    expect(events).toContainEqual({ type: 'message', conversationId, userIds: [ann.id, bob.id], message: hello })

    await send(ann.id, conversationId, 'Are you there?')
    expect(vi.mocked(notifyMessageRecipient).mock.calls.map(([call]) => call.firstUnread)).toEqual([true, false])

    await markConversationRead(bob.id, conversationId)
    await send(ann.id, conversationId, 'Again')
    expect(vi.mocked(notifyMessageRecipient).mock.calls.at(-1)![0]).toMatchObject({ recipientId: bob.id, firstUnread: true })
  })

  it('only lets members write, one message a second', async () => {
    const { ann, bob } = await pair()
    const carl = await createUser()
    const { conversationId } = await startConversation(ann.id, bob.id)
    expect(await sendMessage(carl.id, conversationId, { body: 'Hi' })).toBeNull()
    await sendMessage(ann.id, conversationId, { body: 'One' })
    await expect(sendMessage(ann.id, conversationId, { body: 'Two' })).rejects.toBeInstanceOf(MessageTooFastError)
  })

  it("lets someone reply once the other has written, whatever their setting, but not after a block", async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    await db.update(users).set({ messagesFrom: 'nobody' }).where(eq(users.id, ann.id))
    // Ann now takes messages from no one, but she's written to Bob.
    await send(ann.id, conversationId, 'Hi Bob')
    await expect(send(bob.id, conversationId, 'Hi Ann')).resolves.toMatchObject({ body: 'Hi Ann' })

    await setBlocked(bob.id, ann.id, true)
    await expect(send(ann.id, conversationId, 'Hello?')).rejects.toMatchObject({ reason: 'blocked' })
  })

  it('stops a conversation once its recipient turns messages off, until they write', async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    await updateMessagingPrefs(bob.id, { messagesFrom: 'nobody', appearOffline: false })
    await expect(send(ann.id, conversationId, 'Hi')).rejects.toMatchObject({ reason: 'not-allowed' })
    await send(bob.id, conversationId, 'Hi Ann')
    await expect(send(ann.id, conversationId, 'Hi')).resolves.toBeTruthy()
  })

  it('lets senders delete their own messages, and no one else', async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    const message = await send(ann.id, conversationId, 'Oops')
    expect(await deleteMessage(bob.id, message.id)).toBe(false)
    expect(await deleteMessage(ann.id, message.id)).toBe(true)
    expect(events).toContainEqual({ type: 'deleted', conversationId, userIds: expect.arrayContaining([ann.id, bob.id]), messageId: message.id })
    expect(await db.select().from(directMessages)).toEqual([])
  })
})

describe('the inbox', () => {
  it('lists conversations latest first, with who, the last message and what is unread', async () => {
    const { ann, bob } = await pair()
    const carl = await createUser({ name: 'Carl', slug: 'carl' })
    const withBob = (await startConversation(ann.id, bob.id)).conversationId
    const withCarl = (await startConversation(carl.id, ann.id)).conversationId
    await send(bob.id, withBob, 'From Bob')
    await send(bob.id, withBob, 'Bob again')
    await send(carl.id, withCarl, 'From Carl')
    const close = connect(carl.id, false)

    const inbox = await listConversations(ann.id)
    expect(inbox.map((c) => [c.other.slug, c.unread, c.lastMessage?.body, c.other.online])).toEqual([
      ['carl', 1, 'From Carl', true],
      ['bob', 2, 'Bob again', false],
    ])
    expect(await unreadConversationCount(ann.id)).toBe(2)
    await markConversationRead(ann.id, withBob)
    expect(await unreadConversationCount(ann.id)).toBe(1)
    close()
    expect((await listConversations(ann.id))[0]!.other.online).toBe(false)
  })

  it("doesn't show someone as online who appears offline", async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    await send(bob.id, conversationId, 'Hi')
    await db.update(users).set({ appearOffline: true }).where(eq(users.id, bob.id))
    connect(bob.id, true)
    expect((await listConversations(ann.id))[0]!.other.online).toBe(false)
  })

  it('hides a removed conversation, and what was in it, until someone writes again', async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    await send(bob.id, conversationId, 'Old')
    await hideConversation(ann.id, conversationId)
    expect(await listConversations(ann.id)).toEqual([])
    expect(await listConversations(bob.id)).toHaveLength(1)
    // Still there if opened directly, without what came before.
    expect((await getConversation(ann.id, conversationId))!.messages).toEqual([])

    await new Promise((resolve) => setTimeout(resolve, 5))
    await send(bob.id, conversationId, 'New')
    const [back] = await listConversations(ann.id)
    expect(back).toMatchObject({ id: conversationId, unread: 1, lastMessage: { body: 'New' } })
    expect((await getConversation(ann.id, conversationId))!.messages.map((m) => m.body)).toEqual(['New'])
  })

  it("hides conversations with excluded users from everyone else, but not from them", async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(bob.id, ann.id)
    await send(bob.id, conversationId, 'Spam')
    await db.update(users).set({ excludedAt: new Date() }).where(eq(users.id, bob.id))
    expect(await listConversations(ann.id)).toEqual([])
    expect(await unreadConversationCount(ann.id)).toBe(0)
    expect(await getConversation(ann.id, conversationId)).toBeNull()
    expect(await listConversations(bob.id)).toHaveLength(1)
  })

  it('pages back through a long conversation, oldest first', async () => {
    const { ann, bob } = await pair()
    const { conversationId } = await startConversation(ann.id, bob.id)
    const base = Date.UTC(2026, 10, 1)
    await db.insert(directMessages).values(
      Array.from({ length: 60 }, (_, i) => ({
        conversationId,
        senderId: i % 2 ? ann.id : bob.id,
        body: `#${i}`,
        createdAt: new Date(base + i * 1000),
      })),
    )
    const latest = (await getConversation(ann.id, conversationId))!
    expect(latest.messages).toHaveLength(50)
    expect(latest.messages[0]!.body).toBe('#10')
    expect(latest.messages.at(-1)!.body).toBe('#59')
    expect(latest.hasMore).toBe(true)
    const older = (await getConversation(ann.id, conversationId, latest.messages[0]!.id))!
    expect(older.messages.map((m) => m.body)).toEqual(Array.from({ length: 10 }, (_, i) => `#${i}`))
    expect(older.hasMore).toBe(false)
  })

  it("only opens the user's own conversations", async () => {
    const { ann, bob } = await pair()
    const carl = await createUser()
    const { conversationId } = await startConversation(ann.id, bob.id)
    expect(await getConversation(carl.id, conversationId)).toBeNull()
    expect(await markConversationRead(carl.id, conversationId)).toBe(false)
    expect(await hideConversation(carl.id, conversationId)).toBe(false)
    const rows = await db.select().from(conversationMembers)
    expect(rows.map((row) => row.userId).sort()).toEqual([ann.id, bob.id].sort())
  })
})
