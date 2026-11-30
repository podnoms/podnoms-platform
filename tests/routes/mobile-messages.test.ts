// The app's direct messages (src/routes/api/mobile/messages/*).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route as DirectMessageRoute } from '~/routes/api/mobile/direct-messages/$id'
import { Route as ConversationRoute } from '~/routes/api/mobile/messages/$id/index'
import { Route as ReadRoute } from '~/routes/api/mobile/messages/$id/read'
import { Route as MessagesRoute } from '~/routes/api/mobile/messages/index'
import { Route as MessagingRoute } from '~/routes/api/mobile/messaging'
import { resetMessageLimits } from '~/server/messages.server'
import { issueMobileToken } from '~/server/mobile-auth.server'
import { isOnline, resetPresence } from '~/server/presence.server'
import { resetDb } from '../db'
import { callRoute, createUser, db } from '../helpers'

vi.mock('~/server/message-notifications.server', () => ({ notifyMessageRecipient: vi.fn() }))

beforeEach(async () => {
  await resetDb(db)
  resetMessageLimits()
  resetPresence()
})

function request(path: string, { token, method = 'GET', body }: { token?: string; method?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  return new Request(`http://x${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

async function signedIn(values: Parameters<typeof createUser>[0] = {}) {
  const user = await createUser(values)
  return { user, token: await issueMobileToken(user.id) }
}

describe('messages in the app', () => {
  it('starts a conversation, sends, lists, reads and deletes', async () => {
    const ann = await signedIn({ name: 'Ann', slug: 'ann' })
    const bob = await signedIn({ name: 'Bob', slug: 'bob', image: '/images/bob.jpg' })

    expect((await callRoute(MessagesRoute, 'GET', request('/api/mobile/messages'))).status).toBe(401)
    const started = await callRoute(MessagesRoute, 'POST', request('/api/mobile/messages', { token: ann.token, method: 'POST', body: { userId: bob.user.id } }))
    expect(started.status).toBe(201)
    const { conversationId } = (await started.json()) as { conversationId: string }

    const post = (token: string, body: unknown) =>
      callRoute(ConversationRoute, 'POST', request(`/api/mobile/messages/${conversationId}`, { token, method: 'POST', body }), { id: conversationId })
    expect((await post(ann.token, { body: '' })).status).toBe(400)
    const sent = await post(ann.token, { body: 'Hello Bob' })
    expect(sent.status).toBe(201)
    const message = (await sent.json()) as { id: string }
    expect(message).toMatchObject({ body: 'Hello Bob', mine: true, senderId: ann.user.id })
    expect((await post(ann.token, { body: 'Too fast' })).status).toBe(429)

    const inbox = await (await callRoute(MessagesRoute, 'GET', request('/api/mobile/messages', { token: bob.token }))).json()
    expect(inbox).toMatchObject({
      unread: 1,
      conversations: [{ id: conversationId, unread: 1, other: { slug: 'ann', online: false }, lastMessage: { body: 'Hello Bob', mine: false } }],
    })
    // Asking counts as using the app.
    expect(isOnline(bob.user.id)).toBe(true)

    const page = await (
      await callRoute(ConversationRoute, 'GET', request(`/api/mobile/messages/${conversationId}`, { token: ann.token }), { id: conversationId })
    ).json()
    expect(page).toMatchObject({
      other: { slug: 'bob', imageUrl: 'http://x/images/bob.jpg', online: true },
      cannotReply: null,
      blockedByMe: false,
      hasMore: false,
      messages: [{ body: 'Hello Bob', mine: true }],
    })

    expect((await callRoute(ReadRoute, 'POST', request(`/api/mobile/messages/${conversationId}/read`, { token: bob.token, method: 'POST' }), { id: conversationId })).status).toBe(204)
    expect(await (await callRoute(MessagesRoute, 'GET', request('/api/mobile/messages', { token: bob.token }))).json()).toMatchObject({ unread: 0 })

    const remove = (token: string) =>
      callRoute(DirectMessageRoute, 'DELETE', request(`/api/mobile/direct-messages/${message.id}`, { token, method: 'DELETE' }), { id: message.id })
    expect((await remove(bob.token)).status).toBe(404)
    expect((await remove(ann.token)).status).toBe(204)

    expect((await callRoute(ConversationRoute, 'DELETE', request(`/api/mobile/messages/${conversationId}`, { token: bob.token, method: 'DELETE' }), { id: conversationId })).status).toBe(204)
    expect(await (await callRoute(MessagesRoute, 'GET', request('/api/mobile/messages', { token: bob.token }))).json()).toMatchObject({ conversations: [] })
  })

  it("says why someone can't be messaged, and keeps others' conversations to themselves", async () => {
    const ann = await signedIn()
    const bob = await signedIn()
    const carl = await signedIn()
    const saved = await callRoute(MessagingRoute, 'POST', request('/api/mobile/messaging', { token: bob.token, method: 'POST', body: { messagesFrom: 'nobody', appearOffline: true } }))
    expect(await saved.json()).toMatchObject({ messagesFrom: 'nobody', appearOffline: true, blocked: [] })

    const refused = await callRoute(MessagesRoute, 'POST', request('/api/mobile/messages', { token: ann.token, method: 'POST', body: { userId: bob.user.id } }))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ reason: 'not-allowed' })

    const { conversationId } = (await (
      await callRoute(MessagesRoute, 'POST', request('/api/mobile/messages', { token: ann.token, method: 'POST', body: { userId: carl.user.id } }))
    ).json()) as { conversationId: string }
    expect((await callRoute(ConversationRoute, 'GET', request(`/api/mobile/messages/${conversationId}`, { token: bob.token }), { id: conversationId })).status).toBe(404)

    const blocked = await callRoute(MessagingRoute, 'PUT', request('/api/mobile/messaging', { token: carl.token, method: 'PUT', body: { userId: ann.user.id, blocked: true } }))
    expect(await blocked.json()).toMatchObject({ blocked: [{ id: ann.user.id }] })
    const sent = await callRoute(ConversationRoute, 'POST', request(`/api/mobile/messages/${conversationId}`, { token: ann.token, method: 'POST', body: { body: 'Hi' } }), { id: conversationId })
    expect(sent.status).toBe(403)
    expect(await sent.json()).toMatchObject({ reason: 'blocked' })
  })
})
