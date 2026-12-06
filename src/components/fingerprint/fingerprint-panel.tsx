import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useRouter } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { Button } from '~/components/ui/button'
import { Card, CardContent } from '~/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/components/ui/collapsible'
import { Progress as ProgressBar } from '~/components/ui/progress'
import { Spinner } from '~/components/ui/spinner'
import { checkKnownFingerprints } from '~/functions/fingerprints'
import {
  canRead,
  canRememberFolders,
  filesFromInput,
  filesIn,
  folderNameOf,
  pickFolder,
  type FolderHandle,
  type MusicFile,
} from '~/lib/fingerprint/folder'
import { FingerprintRun, sendBatch, workerCount, type Progress } from '~/lib/fingerprint/run'
import { forget, loadFiles, loadFolder, saveFiles, saveFolder, type SavedFolder } from '~/lib/fingerprint/state'
import { fingerprintWorkerPath } from '~/lib/fingerprints'
import { formatBytes, pluralise } from '~/lib/format'

// Fingerprinting a music folder in this browser (see lib/fingerprint/run.ts),
// for Tune ID's library: choosing the folder, following the run, and carrying
// on with a folder from an earlier visit.
export function FingerprintPanel({ userId, version }: { userId: string; version: string }) {
  const router = useRouter()
  const [saved, setSaved] = useState<SavedFolder | null | undefined>(undefined)
  const [listing, setListing] = useState<{ name: string; found: number } | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<string>()
  const run = useRef<FingerprintRun | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const running = progress !== null && ['checking', 'fingerprinting', 'paused'].includes(progress.phase)

  useEffect(() => {
    loadFolder(userId).then(
      (folder) => setSaved(folder ?? null),
      () => setSaved(null),
    )
  }, [userId])

  useKeepAwake(running)
  useEffect(() => () => run.current?.stop(), [])

  async function start(name: string, handle: FolderHandle | null, files: MusicFile[]) {
    setListing(null)
    if (files.length === 0) {
      setError('There’s no music in that folder.')
      return
    }
    // A different folder starts afresh.
    if (saved && saved.name !== name) await forget(userId)
    const folder = { name, handle, files: files.length, savedAt: Date.now() }
    await saveFolder(userId, folder).catch(() => {})
    setSaved(folder)
    const current = new FingerprintRun({
      workerUrl: fingerprintWorkerPath(version),
      files,
      saved: await loadFiles(userId).catch(() => new Map()),
      workers: workerCount(navigator.hardwareConcurrency, (navigator as Navigator & { deviceMemory?: number }).deviceMemory),
      known: (ids) => checkKnownFingerprints({ data: { ids } }),
      send: (batch) => sendBatch(batch),
      remember: (entries) => saveFiles(userId, entries).catch(() => {}),
      onProgress: (next) => {
        setProgress(next)
        if (next.phase === 'done' || next.phase === 'failed' || next.phase === 'stopped') void router.invalidate()
      },
    })
    run.current = current
    await current.start()
  }

  async function chooseFolder() {
    setError(undefined)
    if (!canRememberFolders()) return input.current?.click()
    const handle = await pickFolder().catch(() => null)
    if (handle) await readFolder(handle)
  }

  async function readFolder(handle: FolderHandle) {
    setListing({ name: handle.name, found: 0 })
    try {
      const files = await filesIn(handle, (found) => setListing({ name: handle.name, found }))
      await start(handle.name, handle, files)
    } catch {
      setListing(null)
      setError('That folder couldn’t be read.')
    }
  }

  async function carryOn() {
    setError(undefined)
    if (saved?.handle && (await canRead(saved.handle, true).catch(() => false))) return readFolder(saved.handle)
    // Without a remembered folder, it's chosen again (and recognised by name).
    return chooseFolder()
  }

  function fromInput(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files ? filesFromInput(event.target.files) : []
    event.target.value = ''
    if (event.target.files?.length) void start(folderNameOf(files) || 'Music', null, files)
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        <input ref={input} type="file" hidden multiple onChange={fromInput} {...{ webkitdirectory: '' }} />
        {listing ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            Looking through {listing.name}
            {listing.found > 0 && ` · ${pluralise(listing.found, 'file')}`}
          </p>
        ) : progress ? (
          <RunProgress
            progress={progress}
            onPause={() => run.current?.pause()}
            onResume={() => run.current?.resume()}
            onStop={() => run.current?.stop()}
            onAgain={carryOn}
            folder={saved?.name}
          />
        ) : (
          <Start saved={saved} onChoose={chooseFolder} onCarryOn={carryOn} />
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  )
}

function Start({
  saved,
  onChoose,
  onCarryOn,
}: {
  saved: SavedFolder | null | undefined
  onChoose: () => void
  onCarryOn: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">Your music stays on this computer. Only fingerprints are sent.</p>
      <div className="flex flex-wrap gap-2">
        {saved ? (
          <>
            <Button onClick={onCarryOn}>
              <Icons.folder />
              Carry on with {saved.name}
            </Button>
            <Button variant="outline" onClick={onChoose}>
              Choose another folder
            </Button>
          </>
        ) : (
          <Button onClick={onChoose} disabled={saved === undefined}>
            <Icons.folder />
            Choose your music folder
          </Button>
        )}
      </div>
    </div>
  )
}

function RunProgress({
  progress,
  folder,
  onPause,
  onResume,
  onStop,
  onAgain,
}: {
  progress: Progress
  folder?: string
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onAgain: () => void
}) {
  const { phase, total, checked, inLibrary, toAdd, fingerprinted, added, failed } = progress
  const finished = phase === 'done' || phase === 'stopped' || phase === 'failed'
  const adding = toAdd > 0 || phase === 'fingerprinting'
  const percent = Math.floor(adding ? (fingerprinted / Math.max(toAdd, 1)) * 100 : (checked / Math.max(total, 1)) * 100)

  return (
    <div className="flex flex-col gap-4">
      {finished ? (
        <p className="text-sm">
          {phase === 'done' && (added > 0 ? `Done. ${pluralise(added, 'track')} added.` : 'Done. Nothing new to add.')}
          {phase === 'stopped' && `Stopped. ${pluralise(added, 'track')} added.`}
          {phase === 'failed' && <span className="text-destructive">{progress.error}</span>}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-sm">
            <span>
              {phase === 'paused'
                ? 'Paused'
                : adding
                  ? `Fingerprinting ${Math.min(fingerprinted + 1, toAdd)} of ${toAdd}`
                  : `Checking ${checked} of ${total}`}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{percent}%</span>
          </div>
          <ProgressBar value={percent} aria-label="Fingerprinting" />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {[
          inLibrary > 0 && `${pluralise(inLibrary, 'track')} already in the library`,
          added > 0 && `${pluralise(added, 'track')} added`,
          failed.length > 0 && `${pluralise(failed.length, 'file')} couldn’t be read`,
        ]
          .filter(Boolean)
          .join(' · ') || pluralise(total, 'file')}
      </p>
      <p className="text-xs text-muted-foreground">
        {formatBytes(progress.musicBytes)} of music, staying here
        {progress.sentBytes > 0 && ` · ${formatBytes(progress.sentBytes)} of fingerprints sent`}
      </p>
      <div className="flex flex-wrap gap-2">
        {!finished && (
          <>
            {phase === 'paused' ? (
              <Button size="sm" onClick={onResume}>
                <Icons.play />
                Resume
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={onPause}>
                <Icons.pause />
                Pause
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onStop}>
              <Icons.stop />
              Stop
            </Button>
          </>
        )}
        {finished && folder && (
          <Button size="sm" variant={phase === 'done' ? 'outline' : 'default'} onClick={onAgain}>
            <Icons.folder />
            {phase === 'done' ? `Check ${folder} for new music` : `Carry on with ${folder}`}
          </Button>
        )}
      </div>
      {failed.length > 0 && <Failed failed={failed} />}
    </div>
  )
}

function Failed({ failed }: { failed: { path: string; reason: string }[] }) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 w-fit px-2 text-xs text-muted-foreground">
          Files that couldn’t be read
          <Icons.chevronDown />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto text-xs">
          {failed.map((file) => (
            <li key={file.path} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
              <span className="truncate">{file.path}</span>
              <span className="text-muted-foreground">{file.reason}</span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

// While a run is going: keeps the screen (and so the computer) awake where
// the browser allows it, and asks before the page is closed.
function useKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return
    let lock: { release: () => Promise<void> } | null = null
    const request = () =>
      (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<typeof lock> } }).wakeLock
        ?.request('screen')
        .then((granted) => (lock = granted))
        .catch(() => {})
    void request()
    // A wake lock is let go when the tab is hidden; it's asked for again on return.
    const onVisible = () => document.visibilityState === 'visible' && void request()
    const onLeave = (event: BeforeUnloadEvent) => event.preventDefault()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      void lock?.release().catch(() => {})
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('beforeunload', onLeave)
    }
  }, [active])
}
