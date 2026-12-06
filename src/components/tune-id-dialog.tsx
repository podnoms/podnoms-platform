import { useEffect, useState } from 'react'
import { Icons } from '~/components/icons'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Spinner } from '~/components/ui/spinner'
import { tuneMyEpisode } from '~/functions/tracklist'
import { formatClock } from '~/lib/format'
import type { TuneMatch } from '~/server/track-id.server'

type State =
  | { kind: 'listening' }
  | { kind: 'found'; match: TuneMatch }
  | { kind: 'none' }
  | { kind: 'busy' }
  | { kind: 'failed' }

// The owner's check of what's playing at a point in their episode, by the
// engine the admin chose (see tuneEpisodeAt), showing what it says. Nothing
// is saved; the tracklist is edited on the manage page.
export function TuneIdDialog({
  episodeId,
  seconds,
  onOpenChange,
}: {
  episodeId: string
  // Where to listen; null while closed.
  seconds: number | null
  onOpenChange: (open: boolean) => void
}) {
  const [state, setState] = useState<State>({ kind: 'listening' })

  useEffect(() => {
    if (seconds === null) return
    let current = true
    setState({ kind: 'listening' })
    tuneMyEpisode({ data: { episodeId, seconds } })
      .then(
        ({ match, busy }) =>
          current && setState(match ? { kind: 'found', match } : busy ? { kind: 'busy' } : { kind: 'none' }),
      )
      .catch(() => current && setState({ kind: 'failed' }))
    return () => {
      current = false
    }
  }, [episodeId, seconds])

  return (
    <Dialog open={seconds !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Tune ID</DialogTitle>
          <DialogDescription>At {formatClock(seconds ?? 0)}</DialogDescription>
        </DialogHeader>
        {state.kind === 'listening' && (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Spinner />
            Listening…
          </p>
        )}
        {state.kind === 'none' && <p className="py-6 text-sm text-muted-foreground">No match.</p>}
        {state.kind === 'busy' && (
          <p className="py-6 text-sm text-muted-foreground">Too many lookups. Try again in a few minutes.</p>
        )}
        {state.kind === 'failed' && <p className="py-6 text-sm text-destructive">Couldn’t identify it. Try again.</p>}
        {state.kind === 'found' && (
          <div className="flex items-center gap-4">
            {state.match.coverArt ? (
              <img src={state.match.coverArt} alt="" className="size-20 shrink-0 rounded-md object-cover" />
            ) : (
              <div className="flex size-20 shrink-0 items-center justify-center rounded-md bg-muted">
                <Icons.tracklist className="size-8 text-muted-foreground" />
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="font-semibold">{state.match.title}</p>
              {state.match.artist && <p className="text-sm">{state.match.artist}</p>}
              {state.match.label && <p className="text-xs text-muted-foreground">{state.match.label}</p>}
              {state.match.url && (
                <Button variant="link" size="sm" asChild className="h-auto self-start px-0">
                  <a href={state.match.url} target="_blank" rel="noreferrer">
                    Open in Shazam
                    <Icons.externalLink />
                  </a>
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
