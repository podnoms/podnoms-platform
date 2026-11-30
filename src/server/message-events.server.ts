// Live updates about direct messages, for each user's event stream (see
// user-stream.server.ts): a message sent or deleted, a conversation read.
// In memory, like live chat's events.
import '@tanstack/react-start/server-only'
import { EventEmitter } from 'node:events'
import type { DirectMessage } from '~/server/messages.server'

export type MessageEvent =
  // Sent to both of the conversation's users.
  | { type: 'message'; conversationId: string; userIds: string[]; message: DirectMessage }
  | { type: 'deleted'; conversationId: string; userIds: string[]; messageId: string }
  // `userId` read the conversation up to `readAt`.
  | { type: 'read'; conversationId: string; userIds: string[]; userId: string; readAt: Date }
  // The user changed whether they appear offline, for their other tabs.
  | { type: 'self'; userIds: string[]; appearOffline: boolean }

const events = new EventEmitter()
events.setMaxListeners(0)

export function publishMessageEvent(event: MessageEvent) {
  events.emit('event', event)
}

export function subscribeToMessageEvents(listener: (event: MessageEvent) => void) {
  events.on('event', listener)
  return () => {
    events.off('event', listener)
  }
}
