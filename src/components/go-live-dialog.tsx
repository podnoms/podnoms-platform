import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { CopyField } from '~/components/copy-field'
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
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { ButtonGroup } from '~/components/ui/button-group'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '~/components/ui/dialog'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '~/components/ui/item'
import { Spinner } from '~/components/ui/spinner'
import { PaidFeatureNotice, usePaidAccess } from '~/components/paid-feature-notice'
import { createMyLiveKey, fetchMyLive, saveMyLiveTitle } from '~/functions/live'
import { formatDateTime, formatLength } from '~/lib/format'
import { liveTitleMaxLength } from '~/lib/live-schema'
import { showParams, episodeParams } from '~/lib/paths'

// How often the open dialog checks whether the show has gone live or stopped.
const refreshMs = 5_000

type Settings = Awaited<ReturnType<typeof fetchMyLive>>
type Show = { id: string; slug: string; ownerSlug: string; title: string }

const liveButtonClass =
  'bg-destructive font-semibold text-destructive-foreground shadow-md shadow-destructive/30 hover:bg-destructive/90'

// The owner's way in to broadcasting: a button that stands out from the
// show's others, opening the settings for streaming from OBS. While it's
// live, it goes to the live page instead, with the settings a click beside it.
export function GoLiveButton({ show, live }: { show: Show; live: boolean }) {
  return (
    <Dialog>
      {live ? (
        <ButtonGroup>
          <Button className={liveButtonClass} asChild>
            <Link to="/$user/$show/live" params={showParams(show)}>
              <span className="size-2 animate-pulse rounded-full bg-destructive-foreground" />
              Live now
            </Link>
          </Button>
          <DialogTrigger asChild>
            <Button size="icon" className={liveButtonClass} title="Stream settings">
              <Icons.settings />
              <span className="sr-only">Stream settings</span>
            </Button>
          </DialogTrigger>
        </ButtonGroup>
      ) : (
        <DialogTrigger asChild>
          <Button className={liveButtonClass}>
            <Icons.broadcast />
            Go live
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <GoLiveSettings show={show} />
      </DialogContent>
    </Dialog>
  )
}

// Broadcasting live from OBS, in two steps: the broadcast's title, then the
// server and stream key to paste into OBS, waiting there for its stream (the
// show goes live by itself when it arrives). Past broadcasts are listed with
// the episodes made from their recordings. Only mounted while the dialog is
// open, so it only loads (and refreshes) then.
function GoLiveSettings({ show }: { show: Show }) {
  const paidAccess = usePaidAccess()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [step, setStep] = useState<'details' | 'connect'>('details')
  const [title, setTitle] = useState('')
  const [pending, setPending] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [error, setError] = useState<string>()

  const load = useCallback(
    () =>
      fetchMyLive({ data: { showId: show.id } }).then(
        (loaded) => {
          setSettings(loaded)
          return loaded
        },
        () => {
          setError("Couldn't load the live settings. Reload the page to try again.")
          return null
        },
      ),
    [show.id],
  )

  useEffect(() => {
    void load().then((loaded) => setTitle(loaded?.liveTitle ?? ''))
    const timer = setInterval(() => void load(), refreshMs)
    return () => clearInterval(timer)
  }, [load])

  // Whether it worked.
  async function run(action: () => Promise<unknown>) {
    setPending(true)
    setError(undefined)
    try {
      await action()
      await load()
      return true
    } catch {
      setError('Something went wrong saving that. Please try again.')
      return false
    } finally {
      setPending(false)
    }
  }

  if (!paidAccess || !settings) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Go live</DialogTitle>
          <DialogDescription>Stream video from OBS to your show's live page.</DialogDescription>
        </DialogHeader>
        {!paidAccess ? (
          <PaidFeatureNotice feature="live" />
        ) : error ? (
          <FieldError>{error}</FieldError>
        ) : (
          <Spinner className="mx-auto my-8" />
        )}
      </>
    )
  }

  const { live, liveTitle, streamKey } = settings

  async function saveDetails(event: FormEvent) {
    event.preventDefault()
    const saved = await run(async () => {
      if (title !== (liveTitle ?? '')) await saveMyLiveTitle({ data: { showId: show.id, title } })
      // The first time, there's no key for the next step to show.
      if (!streamKey) await createMyLiveKey({ data: { showId: show.id } })
    })
    if (saved) setStep('connect')
  }

  async function resetKey() {
    await run(() => createMyLiveKey({ data: { showId: show.id } }))
    setConfirmReset(false)
  }

  const liveNow = live && (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-destructive" />
          You're live
        </ItemTitle>
        <ItemDescription>To finish, stop streaming in OBS.</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button variant="outline" size="sm" asChild>
          <Link to="/$user/$show/live" params={showParams(show)}>
            View live page
          </Link>
        </Button>
      </ItemActions>
    </Item>
  )

  if (step === 'details') {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Go live</DialogTitle>
          <DialogDescription>
            Stream video from OBS to your show's live page. Afterwards, the recording becomes a private episode.
          </DialogDescription>
        </DialogHeader>
        {liveNow}
        <form id="go-live-details" onSubmit={saveDetails}>
          <Field>
            <FieldLabel htmlFor="live-title">Broadcast title</FieldLabel>
            <Input
              id="live-title"
              value={title}
              maxLength={liveTitleMaxLength}
              placeholder={`${show.title} live, with today's date`}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
        </form>
        <PastBroadcasts show={show} broadcasts={settings.broadcasts} />
        {error && <FieldError>{error}</FieldError>}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="go-live-details" disabled={pending}>
            Save and continue
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Connect OBS</DialogTitle>
        <DialogDescription>
          In OBS, open Settings → Stream, choose Custom as the service, and paste these in.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldTitle>Server URL</FieldTitle>
          <CopyField label="Server URL" value={settings.server} />
        </Field>
        <Field>
          <FieldTitle>Stream key</FieldTitle>
          {streamKey && <CopyField label="Stream key" value={streamKey} masked />}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldDescription>Keep this to yourself. If it gets shared, reset it.</FieldDescription>
            <Button variant="outline" size="sm" disabled={pending} onClick={() => setConfirmReset(true)}>
              Reset stream key
            </Button>
          </div>
        </Field>
      </FieldGroup>
      {liveNow || (
        <Item variant="outline" role="status">
          <ItemMedia>
            <Spinner />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Waiting for your stream</ItemTitle>
            <ItemDescription>You'll go live when you press Start Streaming in OBS.</ItemDescription>
          </ItemContent>
        </Item>
      )}
      {error && <FieldError>{error}</FieldError>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={() => setStep('details')}>
          Back
        </Button>
      </DialogFooter>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset your stream key?</AlertDialogTitle>
            <AlertDialogDescription>
              The current key stops working, so OBS will need the new one. A broadcast that's on now carries on.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={pending} onClick={() => void resetKey()}>
              Reset stream key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function PastBroadcasts({ show, broadcasts }: { show: Show; broadcasts: Settings['broadcasts'] }) {
  const past = broadcasts.filter((broadcast) => broadcast.endedAt)
  if (past.length === 0) return null
  return (
    <section aria-labelledby="past-broadcasts-heading" className="flex flex-col gap-2">
      <h3 id="past-broadcasts-heading" className="font-medium">
        Past broadcasts
      </h3>
      <ItemGroup className="gap-2">
        {past.map((broadcast) => (
          <Item key={broadcast.id} role="listitem" variant="outline">
            <ItemContent>
              <ItemTitle>{broadcast.title}</ItemTitle>
              <ItemDescription>
                {formatDateTime(broadcast.startedAt)} ·{' '}
                {formatLength(Math.max(60, (broadcast.endedAt!.getTime() - broadcast.startedAt.getTime()) / 1000))}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              {broadcast.episode ? (
                <Button variant="outline" size="sm" asChild>
                  {/* Until it's ready, only its manage page shows it. */}
                  <Link
                    to={broadcast.episode.status === 'ready' ? '/$user/$show/$episode' : '/$user/$show/$episode/manage'}
                    params={episodeParams(show, broadcast.episode.slug)}
                  >
                    {broadcast.episode.status === 'ready' ? 'Episode' : 'Episode (processing)'}
                  </Link>
                </Button>
              ) : (
                <span className="text-muted-foreground">No recording</span>
              )}
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </section>
  )
}
