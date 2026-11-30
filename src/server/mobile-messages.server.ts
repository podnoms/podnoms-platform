// Direct messages as the app gets them (src/routes/api/mobile/messages/*).
// The app has no event stream: it polls its inbox, and an open conversation,
// every few seconds, and each request counts as it being in use for
// presence (noteAppActive). Keep the shapes in step with the app's
// src/lib/api-types.ts.
import '@tanstack/react-start/server-only'
import { siteUrl } from '~/server/extension-api.server'
import { gifConfig } from '~/server/live.server'
import {
  getConversation,
  listConversations,
  unreadConversationCount,
  type DirectMessage,
} from '~/server/messages.server'
import { getAppearOffline, noteAppActive } from '~/server/presence.server'

const absolute = (request: Request, path: string | null) => path && siteUrl(request, path)

// The app made a request for the user: they're using it.
export async function markAppPresence(userId: string) {
  noteAppActive(userId, await getAppearOffline(userId))
}

type Person = { id: string; name: string | null; slug: string; image: string | null; online: boolean }

function mobilePerson(request: Request, person: Person) {
  return { id: person.id, name: person.name, slug: person.slug, imageUrl: absolute(request, person.image), online: person.online }
}

export function mobileDirectMessage(userId: string, message: DirectMessage) {
  return {
    id: message.id,
    conversationId: message.conversationId,
    senderId: message.senderId,
    mine: message.senderId === userId,
    body: message.body,
    gif: message.gif,
    createdAt: message.createdAt,
  }
}

// The user's inbox: conversations, latest first, and how many are unread.
export async function mobileInbox(request: Request, userId: string) {
  const [conversations, unread] = await Promise.all([listConversations(userId), unreadConversationCount(userId)])
  return {
    unread,
    conversations: conversations.map((conversation) => ({
      id: conversation.id,
      lastMessageAt: conversation.lastMessageAt,
      unread: conversation.unread,
      other: mobilePerson(request, conversation.other),
      lastMessage: conversation.lastMessage ? mobileDirectMessage(userId, conversation.lastMessage) : null,
    })),
  }
}

// One conversation with a page of messages, oldest first; `before` (a
// message id) for scrolling back. Null if it isn't theirs.
export async function mobileConversation(request: Request, userId: string, conversationId: string, before?: string) {
  const conversation = await getConversation(userId, conversationId, before)
  if (!conversation) return null
  return {
    id: conversation.id,
    other: mobilePerson(request, conversation.other),
    // When the other read up to, for "Seen".
    otherReadAt: conversation.otherReadAt,
    // Why the user can't write here now ('blocked', 'not-allowed',
    // 'unavailable'), or null.
    cannotReply: conversation.cannotReply,
    blockedByMe: conversation.blockedByMe,
    hasMore: conversation.hasMore,
    messages: conversation.messages.map((message) => mobileDirectMessage(userId, message)),
    gifs: gifConfig(),
  }
}
