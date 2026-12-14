import type { Resource } from '../../src/core'
import type { PackLock } from '../../src/lock'
import process from 'node:process'
import * as p from '@clack/prompts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runInstalledUpgrade } from '../../src/commands/installed-upgrade'
import { getBundles } from '../../src/core'
import { promptGroupedMultiSelect } from '../../src/prompts'
import { resolveUpgradeResources } from '../../src/upgrade'
import { applyInstalledUpgrade } from '../../src/upgrade/apply'

vi.mock('@clack/prompts', async original => ({
  ...await original<typeof import('@clack/prompts')>(),
  select: vi.fn(),
  confirm: vi.fn(),
  note: vi.fn(),
  outro: vi.fn(),
  cancel: vi.fn(),
  log: { info: vi.fn() },
  spinner: vi.fn(() => ({ start: vi.fn(), message: vi.fn(), stop: vi.fn(), error: vi.fn() })),
}))
vi.mock('../../src/upgrade', async original => ({
  ...await original<typeof import('../../src/upgrade')>(),
  resolveUpgradeResources: vi.fn(),
}))
vi.mock('../../src/upgrade/apply', () => ({ applyInstalledUpgrade: vi.fn() }))
vi.mock('../../src/prompts', () => ({ promptGroupedMultiSelect: vi.fn() }))

const target = getBundles().find(bundle => bundle.labels.hos === '23.6.0')!
function resource(module: string, release: string): Resource {
  return { module, release, page: `https://github.com/test/${module}/releases/tag/${release}`, asset: { name: `${module}.zip`, size: 10, browser_download_url: `https://github.com/test/${module}/${release}.zip` } } as Resource
}
const old = [resource('atmosphere', '1.11.1'), resource('hekate', 'v6.4.0'), resource('sys-patch', 'v1.0'), resource('dbi', 'v1'), resource('jksv', 'v1'), resource('mission-control', 'v0.15.0')]
const lock: PackLock = {
  lockfileVersion: 1,
  generatorVersion: '0.3.2',
  hos: '22.1.0',
  atmosphere: '1.11.1',
  resources: old.map(r => ({ module: r.module, release: r.release, page: r.page, asset: r.asset.name, sha256: 'hash' })),
  files: {},
  extensions: [],
}
const available = [resource('atmosphere', '1.12.3'), resource('hekate', 'v6.5.6'), resource('sys-patch', 'v1.6.3.0'), resource('dbi', 'v2'), resource('jksv', 'v1'), resource('mission-control', 'v0.16.2')]

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(p.select).mockReset().mockResolvedValue(target)
  vi.mocked(p.confirm).mockReset()
  vi.mocked(promptGroupedMultiSelect).mockReset().mockResolvedValue(['atmosphere', 'hekate', 'sys-patch', 'mission-control', 'dbi'])
  vi.mocked(resolveUpgradeResources).mockReset().mockResolvedValue(available)
  vi.mocked(applyInstalledUpgrade).mockReset().mockResolvedValue('.atmosphere-up-backups/example')
  process.exitCode = 0
})

describe('installed upgrade prompts', () => {
  it('lists core and changed plugins on one screen, with an atomic core group', async () => {
    await runInstalledUpgrade({ cwd: '/sd' }, lock)
    expect(p.confirm).not.toHaveBeenCalled()
    expect(promptGroupedMultiSelect).toHaveBeenCalledOnce()
    expect(promptGroupedMultiSelect).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'core', label: 'core modules', atomic: true, items: expect.arrayContaining([expect.objectContaining({ value: 'mission-control' })]) }),
      expect.objectContaining({ id: 'dbi', label: 'DBI' }),
    ], expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(applyInstalledUpgrade).toHaveBeenCalledWith(expect.objectContaining({ directory: '/sd', updateCore: true, bundle: target, modules: ['atmosphere', 'hekate', 'sys-patch', 'mission-control', 'dbi'] }))
    expect(p.log.info).toHaveBeenCalledWith(expect.stringContaining('console firmware installation is separate'))
  })

  it('leaves a declined plugin out of the installation', async () => {
    vi.mocked(promptGroupedMultiSelect).mockResolvedValue(['atmosphere', 'hekate', 'sys-patch', 'mission-control'])
    await runInstalledUpgrade({ cwd: '/sd', version: '23.6.0' }, lock)
    expect(p.select).not.toHaveBeenCalled()
    expect(applyInstalledUpgrade).toHaveBeenCalledWith(expect.objectContaining({ modules: ['atmosphere', 'hekate', 'sys-patch', 'mission-control'] }))
  })

  it('rechecks plugins for the old HOS if the core upgrade is declined', async () => {
    vi.mocked(promptGroupedMultiSelect).mockResolvedValue(['dbi'])
    vi.mocked(resolveUpgradeResources).mockResolvedValueOnce(available).mockResolvedValueOnce([...old.filter(r => r.module !== 'dbi'), resource('dbi', 'v2')])
    await runInstalledUpgrade({ cwd: '/sd' }, lock)
    expect(resolveUpgradeResources).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ bundle: expect.objectContaining({ labels: expect.objectContaining({ hos: '22.1.0' }) }) }))
    expect(applyInstalledUpgrade).toHaveBeenCalledWith(expect.objectContaining({ updateCore: false, modules: ['dbi'], bundle: expect.objectContaining({ labels: expect.objectContaining({ hos: '22.1.0' }) }) }))
  })

  it('does not download or write anything when every update is declined', async () => {
    vi.mocked(promptGroupedMultiSelect).mockResolvedValue([])
    vi.mocked(resolveUpgradeResources).mockResolvedValueOnce(available).mockResolvedValueOnce(old)
    await runInstalledUpgrade({ cwd: '/sd' }, lock)
    expect(applyInstalledUpgrade).not.toHaveBeenCalled()
  })

  it('finishes without a confirmation when all installed resources match', async () => {
    vi.mocked(resolveUpgradeResources).mockResolvedValue(old)
    await runInstalledUpgrade({ cwd: '/sd', version: '22.1.0' }, lock)
    expect(promptGroupedMultiSelect).not.toHaveBeenCalled()
    expect(applyInstalledUpgrade).not.toHaveBeenCalled()
    expect(p.outro).toHaveBeenCalledWith(expect.stringContaining('up to date'))
  })

  it('cancels before downloads if a confirmation is cancelled', async () => {
    vi.mocked(promptGroupedMultiSelect).mockResolvedValue(null)
    await runInstalledUpgrade({ cwd: '/sd' }, lock)
    expect(applyInstalledUpgrade).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(130)
    process.exitCode = 0
  })

  it('restores configured extension recipes from the lock without needing the original config file', async () => {
    const customLock = { ...lock, resources: [{ module: 'custom', release: 'v1', page: 'https://github.com/test/custom/releases/v1', asset: 'custom.ovl', sha256: 'hash' }], extensions: [{ name: 'custom', repository: 'test/custom', assets: [{ name: 'custom.ovl', target: 'switch/.overlays/custom.ovl' }] }] }
    vi.mocked(resolveUpgradeResources).mockResolvedValue([resource('custom', 'v2')])
    vi.mocked(promptGroupedMultiSelect).mockResolvedValue(['custom'])
    await runInstalledUpgrade({ cwd: '/sd' }, customLock)
    expect(resolveUpgradeResources).toHaveBeenCalledWith(['custom'], expect.objectContaining({ extensions: customLock.extensions }))
    expect(applyInstalledUpgrade).toHaveBeenCalledWith(expect.objectContaining({ modules: ['custom'] }))
  })
})
