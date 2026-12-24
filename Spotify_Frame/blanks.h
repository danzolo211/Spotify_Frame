#ifndef GRACEFRAME_BLANKS_H   // not "pragma once": the build sees this file at two paths
#define GRACEFRAME_BLANKS_H
// The firmware file in firmware/ is one build for everyone. Everything private or
// particular to one frame is left blank in it, in this one block, and the
// installer fills the block in on the owner's computer (tools/install/blanks.py,
// which has the same table). So the program that was tested is the program that is
// installed, no compiler is needed, and no secret is ever in the repository.
//
// An update for the air is the same file filled in without the private half.
#include <stddef.h>
#include <stdint.h>

struct Blanks {
  char magic[16];
  char marker[112];       // GRACEFRAME-OTA-<MODE>:<sha256>;
  uint32_t sequence;      // 0 until filled in
  char version[28];
  char base[160];         // where updates are published
  char key[256];          // the owner's public key, PEM
  char bootloader[68];    // SHA-256 of this frame's own first 32 KB
  char wifiSsid[36], wifiPass[68], spId[68], spSecret[68], spRefresh[1200];
};
extern const Blanks blanks;
#endif
