import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import {
  blockUserSchema,
  conversationIdSchema,
  conversationPageSchema,
  messageIdSchema,
  messageNotificationPrefsSchema,
  messagingPrefsSchema,
  sendDirectMessageSchema,
  startConversationSchema,
} from '~/lib/messages-schema'
import { getSession } from '~/server/auth.server'
import { gifConfig } from '~/server/live.server'
import {
  CannotMessageError,
  deleteMessage,
  getConversation,
  getMessageNotificationPrefs,
  getMessagingPrefs,
  hideConversation,
  listBlocked,
  listConversations,
  markConversationRead,
  MessageTooFastError,
  sendMessage,
  setBlocked,
  startConversation,
  unreadConversationCount,
  updateAppearOffline,
  updateMessageNotificationPrefs,
  updateMessagingPrefs,
} from '~/server/messages.server'

async function requireUserId() {
  const session = await getSession(getRequest())
  if (!session?.user?.id) throw new Error('You need to be signed in')
  return session.user.id
}

// Errors the person can do something about keep their message; the rest
// are reported as they are.
function explained<T>(work: Promise<T>) {
  return work.catch((error: unknown) => {
    if (error instanceof CannotMessageError || error instanceof MessageTooFastError) throw new Error(error.message)
    throw error
  })
}

export const fetchConversations = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return { conversations: await listConversations(userId), gifs: gifConfig() }
})

export const fetchConversation = createServerFn({ method: 'GET' })
  .validator(conversationPageSchema)
  .handler(async ({ data }) => {
    const conversation = await getConversation(await requireUserId(), data.conversationId, data.before)
    if (!conversation) throw notFound()
    return conversation
  })

export const fetchUnreadMessageCount = createServerFn({ method: 'GET' }).handler(async () =>
  unreadConversationCount(await requireUserId()),
)

export const startDirectConversation = createServerFn({ method: 'POST' })
  .validator(startConversationSchema)
  .handler(async ({ data }) => explained(startConversation(await requireUserId(), data.userId)))

export const sendDirectMessage = createServerFn({ method: 'POST' })
  .validator(sendDirectMessageSchema)
  .handler(async ({ data }) => {
    const message = await explained(sendMessage(await requireUserId(), data.conversationId, { body: data.body, gif: data.gif }))
    if (!message) throw notFound()
    return message
  })

export const readConversation = createServerFn({ method: 'POST' })
  .validator(conversationIdSchema)
  .handler(async ({ data }) => {
    await markConversationRead(await requireUserId(), data.conversationId)
  })

export const removeDirectMessage = createServerFn({ method: 'POST' })
  .validator(messageIdSchema)
  .handler(async ({ data }) => {
    if (!(await deleteMessage(await requireUserId(), data.messageId))) throw notFound()
  })

export const removeConversation = createServerFn({ method: 'POST' })
  .validator(conversationIdSchema)
  .handler(async ({ data }) => {
    if (!(await hideConversation(await requireUserId(), data.conversationId))) throw notFound()
  })

export const saveBlocked = createServerFn({ method: 'POST' })
  .validator(blockUserSchema)
  .handler(async ({ data }) => {
    await setBlocked(await requireUserId(), data.userId, data.blocked)
  })

export const fetchMessagingSettings = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  const [prefs, blocked] = await Promise.all([getMessagingPrefs(userId), listBlocked(userId)])
  if (!prefs) throw new Error('You need to be signed in')
  return { ...prefs, blocked }
})

export const saveMessagingPrefs = createServerFn({ method: 'POST' })
  .validator(messagingPrefsSchema)
  .handler(async ({ data }) => updateMessagingPrefs(await requireUserId(), data))

export const saveAppearOffline = createServerFn({ method: 'POST' })
  .validator(z.object({ appearOffline: z.boolean() }))
  .handler(async ({ data }) => updateAppearOffline(await requireUserId(), data.appearOffline))

export const fetchMessageNotificationPrefs = createServerFn({ method: 'GET' }).handler(async () => {
  const prefs = await getMessageNotificationPrefs(await requireUserId())
  if (!prefs) throw new Error('You need to be signed in')
  return prefs
})

export const saveMessageNotificationPrefs = createServerFn({ method: 'POST' })
  .validator(messageNotificationPrefsSchema)
  .handler(async ({ data }) => updateMessageNotificationPrefs(await requireUserId(), data))
