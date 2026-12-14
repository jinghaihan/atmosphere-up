# HOS 23.0.x patch resources

Last checked: **2026-12-14**.

HOS 23.0.0 and 23.0.1 now select official Atmosphere `1.12.1`, build
`6b0c077b4`. This replaces the previous 23.0.0 / 1.12.0 bundle and removes
the HOS selector's `high risk` hint. Other historical HOS mappings are unchanged.

## Provenance

| Field | Value |
| --- | --- |
| Publisher | THZoria |
| Source | [AtmoPackVanilla 4.1.0](https://github.com/THZoria/AtmoPackVanilla/releases/tag/4.1.0) |
| Original filename | `AtmoPack-Vanilla_Latest.zip` |
| Download | [Original asset](https://github.com/THZoria/AtmoPackVanilla/releases/download/4.1.0/AtmoPack-Vanilla_Latest.zip) |
| Original size | 39,213,916 bytes |
| Original SHA-256 | `9d023fed623cf8fecb4924e9a16451aa4225d84147972b15c1c3fed036d3690e` |
| Stored HOS 23.0.0 file | [sigpatches-hos-23.0.0-ams-1.12.1.zip](archives/sigpatches-hos-23.0.0-ams-1.12.1.zip) |
| Stored HOS 23.0.1 file | [sigpatches-hos-23.0.1-ams-1.12.1.zip](archives/sigpatches-hos-23.0.1-ams-1.12.1.zip) |
| Stored size, each | 121,700 bytes |
| Stored SHA-256, each | `d8c8bc634fcccb415247626ba77e74c9251eb23f2c0a63986448b53793be2bc7` |
| Contents, each | 418 IPS files and `bootloader/patches.ini` with 85 sections |

The source pack advertises Atmosphere 1.12.3 / HOS 23.6.0, but its patch
resources still contain the matching 1.12.1 Loader entry and HOS 23.0.0 FS
sections. The pack's title is not evidence that these patches support a newer
Loader or FS. Only the verified 23.0.x / 1.12.1 pair is enabled here.

All upstream IPS payloads under `atmosphere/exefs_patches/` and
`atmosphere/kip_patches/`, including historical entries, are preserved unchanged.
The full patch table is also unchanged. Applications, boot configuration,
payloads, and description files are excluded. The prepared ZIPs use sorted paths
and fixed timestamps, and require no older bundle or runtime merge.

## Build evidence

- The [official Atmosphere 1.12.1 release](https://github.com/Atmosphere-NX/Atmosphere/releases/tag/1.12.1)
  supplies build `6b0c077b4`.
- Extracting the Loader KIP from that release's `atmosphere/package3` gives
  SHA-256 `fbbb8e067b699940631bb3aff640b7064260f9d2062aa54714b16215753f9fe0`.
  This matches the source IPS filename and `[LOADER:FBBB8E067B699940]` section.
- The [patch publisher's HOS 23.0.1 explanation](https://gbatemp.net/threads/sigpatches-for-atmosphere-hekate-fss0-fusee-package3.571543/page-375)
  says Nintendo system modules did not change between 23.0.0 and 23.0.1.
  Both HOS entries therefore use byte-identical prepared archives.
- Source archive CRCs, asset size and SHA-256, prepared archive CRCs, IPS record
  structure, and byte-for-byte equality of all selected payloads were checked.
  No console boot or gameplay test has been performed.

## Previous risk reports

The earlier warning concerned the selected resources and modules, rather than
HOS 23.0.0 alone:

| Previous issue | Published follow-up |
| --- | --- |
| Atmosphere 1.12.0 did not intercept the new DNS resolver commands | [1.12.1](https://github.com/Atmosphere-NX/Atmosphere/releases/tag/1.12.1) added c-ares interception and redesigned the browser memory patches; [issue 2863](https://github.com/Atmosphere-NX/Atmosphere/issues/2863) is closed |
| Mission Control v0.15.2 lacked explicit 23.0.x support | [v0.16.0](https://github.com/ndeadly/MissionControl/releases/tag/v0.16.0) added support; these HOS mappings now select [v0.16.2](https://github.com/ndeadly/MissionControl/releases/tag/v0.16.2), including the later Bluetooth patch fixes |
| Horizon OC 2.5.1 had yellow-screen reports with Atmosphere 1.12.0 | [2.6.0-rel](https://github.com/Horizon-OC/Horizon-OC/releases/tag/2.6.0-rel) adapted to 1.12.1; [issue 114](https://github.com/Horizon-OC/Horizon-OC/issues/114) is closed |

Horizon OC still resolves latest, currently `2.6.2`, whose notes say its Loader
was rebuilt for the latest Atmosphere. Its `ams_ver.txt` still says `1.11.2`, so
that file is stale and is not used as an installation gate. Selecting latest
does not establish that its replacement Loader works with every older bundle;
this combination has not been tested on hardware.

Hekate resolves latest, currently `v6.5.6`. The exact 23.0.1 firmware release
and its `Firmware.23.0.1.zip` asset were checked without downloading the firmware.
Other optional modules retain their existing resolvers. Removal of the old
warning is not a guarantee against bans or unrelated module incompatibilities.

For the newer HOS target, see [HOS 23.6.0 resource status](hos-23.6.0.md).
