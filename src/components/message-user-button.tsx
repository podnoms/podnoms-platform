import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { Button } from '~/components/ui/button'
import { Spinner } from '~/components/ui/spinner'
import { startDirectConversation } from '~/functions/messages'

// Opens (or starts) a conversation with the user, on their profile.
export function MessageUserButton({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start() {
    setPending(true)
    setError(null)
    try {
      const { conversationId } = await startDirectConversation({ data: { userId } })
      await navigate({ to: '/messages/$conversationId', params: { conversationId } })
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "Couldn't open a conversation. Try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button variant="outline" disabled={pending} onClick={() => void start()}>
        {pending ? <Spinner /> : <Icons.messages />}
        Message
      </Button>
      {error && <p className="max-w-60 text-xs text-destructive">{error}</p>}
    </div>
  )
}
