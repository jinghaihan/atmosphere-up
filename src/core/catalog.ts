import { globSync } from 'tinyglobby'
import { compare } from 'verkit'
import manifest from '../../assets/sigpatches/manifest.json'

export interface Bundle {
  id: string
  labels: { hos: string, atmosphere: string }
  atmosphereTag: string
  patchMode?: 'sys-patch'
  file?: string
  sha256?: string
  bytes?: number
  ips?: number
  sources: {
    file: string
    page: string
    download: string
    publisher: string | null
    sha256: string
    bytes: number
  }[]
  notes: string[]
}

export function getBundles(): Bundle[] {
  return [...manifest.bundles].sort((a, b) => compare(b.labels.hos, a.labels.hos)) as Bundle[]
}

export function getBundlePath(bundle: Bundle): string {
  if (!bundle.file)
    throw new Error(`HOS ${bundle.labels.hos} uses Sys Patch instead of a bundled static patch archive.`)

  const [path] = globSync(
    [
      `../assets/sigpatches/${bundle.file}`,
      `../../assets/sigpatches/${bundle.file}`,
    ],
    {
      cwd: new URL('.', import.meta.url),
      absolute: true,
      expandDirectories: false,
    },
  )

  if (path)
    return path

  throw new Error('Bundled sigpatch resources are missing. Reinstall atmosphere-up.')
}
