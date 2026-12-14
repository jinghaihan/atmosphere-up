import type { ConfiguredExtension, TaskOptions } from '../types'
import type { Bundle } from './catalog'
import type { InstalledResource } from './install'
import type { Resource } from './plan'
import { copyFile, cp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'pathe'
import { PACK_DEFAULTS } from '../constants'
import { resolveConfiguredExtensions } from '../extensions/configured'
import { snapshotPack, writePackLock } from '../lock'
import { configureSysPatchBootEntries, sha256 } from '../utils'
import { extractArchive } from './archive'
import { getBundlePath } from './catalog'
import { installResources } from './install'
import { writeOutput } from './output'

export interface BuildOptions extends TaskOptions {
  bundle: Bundle
  resources: Resource[]
  directory: string
  replace?: boolean
  pack?: boolean
  extra?: string
  extensions?: ConfiguredExtension[]
  onCoreReady?: () => Promise<Resource[]>
  onExtensionsReady?: () => Promise<Resource[]>
}

export async function buildPack({ bundle, resources, directory, replace = false, pack = false, extra, extensions = [], ...task }: BuildOptions): Promise<void> {
  const { signal, onProgress } = task
  const installed: InstalledResource[] = []

  await writeOutput({
    ...task,
    directory,
    replace,
    pack,
    extra,
    finalize: async staging => writePackLock(staging, await snapshotPack(staging, { bundle, downloads: installed, extensions, extra })),
    populate: async (staging) => {
      const sigpatches = bundle.patchMode === 'sys-patch' ? undefined : await readFile(getBundlePath(bundle))
      if (sigpatches && sha256(sigpatches) !== bundle.sha256)
        throw new Error(`SHA-256 mismatch for bundled sigpatches: ${bundle.id}.`)

      const downloads = await installResources(resources, staging, task)

      signal?.throwIfAborted()
      if (sigpatches) {
        onProgress?.(`integrating sigpatches for Atmosphere ${bundle.labels.atmosphere}`)
        await extractArchive(sigpatches, staging)
      }

      signal?.throwIfAborted()
      onProgress?.('applying Atmosphere, Hekate, and overlay settings')
      await cp(PACK_DEFAULTS, staging, { recursive: true })

      if (bundle.patchMode === 'sys-patch') {
        const path = join(staging, 'bootloader/hekate_ipl.ini')
        await writeFile(path, configureSysPatchBootEntries(await readFile(path, 'utf8')))
      }

      signal?.throwIfAborted()
      onProgress?.('setting Hekate reboot payload')
      // Return to Hekate after a reboot to retain the selected package3 boot settings.
      await copyFile(join(staging, 'payload.bin'), join(staging, 'atmosphere/reboot_payload.bin'))

      signal?.throwIfAborted()
      const optional = await task.onCoreReady?.() ?? []

      signal?.throwIfAborted()
      downloads.push(...await installResources(optional, staging, task))

      const configured = await resolveConfiguredExtensions(extensions, task)
      downloads.push(...await installResources(configured, staging, task))

      signal?.throwIfAborted()
      const firmware = await task.onExtensionsReady?.() ?? []

      signal?.throwIfAborted()
      downloads.push(...await installResources(firmware, staging, task))
      installed.push(...downloads)

      signal?.throwIfAborted()
      onProgress?.('writing pack manifest')
      await writeFile(
        join(staging, 'pack-manifest.json'),
        `${JSON.stringify({
          hos: bundle.labels.hos,
          atmosphere: bundle.labels.atmosphere,
          createdAt: new Date().toISOString(),
          sigpatches: {
            id: bundle.id,
            mode: bundle.patchMode ?? 'static',
            sha256: bundle.sha256,
            sources: bundle.sources,
          },
          resources: downloads.map(({ resource, sha256 }) => ({
            module: resource.module,
            release: resource.release,
            page: resource.page,
            asset: resource.asset.name,
            url: resource.asset.browser_download_url,
            sha256,
          })),
        }, null, 2)}\n`,
      )
    },
  })
}
