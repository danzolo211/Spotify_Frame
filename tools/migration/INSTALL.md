# GraceFrame 2.0 Windows installation

Use the generated private **Install-GraceFrame.ps1** in the current user's
LocalAppData GraceFrame Maintenance folder. It includes the firmware, Portable
Python and esptool. It needs x64 Windows, the system's native ESP32 USB serial
driver, and 120 MiB of free space on the LocalAppData drive. The package and
backup contain private data.

1. Connect GraceFrame directly to this laptop with a data cable. Close serial
   monitors and unplug other ESP32 boards. Connect the laptop to GraceFrame's
   Wi-Fi network for the automatic post-install check.
2. In PowerShell run:

       & "$env:LOCALAPPDATA\GraceFrame\Maintenance\Install-GraceFrame.ps1"

3. Review the detected board and backup location, then type **INSTALL** at the
   prompt. Check the physical display, then play Spotify and send a remote note.
   Finish the [physical acceptance checklist](../../PHYSICAL_ACCEPTANCE.md)
   before enabling automatic updates.

The installer identifies the native Espressif USB port, checks the ESP32-S3
silicon and base MAC, verifies unencrypted 16 MiB flash, and reads the entire
flash twice. It verifies the backup before writing and checks the exact
partition table, a rollback-capable bootloader reference, LittleFS verse
markers, the active GraceFrame image and its firmware-only defaults. The reference is the Arduino
3.3.11 build used in the emulator tests. A different deployed layout, bootloader
or set of fallback values stops installation. NVS, LittleFS, the legacy app and
the bootloader are preserved byte for byte through USB readback. On first boot
the app records the compiled fallbacks in a separate NVS namespace.

The installer restarts the board after verifying the new app and OTA selector.
The post-install check compares the responding frame's base-MAC fingerprint to
the USB device, then checks the running version, scene and verse counts, the
fallback status and wireless trust. If it cannot connect on Wi-Fi, readback
verification still stands. Inspect the physical frame before accepting it.
Check the on-screen address or use **-FrameAddress** if mDNS is unavailable.
If native USB reset fails, enter bootloader mode with BOOT and RESET, then
rerun with **-RomMode**.

**-VerifyPackage** exercises the bundled Windows runtime and firmware integrity
without opening a device. **-Preflight** reads and verifies the backup and
compatibility without writing flash.

## Recover

Use the exact private recovery ZIP printed during installation:

    & "$env:LOCALAPPDATA\GraceFrame\Maintenance\Install-GraceFrame.ps1" -Recover "$backup"

Type **ROLLBACK** when prompted. To restore the exact full-flash snapshot,
including settings as of the backup, add **-Full** and type **RESTORE-FULL**.
Reconnect the original board and keep the backup even if the install fails.
The [migration reference](MIGRATION.md) covers the underlying checks.

## Wireless maintenance

The private migration image has the owner's P-256 public key and GitHub Pages
HTTPS trust. The signing key stays encrypted under LocalAppData. Only the
credential-free update image is eligible for wireless signing. See
[signed releases](../release/OTA.md).
