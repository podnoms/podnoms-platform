import { Icons } from '~/components/icons'
import { formatClock } from '~/lib/format'
import { currentTrackIndex, type Track } from '~/lib/tracklist'
import { cn } from '~/lib/utils'

// An episode's tracklist as listeners see it, under the show notes: each
// track's start time plays from there, and the track playing is marked.
export function Tracklist({
  tracks,
  position,
  playing,
  onSeek,
}: {
  tracks: Track[]
  // Where the listener is in this episode, and whether it's playing.
  position: number
  playing: boolean
  onSeek: (seconds: number) => void
}) {
  // Only marked while it plays (or is paused part way), not before it's started.
  const current = position > 0 || playing ? currentTrackIndex(tracks, position) : null

  return (
    <section className="flex flex-col gap-3" aria-labelledby="tracklist-heading">
      <h2 id="tracklist-heading" className="flex items-center gap-2 text-lg font-semibold">
        <Icons.tracklist className="size-5 text-muted-foreground" />
        Tracklist
      </h2>
      <ol className="-mx-2 flex max-w-prose flex-col">
        {tracks.map((track, index) => {
          const isCurrent = index === current
          return (
            <li
              key={track.id}
              aria-current={isCurrent ? 'true' : undefined}
              className={cn('flex items-baseline gap-3 rounded-lg px-2 py-1.5', isCurrent && 'bg-primary/10')}
            >
              <span className="w-6 shrink-0 text-right text-sm text-muted-foreground tabular-nums">{index + 1}</span>
              {track.startSeconds != null ? (
                <button
                  type="button"
                  onClick={() => onSeek(track.startSeconds!)}
                  className="w-16 shrink-0 text-left text-sm text-primary tabular-nums hover:underline"
                  title={`Play from ${formatClock(track.startSeconds)}`}
                >
                  {formatClock(track.startSeconds)}
                </button>
              ) : (
                tracks.some((other) => other.startSeconds != null) && <span className="w-16 shrink-0" />
              )}
              <span className={cn('min-w-0 text-sm', isCurrent && 'font-medium')}>
                {track.artist && <span>{track.artist}</span>}
                {track.artist && <span className="text-muted-foreground"> – </span>}
                <span className={cn(track.artist && !isCurrent && 'text-muted-foreground')}>{track.title}</span>
              </span>
              {isCurrent && playing && (
                <span className="ml-auto shrink-0 text-xs font-medium text-primary">Now playing</span>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
