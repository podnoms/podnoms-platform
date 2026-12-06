import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { TrackIdRunsCard } from '~/components/admin-track-id-runs'
import { Icons } from '~/components/icons'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/components/ui/collapsible'
import { Field, FieldError, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { Progress } from '~/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { fetchAdminTrackIdLibrary, removeAdminFingerprintLibrary, saveAdminTuneIdEngine } from '~/functions/admin'
import { formatRelative, pluralise } from '~/lib/format'
import {
  printsImage,
  printsLibraryNameMaxLength,
  tuneIdEngineNames,
  tuneIdEngines,
  type TuneIdEngine,
} from '~/lib/track-id'
import { isAbort, uploadFileInParts } from '~/lib/upload'
import type { TrackIdRunRow } from '~/server/track-id-runs.server'
import type { AdminTrackIdLibrary } from '~/server/fingerprints.server'

type Library = AdminTrackIdLibrary
type LibraryEntry = Library['libraries'][number]

type TrackId = {
  enabled: boolean
  engine: TuneIdEngine
  library: Library | null
  runs: TrackIdRunRow[]
}

// The admin page's Tune ID tab: which engine owners' Tune ID button asks, the
// mixes admins have had identified, the library Panako matches against
// (uploaded as prints files), and how to make a prints file.
export function AdminTrackId({ trackId }: { trackId: TrackId }) {
  if (!trackId.enabled) {
    return (
      <Alert>
        <Icons.tuneId />
        <AlertTitle>Tune ID isn't set up</AlertTitle>
        <AlertDescription>
          Run podnoms-fingerprint beside the site and set FINGERPRINT_URL and FINGERPRINT_SECRET to give show owners a
          Tune ID button on their episodes.
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <>
      {!trackId.library && (
        <Alert variant="destructive">
          <Icons.tuneId />
          <AlertTitle>Can't reach the track identifier</AlertTitle>
          <AlertDescription>Check podnoms-fingerprint is running at FINGERPRINT_URL.</AlertDescription>
        </Alert>
      )}
      <EngineCard engine={trackId.engine} />
      <TrackIdRunsCard initial={trackId.runs} />
      <LibraryCard initial={trackId.library} />
      <HowToCard />
    </>
  )
}

const engineDescriptions: Record<TuneIdEngine, string> = {
  panako:
    'Matches the library below, so it only knows tracks someone has fingerprinted. Copes with tracks sped up or slowed down in a mix.',
  shazam:
    'Knows most released music, through ShazamIO, which is unofficial. Shazam refuses lookups for a few minutes after a handful.',
}

function EngineCard({ engine }: { engine: TuneIdEngine }) {
  const router = useRouter()
  const [value, setValue] = useState(engine)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string>()

  async function choose(next: string) {
    const previous = value
    setValue(next as TuneIdEngine)
    setSaved(false)
    setError(undefined)
    try {
      await saveAdminTuneIdEngine({ data: { engine: next as TuneIdEngine } })
      await router.invalidate()
      setSaved(true)
    } catch {
      setValue(previous)
      setError('Something went wrong saving the engine. Please try again.')
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Engine</CardTitle>
        <CardDescription>What owners' Tune ID button asks.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <RadioGroup value={value} onValueChange={choose} className="gap-4">
            {tuneIdEngines.map((option) => (
              <div key={option} className="flex items-start gap-3">
                <RadioGroupItem value={option} id={`tune-id-${option}`} className="mt-0.5" />
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`tune-id-${option}`}>{tuneIdEngineNames[option]}</Label>
                  <p className="max-w-prose text-sm text-muted-foreground">{engineDescriptions[option]}</p>
                </div>
              </div>
            ))}
          </RadioGroup>
          {error && <FieldError>{error}</FieldError>}
          {saved && <span className="text-sm text-muted-foreground">Saved</span>}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}

function LibraryCard({ initial }: { initial: Library | null }) {
  const [library, setLibrary] = useState(initial)
  useEffect(() => setLibrary(initial), [initial])
  const loading = library?.libraries.some((entry) => entry.state === 'loading' || entry.state === 'removing') ?? false

  // While an upload is being added to the index, or one taken out, follow it.
  useEffect(() => {
    if (!loading) return
    const timer = setInterval(() => {
      fetchAdminTrackIdLibrary()
        .then(setLibrary)
        .catch(() => {})
    }, 3000)
    return () => clearInterval(timer)
  }, [loading])

  return (
    <Card>
      <CardHeader>
        <CardTitle>Library</CardTitle>
        <CardDescription>
          {library ? `${library.tracks.toLocaleString()} tracks.` : 'Unknown while the track identifier can’t be reached.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {library && library.libraries.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="text-right">Tracks</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {library.libraries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="max-w-xs truncate">
                    {entry.owner ? (
                      <Link
                        to="/admin/users/$userId"
                        params={{ userId: entry.owner.userId }}
                        className="font-medium hover:underline"
                      >
                        {entry.owner.name || `@${entry.owner.slug}`}
                      </Link>
                    ) : (
                      entry.name
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{formatRelative(new Date(entry.addedAt))}</TableCell>
                  <TableCell className="text-right tabular-nums">{entry.tracks.toLocaleString()}</TableCell>
                  <TableCell>
                    <LibraryState entry={entry} />
                  </TableCell>
                  <TableCell className="text-right">
                    {entry.state !== 'removing' && (
                      <RemoveLibraryButton
                        entry={entry}
                        onRemove={() =>
                          removeAdminFingerprintLibrary({ data: { libraryId: entry.id } }).then((next) => next && setLibrary(next))
                        }
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <UploadForm onUploaded={() => fetchAdminTrackIdLibrary().then(setLibrary).catch(() => {})} />
      </CardContent>
    </Card>
  )
}

function RemoveLibraryButton({ entry, onRemove }: { entry: LibraryEntry; onRemove: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const who = entry.owner ? entry.owner.name || `@${entry.owner.slug}` : entry.name
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={busy} title={error}>
          {error ? 'Couldn’t remove' : 'Remove'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {who}’s tracks?</AlertDialogTitle>
          <AlertDialogDescription>
            {pluralise(entry.tracks, 'track')} will no longer be recognised, except those another library also has.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setBusy(true)
              setError(undefined)
              onRemove()
                .catch((thrown: unknown) => setError(thrown instanceof Error ? thrown.message : 'Couldn’t remove it'))
                .finally(() => setBusy(false))
            }}
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function LibraryState({ entry }: { entry: LibraryEntry }) {
  if (entry.state === 'ready') return <Badge variant="secondary">Ready</Badge>
  if (entry.state === 'removing') return <span className="text-sm text-muted-foreground">Removing</span>
  if (entry.state === 'failed') {
    return (
      <Badge variant="destructive" title={entry.error ?? undefined}>
        Failed
      </Badge>
    )
  }
  return (
    <span className="text-sm text-muted-foreground tabular-nums">
      Adding {entry.stored.toLocaleString()} of {entry.tracks.toLocaleString()}
    </span>
  )
}

function UploadForm({ onUploaded }: { onUploaded: () => void }) {
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [percent, setPercent] = useState<number | null>(null)
  const [error, setError] = useState<string>()
  const [done, setDone] = useState(false)
  const abortRef = useRef<(() => void) | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => () => abortRef.current?.(), [])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file) return setError('Choose a prints file')
    if (!name.trim()) return setError('Give the library a name')
    setError(undefined)
    setDone(false)
    setPercent(0)
    const upload = uploadFileInParts<{ library: number }>(file, setPercent, { url: '/api/track-id/prints', filename: name.trim() })
    abortRef.current = upload.abort
    try {
      await upload.done
      setDone(true)
      setName('')
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      onUploaded()
    } catch (uploadError) {
      if (!isAbort(uploadError)) setError(uploadError instanceof Error ? uploadError.message : 'The upload failed.')
    } finally {
      abortRef.current = null
      setPercent(null)
    }
  }

  const uploading = percent !== null
  return (
    <form onSubmit={onSubmit}>
      <FieldGroup>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="prints-name">Name</FieldLabel>
            <Input
              id="prints-name"
              value={name}
              maxLength={printsLibraryNameMaxLength}
              placeholder="House, 2024"
              disabled={uploading}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="prints-file">Prints file</FieldLabel>
            <Input
              ref={fileInput}
              id="prints-file"
              type="file"
              accept=".gz,.tgz,application/gzip"
              disabled={uploading}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null)
                setDone(false)
              }}
            />
          </Field>
        </div>
        {uploading && <Progress value={percent} aria-label="Upload progress" />}
        {error && <FieldError>{error}</FieldError>}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={uploading}>
            <Icons.upload />
            Upload prints
          </Button>
          {uploading && (
            <Button type="button" variant="ghost" onClick={() => abortRef.current?.()}>
              Cancel
            </Button>
          )}
          {done && <span className="text-sm text-muted-foreground">Uploaded</span>}
        </div>
      </FieldGroup>
    </form>
  )
}

const unixCommand = `docker run --rm --user "$(id -u):$(id -g)" \\
  -v "/path/to/music:/music:ro" \\
  -v "$PWD:/out" \\
  ${printsImage} prints /music`

const windowsCommand = `docker run --rm \`
  -v "D:\\Music:/music:ro" \`
  -v "\${PWD}:/out" \`
  ${printsImage} prints /music`

function HowToCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Adding music</CardTitle>
        <CardDescription>
          Anyone signed in can add their music at{' '}
          <Link to="/fingerprints" className="underline underline-offset-2">
            /fingerprints
          </Link>
          , in their browser. Only fingerprints and each track's artist, title and label are sent.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
              Making a prints file with Docker
              <Icons.chevronDown />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-3">
            <ol className="flex max-w-prose list-decimal flex-col gap-5 pl-5 text-sm">
              <li className="flex flex-col gap-2">
                <span>Install Docker, then get the fingerprinter (run this again to update it):</span>
                <CodeBlock code={`docker pull ${printsImage}`} />
              </li>
              <li className="flex flex-col gap-2">
                <span>
                  From the folder the prints file should go in, run it on the music folder. On Linux or macOS, replacing{' '}
                  <code>/path/to/music</code>:
                </span>
                <CodeBlock code={unixCommand} />
                <span>On Windows, in PowerShell, replacing <code>D:\Music</code>:</span>
                <CodeBlock code={windowsCommand} />
                <span className="text-muted-foreground">
                  It writes <code>podnoms-prints.tar.gz</code>, at around 140 KB a track, and keeps each track's prints in
                  a <code>.podnoms-prints</code> folder beside it, so running it again after adding music only
                  fingerprints the new tracks. A track takes a few seconds, several at once; <code>--processes 4</code>{' '}
                  after <code>prints</code> sets how many.
                </span>
              </li>
              <li className="flex flex-col gap-2">
                <span>Upload it above with a name to tell it apart from other uploads.</span>
                <span className="text-muted-foreground">
                  Tracks are named from their tags, or from an “Artist - Title” file name. A track uploaded again is
                  stored once, with the newest upload's tags.
                </span>
              </li>
            </ol>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  )
}

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-md bg-muted p-3 pr-12 font-mono text-xs">{code}</pre>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-1.5 right-1.5 size-7"
        aria-label={copied ? 'Copied' : 'Copy'}
        onClick={() => {
          void navigator.clipboard.writeText(code).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? <Icons.check /> : <Icons.copy />}
      </Button>
    </div>
  )
}
