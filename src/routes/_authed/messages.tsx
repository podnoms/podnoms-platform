import { useEffect, useState } from 'react'
import { createFileRoute, Link, Outlet, useMatch, useRouter } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { useMessageEvents, useMessages } from '~/components/messages-provider'
import { PresenceDot } from '~/components/presence-dot'
import { Avatar, AvatarFallback, AvatarImage } from '~/components/ui/avatar'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty'
import { fetchConversations } from '~/functions/messages'
import { pageTitle } from '~/lib/branding'
import { displayName } from '~/lib/display-name'
import { formatRelative, initials } from '~/lib/format'
import { imageSrc } from '~/lib/images'
import { cn } from '~/lib/utils'
import type { ConversationSummary } from '~/server/messages.server'

// The user's inbox: their conversations down the side, the open one beside
// them (messages.$conversationId.tsx). On phones, one or the other.
export const Route = createFileRoute('/_authed/messages')({
  loader: () => fetchConversations(),
  head: ({ matches }) => ({ meta: [{ title: pageTitle(matches, 'Messages') }] }),
  component: MessagesLayout,
})

function MessagesLayout() {
  const loaded = Route.useLoaderData()
  const router = useRouter()
  const messages = useMessages()
  const [conversations, setConversations] = useState(loaded.conversations)
  useEffect(() => setConversations(loaded.conversations), [loaded.conversations])
  const open = useMatch({ from: '/_authed/messages/$conversationId', shouldThrow: false })
  const openId = open?.params.conversationId

  useMessageEvents((event) => {
    if (event.type === 'message') {
      const { message } = event
      const known = conversations.some((conversation) => conversation.id === message.conversationId)
      // A new conversation: load the list again for who it's with.
      if (!known) return void router.invalidate({ filter: (match) => match.routeId === Route.id })
      setConversations((current) =>
        current
          .map((conversation) =>
            conversation.id === message.conversationId
              ? {
                  ...conversation,
                  lastMessage: message,
                  lastMessageAt: message.createdAt,
                  unread:
                    message.senderId === conversation.other.id && conversation.id !== openId
                      ? conversation.unread + 1
                      : conversation.unread,
                }
              : conversation,
          )
          .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime()),
      )
    } else if (event.type === 'read') {
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === event.conversationId && event.userId !== conversation.other.id
            ? { ...conversation, unread: 0 }
            : conversation,
        ),
      )
    } else {
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === event.conversationId && conversation.lastMessage?.id === event.messageId
            ? { ...conversation, lastMessage: null }
            : conversation,
        ),
      )
    }
  })

  const online = (conversation: ConversationSummary) => messages?.presence[conversation.other.id] ?? conversation.other.online

  return (
    <div className="mx-auto flex h-[calc(100dvh-var(--top-nav-height)-var(--player-height,0px))] w-full max-w-page flex-col gap-4 p-4 md:p-6">
      <h1 className={cn('text-2xl font-semibold', openId && 'max-md:hidden')}>Messages</h1>
      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <nav aria-label="Conversations" className={cn('min-h-0 overflow-y-auto rounded-xl border bg-card', openId && 'max-md:hidden')}>
          {conversations.length === 0 ? (
            <Empty className="h-full">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Icons.messages />
                </EmptyMedia>
                <EmptyTitle>No messages yet</EmptyTitle>
                <EmptyDescription>Message someone from their profile, with the Message button.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="flex flex-col p-1">
              {conversations.map((conversation) => (
                <li key={conversation.id}>
                  <Link
                    to="/messages/$conversationId"
                    params={{ conversationId: conversation.id }}
                    className={cn(
                      'flex items-center gap-3 rounded-lg p-2.5 hover:bg-muted/60',
                      conversation.id === openId && 'bg-muted',
                    )}
                  >
                    <span className="relative shrink-0">
                      <Avatar className="size-10">
                        {conversation.other.image && <AvatarImage src={imageSrc(conversation.other.image, 40)} alt="" />}
                        <AvatarFallback>{initials(conversation.other.name, conversation.other.slug)}</AvatarFallback>
                      </Avatar>
                      <PresenceDot online={online(conversation)} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-baseline gap-2">
                        <span className={cn('truncate text-sm', conversation.unread > 0 ? 'font-semibold' : 'font-medium')}>
                          {displayName(conversation.other)}
                        </span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>
                          {formatRelative(conversation.lastMessageAt)}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            'truncate text-xs',
                            conversation.unread > 0 ? 'text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          {conversation.lastMessage
                            ? `${conversation.lastMessage.senderId === conversation.other.id ? '' : 'You: '}${conversation.lastMessage.body || 'GIF'}`
                            : 'No messages'}
                        </span>
                        {conversation.unread > 0 && (
                          <span className="ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
                            {conversation.unread > 9 ? '9+' : conversation.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <div className={cn('min-h-0', !openId && 'max-md:hidden')}>
          <Outlet />
        </div>
      </div>
    </div>
  )
}
