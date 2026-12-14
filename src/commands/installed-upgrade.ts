import type { Bundle } from '../core'
import type { PackLock } from '../lock'
import type { GroupPromptGroup } from '../prompts'
import type { Options } from '../types'
import process from 'node:process'
import * as p from '@clack/prompts'
import c from 'ansis'
import tildify from 'tildify'
import { getBundles } from '../core'
import { resolveFirmware } from '../firmware'
import { restoreExtensions } from '../lock'
import { promptGroupedMultiSelect } from '../prompts'
import { getModuleGroups, resolveUpgradeResources } from '../upgrade'
import { applyInstalledUpgrade } from '../upgrade/apply'
import { CORE_UPGRADE_MODULES, describeVersions, moduleChanged } from '../upgrade/installed-plan'

export async function runInstalledUpgrade(config: Options, lock: PackLock): Promise<void> {
  const directory = config.cwd || process.cwd()
  const controller = new AbortController()
  const spinner = p.spinner({ onCancel: () => controller.abort(), cancelMessage: 'cancelling upgrade' })
  const task = { signal: controller.signal, onProgress: (message: string) => spinner.message(c.cyan(message)) }
  const cancelled = (value: unknown) => {
    if (value === null || p.isCancel(value)) {
      controller.abort()
      controller.signal.throwIfAborted()
    }
  }
  const installed = [...new Set(lock.resources.map(resource => resource.module))]
  const hasCore = installed.includes('atmosphere')
  const extensions = [...new Map([
    ...restoreExtensions(lock.extensions),
    ...config.extensions ?? [],
  ].map(extension => [extension.name, extension])).values()]
  const options = Object.values(getModuleGroups(extensions)).flat()
  const labels = new Map(options.map(option => [option.value, option.label || option.value]))
  labels.set('firmware', 'Firmware files')
  for (const module of installed) {
    if (module !== 'firmware' && !labels.has(module))
      throw new Error(`missing extension configuration for installed module: ${module}. add its source to atmosphere-up.config.ts`)
  }

  try {
    const bundles = getBundles()
    let bundle = bundles.find(bundle => bundle.labels.hos === (config.version ?? lock.hos))
    if (config.version && !bundle)
      throw new Error(`unsupported HOS version: ${config.version}`)
    if (!config.version && hasCore) {
      const value = await p.select({
        message: 'select target HOS',
        options: bundles.map(item => ({
          value: item,
          label: item.labels.hos,
          hint: `atmosphere ${item.labels.atmosphere}${item.labels.hos === lock.hos ? ' · current' : ''}`,
        })),
        initialValue: bundle ?? bundles[0],
        signal: controller.signal,
      })
      cancelled(value)
      bundle = value as Bundle
    }
    if (!bundle && (hasCore || installed.includes('mission-control')))
      throw new Error('cannot determine the installed HOS. supply --version <hos>')

    const modules = [...new Set([...installed.filter(module => module !== 'firmware'), ...hasCore ? ['atmosphere', 'hekate', 'sys-patch'] : []])]
    const resolve = async (bundle?: Bundle) => {
      spinner.start(c.cyan('checking installed modules for updates'))
      if (process.stdin.isTTY)
        process.stdin.setRawMode(false)
      const resources = await resolveUpgradeResources(modules, { ...task, bundle, extensions })
      spinner.stop(c.green('update check complete'))
      return resources
    }
    let resources = await resolve(bundle)
    const core = new Set(CORE_UPGRADE_MODULES)
    if (bundle?.labels.hos !== lock.hos && installed.includes('mission-control'))
      core.add('mission-control')
    const coreModules = modules.filter(module => core.has(module))
    const targetChanged = Boolean(hasCore && bundle?.labels.hos !== lock.hos)
    const coreChanged = hasCore && (targetChanged || coreModules.some(module => moduleChanged(module, resources, lock)))
    const groups: GroupPromptGroup<string>[] = []

    if (coreChanged) {
      groups.push({
        id: 'core',
        label: 'core modules',
        atomic: true,
        hint: targetChanged ? `HOS ${lock.hos} → ${bundle!.labels.hos}` : `HOS ${lock.hos}`,
        items: coreModules.filter(module => resources.some(resource => resource.module === module)).map(module => ({
          id: module,
          label: labels.get(module)!,
          hint: describeVersions(module, resources, lock),
          value: module,
        })),
      })
    }

    for (const module of installed) {
      if (module === 'firmware' || (hasCore && core.has(module)) || !moduleChanged(module, resources, lock))
        continue
      groups.push({
        id: module,
        label: labels.get(module)!,
        hint: describeVersions(module, resources, lock),
        atomic: true,
        items: [{ id: module, label: labels.get(module)!, hint: describeVersions(module, resources, lock), value: module }],
      })
    }

    if (installed.includes('firmware') && config.firmware !== false && targetChanged) {
      groups.push({
        id: 'firmware',
        label: 'Firmware files',
        hint: `HOS ${lock.hos} → ${bundle!.labels.hos} · requires core modules`,
        atomic: true,
        requires: 'core',
        items: [{ id: 'firmware', label: 'Firmware files', hint: 'download only; console firmware installation is separate', value: 'firmware' }],
      })
    }

    if (!groups.length) {
      p.outro(c.green('all installed modules are up to date'))
      return
    }

    const selection = await promptGroupedMultiSelect(groups, {
      signal: controller.signal,
    })
    cancelled(selection)
    const selected = new Set(selection!)
    const updateCore = Boolean(coreChanged && coreModules.some(module => selected.has(module)))
    if (!selected.size) {
      p.outro(c.green('no updates selected; files unchanged'))
      return
    }

    if (targetChanged && !updateCore) {
      bundle = bundles.find(bundle => bundle.labels.hos === lock.hos)
      if (!bundle)
        throw new Error(`cannot check plugins for unsupported installed HOS ${lock.hos}`)
      resources = await resolve(bundle)
    }

    if (selected.has('firmware')) {
      if (!updateCore)
        throw new Error('firmware files require the core update to be selected')
      spinner.start(c.cyan('resolving firmware files'))
      resources.push(await resolveFirmware(bundle!.labels.hos, task))
      spinner.stop(c.green('firmware files resolved'))
    }

    // Add missing services required by the accepted updates, never unrelated plugins.
    if ([...selected].some(module => ['fps-locker', 'reverse-nx-rt', 'status-monitor', 'status-monitor-deux'].includes(module)) && !installed.includes('salty-nx'))
      selected.add('salty-nx')
    if (selected.has('sys-clk-overlay-ultrahand') && !installed.includes('horizon-oc') && !installed.includes('sys-clk'))
      selected.add('sys-clk')
    if (selected.has('hekate') || selected.has('horizon-oc') || (selected.has('atmosphere') && bundle?.patchMode === 'sys-patch'))
      selected.add('sys-patch')
    const added = [...selected].filter(module => !installed.includes(module))
    if (added.length)
      p.note(added.map(module => labels.get(module) || module).join('\n'), 'required modules included')
    const downloads = resources.filter(resource => selected.has(resource.module))
    const missing = [...selected].filter(module => !resources.some(resource => resource.module === module) && module !== 'sigpatches')
    if (missing.length)
      throw new Error(`cannot resolve installed modules: ${missing.join(', ')}`)

    spinner.start(c.cyan('downloading selected updates'))
    if (process.stdin.isTTY)
      process.stdin.setRawMode(false)
    const backup = await applyInstalledUpgrade({
      ...task,
      directory,
      lock,
      modules: [...selected],
      resources: downloads,
      bundle,
      updateCore,
      extensions,
    })
    spinner.stop(c.green('selected updates installed'))
    p.note(`${tildify(directory)}/${backup}\nuser configuration and unrelated files preserved`, 'backup')
    if (updateCore && targetChanged)
      p.log.info(`pack prepared for HOS ${bundle!.labels.hos}; console firmware installation is separate`)
    p.outro(c.green('upgrade complete · atmosphere-up.lock.json updated'))
  }
  catch (error) {
    if (controller.signal.aborted) {
      spinner.stop('upgrade cancelled')
      p.cancel('cancelled; installed changes rolled back')
      process.exitCode = 130
      return
    }
    spinner.error('upgrade failed; installed changes rolled back')
    throw error
  }
}
