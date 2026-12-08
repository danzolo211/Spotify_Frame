# GraceFrame USB migration and recovery

For the packaged, one-command workflow, see [Windows installation](INSTALL.md).
The reference below documents the low-level tooling and recovery checks.

This is a private Windows USB workflow for the existing ESP32-S3 GraceFrame with a 16 MiB Arduino FFAT partition map. Package verification and synthetic tests run offline. USB commands are for a separately authorized maintenance session with the correct device physically present.

## Exact layout

The partition table at 0x8000 must match the Arduino ESP32 3.3.11 app3M_fat9M_16MB table byte for byte, including the table MD5 and erased padding. The build table is 0xC00 bytes. The device check also covers the rest of its 0x1000-byte sector.

| Entry | Type and subtype | Start | Bytes |
| --- | --- | --- | --- |
| nvs | data / 0x02 | 0x9000 | 0x5000 |
| otadata | data / 0x00 | 0xE000 | 0x2000 |
| app0 | app / 0x10 | 0x10000 | 0x300000 |
| app1 | app / 0x11 | 0x310000 | 0x300000 |
| ffat | data / 0x81 | 0x610000 | 0x9E0000 |
| coredump | data / 0x03 | 0xFF0000 | 0x10000 |

The local Desktop live_part.bin describes a 4 MiB SPIFFS map. The local partition.bin describes a different 16 MiB SPIFFS map. The older local littlefs.bin is 0x360000 bytes. These files may reflect earlier configurations. A physical device's layout is established by its verified USB readback. A layout mismatch stops migration before any flash write.

The tool recognizes stable ESP-IDF OTA selectors. An entirely erased selector identifies app0 on this no-factory layout. Migration writes the other slot and reads it back before updating the other selector sector. Its selection state is VALID so both rollback-enabled and ordinary legacy bootloaders can select it. Functional rollback is an explicit USB action. OTA slots retain their original geometry and future OTA remains subject to separate approval.

## Private package prerequisites

- Windows, Python 3.10 or newer, and esptool 5.3.1 for future USB commands. Offline verification uses the Python standard library.
- An owner-reviewed, standalone ESP32-S3 migration app for the approved board and bootloader with assets bundled in the app. The app must fit a 3 MiB slot including padding to the next 4 KiB sector. Use the matching build's generated partition binary and obtain both SHA-256 values from the reviewed build record.
- A reviewed digest of the compatible legacy bootloader's executable image, starting at flash address 0x0 and ending immediately after its appended image SHA-256. Region padding up to 0x8000 is excluded. Use the known compatible standalone bootloader artifact from independent build provenance. The legacy bootloader is checked against the private backup and is excluded from package payloads.
- Firmware review evidence tied to the app digest. On first boot the private migration build must persist compiled-only fallback values to the expected private NVS keys, preserve existing provisioned values, and keep a retryable state when persistence fails. Confirm all deployed integrations that rely on fallback values, including Wi-Fi, Spotify and remote notes where configured. Verify no destructive NVS initialization or filesystem formatting and confirm future secret-free firmware reads the provisioned values. Attach only the review's SHA-256 to the build record. Host tooling handles flash as opaque bytes and never reads credential fields.
- An access-restricted folder on encrypted local storage outside the repo and all sync folders. A migration app with compiled fallbacks and a raw flash recovery archive are sensitive. Keep them local to the authorized owner. Keep the package hash through a trusted channel so the package can be authenticated before extracting or running its scripts. Archive manifests detect corruption and compare recorded hashes.

From tools/migration, supply paths and digests from the private build review. All variable names below are placeholders for values established in the maintenance session.

    py -B graceframe_migration.py package --app $app --app-sha256 $appHash --partitions $table --partitions-sha256 $tableHash --legacy-bootloader-sha256 $bootHash --review-sha256 $reviewHash --output $package
    py -B graceframe_migration.py verify-package $package

The single ZIP includes the reviewed app, partition reference, guide, tooling and manifest. It excludes the personal recovery archive, bootloader, source secrets, loose assets, device configuration and filesystem images. Share neither the ZIP nor the raw backup if the migration app carries fallbacks. Run the offline checks before any maintenance session.

## Maintenance session

Independently establish the Windows USB device instance ID and ESP32-S3 base/eFuse MAC for the correct physical frame. Windows Device Manager shows the device instance under Properties and Details. Record a COM port bound to that instance while the intended board alone is connected. Enter ROM download mode manually using the board's BOOT and RESET controls. The tool checks the USB instance, chip, base MAC, actual flash capacity and flash security. It holds one serial connection per operation and leaves the frame in download mode.

From the authenticated package's extracted folder, set the path to the private recovery ZIP and the independently verified identity. Use the same identity for every USB command.

    $target = @('--port', $port, '--usb-instance', $usbInstance, '--mac', $baseMac, '--recovery', $privateRecoveryZip)
    py -B graceframe_migration.py backup @target
    py -B graceframe_migration.py verify-backup $privateRecoveryZip
    py -B graceframe_migration.py migrate @target --package $package

Backup issues two independent reads from 0 through 0xFFFFFF and compares their exact lengths, bytes and SHA-256. Only one verified 16 MiB image is written to the private archive. Migration verifies that archive again and matches all current flash bytes to it. If the app ran between backup and migration and changed flash, take a fresh backup under a new name while remaining in download mode.

Migration changes the inactive app's used sectors and one OTA selector sector. It checks the entire flash again against the plan before reporting success. NVS, FFAT, the previous app slot, the bootloader, the partition table and all other bytes must match the snapshot at this pre-boot point. An interrupted or failed operation must be resolved in download mode before a manual reset.

After a successful comparison, release BOOT and manually reset. Confirm the firmware's documented, secret-free NVS provisioning status and exercise Wi-Fi, Spotify, remote notes, the frame display and its control app. Reboot again and recheck those integrations. Keep the private baseline until physical acceptance and recovery evidence are recorded. Repeat USB backup only with a fresh filename. Future OTA depends on verified persistent provisioning, release artifact compatibility, and explicit rollout authorization.

## Recovery

First re-enter ROM download mode and verify the private recovery archive offline.

    py -B graceframe_migration.py verify-backup $privateRecoveryZip
    py -B graceframe_migration.py rollback @target

Selector rollback is the normal return to the original app. It checks that the bootloader region, exact partition sector and original app slot still match and restores the changed selector sector. It preserves current NVS and FFAT, including credentials provisioned by the migration boot. If no selector sector differs, verify success before manually resetting into the original app. If the migration stopped during the app write and the selector is still original, this path leaves the original slot bootable. A fresh migration then requires the original full flash to be restored first.

If selector rollback stops, the partition layout was damaged, or the exact old state is required, use the full restore with the same independently verified physical frame and archive.

    py -B graceframe_migration.py restore @target

Full restore replaces every flash byte, including settings and files changed since backup. It uses the snapshot as stored, preserves bootloader header settings, and reads the entire device back before reporting success. Keep the frame in download mode on failure and retry full restore with the same archive and identity. After success, manually reset and validate the original integrations. Use the same hardware and USB interface that produced the snapshot.

## Offline verification

From tools/migration run the standard library test suite. Tests use synthetic images and a simulated flash transport. They require neither esptool nor a COM port and create no files.

    py -B -m unittest discover -v

[Espressif OTA selector documentation](https://docs.espressif.com/projects/esp-idf/en/v5.5.2/esp32s3/api-reference/system/ota.html) · [esptool v5.3.1](https://github.com/espressif/esptool/tree/v5.3.1)
