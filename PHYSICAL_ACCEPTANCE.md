# GraceFrame 2.0 acceptance

Complete this checklist on the intended 400 × 300 frame before publishing a wireless release. Record the firmware digest, release sequence, board and panel identifiers, date, and photos or video of the key screens. Keep credentials and backups in private storage.

## Before USB

- Review the native-rendered artwork and the day and night verse samples. Review phone layouts at a narrow viewport.
- Record the starting software version and a photo of the old screen. Connect the intended frame and run the [Windows installer](tools/migration/INSTALL.md).
- Review the installer summary before approving. It identifies the ESP32-S3, verifies two identical full-flash reads, and checks the actual bootloader and layout. Record the private recovery archive path and digest. Stop on any mismatch.
- Record the visible preferences, favorites, and configured integrations. Check their behavior again after a physical cold boot, with secrets omitted from evidence.

## First boot and everyday use

- Check Wi-Fi and local access, then disconnect the access point briefly and verify that the frame reconnects and the app recovers. Verify remote access from an independent network using the existing note sender.
- Review each artwork on glass at the normal viewing distance. Check the longest day and night verses, minimum-size glyphs, accents, references, polarity, alignment, and gutter clearance in bright and low light.
- Send a short note, a multiline note with emoji, and a note near the fit limit. Check the app preview against the glass, including the signature. Verify rejection leaves the draft intact. Check history after reload and make sure relay acceptance and actual frame activity remain distinguishable.
- Play, pause, resume, and rapidly skip tracks. Check album artwork, title and artist, elapsed time, progress, and live lyric changes. Look for ghosting, edge flashes, leftover glyphs, missing progress, and unrelated regions pulsing.
- Check quiet hours and the transition out of them, a special date, verse selection, favorites, and every saved preference. Power-cycle and confirm persistence, including the original credentials and remote link.

## Update and recovery

- Use a private staging channel on a spare matching board for destructive interruption tests. Rehearse restoration from a backup and validate the recovered version and data.
- Exercise manual staging and installation, automatic maintenance when enabled, and the idle deferral while music or a note is active. Verify version, progress, and trial status.
- Test unavailable or interrupted downloads, bad signatures, truncated images, incorrect hashes, older releases, and an update that fails trial health. The last usable app and its artwork must remain available.
- Cut power during the download and again during trial boot on the staging board. After recovery, verify the last usable app, stored preferences and favorites, and a subsequent successful staged update. Record the previous and running version in each case.
- On the deployed frame, keep the verified private full-flash backup and finish a cold boot, smoke test, and rollback readiness check during the migration visit. Follow the [USB migration and recovery guide](tools/migration/MIGRATION.md).

Record physical acceptance for the exact artifact offered by the channel. Owner approval is required before making an OTA release available.
