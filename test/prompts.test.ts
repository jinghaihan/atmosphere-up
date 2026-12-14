import type { GroupPromptGroup } from '../src/prompts'
import process from 'node:process'
import readline from 'node:readline'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promptGroupedMultiSelect } from '../src/prompts'

vi.mock('@clack/prompts', () => ({ intro: vi.fn() }))

const groups: GroupPromptGroup<string>[] = [
  { id: 'core', label: 'core modules', atomic: true, hint: 'HOS 22.1.0 → 23.6.0', items: [
    { id: 'atmosphere', label: 'Atmosphere', value: 'atmosphere', hint: '1.11.1 → 1.12.3' },
    { id: 'hekate', label: 'Hekate', value: 'hekate' },
    { id: 'sys-patch', label: 'Sys Patch', value: 'sys-patch' },
  ] },
  { id: 'dbi', label: 'DBI', atomic: true, items: [{ id: 'dbi', label: 'DBI', value: 'dbi' }] },
  { id: 'firmware', label: 'Firmware files', atomic: true, requires: 'core', items: [{ id: 'firmware', label: 'Firmware files', value: 'firmware' }] },
]
const descriptors = [
  [process.stdin, 'isTTY'],
  [process.stdout, 'isTTY'],
  [process.stdin, 'setRawMode'],
  [process.stdin, 'isRaw'],
].map(([stream, key]) => ({ stream: stream as object, key: key as string, descriptor: Object.getOwnPropertyDescriptor(stream, key as string) }))
const setRawMode = vi.fn()

function key(name: string, ctrl = false) {
  process.stdin.emit('keypress', '', { name, ctrl })
}

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  vi.spyOn(readline, 'emitKeypressEvents').mockImplementation(() => {})
  vi.spyOn(process.stdin, 'resume').mockReturnValue(process.stdin)
  vi.spyOn(process.stdin, 'pause').mockReturnValue(process.stdin)
  vi.spyOn(process.stdin, 'isPaused').mockReturnValue(true)
  Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true })
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true })
  Object.defineProperty(process.stdin, 'isRaw', { configurable: true, value: false })
  Object.defineProperty(process.stdin, 'setRawMode', { configurable: true, value: setRawMode })
  setRawMode.mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
  for (const { stream, key, descriptor } of descriptors) {
    if (descriptor)
      Object.defineProperty(stream, key, descriptor)
    else
      Reflect.deleteProperty(stream, key)
  }
})

describe('grouped upgrade TUI', () => {
  it('selects rows with space and applies the selection with one Enter', async () => {
    const listeners = process.stdin.listenerCount('keypress')
    const result = promptGroupedMultiSelect(groups)
    key('space')
    key('down')
    key('space')
    key('return')
    expect(await result).toEqual(['atmosphere', 'hekate', 'sys-patch', 'dbi'])
    expect(process.stdin.listenerCount('keypress')).toBe(listeners)
    expect(setRawMode.mock.calls).toEqual([[true], [false]])
    const output = vi.mocked(process.stdout.write).mock.calls.map(([text]) => text).join('')
    expect(output).toContain('toggle group')
    expect(output).toContain('❯')
    expect(output).toContain('◉')
    expect(output).toContain('4/5')
    expect(output).toContain('core modules')
  })

  it('keeps core components together when toggled from the detail view', async () => {
    const result = promptGroupedMultiSelect(groups)
    key('right')
    key('down')
    key('space')
    key('escape') // Back to rows, not cancel.
    key('return')
    expect(await result).toEqual(['atmosphere', 'hekate', 'sys-patch'])
  })

  it('selects required core components with firmware, and clears firmware when core is deselected', async () => {
    const result = promptGroupedMultiSelect(groups)
    key('down')
    key('down')
    key('space')
    key('return')
    expect(await result).toEqual(['atmosphere', 'hekate', 'sys-patch', 'firmware'])
    const next = promptGroupedMultiSelect(groups)
    key('a')
    key('space')
    key('return')
    expect(await next).toEqual(['dbi'])
  })

  it('restores terminal input after Ctrl+C or external cancellation', async () => {
    const result = promptGroupedMultiSelect(groups)
    key('c', true)
    expect(await result).toBeNull()
    const controller = new AbortController()
    const next = promptGroupedMultiSelect(groups, { signal: controller.signal })
    controller.abort()
    expect(await next).toBeNull()
    expect(setRawMode.mock.calls).toEqual([[true], [false], [true], [false]])
  })

  it('does not accept updates when Enter is pressed with nothing selected', async () => {
    const result = promptGroupedMultiSelect(groups)
    key('return')
    expect(await result).toEqual([])
  })

  it('releases flowing stdin after selection so the CLI can exit', async () => {
    vi.mocked(process.stdin.isPaused).mockReturnValue(false)
    const result = promptGroupedMultiSelect(groups)
    key('return')
    await result
    expect(process.stdin.pause).toHaveBeenCalled()
  })
})
