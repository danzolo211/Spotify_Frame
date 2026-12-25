#pragma once
// The line between the frame and the two phones.
//
// Two public ntfy servers carry sealed envelopes and nothing else. Whoever sends uses
// the first that answers, and everybody looks in both. The frame makes one secret,
// shows it once as a QR code on its own glass, and everything is encrypted with
// keys derived from it. The relays see random topic names, sizes and times.
//
//   key     = 32 random bytes, in NVS
//   down    = "gf" + HKDF(key, "down topic")      phones write, the frame reads
//   up      = "gf" + HKDF(key, "up topic")        the frame writes, phones read
//   message = base64url(sealed(id[8] | part | parts | data))
//   payload = '{' JSON, or 'G' + a moment exactly as moments.cpp stores it
//
// Networking happens on its own task, so a slow relay never holds up the
// picture or a lyric. The main loop only takes finished payloads off a queue.
#include <Arduino.h>
#include <vector>

struct Arrival {
  std::vector<uint8_t> data;   // empty for a bookmark
  String cursor;               // everything up to here has been handed over
};

void relayBegin();
bool relayHealthy();                    // the relay has answered since power-on
uint32_t relayQuietForS();              // seconds since it last did
bool relayTake(Arrival& a);
void relayCommit(const String& cursor); // remember it across a power cut
void relayTell(const String& json);
void relayTellItem(const char* id, std::vector<uint8_t>&& item);
size_t relayWaiting();
String relayKeyText();                  // only for drawing the pairing code
void relayNewKey();                     // forget every phone; restart afterwards

enum PushTo : uint8_t { PUSH_HER, PUSH_HIM };
bool pushSubscribe(PushTo who, const String& endpoint);   // "" to stop
bool pushOn(PushTo who);
void pushKnock(PushTo who);             // no words, only "something is there"
String pushPublicKey();
