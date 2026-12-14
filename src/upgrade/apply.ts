import type { Bundle } from '../core/catalog'
import type { Resource } from '../core/plan'
import type { PackLock } from '../lock'
import type { ConfiguredExtension, TaskOptions } from '../types'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'pathe'
import { VERSION } from '../constants'
import { LOCK_FILENAME, lockExtensions, readPackLock, safePackPath } from '../lock'
import { configureHorizonOcBootEntries, configureSysPatchBootEntries, sha256 } from '../utils'
import { buildUpgradePack } from './build'

export interface ApplyUpgradeOptions extends TaskOptions {
  directory: string
  lock: PackLock
  modules: string[]
  resources: Resource[]
  bundle?: Bundle
  updateCore: boolean
  extensions: ConfiguredExtension[]
}

export async function applyInstalledUpgrade({ directory, lock, modules, resources, bundle, updateCore, extensions, ...task }: ApplyUpgradeOptions): Promise<string> {
  directory = await realpath(directory)
  const temporary = await mkdtemp(join(tmpdir(), 'atmosphere-up-'))
  try {
    const staging = join(temporary, 'pack')
    await buildUpgradePack({ ...task, modules, resources, bundle, directory: staging, writeLock: true })
    const staged = (await readPackLock(staging))!
    const changed = new Set([...modules, ...resources.map(resource => resource.module)])
    if (updateCore)
      changed.add('sigpatches')

    const next: PackLock = {
      ...lock,
      generatorVersion: VERSION,
      updatedAt: new Date().toISOString(),
      ...(updateCore ? { hos: bundle!.labels.hos, atmosphere: bundle!.labels.atmosphere, patchMode: bundle!.patchMode ?? 'static' } : {}),
      resources: [...lock.resources.filter(resource => !changed.has(resource.module)), ...staged.resources],
      files: { ...lock.files },
      extensions: lockExtensions(extensions),
    }
    const writes = new Map<string, Uint8Array>()
    const deletes: string[] = []

    for (const [path, file] of Object.entries(staged.files)) {
      const old = lock.files[path]
      const existing = await readTarget(directory, path)
      if (existing) {
        if (old?.module === 'extra' || (old && !['defaults', 'sigpatches'].includes(old.module) && !changed.has(old.module)))
          continue
        if (isConfiguration(path)) {
          // Retain user settings while updating only the required boot options.
          if (path !== 'bootloader/hekate_ipl.ini' || !modules.some(module => ['atmosphere', 'hekate', 'horizon-oc'].includes(module)))
            continue
          let boot = new TextDecoder().decode(existing)
          if (next.patchMode === 'sys-patch' || modules.includes('hekate') || modules.includes('horizon-oc'))
            boot = configureSysPatchBootEntries(boot)
          if (modules.includes('horizon-oc'))
            boot = configureHorizonOcBootEntries(boot)
          const data = new TextEncoder().encode(boot)
          if (sha256(data) !== sha256(existing))
            writes.set(path, data)
          next.files[path] = { ...file, sha256: sha256(data) }
          continue
        }
        if (old && sha256(existing) !== old.sha256)
          throw new Error(`locally modified file: ${path}. move it aside before upgrading this module`)
      }
      const data = await readFile(join(staging, path))
      if (!existing || sha256(existing) !== sha256(data))
        writes.set(path, data)
      next.files[path] = file
    }

    for (const [path, file] of Object.entries(lock.files)) {
      if (!changed.has(file.module) || staged.files[path] || isConfiguration(path))
        continue
      const existing = await readTarget(directory, path)
      if (!existing || sha256(existing) === file.sha256) {
        if (existing)
          deletes.push(path)
        delete next.files[path]
      }
    }

    writes.set(LOCK_FILENAME, encodeJson(next))
    writes.set('pack-manifest.json', encodeJson({
      hos: next.hos,
      atmosphere: next.atmosphere,
      createdAt: new Date().toISOString(),
      sigpatches: { mode: next.patchMode },
      resources: next.resources,
    }))
    task.signal?.throwIfAborted()
    task.onProgress?.('backing up replaced files')
    return await commitFiles(directory, writes, deletes, task)
  }
  finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

function isConfiguration(path: string): boolean {
  return path.startsWith('config/') || path.startsWith('atmosphere/config/') || path.startsWith('atmosphere/hosts/')
    || /\.(?:ini|json|config|conf|toml|yaml|yml)$/i.test(path) || /\/toolbox\.json$/i.test(path)
}

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`)
}

async function targetPath(directory: string, path: string): Promise<string> {
  safePackPath(path)
  let current = directory
  for (const part of path.split('/')) {
    current = join(current, part)
    try {
      const stat = await lstat(current)
      if (stat.isSymbolicLink())
        throw new Error(`refusing to follow a symlink: ${path}`)
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error
    }
  }
  return current
}

async function readTarget(directory: string, path: string): Promise<Uint8Array | undefined> {
  const target = await targetPath(directory, path)
  try {
    return await readFile(target)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error
  }
}

async function replaceFile(directory: string, path: string, data: Uint8Array): Promise<void> {
  const target = await targetPath(directory, path)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.atmosphere-up-${randomUUID()}`
  try {
    await writeFile(temporary, data)
    await rename(temporary, target)
  }
  finally {
    await rm(temporary, { force: true })
  }
}

export async function commitFiles(directory: string, writes: Map<string, Uint8Array>, deletes: string[], { signal, onProgress }: TaskOptions = {}): Promise<string> {
  const paths = [...new Set([...writes.keys(), ...deletes])]
  const originals = new Map<string, Uint8Array | undefined>()
  // Validate all destinations before creating a backup or changing any file.
  for (const path of paths)
    originals.set(path, await readTarget(directory, path))

  const relativeBackup = `.atmosphere-up-backups/${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`
  const backup = await targetPath(directory, relativeBackup)
  await mkdir(backup, { recursive: true })
  for (const [path, data] of originals) {
    signal?.throwIfAborted()
    if (data) {
      const destination = join(backup, path)
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, data)
    }
  }
  await writeFile(join(backup, 'transaction.json'), encodeJson({ status: 'pending', writes: [...writes.keys()], deletes }))
  const touched: string[] = []
  try {
    for (const path of paths) {
      signal?.throwIfAborted()
      onProgress?.(`updating ${path}`)
      touched.push(path)
      const data = writes.get(path)
      if (data)
        await replaceFile(directory, path, data)
      else
        await rm(await targetPath(directory, path), { force: true })
    }
    await writeFile(join(backup, 'transaction.json'), encodeJson({ status: 'complete', writes: [...writes.keys()], deletes }))
  }
  catch (error) {
    // Roll back even after Ctrl+C; the old lock and files remain a matched set.
    for (const path of touched.reverse()) {
      const data = originals.get(path)
      if (data)
        await replaceFile(directory, path, data)
      else
        await rm(await targetPath(directory, path), { force: true })
    }
    await writeFile(join(backup, 'transaction.json'), encodeJson({ status: 'rolled back', writes: [...writes.keys()], deletes }))
    throw error
  }
  return relativeBackup
}
