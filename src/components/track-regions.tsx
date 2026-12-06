import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import type { TracklistDraft } from '~/components/tracklist-editor'
import { formatClock, formatHms } from '~/lib/format'
import { parseClock } from '~/lib/tracklist'
import { cn } from '~/lib/utils'

const gutterHeight = 24

// Where each track starts and ends, drawn over the episode's waveform on its
// manage page, for timing the tracklist by eye: a flag above the waveform at
// each track's start, numbered, with a line down through the bars. The track
// being worked on (draft.selected) is shaded, with flags for its start and its
// end. Dragging a flag sets that time; arrow keys nudge it by a second (ten
// with Shift). Pressing a flag without dragging selects its track. The
// waveform below still seeks as usual; `onPreview` is told where a flag was
// dropped, to play from there.
export function TrackRegions({
  draft,
  duration,
  position,
  onPreview,
  children,
}: {
  draft: TracklistDraft
  duration: number
  // Where the player is in this episode, for a selected track with no start yet.
  position: number | null
  onPreview: (seconds: number) => void
  // The waveform.
  children: ReactNode
}) {
  const gutter = useRef<HTMLDivElement>(null)
  const { rows, update, selected, setSelected } = draft

  const timed = rows.map((row) => ({ row, start: parseClock(row.start), end: parseClock(row.end) }))
  const starts = timed.flatMap(({ start }) => (start === null ? [] : [start]))
  // A track without an end runs until the next one starts, or the episode ends.
  const impliedEnd = (start: number) => Math.min(duration, ...starts.filter((other) => other > start))
  const at = (seconds: number) => `${Math.min(100, Math.max(0, (seconds / duration) * 100))}%`

  const current = timed.find(({ row }) => row.key === selected)
  const currentIndex = current ? timed.indexOf(current) : -1

  // The tracks either side of a time, leaving out the given track itself: the
  // one that starts last before it and the one that starts first after it.
  function neighbours(key: string, seconds: number) {
    let before: (typeof timed)[number] | undefined
    let after: (typeof timed)[number] | undefined
    for (const other of timed) {
      if (other.row.key === key || other.start === null) continue
      if (other.start < seconds && (!before || other.start > before.start!)) before = other
      if (other.start > seconds && (!after || other.start < after.start!)) after = other
    }
    return { before, after }
  }

  // Moving a track's start on the waveform ends the track before it there,
  // filling in its end if it had none: in a mix, one track ends where the
  // next begins.
  function moveStart(key: string, seconds: number) {
    const self = timed.find(({ row }) => row.key === key)!
    const { before } = neighbours(key, self.start ?? seconds)
    update(key, { start: formatClock(seconds) })
    if (before) update(before.row.key, { end: formatClock(seconds) })
  }

  // And moving a track's end moves the start of the track after it, if that
  // started where this one ended (as it always does while this one has no
  // end), or would now be overlapped.
  function moveEnd(key: string, seconds: number) {
    const self = timed.find(({ row }) => row.key === key)!
    const { after } = neighbours(key, self.start!)
    const oldEnd = self.end ?? impliedEnd(self.start!)
    update(key, { end: formatClock(seconds) })
    if (after && (after.start === oldEnd || after.start! < seconds)) update(after.row.key, { start: formatClock(seconds) })
  }

  // How far a track's start can go: not back past the start of the track before it.
  function startMin(key: string, start: number | null) {
    const { before } = start === null ? { before: undefined } : neighbours(key, start)
    return before ? before.start! + 1 : 0
  }

  // How far a track's end can go: not on past the end of the track after it.
  function endMax(key: string, start: number) {
    const { after } = neighbours(key, start)
    return after ? (after.end ?? impliedEnd(after.start!)) - 1 : duration
  }

  if (!duration || rows.length === 0) return <>{children}</>

  return (
    <div className="relative" style={{ paddingTop: gutterHeight }}>
      {/* Lines and the selected track's shading, over the waveform but letting it take the pointer. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: gutterHeight }} aria-hidden>
        {timed.map(({ row, start }) =>
          start === null || row.key === selected ? null : (
            <div key={row.key} className="absolute inset-y-0 w-px bg-foreground/30" style={{ left: at(start) }} />
          ),
        )}
        {current && current.start !== null && (
          <div
            className="absolute inset-y-0 border-x-2 border-primary bg-primary/15"
            style={{ left: at(current.start), right: `calc(100% - ${at(current.end ?? impliedEnd(current.start))})` }}
          />
        )}
      </div>

      <div ref={gutter} className="absolute inset-x-0 top-0" style={{ height: gutterHeight }}>
        {timed.map(({ row, start }, index) =>
          start === null || row.key === selected ? null : (
            <Flag
              key={row.key}
              gutter={gutter}
              duration={duration}
              seconds={start}
              min={startMin(row.key, start)}
              max={(parseClock(row.end) ?? duration) - 1}
              label={String(index + 1)}
              title={`Track ${index + 1} starts at ${formatClock(start)}`}
              ariaLabel={`Start of track ${index + 1}`}
              onSelect={() => setSelected(row.key)}
              onMove={(seconds) => moveStart(row.key, seconds)}
              onDrop={onPreview}
            />
          ),
        )}
        {current && (
          <>
            <Flag
              gutter={gutter}
              duration={duration}
              // Without a start yet, it waits at the player's position (or the beginning) to be dragged into place.
              seconds={current.start ?? position ?? 0}
              pending={current.start === null}
              min={startMin(current.row.key, current.start)}
              max={(current.end ?? duration) - 1}
              label={current.start === null ? `Drag to set track ${currentIndex + 1}’s start` : `${currentIndex + 1} · ${formatClock(current.start)}`}
              ariaLabel={`Start of track ${currentIndex + 1}`}
              selected
              // Pressing one that's waiting sets it where it is.
              onSelect={() => current.start === null && moveStart(current.row.key, Math.round(position ?? 0))}
              onMove={(seconds) => moveStart(current.row.key, seconds)}
              onDrop={onPreview}
            />
            {current.start !== null && (
              <Flag
                gutter={gutter}
                duration={duration}
                seconds={current.end ?? impliedEnd(current.start)}
                // Until it's set, the end is where the next track starts.
                pending={current.end === null}
                min={current.start + 1}
                max={endMax(current.row.key, current.start)}
                label={current.end === null ? 'End' : `End · ${formatClock(current.end)}`}
                ariaLabel={`End of track ${currentIndex + 1}`}
                selected
                pointsLeft
                onSelect={() =>
                  current.end === null && update(current.row.key, { end: formatClock(impliedEnd(current.start!)) })
                }
                onMove={(seconds) => moveEnd(current.row.key, seconds)}
                onDrop={onPreview}
              />
            )}
          </>
        )}
      </div>

      {children}
    </div>
  )
}

// A draggable flag in the gutter above the waveform, marking a time.
function Flag({
  gutter,
  duration,
  seconds,
  min,
  max,
  label,
  title,
  ariaLabel,
  selected = false,
  pending = false,
  pointsLeft = false,
  onSelect,
  onMove,
  onDrop,
}: {
  gutter: RefObject<HTMLDivElement | null>
  duration: number
  seconds: number
  min: number
  max: number
  label: string
  title?: string
  ariaLabel: string
  selected?: boolean
  // Not set yet: shown where it would go, dashed.
  pending?: boolean
  // An end: the flag hangs to the left of its line rather than the right.
  pointsLeft?: boolean
  onSelect: () => void
  onMove: (seconds: number) => void
  onDrop: (seconds: number) => void
}) {
  // Where the press started, and whether it's become a drag.
  const press = useRef<{ x: number; moved: boolean } | null>(null)
  const [dragging, setDragging] = useState(false)
  const clamp = (value: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)))
  const fraction = seconds / duration
  // Near the right-hand end a flag hangs to the left so it stays on the waveform, and vice versa.
  const left = pointsLeft ? fraction > 0.08 : fraction > 0.92

  function secondsAt(event: PointerEvent) {
    const rect = gutter.current!.getBoundingClientRect()
    return clamp(((event.clientX - rect.left) / rect.width) * duration)
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    const next = clamp(seconds + step * (event.shiftKey ? 10 : 1))
    onMove(next)
    onDrop(next)
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={seconds}
      aria-valuetext={formatHms(seconds)}
      title={title}
      className={cn(
        'absolute top-0 flex h-full cursor-ew-resize touch-none items-center rounded-sm px-1.5 text-[11px] leading-none font-semibold whitespace-nowrap tabular-nums shadow-xs outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        left ? '-translate-x-full rounded-br-none' : 'rounded-bl-none',
        selected
          ? 'z-20 bg-primary text-primary-foreground'
          : 'z-10 border border-border bg-background text-muted-foreground hover:text-foreground',
        pending && 'border border-dashed border-primary bg-background text-primary',
        dragging && 'ring-[3px] ring-ring/50',
      )}
      style={{ left: `${fraction * 100}%` }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        press.current = { x: event.clientX, moved: false }
      }}
      onPointerMove={(event) => {
        if (!press.current) return
        if (!press.current.moved && Math.abs(event.clientX - press.current.x) < 3) return
        press.current.moved = true
        setDragging(true)
        onMove(secondsAt(event))
      }}
      onPointerUp={(event) => {
        const moved = press.current?.moved
        press.current = null
        setDragging(false)
        if (moved) onDrop(secondsAt(event))
        else onSelect()
      }}
      onPointerCancel={() => {
        press.current = null
        setDragging(false)
      }}
    >
      {label}
    </div>
  )
}
