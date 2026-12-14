import type { Resource } from '../../src/core'
import type { PackLock } from '../../src/lock'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import AdmZip from 'adm-zip'
import { join } from 'pathe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBundles } from '../../src/core'
import { buildPack } from '../../src/core/build'
import { downloadAsset } from '../../src/download'
import { LOCK_FILENAME, readPackLock, restoreExtensions, safePackPath, snapshotPack, writePackLock } from '../../src/lock'
import { applyInstalledUpgrade, commitFiles } from '../../src/upgrade/apply'
import { moduleChanged } from '../../src/upgrade/installed-plan'
import { sha256 as hashBytes } from '../../src/utils'

function sha256(value: string): string {
  return hashBytes(Buffer.from(value))
}

vi.mock('../../src/download', () => ({ downloadAsset: vi.fn() }))

let directory: string
const runtime = getBundles().find(bundle => bundle.labels.hos === '23.6.0')!
const oldBundle = getBundles().find(bundle => bundle.labels.hos === '22.1.0')!

function resource(module: string, release: string, asset: string, target?: string): Resource {
  return { module, release, target, page: `https://github.com/test/${module}/releases/tag/${release}`, asset: {
    id: release === 'v1' ? 1 : 2,
    name: asset,
    size: 100,
    updated_at: release,
    browser_download_url: `https://github.com/test/${module}/releases/download/${release}/${asset}`,
  } } as Resource
}

function lock(resources: Resource[] = []): PackLock {
  return {
    lockfileVersion: 1,
    generatorVersion: '0.3.2',
    hos: '22.1.0',
    atmosphere: '1.11.1',
    patchMode: 'static',
    resources: resources.map(resource => ({ module: resource.module, release: resource.release, page: resource.page, asset: resource.asset.name, sha256: sha256('old'), assetId: resource.asset.id, updatedAt: resource.asset.updated_at, size: resource.asset.size, url: resource.asset.browser_download_url, target: resource.target })),
    files: {},
    extensions: [],
  }
}

async function put(path: string, text: string): Promise<void> {
  const absolute = join(directory, path)
  await mkdir(join(absolute, '..'), { recursive: true })
  await writeFile(absolute, text)
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'atmosphere-up-test-'))
  vi.mocked(downloadAsset).mockReset()
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('pack lock', () => {
  it('migrates a legacy manifest without inventing a file inventory', async () => {
    await put('pack-manifest.json', JSON.stringify({ hos: '22.1.0', atmosphere: '1.11.1', resources: lock([resource('dbi', 'v1', 'DBI.nro')]).resources }))
    const migrated = (await readPackLock(directory))!
    expect(migrated.hos).toBe('22.1.0')
    expect(migrated.resources[0].release).toBe('v1')
    expect(migrated.files).toEqual({})
    await expect(readFile(join(directory, LOCK_FILENAME))).rejects.toThrow()
  })

  it('records final hashes after extra overrides, serialized recipes, and generated files', async () => {
    const extra = join(directory, 'extra')
    const output = join(directory, 'output')
    await put('extra/hbmenu.nro', 'custom menu')
    const zip = new AdmZip()
    zip.addFile('payload.bin', Buffer.from('payload'))
    zip.addFile('hbmenu.nro', Buffer.from('upstream menu'))
    vi.mocked(downloadAsset).mockResolvedValue(zip.toBuffer())
    await buildPack({ bundle: runtime, resources: [resource('atmosphere', 'v2', 'atmosphere.zip')], directory: output, extra })
    const saved = (await readPackLock(output))!
    expect(saved.files['hbmenu.nro']).toEqual({ module: 'extra', sha256: sha256('custom menu') })
    expect(saved.files['atmosphere/reboot_payload.bin'].sha256).toBe(sha256('payload'))
    expect(saved.files[LOCK_FILENAME]).toBeUndefined()
    expect(saved.resources[0].assetId).toBe(2)
    const snapshot = await snapshotPack(output, { downloads: [], extensions: [{ name: 'custom', repository: 'test/custom', assets: [{ name: /^custom-.*\.zip$/i, directory: 'switch' }] }] })
    expect(restoreExtensions(snapshot.extensions)[0].assets[0].name).toEqual(/^custom-.*\.zip$/i)
  })

  it('detects replacement assets under the same version and ignores identical resources', () => {
    const current = resource('dbi', 'v1', 'DBI.nro')
    const saved = lock([current])
    expect(moduleChanged('dbi', [current], saved)).toBe(false)
    expect(moduleChanged('dbi', [{ ...current, asset: { ...current.asset, id: 99 } }], saved)).toBe(true)
    expect(moduleChanged('dbi', [{ ...current, asset: { ...current.asset, digest: `sha256:${sha256('replacement')}` } }], saved)).toBe(true)
  })

  it.each(['../outside', '/absolute', 'a/../b', 'a\\b', 'C:/outside'])('rejects an unsafe managed path: %s', (path) => {
    expect(() => safePackPath(path)).toThrow('invalid pack path')
  })

  it('does not silently fall back from a corrupt lock to an old manifest', async () => {
    await put(LOCK_FILENAME, '{')
    await put('pack-manifest.json', JSON.stringify({ resources: [] }))
    await expect(readPackLock(directory)).rejects.toThrow()
  })

  it('merges a newer copied update receipt without losing the rest of the installed modules', async () => {
    const saved = lock([resource('dbi', 'v1', 'DBI.nro'), resource('jksv', 'v1', 'JKSV.nro')])
    saved.updatedAt = '2026-12-01T00:00:00.000Z'
    saved.files['switch/DBI/DBI.nro'] = { module: 'dbi', sha256: sha256('old') }
    await writePackLock(directory, saved)
    await put('upgrade-manifest.json', JSON.stringify({ createdAt: '2026-12-02T00:00:00.000Z', resources: lock([resource('dbi', 'v2', 'DBI.nro')]).resources }))
    const updated = (await readPackLock(directory))!
    expect(updated.resources.map(resource => [resource.module, resource.release])).toEqual([['jksv', 'v1'], ['dbi', 'v2']])
    expect(updated.files['switch/DBI/DBI.nro']).toBeUndefined()
    expect(updated.hos).toBe('22.1.0')
  })
})

describe('installed upgrades', () => {
  it('updates one plugin, removes unchanged obsolete files, preserves configuration and unrelated files, and merges the lock', async () => {
    const previous = resource('dbi', 'v1', 'DBI.zip')
    const saved = lock([previous, resource('jksv', 'v1', 'JKSV.nro')])
    saved.files = {
      'switch/DBI/DBI.nro': { module: 'dbi', sha256: sha256('old') },
      'switch/DBI/old.bin': { module: 'dbi', sha256: sha256('obsolete') },
      'switch/DBI/dbi.config': { module: 'dbi', sha256: sha256('original settings') },
    }
    await put('switch/DBI/DBI.nro', 'old')
    await put('switch/DBI/old.bin', 'obsolete')
    await put('switch/DBI/dbi.config', 'personal settings')
    await put('Nintendo/game', 'game data')
    await put('switch/unmanaged.nro', 'unmanaged')
    await writePackLock(directory, saved)
    const zip = new AdmZip()
    zip.addFile('switch/DBI/DBI.nro', Buffer.from('new'))
    zip.addFile('switch/DBI/dbi.config', Buffer.from('upstream settings'))
    vi.mocked(downloadAsset).mockResolvedValue(zip.toBuffer())
    const backup = await applyInstalledUpgrade({ directory, lock: saved, modules: ['dbi'], resources: [resource('dbi', 'v2', 'DBI.zip')], bundle: oldBundle, updateCore: false, extensions: [] })
    expect(await readFile(join(directory, 'switch/DBI/DBI.nro'), 'utf8')).toBe('new')
    expect(await readFile(join(directory, 'switch/DBI/dbi.config'), 'utf8')).toBe('personal settings')
    expect(await readFile(join(directory, 'Nintendo/game'), 'utf8')).toBe('game data')
    expect(await readFile(join(directory, 'switch/unmanaged.nro'), 'utf8')).toBe('unmanaged')
    await expect(readFile(join(directory, 'switch/DBI/old.bin'))).rejects.toThrow()
    expect(await readFile(join(directory, backup, 'switch/DBI/DBI.nro'), 'utf8')).toBe('old')
    const next = (await readPackLock(directory))!
    expect(next.resources.map(resource => [resource.module, resource.release])).toEqual([['jksv', 'v1'], ['dbi', 'v2']])
    expect(next.hos).toBe('22.1.0')
  })

  it('migrates static boot entries to runtime patches without losing custom boot settings or other patches', async () => {
    await put('bootloader/hekate_ipl.ini', '[config]\nbootwait=8\n\n[Custom CFW]\npkg3=atmosphere/package3\nkip1patch=nosigchk,nogc\ncustom=1\n\n[Stock]\nstock=1\npkg3=atmosphere/package3\n')
    const saved = lock([resource('atmosphere', 'v1', 'atmosphere.zip')])
    const zip = new AdmZip()
    zip.addFile('atmosphere/package3', Buffer.from('new atmosphere'))
    vi.mocked(downloadAsset).mockResolvedValue(zip.toBuffer())
    await applyInstalledUpgrade({ directory, lock: saved, modules: ['atmosphere'], resources: [resource('atmosphere', 'v2', 'atmosphere.zip')], bundle: runtime, updateCore: true, extensions: [] })
    const boot = await readFile(join(directory, 'bootloader/hekate_ipl.ini'), 'utf8')
    expect(boot).toContain('bootwait=8')
    expect(boot).toContain('custom=1')
    expect(boot).toContain('kip1patch=nogc')
    expect(boot).not.toContain('nosigchk')
    expect(boot).toContain('stock=1')
    expect((await readPackLock(directory))!.hos).toBe('23.6.0')
  })

  it('refuses a modified managed binary before touching installed files', async () => {
    await put('switch/DBI/DBI.nro', 'user replacement')
    const saved = lock([resource('dbi', 'v1', 'DBI.nro', 'switch/DBI/DBI.nro')])
    saved.files['switch/DBI/DBI.nro'] = { module: 'dbi', sha256: sha256('old') }
    vi.mocked(downloadAsset).mockResolvedValue(Buffer.from('new'))
    await expect(applyInstalledUpgrade({ directory, lock: saved, modules: ['dbi'], resources: [resource('dbi', 'v2', 'DBI.nro', 'switch/DBI/DBI.nro')], updateCore: false, extensions: [] })).rejects.toThrow('locally modified file')
    expect(await readFile(join(directory, 'switch/DBI/DBI.nro'), 'utf8')).toBe('user replacement')
  })

  it('rolls back files and lock when cancelled during installation', async () => {
    await put('first.bin', 'old first')
    await put(LOCK_FILENAME, 'old lock')
    const controller = new AbortController()
    await expect(commitFiles(directory, new Map([
      ['first.bin', Buffer.from('new first')],
      ['new.bin', Buffer.from('new file')],
      [LOCK_FILENAME, Buffer.from('new lock')],
    ]), [], {
      signal: controller.signal,
      onProgress: (message) => {
        if (message === 'updating new.bin')
          controller.abort()
      },
    })).rejects.toThrow()
    expect(await readFile(join(directory, 'first.bin'), 'utf8')).toBe('old first')
    expect(await readFile(join(directory, LOCK_FILENAME), 'utf8')).toBe('old lock')
    await expect(readFile(join(directory, 'new.bin'))).rejects.toThrow()
  })

  it('rejects symlink destinations without touching their targets', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'atmosphere-up-outside-'))
    try {
      await writeFile(join(outside, 'file'), 'outside')
      await symlink(outside, join(directory, 'linked'))
      await expect(commitFiles(directory, new Map([['linked/file', Buffer.from('changed')]]), [])).rejects.toThrow('symlink')
      expect(await readFile(join(outside, 'file'), 'utf8')).toBe('outside')
    }
    finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})
