import { cn } from '~/lib/utils'

// The little green (online) or red (offline) dot at an avatar's top right.
// Put the avatar in a `relative` wrapper.
export function PresenceDot({ online, className }: { online: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute top-0 right-0 block size-2.5 rounded-full ring-2 ring-background',
        online ? 'bg-online' : 'bg-offline',
        className,
      )}
    >
      <span className="sr-only">{online ? 'Online' : 'Offline'}</span>
    </span>
  )
}
