import type { TaskOptions } from '../types'
import type { Resource } from './plan'
import { Buffer } from 'node:buffer'
import { mkdir, writeFile } from 'node:fs/promises'
import AdmZip from 'adm-zip'
import { dirname, join } from 'pathe'
import { downloadAsset } from '../download'
import { safePackPath } from '../lock'
import { formatDownloadProgress, sha256 } from '../utils'
import { extractArchive } from './archive'

export interface InstalledResource {
  resource: Resource
  sha256: string
  files: string[]
}

export async function installResources(resources: Resource[], directory: string, { signal, onProgress }: TaskOptions = {}) {
  const downloads: InstalledResource[] = []

  for (const [index, resource] of resources.entries()) {
    signal?.throwIfAborted()
    if (resource.target)
      safePackPath(resource.target)
    if (resource.directory)
      safePackPath(resource.directory)

    const label = `${resource.module} [${index + 1}/${resources.length}]`
    onProgress?.(`downloading ${label} · ${formatDownloadProgress(0, resource.asset.size)}`)
    const data = await downloadAsset(resource.asset, {
      signal,
      onProgress: received => onProgress?.(`downloading ${label} · ${formatDownloadProgress(received, resource.asset.size)}`),
    })

    signal?.throwIfAborted()
    if (resource.target) {
      onProgress?.(`installing ${label}`)
      const target = join(directory, resource.target)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, data)
    }
    else {
      onProgress?.(`extracting ${label}`)
      await extractArchive(data, join(directory, resource.directory || ''), resource.paths)
    }

    signal?.throwIfAborted()
    if (resource.configure) {
      onProgress?.(`configuring ${label}`)
      await resource.configure(directory)
    }

    const files = resource.target
      ? [resource.target]
      : new AdmZip(Buffer.from(data)).getEntries().filter(entry => !entry.isDirectory && (!resource.paths || resource.paths.some(path => entry.entryName === path || entry.entryName.startsWith(path.endsWith('/') ? path : `${path}/`)))).map(entry => join(resource.directory || '', entry.entryName))

    downloads.push({ resource, sha256: sha256(data), files })
  }

  return downloads
}
