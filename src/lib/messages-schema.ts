// What the site and the app send about direct messages (see messages.server.ts).
import { z } from 'zod'
import { chatGifSchema } from '~/lib/gifs'

export const directMessageMaxLength = 2000

export const messagesFromOptions = ['everyone', 'following', 'nobody'] as const
export type MessagesFrom = (typeof messagesFromOptions)[number]

export const directMessageSchema = z
  .object({
    body: z.string().trim().max(directMessageMaxLength).default(''),
    gif: chatGifSchema.optional(),
  })
  .refine((message) => message.body || message.gif, { message: 'Write something first', path: ['body'] })

export const sendDirectMessageSchema = z.intersection(z.object({ conversationId: z.string().min(1) }), directMessageSchema)

export const startConversationSchema = z.object({ userId: z.string().min(1) })

export const conversationIdSchema = z.object({ conversationId: z.string().min(1) })

export const conversationPageSchema = z.object({
  conversationId: z.string().min(1),
  // Messages from before this one, for scrolling back.
  before: z.string().min(1).optional(),
})

export const messageIdSchema = z.object({ messageId: z.string().min(1) })

export const blockUserSchema = z.object({ userId: z.string().min(1), blocked: z.boolean() })

export const messagingPrefsSchema = z.object({
  messagesFrom: z.enum(messagesFromOptions),
  appearOffline: z.boolean(),
})

export const messageNotificationPrefsSchema = z.object({
  inboxMessages: z.boolean(),
  pushMessages: z.boolean(),
  appPushMessages: z.boolean(),
  emailMessages: z.boolean(),
})
