import { Fragment, useEffect, useState } from 'react'
import { Icons } from '~/components/icons'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Progress } from '~/components/ui/progress'
import { Spinner } from '~/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { applyAdminTrackIdRun, fetchAdminTrackIdRuns } from '~/functions/admin'
import { formatClock, formatRelative } from '~/lib/format'
import { episodePath } from '~/lib/paths'
import type { TrackIdRunRow } from '~/server/track-id-runs.server'

// The Tune ID tab's mixes that admins have had identified (from each
// episode's page), with what was found and a way to make it the tracklist.
export function TrackIdRunsCard({ initial }: { initial: TrackIdRunRow[] }) {
  const [runs, setRuns] = useState(initial)
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => setRuns(initial), [initial])
  const working = runs.some((run) => run.status === 'queued' || run.status === 'running')

  const refresh = () =>
    fetchAdminTrackIdRuns()
      .then(setRuns)
      .catch(() => {})

  useEffect(() => {
    if (!working) return
    const timer = setInterval(refresh, 3000)
    return () => clearInterval(timer)
  }, [working])

  return (
    <Card>
      <CardHeader>
        <CardTitle>Identified mixes</CardTitle>
        <CardDescription>Started with Identify tracks on an episode's page.</CardDescription>
      </CardHeader>
      <CardContent>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Episode</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Tracks</TableHead>
                <TableHead>Started</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => {
                const expanded = open === run.id
                const found = run.tracks?.length ?? 0
                return (
                  <Fragment key={run.id}>
                    <TableRow>
                      <TableCell className="max-w-xs">
                        <a
                          href={episodePath(run, run.episodeSlug)}
                          className="block truncate font-medium underline-offset-4 hover:underline"
                        >
                          {run.episodeTitle}
                        </a>
                        <span className="block truncate text-xs text-muted-foreground">{run.showTitle}</span>
                      </TableCell>
                      <TableCell>
                        <RunStatus run={run} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{run.status === 'done' ? found : '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{formatRelative(new Date(run.createdAt))}</TableCell>
                      <TableCell className="text-right">
                        {run.status === 'done' && found > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-expanded={expanded}
                            onClick={() => setOpen(expanded ? null : run.id)}
                          >
                            {expanded ? 'Hide' : 'Tracks'}
                            <Icons.chevronDown className={expanded ? 'rotate-180' : undefined} />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                    {expanded && run.tracks && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={5} className="bg-muted/40">
                          <RunTracks run={run} onApplied={refresh} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function RunStatus({ run }: { run: TrackIdRunRow }) {
  if (run.status === 'queued') {
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Spinner className="size-3" />
        Waiting
      </span>
    )
  }
  if (run.status === 'running') {
    const percent = Math.round((run.progress ?? 0) * 100)
    return (
      <div className="flex w-36 flex-col gap-1 text-sm text-muted-foreground">
        <span className="flex items-center justify-between">
          Identifying
          <span className="text-xs tabular-nums">{percent}%</span>
        </span>
        <Progress value={percent} className="h-1.5" aria-label="Identifying" />
      </div>
    )
  }
  if (run.status === 'failed') {
    return (
      <Badge variant="destructive" title={run.error ?? undefined}>
        Failed
      </Badge>
    )
  }
  return run.appliedAt ? <Badge>Used</Badge> : <Badge variant="secondary">Done</Badge>
}

function RunTracks({ run, onApplied }: { run: TrackIdRunRow; onApplied: () => void }) {
  const [error, setError] = useState<string>()
  const tracks = run.tracks ?? []

  async function apply() {
    setError(undefined)
    try {
      await applyAdminTrackIdRun({ data: { runId: run.id } })
      onApplied()
    } catch {
      setError('Something went wrong using these tracks. Please try again.')
    }
  }

  return (
    <div className="flex flex-col gap-3 py-1">
      <ol className="flex flex-col gap-1 text-sm">
        {tracks.map((track, index) => (
          <li key={index} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-baseline gap-3">
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatClock(track.startSeconds)}
              {track.endSeconds !== null && `–${formatClock(track.endSeconds)}`}
            </span>
            <span className="truncate">
              {track.artist ? `${track.artist} – ${track.title}` : track.title}
            </span>
            {track.source === 'shazam' ? (
              <span className="text-xs text-muted-foreground">Shazam</span>
            ) : (
              <span className="text-xs text-muted-foreground tabular-nums" title="Match score and tempo in the mix">
                {track.score} · {track.tempo > 0 ? '+' : ''}
                {track.tempo}%
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-3">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" variant={run.appliedAt ? 'outline' : 'default'}>
              <Icons.tracklist />
              {run.appliedAt ? 'Use again' : 'Use as tracklist'}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Replace the tracklist?</AlertDialogTitle>
              <AlertDialogDescription>
                “{run.episodeTitle}” gets these {tracks.length} tracks in place of any it has. Its owner can edit them
                afterwards.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={apply}>Replace</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {run.appliedAt && (
          <span className="text-sm text-muted-foreground">Used {formatRelative(new Date(run.appliedAt))}</span>
        )}
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    </div>
  )
}
