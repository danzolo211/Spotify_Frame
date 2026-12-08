# GraceFrame wireless maintenance

Still's signed-manifest and inactive-slot workflow is the base for this implementation. The trial health check and rollback journal follow the same approach as LiveRadar. GraceFrame keeps its two existing application slots and LittleFS/NVS layout. The firmware image carries a matching artwork library and companion app. When an update switches slots, all three switch together. Verses, favorites, network configuration, owner settings, and migration fallbacks remain on their existing storage.

## Installed trust and signing on this laptop

The private Windows installer pins the owner key and the GitHub Pages directory
`https://danzolo211.github.io/Spotify_Frame/ota/`. The encrypted key and its
Windows DPAPI-protected password are in the current user's LocalAppData
GraceFrame Maintenance folder. Use the same Windows account for signing. Keep
the folder private and make a secure recovery copy of the signing material
before relying on remote maintenance. Use the same public key, CA, installed
bootloader reference, and endpoint when preparing future release builds.

For the build staged on this laptop, supply the accepted artifact to
`tools/release/Sign-GraceFrame.ps1 -App APP_BIN -Partitions PARTITIONS_BIN
-Acceptance ACCEPTANCE_JSON -Output NEW_OUTPUT_DIRECTORY`. It unlocks the key
for the local signing command. The acceptance gate and publisher approval still
apply. Sequence 1 belongs to the private migration app, so the first public
update uses sequence 2 or higher.

## Build the review candidate

Use Arduino ESP32 core 3.3.11 and the same GraceFrame libraries as the current sketch. The expected board options are `esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=default`. Use an isolated build output. From the project root:

    python -B tools/release/graceframe_release.py prepare --output build/ota/include
    $include = (Resolve-Path build/ota/include).Path
    arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=default --build-path build/firmware --build-property "compiler.cpp.extra_flags=-I`"$include`"" Spotify_Frame

The default bundle carries assets and keeps wireless installation disabled. For signing tooling only, install `cryptography` with `python -m pip install -r tools/release/requirements.txt`. The release build uses an empty or absent ignored `secrets.h`. The compiler rejects configured fallback values in staging and release apps.

## Qualify the hardware and private migration

1. Follow [USB migration and recovery](../migration/MIGRATION.md). Establish the exact partition sector and rollback-capable legacy bootloader. Keep the two matching full-flash reads from the same physical unit. USB preflight compares the executable bootloader digest; OTA runtime also compares the entire original `0x0000–0x7fff` readback, including padding.
2. Use a private P-256 signing key and a dedicated HTTPS directory, with a trusted public CA certificate for its hostname. Keep the key outside the repo and off the static host. Use a separate key and private static directory for staging. The existing Pages site can serve release files after approval. The board requires direct HTTPS GET with Content-Length and no redirect.
3. Run `prepare --mode migration --sequence N --version VERSION --base HTTPS_DIRECTORY/ --ca CA_PEM --public-key PUBLIC_PEM --bootloader-region BOOTLOADER_READBACK --output BUILD_INCLUDE`. Supply existing firmware-only fallbacks through the ignored `secrets.h` in the private migration build. Package it with the exact partition build, signed-off provisioning review, and compatible bootloader executable hash as the migration guide describes. The installer stops before writing if the hardware doesn't match. The private migration image is ineligible for OTA signing.

## Stage, verify, and sign

1. Use the same arguments with `--mode staging` and the private staging key and directory. Compile. `sign --staging` outputs a staging manifest and image for the private staging board. Use the [physical acceptance checklist](../../PHYSICAL_ACCEPTANCE.md) to exercise rollback and interruption recovery.
2. Prepare `--mode release` with a strictly increasing sequence and rebuild without private fallbacks. Verify the binary on the qualified board. Record the exact app SHA-256 and sequence in an acceptance JSON with `physical_pass`, `owner_approved`, and an `evidence` reference.
3. Sign locally:

       python -B tools/release/graceframe_release.py sign --build BUILD_INCLUDE/build.json --partitions PARTITIONS_BIN --app APP_BIN --acceptance ACCEPTANCE_JSON --key PRIVATE_PEM --output NEW_OUTPUT_DIRECTORY

   Signing verifies the standalone ESP32 image, partition table, build identity, acceptance and public key. It produces `firmware-N.bin`, `manifest.sig` and `manifest.txt`. Keep immutable versioned binary URLs and promote the manifest/signature together after upload verification. Do this only after owner approval. Use the corresponding standalone note sender and preview script together when updating the Pages site.

## Install and recover

On the local app (or over an owner-controlled private VPN), tap **Check for updates** to download and verify, then **Install update** to switch slots. If **Install updates automatically** is enabled, the frame checks periodically and starts staged updates while it is idle during waking hours. This lets an approved release reach the frame when the owner is away. The app reports the installed version, download progress, restart and trial results.

A failed or cancelled download leaves the running slot selected. If the new app fails to boot or the trial times out, the bootloader restores the prior slot and its companion app and artwork. If neither the previous slot nor wireless management is available, use the verified USB recovery archive. Advance the sequence for a corrected release after a failed trial. A production rollout requires physical evidence regardless of the offline checks.
