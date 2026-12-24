#pragma once
#include "WiFi.h"
class WiFiClientSecure : public WiFiClient { public: void setInsecure() { insecure = true; } void setCACertBundle(const uint8_t*, size_t) { insecure = false; } void setCACert(const char*) {} void setHandshakeTimeout(unsigned long) {} bool insecure = false; }; using NetworkClientSecure = WiFiClientSecure;
