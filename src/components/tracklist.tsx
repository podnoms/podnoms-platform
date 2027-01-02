import { useEffect, useId, useState, type ReactNode } from 'react'
import { Icons } from '~/components/icons'
import { formatClock } from '~/lib/format'
import { currentTrackIndex, trackName, tracklistRows, type Track } from '~/lib/tracklist'
import { cn } from '~/lib/utils'

// Whether listeners have minimised tracklists, remembered in this browser for
// every episode.
const minimisedKey = 'tracklist-minimised'

function readMinimised() {
  try {
    return localStorage.getItem(minimisedKey) === 'true'
  } catch {
    // Storage can be unavailable (private mode, blocked site data).
    return false
  }
}

function storeMinimised(minimised: boolean) {
  try {
    localStorage.setItem(minimisedKey, String(minimised))
  } catch {
    // Still applies for this page view.
  }
}

// An episode's tracklist as listeners see it, under the show notes: each
// track's start time plays from there, and the track playing is marked. Its
// heading minimises it. `action` sits beside the heading: the owner's way to
// edit it. `quiet`, for the share page, is small and muted, and marks the track
// playing only by its brighter text.
export function Tracklist({
  tracks,
  position,
  playing,
  onSeek,
  action,
  quiet = false,
}: {
  tracks: Track[]
  // Where the listener is in this episode, and whether it's playing.
  position: number
  playing: boolean
  onSeek: (seconds: number) => void
  action?: ReactNode
  quiet?: boolean
}) {
  // Only marked while it plays (or is paused part way), not before it's started.
  const started = position > 0 || playing
  const current = started ? currentTrackIndex(tracks, position) : null
  const listId = useId()
  // Open on the server's render; the browser's choice applies once it loads.
  const [minimised, setMinimised] = useState(false)
  useEffect(() => setMinimised(readMinimised()), [])

  function toggle() {
    setMinimised(!minimised)
    storeMinimised(!minimised)
  }

  return (
    <section className={cn('flex flex-col', quiet ? 'gap-1' : 'gap-3')} aria-labelledby="tracklist-heading">
      <div className="flex max-w-prose items-center justify-between gap-2">
        <h2 id="tracklist-heading" className={quiet ? 'text-xs font-medium text-muted-foreground' : 'text-lg font-semibold'}>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!minimised}
            aria-controls={listId}
            className={cn(
              '-mx-1 flex items-center rounded-md px-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              quiet ? 'gap-1.5 hover:text-foreground' : 'gap-2',
            )}
          >
            {!quiet && <Icons.tracklist className="size-5 text-muted-foreground" />}
            Tracklist
            {minimised && (
              <span className={cn('font-normal text-muted-foreground', !quiet && 'text-sm')}>
                {tracks.length === 1 ? '1 track' : `${tracks.length} tracks`}
              </span>
            )}
            <Icons.chevronDown
              className={cn(quiet ? 'size-3.5' : 'size-4', 'text-muted-foreground transition-transform', minimised && '-rotate-90')}
            />
          </button>
        </h2>
        {action}
      </div>
      <ol id={listId} hidden={minimised} className="-mx-2 flex max-w-prose flex-col">
        {tracklistRows(tracks).map((row) => {
          if (row.kind === 'gap') {
            const isCurrent = current === null && started && position >= row.startSeconds && position < row.endSeconds
            return (
              <li
                key={`gap-${row.startSeconds}`}
                aria-current={isCurrent ? 'true' : undefined}
                className={rowClass(quiet, isCurrent)}
              >
                <span className="w-6 shrink-0" />
                <StartTime seconds={row.startSeconds} onSeek={onSeek} quiet={quiet} />
                <span className={cn('min-w-0', !quiet && 'text-sm text-muted-foreground')}>Unknown</span>
                {isCurrent && playing && !quiet && (
                  <span className="ml-auto shrink-0 text-xs font-medium text-primary">Now playing</span>
                )}
              </li>
            )
          }
          const { track, index, number } = row
          const isCurrent = index === current
          return (
            <li
              key={track.id}
              aria-current={isCurrent ? 'true' : undefined}
              className={rowClass(quiet, isCurrent)}
            >
              <span className={cn('w-6 shrink-0 text-right text-muted-foreground tabular-nums', !quiet && 'text-sm')}>{number}</span>
              {track.startSeconds != null ? (
                <StartTime seconds={track.startSeconds} onSeek={onSeek} quiet={quiet} />
              ) : (
                tracks.some((other) => other.startSeconds != null) && <span className={cn('shrink-0', quiet ? 'w-12' : 'w-16')} />
              )}
              <span className={cn('min-w-0', !quiet && 'text-sm', !quiet && isCurrent && 'font-medium')}>
                {track.artist && <span>{track.artist}</span>}
                {track.artist && <span className={cn(!quiet && 'text-muted-foreground')}> – </span>}
                <span className={cn(!quiet && track.artist && !isCurrent && 'text-muted-foreground')}>{track.title}</span>
              </span>
              {isCurrent && playing && !quiet && (
                <span className="ml-auto shrink-0 text-xs font-medium text-primary">Now playing</span>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function rowClass(quiet: boolean, isCurrent: boolean) {
  return cn(
    'flex items-baseline gap-3 rounded-lg px-2',
    quiet ? 'py-1 text-xs text-muted-foreground' : 'py-1.5',
    isCurrent && (quiet ? 'text-foreground' : 'bg-primary/10'),
  )
}

// Where a row starts, playing from there when pressed.
function StartTime({
  seconds,
  onSeek,
  quiet,
}: {
  seconds: number
  onSeek: (seconds: number) => void
  quiet: boolean
}) {
  return (
    <button
      type="button"
      onClick={() => onSeek(seconds)}
      className={cn(
        'shrink-0 rounded-sm text-left tabular-nums outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50',
        quiet ? 'w-12 hover:text-foreground' : 'w-16 text-sm text-primary',
      )}
      title={`Play from ${formatClock(seconds)}`}
    >
      {formatClock(seconds)}
    </button>
  )
}

// Under an episode's waveform, quietly: the artist and title of the track at
// the player's position, while it plays or is paused part way. In a gap
// between two tracks, where nothing's known, it says so; before the first
// track, after the last or without times, it's left out.
export function NowPlayingTrack({
  tracks,
  position,
  playing,
  title,
}: {
  tracks: Pick<Track, 'artist' | 'title' | 'startSeconds' | 'endSeconds'>[]
  position: number
  playing: boolean
  title?: string
}) {
  const starts = tracks.flatMap((track) => (track.startSeconds == null ? [] : [track.startSeconds]))
  if (starts.length === 0 || !(position > 0 || playing) || position < Math.min(...starts)) return null
  const index = currentTrackIndex(tracks, position)
  if (index === null && position >= Math.max(...starts)) return null
  const track = index === null ? null : tracks[index]!

  return (
    <p className="truncate text-xs text-muted-foreground" aria-live="polite" title={title}>
      {track ? trackName(track) : 'Unknown'}
    </p>
  )
}
