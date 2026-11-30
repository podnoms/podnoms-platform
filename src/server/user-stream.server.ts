// The signed-in user's own event stream, which every tab of the site holds
// open (MessagesProvider): new and deleted direct messages, conversations
// read (theirs, in other tabs, and the other person's), whether the people
// they're talking to are online, and their own appear-offline choice. Holding
// it open is also what makes them online (presence.server.ts).
import '@tanstack/react-start/server-only'
import { heartbeatIntervalMs } from '~/server/episode-stream.server'
import { subscribeToMessageEvents, type MessageEvent } from '~/server/message-events.server'
import { conversationPartnerIds, unreadConversationCount } from '~/server/messages.server'
import { connect, getAppearOffline, onlineMap, subscribeToPresence } from '~/server/presence.server'

const encoder = new TextEncoder()
const frame = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

export function userEventStream(userId: string, signal: AbortSignal) {
  const cleanups: (() => void)[] = []
  let heartbeat: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    clearInterval(heartbeat)
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const close = () => {
        stop()
        try {
          controller.close()
        } catch {
          // Already closed.
        }
      }
      const send = (chunk: Uint8Array) => {
        try {
          controller.enqueue(chunk)
        } catch {
          close()
        }
      }
      if (signal.aborted) return close()
      signal.addEventListener('abort', close, { once: true })

      const [appearOffline, partners] = await Promise.all([getAppearOffline(userId), conversationPartnerIds(userId)])
      if (signal.aborted) return close()
      // People whose presence this tab is told about.
      const watched = new Set(partners)

      const sendUnread = () =>
        unreadConversationCount(userId).then(
          (count) => send(frame('unread', { count })),
          () => {},
        )

      cleanups.push(
        subscribeToMessageEvents((event: MessageEvent) => {
          if (!event.userIds.includes(userId)) return
          if (event.type === 'self') return send(frame('self', { appearOffline: event.appearOffline }))
          if (event.type === 'message') {
            const other = event.userIds.find((id) => id !== userId)
            if (other && !watched.has(other)) {
              watched.add(other)
              send(frame('presence', onlineMap([other])))
            }
            send(frame('message', event.message))
          } else if (event.type === 'deleted') {
            send(frame('deleted', { conversationId: event.conversationId, messageId: event.messageId }))
          } else {
            send(frame('read', { conversationId: event.conversationId, userId: event.userId, readAt: event.readAt }))
          }
          void sendUnread()
        }),
      )
      cleanups.push(
        subscribeToPresence((event) => {
          if (watched.has(event.userId)) send(frame('presence', { [event.userId]: event.online }))
        }),
      )
      cleanups.push(connect(userId, appearOffline))

      // Reconnect after 3s if the connection drops; then where things stand.
      send(encoder.encode('retry: 3000\n\n'))
      send(frame('hello', { appearOffline, presence: onlineMap(watched) }))
      void sendUnread()
      heartbeat = setInterval(() => send(encoder.encode(': ping\n\n')), heartbeatIntervalMs)
    },
    cancel() {
      stop()
    },
  })
}
