// The signed-in user's event stream (/api/me/events, see
// user-stream.server.ts), held open in every tab of the app shell: it brings
// direct messages as they come, how many conversations are unread, and who
// of the people they talk to is online, and holding it is what shows them
// as online. Pages listen for messages with useMessageEvents.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { fetchUnreadMessageCount, saveAppearOffline } from '~/functions/messages'
import { viewAsToken } from '~/lib/view-as'
import type { DirectMessage } from '~/server/messages.server'

export type MessageStreamEvent =
  | { type: 'message'; message: DirectMessage }
  | { type: 'deleted'; conversationId: string; messageId: string }
  | { type: 'read'; conversationId: string; userId: string; readAt: Date }

type Messages = {
  // Whether the stream is open, so the user shows as online (unless hidden).
  connected: boolean
  appearOffline: boolean
  setAppearOffline: (value: boolean) => Promise<void>
  unread: number
  // Whether each person the user talks to is online, as the server last said.
  presence: Record<string, boolean>
  subscribe: (listener: (event: MessageStreamEvent) => void) => () => void
}

const MessagesContext = createContext<Messages | null>(null)

// Null outside the app shell, or while viewing the site as someone else.
export function useMessages() {
  return useContext(MessagesContext)
}

// Calls `listener` for each message event while mounted.
export function useMessageEvents(listener: (event: MessageStreamEvent) => void) {
  const messages = useMessages()
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => messages?.subscribe((event) => latest.current(event)), [messages])
}

const withDate = <T extends { createdAt: string | Date }>(value: T) => ({ ...value, createdAt: new Date(value.createdAt) })

export function MessagesProvider({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(false)
  const [appearOffline, setHidden] = useState(false)
  const [unread, setUnread] = useState(0)
  const [presence, setPresence] = useState<Record<string, boolean>>({})
  const listeners = useRef(new Set<(event: MessageStreamEvent) => void>())
  // An admin viewing the site as someone sees their messages but isn't them:
  // the stream (which can't send the view-as header) would be the admin's.
  const [viewingAs, setViewingAs] = useState(false)

  useEffect(() => {
    if (viewAsToken()) {
      setViewingAs(true)
      fetchUnreadMessageCount()
        .then(setUnread)
        .catch(() => {})
      return
    }
    const source = new EventSource('/api/me/events')
    const emit = (event: MessageStreamEvent) => {
      for (const listener of listeners.current) listener(event)
    }
    const on = (name: string, handle: (data: never) => void) =>
      source.addEventListener(name, (event) => handle(JSON.parse((event as globalThis.MessageEvent<string>).data) as never))
    source.onopen = () => setConnected(true)
    source.onerror = () => setConnected(false)
    on('hello', (data: { appearOffline: boolean; presence: Record<string, boolean> }) => {
      setConnected(true)
      setHidden(data.appearOffline)
      setPresence(data.presence)
    })
    on('self', (data: { appearOffline: boolean }) => setHidden(data.appearOffline))
    on('unread', (data: { count: number }) => setUnread(data.count))
    on('presence', (data: Record<string, boolean>) => setPresence((current) => ({ ...current, ...data })))
    on('message', (data: DirectMessage) => emit({ type: 'message', message: withDate(data) }))
    on('deleted', (data: { conversationId: string; messageId: string }) => emit({ type: 'deleted', ...data }))
    on('read', (data: { conversationId: string; userId: string; readAt: string }) =>
      emit({ type: 'read', ...data, readAt: new Date(data.readAt) }),
    )
    return () => {
      source.close()
      setConnected(false)
    }
  }, [])

  const subscribe = useCallback((listener: (event: MessageStreamEvent) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  const setAppearOffline = useCallback(async (value: boolean) => {
    setHidden(value)
    try {
      await saveAppearOffline({ data: { appearOffline: value } })
    } catch (error) {
      setHidden(!value)
      throw error
    }
  }, [])

  return (
    <MessagesContext.Provider
      value={{ connected: connected && !viewingAs, appearOffline, setAppearOffline, unread, presence, subscribe }}
    >
      {children}
    </MessagesContext.Provider>
  )
}
