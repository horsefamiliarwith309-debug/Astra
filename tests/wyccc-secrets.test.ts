import { describe, expect, it } from 'vitest'
import {
  authorNoteAt,
  AUTHOR_NOTES,
  DISCOVERY_DETAILS,
  DISCOVERY_IDS,
  isIgnitionWorkspace,
  isWycccQuery,
  nextClickTimes,
  parseDiscoveries,
} from '../src/renderer/wyccc-secrets'

describe('wyccc easter eggs', () => {
  it('only opens the author entrance for an exact query', () => {
    expect(isWycccQuery(' wyccc ')).toBe(true)
    expect(isWycccQuery('WYCCC')).toBe(true)
    expect(isWycccQuery('wyccc notes')).toBe(false)
    expect(isWycccQuery('wycc')).toBe(false)
  })

  it('requires the complete ignition appearance combination', () => {
    expect(isIgnitionWorkspace({ emoji: '🚀', color: 'blue', shape: 'diamond' })).toBe(true)
    expect(isIgnitionWorkspace({ emoji: '🚀', color: 'terracotta', shape: 'diamond' })).toBe(false)
    expect(isIgnitionWorkspace({ emoji: '🚀', color: 'blue', shape: 'circle' })).toBe(false)
    expect(isIgnitionWorkspace({ emoji: '📁', color: 'blue', shape: 'diamond' })).toBe(false)
  })

  it('keeps only known discovery IDs and ignores invalid persisted data', () => {
    expect([...parseDiscoveries(null)]).toEqual([])
    expect([...parseDiscoveries('{broken')]).toEqual([])
    expect([...parseDiscoveries(JSON.stringify(['author-star', 'unknown', 'author-star', 'ignition']))].sort()).toEqual(['author-star', 'ignition'])
    expect(DISCOVERY_IDS).toHaveLength(5)
    expect(Object.keys(DISCOVERY_DETAILS)).toHaveLength(5)
  })

  it('resets rapid-click sequences at the required threshold', () => {
    expect(nextClickTimes([], 1_000, 5)).toEqual([1_000])
    expect(nextClickTimes([1_000], 2_100, 5)).toEqual([1_000, 2_100])
    expect(nextClickTimes([1_000, 1_200, 1_400, 1_600], 1_800, 5)).toEqual([])
    expect(nextClickTimes([1_000, 1_200], 4_000, 3)).toEqual([4_000])
  })

  it('cycles author notes without depending on randomness', () => {
    expect(authorNoteAt(0)).toBe(AUTHOR_NOTES[0])
    expect(authorNoteAt(AUTHOR_NOTES.length)).toBe(AUTHOR_NOTES[0])
    expect(authorNoteAt(-1)).toBe(AUTHOR_NOTES.at(-1))
  })
})
