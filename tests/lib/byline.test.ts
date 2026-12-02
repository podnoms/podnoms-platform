import { describe, expect, it } from 'vitest'
import { showByline } from '~/lib/byline'

describe('showByline', () => {
  it("is the owner's @slug, whatever author the show has", () => {
    expect(showByline({ ownerSlug: 'adam-dunbar' })).toBe('@adam-dunbar')
  })
})
