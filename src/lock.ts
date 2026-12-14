import type { Bundle } from './core/catalog'
import type { InstalledResource } from './core/install'
import type { ConfiguredExtension } from './types'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'pathe'
import { glob } from 'tinyglobby'
import { VERSION } from './constants'
import { sha256 } from './utils'

export const LOCK_FILENAME = 'atmosphere-up.lock.json'

export interface LockedResource {
  module: string
  release: string
  page: string
  asset: string
  url?: string
  sha256: string
  assetId?: number
  updatedAt?: string
  size?: number
  target?: string
  directory?: string
  paths?: string[]
}

interface LockedExtension {
  name: string
  repository: string
  releaseTag?: string
  assets: { name: string, flags?: string, pattern?: boolean, target?: string, directory?: string }[]
}

export interface PackLock {
  lockfileVersion: 1
  generatorVersion: string
  updatedAt?: string
  hos?: string
  atmosphere?: string
  patchMode?: string
  resources: LockedResource[]
  files: Record<string, { module: string, sha256: string }>
  extensions: LockedExtension[]
}

export function lockResource({ resource, sha256 }: InstalledResource): LockedResource {
  return {
    module: resource.module,
    release: resource.release,
    page: resource.page,
    asset: resource.asset.name,
    url: resource.asset.browser_download_url,
    sha256,
    assetId: resource.asset.id,
    updatedAt: resource.asset.updated_at,
    size: resource.asset.size,
    target: resource.target,
    directory: resource.directory,
    paths: resource.paths,
  }
}

export function lockExtensions(extensions: ConfiguredExtension[]): LockedExtension[] {
  return extensions.map(extension => ({
    ...extension,
    assets: extension.assets.map(asset => ({
      ...asset,
      name: asset.name instanceof RegExp ? asset.name.source : asset.name,
      pattern: asset.name instanceof RegExp || undefined,
      flags: asset.name instanceof RegExp ? asset.name.flags : undefined,
    })),
  }))
}

export function restoreExtensions(extensions: LockedExtension[]): ConfiguredExtension[] {
  return extensions.map(extension => ({
    ...extension,
    assets: extension.assets.map(({ pattern, flags, ...asset }) => ({
      ...asset,
      name: pattern ? new RegExp(asset.name, flags) : asset.name,
    })),
  }))
}

export function safePackPath(path: string): string {
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..') || /^[a-z]:/i.test(path))
    throw new Error(`invalid pack path: ${path}`)

  return path
}

export async function snapshotPack(directory: string, { bundle, downloads, extensions = [], extra }: {
  bundle?: Bundle
  downloads: InstalledResource[]
  extensions?: ConfiguredExtension[]
  extra?: string
}): Promise<PackLock> {
  const owners = new Map<string, string>()
  for (const { resource, files } of downloads) {
    for (const path of files)
      owners.set(safePackPath(path), resource.module)
  }

  if (extra) {
    for (const path of await glob('**/*', { cwd: extra, onlyFiles: true, dot: true }))
      owners.set(path, 'extra')
  }

  const files: PackLock['files'] = {}
  for (const path of (await glob('**/*', { cwd: directory, onlyFiles: true, dot: true })).sort()) {
    if (isManifest(path))
      continue

    safePackPath(path)
    const module = owners.get(path)
      ?? (path === 'atmosphere/reboot_payload.bin'
        ? 'hekate'
        : path.endsWith('.ips') || path === 'bootloader/patches.ini' ? 'sigpatches' : 'defaults')
    files[path] = { module, sha256: sha256(await readFile(join(directory, path))) }
  }

  return {
    lockfileVersion: 1,
    generatorVersion: VERSION,
    updatedAt: new Date().toISOString(),
    hos: bundle?.labels.hos,
    atmosphere: bundle?.labels.atmosphere,
    patchMode: bundle?.patchMode ?? (bundle ? 'static' : undefined),
    resources: downloads.map(lockResource),
    files,
    extensions: lockExtensions(extensions),
  }
}

export async function writePackLock(directory: string, lock: PackLock): Promise<void> {
  await writeFile(join(directory, LOCK_FILENAME), `${JSON.stringify(lock, null, 2)}\n`)
}

export async function readPackLock(directory: string): Promise<PackLock | undefined> {
  const contents = await readOptionalJson(join(directory, LOCK_FILENAME))
  if (contents) {
    if (contents.lockfileVersion !== 1 || !Array.isArray(contents.resources) || !contents.files || !Array.isArray(contents.extensions))
      throw new Error(`invalid or unsupported ${LOCK_FILENAME}`)

    validateResources(contents.resources)
    for (const [path, file] of Object.entries(contents.files)) {
      safePackPath(path)
      if (!file || typeof file !== 'object' || !('module' in file) || typeof file.module !== 'string' || !('sha256' in file) || typeof file.sha256 !== 'string')
        throw new Error(`invalid lock entry: ${path}`)
    }
    const lock = contents as unknown as PackLock
    const receipt = await readOptionalJson(join(directory, 'upgrade-manifest.json'))
    return receipt && isNewerReceipt(receipt, lock.updatedAt) ? mergeUpgradeReceipt(lock, receipt) : lock
  }

  const full = await readOptionalJson(join(directory, 'pack-manifest.json'))
  const receipt = await readOptionalJson(join(directory, 'upgrade-manifest.json'))
  const manifest = full ?? receipt
  if (!manifest)
    return

  validateResources(manifest.resources)
  const sigpatches = manifest.sigpatches as { mode?: string } | undefined
  const lock: PackLock = {
    lockfileVersion: 1,
    generatorVersion: VERSION,
    updatedAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : undefined,
    hos: typeof manifest.hos === 'string' ? manifest.hos : undefined,
    atmosphere: typeof manifest.atmosphere === 'string' ? manifest.atmosphere : undefined,
    patchMode: sigpatches?.mode,
    resources: manifest.resources as LockedResource[],
    files: {},
    extensions: [],
  }
  return full && receipt && isNewerReceipt(receipt, lock.updatedAt) ? mergeUpgradeReceipt(lock, receipt) : lock
}

function isNewerReceipt(receipt: Record<string, unknown>, updatedAt?: string): boolean {
  return typeof receipt.createdAt === 'string' && Date.parse(receipt.createdAt) > Date.parse(updatedAt || '1970-01-01')
}

function mergeUpgradeReceipt(lock: PackLock, receipt: Record<string, unknown>): PackLock {
  validateResources(receipt.resources)
  const modules = new Set(receipt.resources.map(resource => resource.module))
  const updatesCore = modules.has('atmosphere')
  return {
    ...lock,
    updatedAt: receipt.createdAt as string,
    ...(updatesCore && typeof receipt.hos === 'string' ? { hos: receipt.hos, atmosphere: receipt.resources.find(resource => resource.module === 'atmosphere')?.release, patchMode: typeof receipt.patchMode === 'string' ? receipt.patchMode : lock.patchMode } : {}),
    resources: [...lock.resources.filter(resource => !modules.has(resource.module)), ...receipt.resources],
    // A copied update pack identifies resources, but not the final installed bytes.
    files: Object.fromEntries(Object.entries(lock.files).filter(([, file]) => !modules.has(file.module))),
  }
}

function validateResources(value: unknown): asserts value is LockedResource[] {
  if (!Array.isArray(value) || !value.every(resource => resource && ['module', 'release', 'asset', 'sha256'].every(key => typeof resource[key] === 'string')))
    throw new Error('invalid installed resource manifest')
}

async function readOptionalJson(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`invalid manifest: ${path}`)
    return value
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error
  }
}

export function isManifest(path: string): boolean {
  return [LOCK_FILENAME, 'pack-manifest.json', 'upgrade-manifest.json'].includes(path)
}
