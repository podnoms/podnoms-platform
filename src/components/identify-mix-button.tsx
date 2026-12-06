import { useEffect, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { Button } from '~/components/ui/button'
import { Spinner } from '~/components/ui/spinner'
import { fetchAdminTrackIdRun, startAdminTrackIdRun } from '~/functions/admin'
import type { TrackIdRunSummary } from '~/server/track-id-runs.server'

// An admin's button for identifying every track in the episode (see
// track-id-runs.server.ts), with how its latest run went. What's found becomes
// the tracklist when that replaces nothing anyone wrote, and is otherwise
// looked over on the admin page's Tune ID tab. The page holds the run, as it
// shows what was found while the episode plays.
export function IdentifyMixButton({
  episodeId,
  run,
  onRunChange: setRun,
}: {
  episodeId: string
  run: TrackIdRunSummary | null
  onRunChange: (run: TrackIdRunSummary | null) => void
}) {
  const router = useRouter()
  const [error, setError] = useState<string>()
  const [starting, setStarting] = useState(false)
  const working = run?.status === 'queued' || run?.status === 'running'

  // A long mix takes a minute or so; this follows how far it has got.
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => {
      fetchAdminTrackIdRun({ data: { episodeId } })
        .then((latest) => {
          setRun(latest)
          // A finished run may have made the tracklist.
          if (latest?.status === 'done') void router.invalidate()
        })
        .catch(() => {})
    }, 3000)
    return () => clearInterval(timer)
  }, [working, episodeId, setRun, router])

  async function start() {
    setError(undefined)
    setStarting(true)
    try {
      setRun(await startAdminTrackIdRun({ data: { episodeId } }))
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : 'Couldn’t start')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
      {working ? (
        <span className="flex items-center gap-1.5">
          <Spinner className="size-3" />
          {run?.status === 'running' && run.progress !== null
            ? `Identifying tracks · ${Math.round(run.progress * 100)}%`
            : 'Identifying tracks…'}
        </span>
      ) : (
        <>
          {error && <span className="text-destructive">{error}</span>}
          {!error && run?.status === 'done' && (
            <Link to="/admin" search={{ tab: 'tune-id' }} className="underline-offset-4 hover:underline">
              {run.found === 1 ? '1 track found' : `${run.found ?? 0} tracks found`}
            </Link>
          )}
          {!error && run?.status === 'failed' && <span title={run.error ?? undefined}>Identifying failed</span>}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground"
            disabled={starting}
            onClick={start}
          >
            <Icons.tracklist />
            {run ? 'Identify again' : 'Identify tracks'}
          </Button>
        </>
      )}
    </div>
  )
}
