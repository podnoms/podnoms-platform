import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { createFileRoute, Link, useLoaderData, useNavigate, useRouter } from '@tanstack/react-router'
import { GifPicker } from '~/components/gif-picker'
import { Icons } from '~/components/icons'
import { useMessageEvents, useMessages } from '~/components/messages-provider'
import { PresenceDot } from '~/components/presence-dot'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '~/components/ui/avatar'
import { Button } from '~/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { EmojiPicker, EmojiPickerContent, EmojiPickerFooter, EmojiPickerSearch } from '~/components/ui/emoji-picker'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { Spinner } from '~/components/ui/spinner'
import { Textarea } from '~/components/ui/textarea'
import {
  fetchConversation,
  readConversation,
  removeConversation,
  removeDirectMessage,
  saveBlocked,
  sendDirectMessage,
} from '~/functions/messages'
import { pageTitle } from '~/lib/branding'
import { displayName } from '~/lib/display-name'
import { formatDate, initials } from '~/lib/format'
import type { ChatGif } from '~/lib/gifs'
import { imageSrc } from '~/lib/images'
import { directMessageMaxLength } from '~/lib/messages-schema'
import { cn } from '~/lib/utils'
import type { DirectMessage } from '~/server/messages.server'

export const Route = createFileRoute('/_authed/messages/$conversationId')({
  loader: ({ params }) => fetchConversation({ data: { conversationId: params.conversationId } }),
  head: ({ matches, loaderData }) => ({
    meta: [{ title: pageTitle(matches, loaderData ? `${displayName(loaderData.other)} · Messages` : 'Messages') }],
  }),
  component: ConversationPage,
})

// Within this many pixels of the bottom counts as reading the newest
// messages, so the list follows new ones; further up, it stays put.
const followSlackPx = 48

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

const cannotReplyText = {
  blocked: "You can't message each other.",
  'not-allowed': "They aren't taking messages from you.",
  unavailable: "This person can't be messaged.",
  'too-many': "You've started a lot of conversations today.",
} as const

function ConversationPage() {
  const conversation = Route.useLoaderData()
  return <Conversation key={conversation.id} conversation={conversation} />
}

function Conversation({ conversation }: { conversation: ReturnType<typeof Route.useLoaderData> }) {
  const router = useRouter()
  const navigate = useNavigate()
  const live = useMessages()
  // The GIF provider, loaded with the inbox.
  const { gifs } = useLoaderData({ from: '/_authed/messages' })

  const { other } = conversation
  const [messages, setMessages] = useState<DirectMessage[]>(conversation.messages)
  const [hasMore, setHasMore] = useState(conversation.hasMore)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [otherReadAt, setOtherReadAt] = useState(conversation.otherReadAt)
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [confirm, setConfirm] = useState<'block' | 'remove' | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const following = useRef(true)
  // Set while older messages are added above, to keep the view where it was.
  const keepFrom = useRef<number | null>(null)
  const online = live?.presence[other.id] ?? other.online
  const canReply = conversation.cannotReply === null

  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    if (keepFrom.current !== null) {
      element.scrollTop = element.scrollHeight - keepFrom.current
      keepFrom.current = null
    } else if (following.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [messages])

  // Read when opened, and as messages come while it's open and in view.
  const markRead = () => {
    if (document.visibilityState !== 'visible') return
    void readConversation({ data: { conversationId: conversation.id } }).catch(() => {})
  }
  useEffect(() => {
    markRead()
    document.addEventListener('visibilitychange', markRead)
    return () => document.removeEventListener('visibilitychange', markRead)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id])

  useMessageEvents((event) => {
    if (event.type === 'message') {
      if (event.message.conversationId !== conversation.id) return
      setMessages((current) => (current.some((m) => m.id === event.message.id) ? current : [...current, event.message]))
      if (event.message.senderId === other.id) markRead()
    } else if (event.type === 'deleted') {
      if (event.conversationId !== conversation.id) return
      setMessages((current) => current.filter((m) => m.id !== event.messageId))
    } else if (event.conversationId === conversation.id && event.userId === other.id) {
      setOtherReadAt(event.readAt)
    }
  })

  async function send(message: { body?: string; gif?: ChatGif }) {
    setSending(true)
    setError(null)
    try {
      const sent = await sendDirectMessage({ data: { conversationId: conversation.id, body: message.body ?? '', gif: message.gif } })
      setMessages((current) => (current.some((m) => m.id === sent.id) ? current : [...current, sent]))
      following.current = true
      return true
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "Your message wasn't sent. Try again.")
      return false
    } finally {
      setSending(false)
    }
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!body.trim() || sending) return
    if (await send({ body })) setBody('')
  }

  // Enter sends; Shift+Enter starts a new line.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  function insertEmoji(emoji: string) {
    const field = input.current
    const start = field?.selectionStart ?? body.length
    const end = field?.selectionEnd ?? body.length
    const next = body.slice(0, start) + emoji + body.slice(end)
    setPicking(false)
    if (next.length > directMessageMaxLength) return
    setBody(next)
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  async function loadOlder() {
    const first = messages[0]
    if (!first || loadingOlder) return
    setLoadingOlder(true)
    try {
      const page = await fetchConversation({ data: { conversationId: conversation.id, before: first.id } })
      keepFrom.current = list.current ? list.current.scrollHeight - list.current.scrollTop : null
      setMessages((current) => [...page.messages.filter((m) => !current.some((c) => c.id === m.id)), ...current])
      setHasMore(page.hasMore)
    } finally {
      setLoadingOlder(false)
    }
  }

  async function remove(messageId: string) {
    const before = messages
    setMessages((current) => current.filter((m) => m.id !== messageId))
    try {
      await removeDirectMessage({ data: { messageId } })
    } catch {
      setMessages(before)
    }
  }

  async function confirmAction() {
    if (confirm === 'block') {
      await saveBlocked({ data: { userId: other.id, blocked: !conversation.blockedByMe } })
      setConfirm(null)
      await router.invalidate()
    } else if (confirm === 'remove') {
      await removeConversation({ data: { conversationId: conversation.id } })
      setConfirm(null)
      await navigate({ to: '/messages' })
      await router.invalidate()
    }
  }

  // The last of the user's own messages the other has read, for "Seen".
  const lastOwn = [...messages].reverse().find((message) => message.senderId !== other.id)
  const seen = lastOwn && otherReadAt && new Date(otherReadAt) >= lastOwn.createdAt

  return (
    <section aria-label={`Conversation with ${displayName(other)}`} className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex items-center gap-3 border-b px-3 py-2.5">
        <Button variant="ghost" size="icon-sm" className="md:hidden" asChild>
          <Link to="/messages" aria-label="Back to messages">
            <Icons.back />
          </Link>
        </Button>
        <Link to="/$user" params={{ user: other.slug }} className="flex min-w-0 items-center gap-3 hover:underline">
          <span className="relative shrink-0">
            <Avatar className="size-9">
              {other.image && <AvatarImage src={imageSrc(other.image, 36)} alt="" />}
              <AvatarFallback>{initials(other.name, other.slug)}</AvatarFallback>
            </Avatar>
            <PresenceDot online={online} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-semibold">{displayName(other)}</span>
            <span className="text-xs text-muted-foreground">{online ? 'Online' : `@${other.slug}`}</span>
          </span>
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Conversation options">
              <Icons.more />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link to="/$user" params={{ user: other.slug }}>
                <Icons.following />
                View profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setConfirm('remove')}>
              <Icons.delete />
              Remove from inbox
            </DropdownMenuItem>
            <DropdownMenuItem variant={conversation.blockedByMe ? 'default' : 'destructive'} onSelect={() => setConfirm('block')}>
              <Icons.block />
              {conversation.blockedByMe ? 'Unblock' : 'Block'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <ol
        ref={list}
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain p-4"
        onScroll={(event) => {
          const element = event.currentTarget
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < followSlackPx
        }}
      >
        {hasMore && (
          <li className="flex justify-center pb-2">
            <Button variant="ghost" size="sm" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? <Spinner /> : null}
              Earlier messages
            </Button>
          </li>
        )}
        {messages.length === 0 && (
          <li className="m-auto text-center text-sm text-muted-foreground">
            {canReply ? `Say hello to ${displayName(other)}.` : 'No messages.'}
          </li>
        )}
        {messages.map((message, index) => {
          const mine = message.senderId !== other.id
          const previous = messages[index - 1]
          const newDay = !previous || previous.createdAt.toDateString() !== message.createdAt.toDateString()
          return (
            <li key={message.id} className="flex flex-col">
              {newDay && (
                <p className="my-2 text-center text-xs text-muted-foreground" suppressHydrationWarning>
                  {formatDate(message.createdAt)}
                </p>
              )}
              <div className={cn('group flex items-end gap-1.5', mine ? 'flex-row-reverse' : 'flex-row')}>
                <div
                  className={cn(
                    'flex max-w-[80%] flex-col gap-1 rounded-2xl px-3 py-2',
                    mine ? 'bg-primary text-primary-foreground' : 'bg-muted',
                  )}
                >
                  {message.body && <p className="text-sm break-words whitespace-pre-line">{message.body}</p>}
                  {message.gif && (
                    // Loaded straight from the provider, as its terms require.
                    <img
                      src={message.gif.url}
                      width={message.gif.width}
                      height={message.gif.height}
                      alt={message.gif.title || 'GIF'}
                      loading="lazy"
                      className="h-auto w-full max-w-56 rounded-lg"
                    />
                  )}
                  <time
                    dateTime={message.createdAt.toISOString()}
                    className={cn('text-[10px] tabular-nums', mine ? 'text-primary-foreground/70' : 'text-muted-foreground')}
                    suppressHydrationWarning
                  >
                    {timeFormat.format(message.createdAt)}
                  </time>
                </div>
                {mine && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                    title="Delete message"
                    onClick={() => void remove(message.id)}
                  >
                    <Icons.delete />
                    <span className="sr-only">Delete message</span>
                  </Button>
                )}
              </div>
              {message === lastOwn && seen && <span className="mt-0.5 self-end text-[10px] text-muted-foreground">Seen</span>}
            </li>
          )
        })}
      </ol>

      <div className="border-t p-3">
        {!canReply ? (
          <p className="text-center text-sm text-muted-foreground">
            {conversation.blockedByMe ? `You've blocked ${displayName(other)}.` : cannotReplyText[conversation.cannotReply as keyof typeof cannotReplyText]}
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-1.5">
            <div className="flex items-end gap-2">
              <Textarea
                ref={input}
                aria-label="Message"
                placeholder={`Message ${displayName(other)}…`}
                value={body}
                rows={1}
                maxLength={directMessageMaxLength}
                className="max-h-40 min-h-9 resize-none"
                onKeyDown={onKeyDown}
                onChange={(event) => {
                  setBody(event.target.value)
                  setError(null)
                }}
              />
              <Popover open={picking} onOpenChange={setPicking}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="ghost" size="icon" title="Add an emoji">
                    <Icons.emoji />
                    <span className="sr-only">Add an emoji</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="top" align="end" className="w-fit p-0">
                  <EmojiPicker className="h-80" onEmojiSelect={({ emoji }) => insertEmoji(emoji)}>
                    <EmojiPickerSearch placeholder="Search emoji…" />
                    <EmojiPickerContent />
                    <EmojiPickerFooter />
                  </EmojiPicker>
                </PopoverContent>
              </Popover>
              {gifs && <GifPicker config={gifs} disabled={sending} onPick={(gif) => void send({ gif })} />}
              <Button type="submit" size="icon" disabled={sending || !body.trim()} title="Send">
                <Icons.send />
                <span className="sr-only">Send</span>
              </Button>
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </form>
        )}
      </div>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === 'remove'
                ? 'Remove this conversation?'
                : conversation.blockedByMe
                  ? `Unblock ${displayName(other)}?`
                  : `Block ${displayName(other)}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'remove'
                ? "It leaves your inbox, and what's in it so far is gone for you. It comes back if either of you writes again."
                : conversation.blockedByMe
                  ? "You'll be able to message each other again."
                  : "Neither of you will be able to message the other. They aren't told."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void confirmAction()
              }}
            >
              {confirm === 'remove' ? 'Remove' : conversation.blockedByMe ? 'Unblock' : 'Block'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
