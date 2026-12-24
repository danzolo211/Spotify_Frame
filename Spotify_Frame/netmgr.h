#pragma once
#include <Arduino.h>

enum NetStart : uint8_t {
  NET_UP,      // joined
  NET_LATER,   // we know a network, it just is not answering: keep going, keep trying
  NET_SETUP    // nothing to join, or the password typed in setup was wrong
};
NetStart netConnect();          // saved creds first, then secrets.h; 20s each
void netRetry();                // the next known network, without waiting for it
uint32_t netRescueAfterMs();    // how long to be alone before offering setup again
void netPortal(uint32_t forMs); // captive-portal setup; restarts on save, or after forMs (0 = never)
void netTimeMdns();    // NTP (timezone from config.h) + graceframe.local
void netReannounce();  // re-publish graceframe.local after a Wi-Fi reconnect
void netForgetWifi();  // clear saved Wi-Fi + arm the setup portal for next boot
