import { Link } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { useMessages } from '~/components/messages-provider'
import { Button } from '~/components/ui/button'

// The top bar's way to the inbox, with how many conversations are unread.
export function MessagesButton() {
  const messages = useMessages()
  if (!messages) return null
  const { unread } = messages
  return (
    <Button variant="ghost" size="icon" className="relative" asChild>
      <Link to="/messages" aria-label={unread ? `Messages, ${unread} unread` : 'Messages'}>
        <Icons.messages />
        {unread > 0 && (
          <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Link>
    </Button>
  )
}
