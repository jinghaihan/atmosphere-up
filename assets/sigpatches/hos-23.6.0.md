# HOS 23.5.0 and 23.6.0 runtime patch resources

Last checked: **2026-12-14**. Both HOS versions are selectable in the CLI,
including through `--version`.

| HOS | Official Atmosphere | Build | Mission Control | Optional firmware asset |
| --- | --- | --- | --- | --- |
| 23.5.0 | [1.12.2](https://github.com/Atmosphere-NX/Atmosphere/releases/tag/1.12.2) | `4e3f37038` | [v0.16.1](https://github.com/ndeadly/MissionControl/releases/tag/v0.16.1) | `Firmware.23.5.0.zip`, 340,474,472 bytes |
| 23.6.0 | [1.12.3](https://github.com/Atmosphere-NX/Atmosphere/releases/tag/1.12.3) | `5a18bc2f0` | [v0.16.2](https://github.com/ndeadly/MissionControl/releases/tag/v0.16.2) | `Firmware.23.6.0.zip`, 340,509,800 bytes |

Mission Control's release notes explicitly support the corresponding HOS, and
both ZIP asset names match the resolver. Exact firmware tags and asset metadata
were checked; firmware ZIPs were not downloaded.

## Runtime patch mechanism

[Sys Patch](https://github.com/impeeza/sys-patch/tree/v1.6.3.0) applies patches
on boot. Its README explicitly describes handling Loader changes, including
silent Atmosphere rebuilds, without a separate static Loader IPS for each build.
This project already included the service as a core module before these changes.

Both entries now set `patchMode: sys-patch`. They do not have a static archive,
and neither an older archive nor an empty placeholder ZIP is substituted.
Other core modules retain their latest-release resolvers.

The reference [AtmoPackVanilla 4.1.0 release](https://github.com/THZoria/AtmoPackVanilla/releases/tag/4.1.0)
advertises HOS 23.6.0 and contains:

- `atmosphere/contents/420000000000000B/exefs.nsp`;
- `atmosphere/contents/420000000000000B/flags/boot2.flag`;
- a V2 package3 boot entry without `kip1patch=nosigchk`.

These files and the boot configuration were inspected inside the release ZIP.
Its original SHA-256 is
`9d023fed623cf8fecb4924e9a16451aa4225d84147972b15c1c3fed036d3690e`.
The older static patch files in that pack do not establish support for newer
Loaders, but their age does not imply that the pack lacks runtime patching.

## Service provenance

| Field | Value |
| --- | --- |
| Release checked | [Sys Patch v1.6.3.0](https://github.com/impeeza/sys-patch/releases/tag/v1.6.3.0) |
| Original asset | `sys-patch-v1.6.3.0.zip` |
| Size | 177,416 bytes |
| SHA-256 | `089ecb8c951fbfdf892123e229dda7a3412633faddcab7a5f67b261bee945b81` |

The service ZIP was downloaded and checked for size, SHA-256, CRC integrity,
`exefs.nsp`, and its startup flag. The resolver continues to use the latest
published Sys Patch release; generated pack manifests record the actual version
and downloaded asset digest. The source metadata above records the checked
release rather than pinning all future downloads to that service version.

Full builds include the runtime service automatically. Atmosphere and sigpatches
upgrades for these entries also include it as a dependency, along with boot
configuration that removes the static `nosigchk` requirement. Hekate and Horizon
OC upgrades use the same runtime boot settings and include the service so they
cannot restore a dependency on an unavailable static patch table. Stock boot
settings and other shipped network defaults are preserved.

## Other core resources and limitations

[Hekate v6.5.6](https://github.com/CTCaer/hekate/releases/tag/v6.5.6) explicitly
supports HOS 23.6.0. The corrected Atmosphere 1.12.3 asset is
`atmosphere-1.12.3-master-5a18bc2f0+hbl-2.4.5+hbmenu-3.6.1.zip`,
SHA-256 `1620efbe44ac8a5544457fbfdf77f4aedb15fc24f11b8893ad0c16dc5ad52146`.
Its release notes describe a same-release replacement that fixes non-exFAT
emuMMC booting. Use the replacement build, not the earlier asset.

Horizon OC still resolves latest, currently `2.6.2`, and its `dist.zip` matches
the existing resolver. Lockpick RCM's latest checked release, `v2.0.1`, explicitly
mentions 23.0.0 rather than 23.6.0; this does not add a compatibility gate.
Optional modules continue to follow the existing selection rules.

Automated checks cover resource resolution, required dependency inclusion,
directory and ZIP assembly, and CFW/Stock boot settings. These are package
assembly checks, not console boot tests or proof that every runtime patch matches
on every hardware configuration. Hardware testing and on-console patch log
verification have not been performed.

A real HOS 23.6.0 core assembly also completed with official Atmosphere 1.12.3
build `5a18bc2f0`, Hekate v6.5.6, and Sys Patch v1.6.3.0. All five downloaded
assets passed their size and digest checks. The output contained the runtime
service and startup flag, preserved Stock settings, and had no static `nosigchk`
boot requirement. Optional modules and firmware were excluded from this check.
