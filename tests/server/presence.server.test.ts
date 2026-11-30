import { beforeEach, describe, expect, it } from 'vitest'
import {
  appPresenceTtlMs,
  connect,
  isOnline,
  noteAppActive,
  resetPresence,
  setHidden,
  subscribeToPresence,
  sweepAppPresence,
  type PresenceEvent,
} from '~/server/presence.server'

beforeEach(() => resetPresence())

function changes() {
  const seen: PresenceEvent[] = []
  const stop = subscribeToPresence((event) => seen.push(event))
  return { seen, stop }
}

describe('presence', () => {
  it('is online while any tab has the stream open', () => {
    const { seen, stop } = changes()
    const first = connect('u', false)
    const second = connect('u', false)
    first()
    // Closing twice changes nothing.
    first()
    expect(isOnline('u')).toBe(true)
    second()
    expect(isOnline('u')).toBe(false)
    expect(seen).toEqual([
      { userId: 'u', online: true },
      { userId: 'u', online: false },
    ])
    stop()
  })

  it('counts the app for a while after each request', () => {
    const { seen, stop } = changes()
    const now = Date.now()
    noteAppActive('u', false, now)
    expect(isOnline('u', now + appPresenceTtlMs - 1)).toBe(true)
    sweepAppPresence(now + appPresenceTtlMs + 1)
    expect(isOnline('u')).toBe(false)
    expect(seen.map((event) => event.online)).toEqual([true, false])
    stop()
  })

  it('shows someone who appears offline as offline', () => {
    const { seen, stop } = changes()
    connect('u', true)
    expect(isOnline('u')).toBe(false)
    setHidden('u', false)
    expect(isOnline('u')).toBe(true)
    setHidden('u', true)
    expect(seen.map((event) => event.online)).toEqual([true, false])
    stop()
  })
})
