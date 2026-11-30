import { createFileRoute } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty'

// Beside the inbox before a conversation is chosen (on wide screens; on
// phones the inbox fills the page).
export const Route = createFileRoute('/_authed/messages/')({
  component: () => (
    <Empty className="h-full rounded-xl border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icons.messages />
        </EmptyMedia>
        <EmptyTitle>Your messages</EmptyTitle>
        <EmptyDescription>Choose a conversation to read it.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  ),
})
