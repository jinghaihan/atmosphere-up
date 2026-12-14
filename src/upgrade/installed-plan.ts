import type { Resource } from '../core/plan'
import type { PackLock } from '../lock'

export const CORE_UPGRADE_MODULES = ['atmosphere', 'hekate', 'sys-patch', 'sigpatches', 'horizon-oc']

export function resourceChanged(resource: Resource, lock: PackLock): boolean {
  const previous = lock.resources.find(item => item.module === resource.module && item.asset === resource.asset.name)
  if (!previous || previous.release !== resource.release)
    return true

  const asset = resource.asset
  return Boolean(
    (previous.url && asset.browser_download_url && previous.url !== asset.browser_download_url)
    || (Object.keys(lock.files).length && (previous.target !== resource.target || previous.directory !== resource.directory || JSON.stringify(previous.paths) !== JSON.stringify(resource.paths)))
    || (previous.assetId !== undefined && asset.id !== undefined && previous.assetId !== asset.id)
    || (previous.updatedAt && asset.updated_at && previous.updatedAt !== asset.updated_at)
    || (previous.size !== undefined && asset.size !== undefined && previous.size !== asset.size)
    || (asset.digest?.startsWith('sha256:') && asset.digest.slice(7) !== previous.sha256),
  )
}

export function moduleChanged(module: string, resources: Resource[], lock: PackLock): boolean {
  const next = resources.filter(resource => resource.module === module)
  const previous = lock.resources.filter(resource => resource.module === module)
  return next.length !== previous.length || next.some(resource => resourceChanged(resource, lock))
}

export function describeVersions(module: string, resources: Resource[], lock: PackLock): string {
  const before = [...new Set(lock.resources.filter(resource => resource.module === module).map(resource => resource.release))].join(', ') || 'not installed'
  const after = [...new Set(resources.filter(resource => resource.module === module).map(resource => resource.release))].join(', ')
  return before === after ? `${before} (updated assets)` : `${before} → ${after}`
}
