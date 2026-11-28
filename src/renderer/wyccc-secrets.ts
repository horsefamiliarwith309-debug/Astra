import { useCallback, useEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'

export const DISCOVERY_IDS = ['author-star', 'ignition', 'handshake', 'star-note', 'version-fossil'] as const
export type DiscoveryId = (typeof DISCOVERY_IDS)[number]

const STORAGE_KEY = 'astra.wyccc.discoveries.v1'

export const DISCOVERY_DETAILS: Record<DiscoveryId, { title: string; hint: string }> = {
  'author-star': { title: '作者星', hint: '有些答案，藏在名字里。' },
  ignition: { title: '点火', hint: '有些组合，适合点火。' },
  handshake: { title: '握手', hint: '有些合作，会留下光。' },
  'star-note': { title: '星语', hint: '有些标记，也想多说一句。' },
  'version-fossil': { title: '版本化石', hint: '有些版本，不只是数字。' },
}

export const AUTHOR_NOTES = [
  '做得不错，继续保持好奇。',
  '工具应该可靠，也应该有一点可爱。',
  '复杂的事情交给 Astra，奇怪的想法留给自己。',
  '这条消息没有任务，只想说：做得不错。',
]

export function isWycccQuery(query: string): boolean {
  return query.trim().toLocaleLowerCase() === 'wyccc'
}

export function isIgnitionWorkspace(workspace: Pick<Workspace, 'emoji' | 'color' | 'shape'>): boolean {
  return workspace.emoji === '🚀' && workspace.color === 'blue' && workspace.shape === 'diamond'
}

export function parseDiscoveries(raw: string | null): Set<DiscoveryId> {
  if (!raw) return new Set()
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is DiscoveryId => DISCOVERY_IDS.includes(id as DiscoveryId)))
  } catch {
    return new Set()
  }
}

function readDiscoveries(): Set<DiscoveryId> {
  if (typeof localStorage === 'undefined') return new Set()
  return parseDiscoveries(localStorage.getItem(STORAGE_KEY))
}

export function nextClickTimes(times: readonly number[], now: number, required: number, windowMs = 2_000): number[] {
  const recent = [...times.filter((time) => now - time <= windowMs), now]
  return recent.length >= required ? [] : recent
}

export function authorNoteAt(index: number): string {
  return AUTHOR_NOTES[((index % AUTHOR_NOTES.length) + AUTHOR_NOTES.length) % AUTHOR_NOTES.length]
}

export function useWycccSecrets() {
  const [discovered, setDiscovered] = useState<Set<DiscoveryId>>(readDiscoveries)
  const [observatoryOpen, setObservatoryOpen] = useState(false)
  const [ignition, setIgnition] = useState<Workspace | null>(null)
  const [handshake, setHandshake] = useState(false)
  const [note, setNote] = useState('')
  const [fossilOpen, setFossilOpen] = useState(false)
  const noteIndex = useRef(0)
  const momentTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (momentTimer.current) clearTimeout(momentTimer.current)
  }, [])

  const discover = useCallback((id: DiscoveryId) => {
    setDiscovered((current) => {
      if (current.has(id)) return current
      const next = new Set(current).add(id)
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]))
      return next
    })
  }, [])

  const clearMomentTimer = useCallback(() => {
    if (momentTimer.current) clearTimeout(momentTimer.current)
    momentTimer.current = null
  }, [])

  const openObservatory = useCallback(() => {
    discover('author-star')
    setObservatoryOpen(true)
  }, [discover])

  const ignite = useCallback((workspace: Workspace) => {
    if (!isIgnitionWorkspace(workspace)) return
    discover('ignition')
    setIgnition(workspace)
    clearMomentTimer()
    momentTimer.current = setTimeout(() => setIgnition(null), 1_300)
  }, [clearMomentTimer, discover])

  const celebrateHandshake = useCallback(() => {
    discover('handshake')
    setHandshake(true)
    clearMomentTimer()
    momentTimer.current = setTimeout(() => setHandshake(false), 1_400)
  }, [clearMomentTimer, discover])

  const showAuthorNote = useCallback(() => {
    discover('star-note')
    setNote(authorNoteAt(noteIndex.current))
    noteIndex.current += 1
    clearMomentTimer()
    momentTimer.current = setTimeout(() => setNote(''), 2_200)
  }, [clearMomentTimer, discover])

  const showFossil = useCallback(() => {
    discover('version-fossil')
    setFossilOpen(true)
  }, [discover])

  return {
    discovered,
    observatoryOpen,
    openObservatory,
    closeObservatory: () => setObservatoryOpen(false),
    ignition,
    ignite,
    handshake,
    celebrateHandshake,
    note,
    showAuthorNote,
    fossilOpen,
    showFossil,
    closeFossil: () => setFossilOpen(false),
  }
}
