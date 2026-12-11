import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useRouteContext } from '@tanstack/react-router'
import { Icons } from '~/components/icons'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import { saveMyTracklist } from '~/functions/tracklist'
import { formatClock, pluralise } from '~/lib/format'
import {
  currentTrackIndex,
  maxTracks,
  parseClock,
  parseTracklistText,
  trackFieldMaxLength,
  gapMiddle,
  tracklistRows,
  type Track,
  type TrackInput,
  type TuneIdState,
} from '~/lib/tracklist'
import { cn } from '~/lib/utils'

// A row being edited: times are kept as typed until it's saved. `tuneId` is
// an admin's choice to add it to Tune ID's library; its state and error are
// as saved.
export type Row = {
  key: string
  artist: string
  title: string
  start: string
  end: string
  tuneId: boolean
  tuneIdState?: TuneIdState | null
  tuneIdError?: string | null
}

type SavedTrack = Track & { tuneIdState?: TuneIdState | null; tuneIdError?: string | null }

const toRow = (track: TrackInput & Partial<SavedTrack>): Row => ({
  key: crypto.randomUUID(),
  artist: track.artist ?? '',
  title: track.title,
  start: track.startSeconds == null ? '' : formatClock(track.startSeconds),
  end: track.endSeconds == null ? '' : formatClock(track.endSeconds),
  tuneId: track.tuneId ?? false,
  tuneIdState: track.tuneIdState ?? null,
  tuneIdError: track.tuneIdError ?? null,
})

type RowProblem = Partial<Record<'title' | 'start' | 'end', string>>

// What's wrong with a row, if anything, and the track it makes.
function check(row: Row, duration: number | null): { track: TrackInput | null; problem: RowProblem } {
  const problem: RowProblem = {}
  const startSeconds = row.start.trim() ? parseClock(row.start) : null
  const endSeconds = row.end.trim() ? parseClock(row.end) : null
  if (!row.title.trim()) problem.title = 'Give the track a name'
  if (row.start.trim() && startSeconds === null) problem.start = 'Write it as m:ss or h:mm:ss'
  else if (startSeconds !== null && duration && startSeconds > duration) problem.start = 'After the episode ends'
  if (row.end.trim() && endSeconds === null) problem.end = 'Write it as m:ss or h:mm:ss'
  else if (endSeconds !== null && startSeconds !== null && endSeconds <= startSeconds)
    problem.end = 'Has to be after the start'
  else if (endSeconds !== null && duration && endSeconds > duration + 1) problem.end = 'After the episode ends'
  if (Object.keys(problem).length) return { track: null, problem }
  return {
    track: { artist: row.artist.trim() || null, title: row.title.trim(), startSeconds, endSeconds, tuneId: row.tuneId },
    problem,
  }
}

// The tracklist being edited, shared by the editor and the handles on the
// waveform (TrackRegions): its rows, and the one being worked on, whose start
// and end the waveform shows handles for.
export function useTracklistDraft(tracks: SavedTrack[]) {
  const saved = useMemo(() => tracks.map(toRow), [tracks])
  const [rows, setRows] = useState<Row[]>(saved)
  const [selected, setSelected] = useState<string | null>(null)
  // Reset to what's saved when that changes (after saving, or another tab's save).
  const [savedFrom, setSavedFrom] = useState(saved)
  if (savedFrom !== saved) {
    setSavedFrom(saved)
    setRows(saved)
  }

  // Closes the Unknown gap before rows[before]: the track before it ends, and
  // this one starts, at `at`. The gap before the first track is closed by it
  // starting at 0:00.
  function removeGap(before: number, at: number) {
    const time = formatClock(at)
    setRows((current) =>
      current.map((row, index) =>
        index === before - 1 ? { ...row, end: time } : index === before ? { ...row, start: time } : row,
      ),
    )
  }

  function update(key: string, change: Partial<Row>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
  }
  return { saved, rows, setRows, update, removeGap, selected, setSelected }
}

export type TracklistDraft = ReturnType<typeof useTracklistDraft>

// The draft's rows as tracks, as far as their times can be read: for showing
// what's playing while it's being edited, before it's saved.
export function draftTracks(rows: Row[]) {
  return rows.map((row) => ({
    artist: row.artist.trim() || null,
    title: row.title.trim(),
    startSeconds: row.start.trim() ? parseClock(row.start) : null,
    endSeconds: row.end.trim() ? parseClock(row.end) : null,
  }))
}

// An episode's tracklist on its manage page: the tracks played in it, which
// can be typed in, pasted as text, timed on the waveform, put in order by
// dragging and saved together. Optional, so with none it's just a way to
// start one.
export function TracklistEditor({
  episodeId,
  draft,
  duration,
  position,
  onSaved,
}: {
  episodeId: string
  draft: TracklistDraft
  // The episode's length, to catch times past its end; null until known.
  duration: number | null
  // Where the player is in this episode, for "start here"; null when it isn't playing it.
  position: number | null
  onSaved: () => Promise<void>
}) {
  const { saved, rows, setRows, update, removeGap, selected, setSelected } = draft
  // Admins can add tracks they name to Tune ID's library; on by default for
  // ones added here.
  const admin = useRouteContext({ from: '__root__' }).session?.user.isAdmin ?? false
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showProblems, setShowProblems] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [problemsFor, setProblemsFor] = useState(saved)
  if (problemsFor !== saved) {
    setProblemsFor(saved)
    setShowProblems(false)
  }

  const checked = rows.map((row) => check(row, duration))
  // The track the player is in, once it has started.
  const playingIndex = useMemo(
    () => (position !== null && position > 0 ? currentTrackIndex(draftTracks(rows), position) : null),
    [rows, position],
  )
  const valid = checked.every((result) => result.track)
  const strip = (list: Row[]) =>
    JSON.stringify(list.map(({ key: _, tuneIdState: _state, tuneIdError: _error, ...row }) => row))
  const dirty = strip(rows) !== strip(saved)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const listRef = useRef<HTMLOListElement>(null)
  // A row to put the cursor in once it's on the page: one just added.
  const [focusRow, setFocusRow] = useState<string | null>(null)
  useEffect(() => {
    if (!focusRow) return
    listRef.current?.querySelector<HTMLInputElement>(`[data-row="${focusRow}"][data-field="0"]`)?.focus()
    setFocusRow(null)
  }, [focusRow])

  function add() {
    insert(rows.length)
  }

  // A new row at `at`. While it's playing, it starts where the player is;
  // otherwise at `from`, when given (where the track before it ends).
  function insert(at: number, from?: number | null) {
    const seconds = position ?? from ?? null
    const start = seconds !== null ? formatClock(seconds) : ''
    const key = crypto.randomUUID()
    setRows((current) => [
      ...current.slice(0, at),
      { key, artist: '', title: '', start, end: '', tuneId: admin },
      ...current.slice(at),
    ])
    setSelected(key)
    setFocusRow(key)
  }

  // Enter moves along the row, artist to title to start to end, then to the
  // next row's artist, adding a row after the last.
  function onKeyDown(event: KeyboardEvent<HTMLOListElement>) {
    const input = event.target as HTMLElement
    const field = input.dataset.field
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || field === undefined) return
    event.preventDefault()
    const row = input.dataset.row!
    const next = listRef.current?.querySelector<HTMLInputElement>(`[data-row="${row}"][data-field="${Number(field) + 1}"]`)
    if (next) return next.focus()
    const index = rows.findIndex((other) => other.key === row)
    const following = rows[index + 1]
    if (following) setFocusRow(following.key)
    else if (rows.length < maxTracks) add()
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    setRows((current) => {
      const from = current.findIndex((row) => row.key === active.id)
      const to = current.findIndex((row) => row.key === over.id)
      return arrayMove(current, from, to)
    })
  }

  // Tracks with a start time in time order; those without keep their place after them.
  function sortByStart() {
    setRows((current) => {
      const timed = current.filter((row) => parseClock(row.start) !== null)
      timed.sort((a, b) => parseClock(a.start)! - parseClock(b.start)!)
      return [...timed, ...current.filter((row) => parseClock(row.start) === null)]
    })
  }

  async function save() {
    if (!valid) {
      setShowProblems(true)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await saveMyTracklist({ data: { episodeId, tracks: checked.map((result) => result.track!) } })
      await onSaved()
    } catch {
      setError("Couldn't save the tracklist. Try again.")
    } finally {
      setSaving(false)
    }
  }

  const sorted = rows.every((row, i) => {
    const start = parseClock(row.start)
    const previous = i > 0 ? parseClock(rows[i - 1]!.start) : null
    return start === null || previous === null || start >= previous
  })

  return (
    <section className="flex flex-col gap-3" aria-labelledby="tracklist-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 id="tracklist-heading" className="text-lg font-semibold">
            Tracklist
          </h2>
          <p className="text-sm text-muted-foreground">
            {rows.length === 0
              ? 'Shown on the episode’s page once it has tracks.'
              : 'A track without an end runs until the next one starts.'}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setPasting(true)}>
          <Icons.paste />
          Paste a tracklist
        </Button>
      </div>

      {rows.length > 0 && (
        <div className="flex flex-col rounded-xl border bg-card">
          {/* Column labels for wide screens; on narrow ones each field has a placeholder. */}
          <div
            className={cn(
              'hidden gap-2 border-b px-3 py-2 text-xs font-medium text-muted-foreground md:grid',
              admin ? rowColumns.admin : rowColumns.owner,
            )}
          >
            <span />
            <span>#</span>
            <span>Artist</span>
            <span>Title</span>
            <span>Start</span>
            <span>End</span>
            <span />
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={rows.map((row) => row.key)} strategy={verticalListSortingStrategy}>
              <ol ref={listRef} onKeyDown={onKeyDown} className="flex flex-col divide-y">
                {tracklistRows(draftTracks(rows)).map((entry, at) => {
                  if (entry.kind === 'gap') {
                    return (
                      <Gap
                        key={`gap-${at}`}
                        startSeconds={entry.startSeconds}
                        endSeconds={entry.endSeconds}
                        disabled={rows.length >= maxTracks}
                        onAdd={() => insert(entry.before, entry.startSeconds)}
                        onRemove={() =>
                          removeGap(entry.before, entry.before === 0 ? 0 : gapMiddle(entry.startSeconds, entry.endSeconds))
                        }
                      />
                    )
                  }
                  const { index } = entry
                  const row = rows[index]!
                  return (
                    <TrackRow
                      key={row.key}
                      row={row}
                      index={index}
                      problem={showProblems ? checked[index]!.problem : {}}
                      selected={row.key === selected}
                      playing={index === playingIndex}
                      onSelect={() => setSelected(row.key)}
                      position={position}
                      onChange={(change) => update(row.key, change)}
                      admin={admin}
                      onInsert={
                        rows.length < maxTracks
                          ? () => insert(index + 1, draftTracks([row])[0]!.endSeconds)
                          : undefined
                      }
                      onRemove={() => setRows((current) => current.filter((other) => other.key !== row.key))}
                    />
                  )
                })}
              </ol>
            </SortableContext>
          </DndContext>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={add} disabled={rows.length >= maxTracks}>
          <Icons.add />
          Add track
        </Button>
        {rows.length > 1 && !sorted && (
          <Button variant="ghost" size="sm" onClick={sortByStart}>
            <Icons.sort />
            Sort by start time
          </Button>
        )}
        {(dirty || saving) && (
          <div className="flex items-center gap-2 sm:ml-auto">
            <span className="text-sm text-muted-foreground">
              {rows.length === 0 && saved.length > 0 ? 'Saving removes the tracklist.' : 'Unsaved changes'}
            </span>
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setRows(saved)}>
              Discard
            </Button>
            <Button size="sm" disabled={saving} onClick={save}>
              <Icons.check />
              Save tracklist
            </Button>
          </div>
        )}
      </div>
      {showProblems && !valid && (
        <p className="text-sm text-destructive">Some tracks need fixing before the tracklist can be saved.</p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}

      <PasteTracklistDialog
        open={pasting}
        onOpenChange={setPasting}
        hasTracks={rows.length > 0}
        onPaste={(pasted, mode) => {
          const added = pasted.map((track) => toRow({ ...track, tuneId: admin }))
          setRows((current) => (mode === 'replace' ? added : [...current, ...added]).slice(0, maxTracks))
          setPasting(false)
        }}
      />
    </section>
  )
}

// The row's columns on wide screens, with room for admins' Tune ID button.
const rowColumns = {
  owner: 'md:grid-cols-[2rem_1.5rem_minmax(0,1fr)_minmax(0,1.4fr)_8.5rem_6rem_4rem]',
  admin: 'md:grid-cols-[2rem_1.5rem_minmax(0,1fr)_minmax(0,1.4fr)_8.5rem_6rem_6rem]',
}

const tuneIdTitle = (row: Row) =>
  !row.tuneId
    ? 'Add to Tune ID'
    : row.tuneIdState === 'added'
      ? 'In Tune ID'
      : row.tuneIdState === 'pending'
        ? 'Being added to Tune ID'
        : row.tuneIdState === 'failed'
          ? 'Not added to Tune ID'
          : 'Added to Tune ID when saved'

function TrackRow({
  row,
  admin,
  index,
  problem,
  position,
  selected,
  playing,
  onSelect,
  onChange,
  onInsert,
  onRemove,
}: {
  row: Row
  // Whether it can be added to Tune ID's library.
  admin: boolean
  index: number
  problem: RowProblem
  // The track being worked on, whose handles the waveform shows; focusing a row selects it.
  selected: boolean
  // The track the player is in.
  playing: boolean
  onSelect: () => void
  position: number | null
  onChange: (change: Partial<Row>) => void
  // Adds a track below this one; left out when the list is full.
  onInsert?: () => void
  onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: row.key,
  })
  const id = useId()
  const label = `track ${index + 1}`
  const messages = [problem.title, problem.start, problem.end].filter(Boolean)
  const tuneIdFailed = row.tuneId && row.tuneIdState === 'failed'

  // "90" or "1:5:3" tidied to how times are shown once it's left.
  function tidy(field: 'start' | 'end') {
    const seconds = parseClock(row[field])
    if (seconds !== null) onChange({ [field]: formatClock(seconds) })
  }

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onFocus={onSelect}
      onPointerDown={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'group relative flex flex-col gap-1 bg-card px-3 py-2',
        // The selected track: a bar on its edge, matching its handles on the waveform.
        selected && 'bg-primary/5 shadow-[inset_3px_0_0_var(--color-primary)]',
        playing && !selected && 'bg-muted/60',
        isDragging && 'z-10 rounded-lg shadow-lg ring-1 ring-border',
      )}
    >
      <div
        className={cn(
          'grid items-center gap-2',
          admin ? 'grid-cols-[2rem_1.5rem_minmax(0,1fr)_6rem]' : 'grid-cols-[2rem_1.5rem_minmax(0,1fr)_4rem]',
          admin ? rowColumns.admin : rowColumns.owner,
        )}
      >
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          className="flex size-8 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing"
          aria-label={`Move ${label}`}
        >
          <Icons.dragHandle className="size-4" />
        </button>
        {playing ? (
          <span className="flex text-primary" title="Playing">
            <Icons.tuneId className="size-4" aria-hidden />
            <span className="sr-only">{index + 1}, playing</span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground tabular-nums">{index + 1}</span>
        )}
        <Input
          aria-label={`Artist of ${label}`}
          data-row={row.key}
          data-field={0}
          placeholder="Artist"
          maxLength={trackFieldMaxLength}
          value={row.artist}
          onChange={(event) => onChange({ artist: event.target.value })}
          className="max-md:col-start-3"
        />
        {/* On narrow screens the title, times and delete wrap under the artist. */}
        <Input
          aria-label={`Title of ${label}`}
          data-row={row.key}
          data-field={1}
          placeholder="Title"
          maxLength={trackFieldMaxLength}
          value={row.title}
          aria-invalid={problem.title ? true : undefined}
          aria-describedby={messages.length ? `${id}-problems` : undefined}
          onChange={(event) => onChange({ title: event.target.value })}
          className="max-md:col-start-3 max-md:row-start-2"
        />
        {/* Start and end share a line on narrow screens; on wide ones they're columns. */}
        <div className="flex gap-2 max-md:col-start-3 max-md:row-start-3 md:contents">
          <div className="flex min-w-0 flex-1 gap-1">
            <Input
              aria-label={`Start of ${label}`}
              data-row={row.key}
              data-field={2}
              placeholder="Start"
              inputMode="numeric"
              value={row.start}
              aria-invalid={problem.start ? true : undefined}
              onChange={(event) => onChange({ start: event.target.value })}
              onBlur={() => tidy('start')}
              className="tabular-nums"
            />
            {position !== null && (
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0"
                title={`Start at ${formatClock(position)}, where the player is`}
                onClick={() => onChange({ start: formatClock(position) })}
              >
                <Icons.setTime />
                <span className="sr-only">Start {label} where the player is</span>
              </Button>
            )}
          </div>
          <Input
            aria-label={`End of ${label}`}
            data-row={row.key}
            data-field={3}
            placeholder="End"
            inputMode="numeric"
            value={row.end}
            aria-invalid={problem.end ? true : undefined}
            onChange={(event) => onChange({ end: event.target.value })}
            onBlur={() => tidy('end')}
            className="min-w-0 flex-1 tabular-nums"
          />
        </div>
        <div className="flex justify-end max-md:col-start-4 max-md:row-start-1">
          {admin && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-pressed={row.tuneId}
              className={cn(
                row.tuneId ? 'text-primary' : 'text-muted-foreground',
                tuneIdFailed && 'text-destructive',
              )}
              title={tuneIdTitle(row)}
              onClick={() => onChange({ tuneId: !row.tuneId })}
            >
              <Icons.tuneId className={cn(row.tuneId && row.tuneIdState !== 'added' && 'opacity-60')} />
              <span className="sr-only">Add {label} to Tune ID</span>
            </Button>
          )}
          {onInsert && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground focus-visible:opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
              title="Add a track below"
              onClick={onInsert}
            >
              <Icons.add />
              <span className="sr-only">Add a track below {label}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-destructive"
            title="Remove track"
            onClick={onRemove}
          >
            <Icons.delete />
            <span className="sr-only">Remove {label}</span>
          </Button>
        </div>
      </div>
      {messages.length > 0 && (
        <p id={`${id}-problems`} className="ml-[4.5rem] text-xs text-destructive">
          {messages.join(' · ')}
        </p>
      )}
      {tuneIdFailed && row.tuneIdError && (
        <p className="ml-[4.5rem] text-xs text-destructive">Not added to Tune ID: {row.tuneIdError}</p>
      )}
    </li>
  )
}

// Between two tracks, where one ends before the next starts: nothing's known
// there, so it's a place to add one.
function Gap({
  startSeconds,
  endSeconds,
  disabled,
  onAdd,
  onRemove,
}: {
  startSeconds: number
  endSeconds: number
  disabled: boolean
  onAdd: () => void
  onRemove: () => void
}) {
  return (
    <li className="flex items-center gap-2 bg-muted/30 py-1 pr-3 pl-[4.5rem] text-sm text-muted-foreground">
      <span className="tabular-nums">
        Unknown · {formatClock(startSeconds)}–{formatClock(endSeconds)}
      </span>
      <Button variant="ghost" size="sm" className="ml-auto h-7" disabled={disabled} onClick={onAdd}>
        <Icons.add />
        Add a track here
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-destructive"
        title="Remove"
        onClick={onRemove}
      >
        <Icons.delete />
        <span className="sr-only">
          Remove the unknown stretch at {formatClock(startSeconds)}
        </span>
      </Button>
    </li>
  )
}

function PasteTracklistDialog({
  open,
  onOpenChange,
  hasTracks,
  onPaste,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hasTracks: boolean
  onPaste: (tracks: TrackInput[], mode: 'replace' | 'append') => void
}) {
  const [text, setText] = useState('')
  const parsed = useMemo(() => parseTracklistText(text), [text])
  const timed = parsed.filter((track) => track.startSeconds !== null).length

  function paste(mode: 'replace' | 'append') {
    onPaste(parsed, mode)
    setText('')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setText('')
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Paste a tracklist</DialogTitle>
          <DialogDescription>
            One track to a line, as “Artist - Title”, with its start time anywhere on the line if you have it (“12:30”
            or “1:02:10”). A second time is where it ends. Numbering is ignored.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          aria-label="Tracklist"
          rows={12}
          className="max-h-[50vh] font-mono text-sm"
          placeholder={'00:00 Artist - Title\n04:12 Another Artist - Another Title (Remix)\n…'}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <p className="text-sm text-muted-foreground">
          {parsed.length === 0
            ? 'Nothing to add yet.'
            : `${pluralise(parsed.length, 'track')} found, ${timed} with a start time. You can check and change them before saving.`}
        </p>
        <DialogFooter>
          {hasTracks && (
            <Button variant="outline" disabled={parsed.length === 0} onClick={() => paste('append')}>
              Add to the end
            </Button>
          )}
          <Button disabled={parsed.length === 0} onClick={() => paste('replace')}>
            {hasTracks ? 'Replace the tracklist' : 'Add tracks'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
