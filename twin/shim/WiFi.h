#pragma once
#include "twin.h"
enum { WL_IDLE_STATUS, WL_NO_SSID_AVAIL, WL_CONNECTED = 3, WL_CONNECT_FAILED, WL_DISCONNECTED = 6 }; enum { WIFI_SCAN_FAILED = -2, WIFI_SCAN_RUNNING = -1 }; enum { WIFI_OFF, WIFI_STA, WIFI_AP, WIFI_AP_STA };
struct IPAddress { uint8_t b[4] = {192, 168, 4, 1}; String toString() const { char s[20]; snprintf(s, 20, "%d.%d.%d.%d", b[0], b[1], b[2], b[3]); return s; } };
struct WiFiT { void mode(int) {} void persistent(bool) {} void setSleep(bool) {} void setAutoReconnect(bool) {} void begin(const char* s, const char* p); int status(); void reconnect(); void disconnect(bool = false, bool = false) {}
  IPAddress localIP() { return {{192, 168, 1, 77}}; } IPAddress softAPIP() { return {}; } String SSID(); String SSID(int) { return "Twin Wi-Fi"; } int RSSI() { return -55; } void softAP(const char*, const char* = nullptr, int = 1, int = 0, int = 4); int scanNetworks(bool = false) { return 1; } int scanComplete() { return 1; } int RSSI(int) { return -55; } void scanDelete() {} String macAddress() { return "02:00:00:00:00:01"; } bool softAPdisconnect(bool = false) { return true; } };
extern WiFiT WiFi;
class WiFiClient : public Stream { public: std::string buf; size_t pos = 0; int available() override { return buf.size() - pos; } int read() override { return pos < buf.size() ? (uint8_t)buf[pos++] : -1; } int peek() override { return pos < buf.size() ? (uint8_t)buf[pos] : -1; } size_t write(uint8_t) override { return 1; } using Print::write; bool connected() { return pos < buf.size(); } void stop() {} void setTimeout(uint32_t) {} };
