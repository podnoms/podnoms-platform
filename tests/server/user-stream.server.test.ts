import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetMessageLimits, sendMessage, startConversation, updateAppearOffline } from '~/server/messages.server'
import { isOnline, resetPresence } from '~/server/presence.server'
import { userEventStream } from '~/server/user-stream.server'
import { resetDb } from '../db'
import { createUser, db } from '../helpers'

vi.mock('~/server/message-notifications.server', () => ({ notifyMessageRecipient: vi.fn() }))

beforeEach(async () => {
  await resetDb(db)
  resetMessageLimits()
  resetPresence()
})

const controllers: AbortController[] = []
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.abort()
})

// Opens the user's stream and collects its events as { event, data }.
function open(userId: string) {
  const controller = new AbortController()
  controllers.push(controller)
  const events: { event: string; data: unknown }[] = []
  const reader = userEventStream(userId, controller.signal).getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
      if (done) return
      buffer += decoder.decode(value)
      let end: number
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const event = /^event: (.*)$/m.exec(block)?.[1]
        const data = /^data: (.*)$/m.exec(block)?.[1]
        if (event && data) events.push({ event, data: JSON.parse(data) })
      }
    }
  })()
  return { events, close: () => controller.abort(), of: (name: string) => events.filter((e) => e.event === name).map((e) => e.data) }
}

describe("the user's event stream", () => {
  it('makes them online, and brings messages, unread counts and their partners coming online', async () => {
    const ann = await createUser()
    const bob = await createUser()
    const { conversationId } = await startConversation(ann.id, bob.id)

    const annStream = open(ann.id)
    await vi.waitFor(() => expect(annStream.of('hello')).toHaveLength(1))
    expect(isOnline(ann.id)).toBe(true)
    expect(annStream.of('hello')[0]).toEqual({ appearOffline: false, presence: { [bob.id]: false } })

    const bobStream = open(bob.id)
    await vi.waitFor(() => expect(annStream.of('presence')).toContainEqual({ [bob.id]: true }))

    await sendMessage(bob.id, conversationId, { body: 'Hi' })
    await vi.waitFor(() => expect(annStream.of('message')).toMatchObject([{ body: 'Hi', senderId: bob.id }]))
    await vi.waitFor(() => expect(annStream.of('unread').at(-1)).toEqual({ count: 1 }))
    // The sender's own tabs get it too.
    await vi.waitFor(() => expect(bobStream.of('message')).toHaveLength(1))

    bobStream.close()
    await vi.waitFor(() => expect(annStream.of('presence').at(-1)).toEqual({ [bob.id]: false }))
    annStream.close()
    await vi.waitFor(() => expect(isOnline(ann.id)).toBe(false))
  })

  it("tells the user's other tabs when they appear offline, and hides them from others", async () => {
    const ann = await createUser()
    const bob = await createUser()
    await startConversation(ann.id, bob.id)
    const annStream = open(ann.id)
    const bobStream = open(bob.id)
    await vi.waitFor(() => expect(annStream.of('presence')).toContainEqual({ [bob.id]: true }))
    await updateAppearOffline(bob.id, true)
    await vi.waitFor(() => expect(bobStream.of('self')).toEqual([{ appearOffline: true }]))
    await vi.waitFor(() => expect(annStream.of('presence').at(-1)).toEqual({ [bob.id]: false }))
  })
})
