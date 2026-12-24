#pragma once
// The small amount of cryptography the frame needs, on mbedTLS.
#include <Arduino.h>
#include <vector>

String b64url(const uint8_t* p, size_t n);
bool unb64url(const char* s, size_t n, std::vector<uint8_t>& out);

// HKDF-SHA256 with the fixed salt "graceframe/1".
bool derive(const uint8_t key[32], const char* info, uint8_t* out, size_t n);

// AES-256-GCM. A sealed box is: version 1, a 12-byte nonce, ciphertext, 16-byte tag.
bool seal(const uint8_t key[32], const uint8_t* p, size_t n, std::vector<uint8_t>& box);
bool unseal(const uint8_t key[32], const uint8_t* box, size_t n, std::vector<uint8_t>& out);

// P-256, for Web Push (RFC 8292).
bool makeSigner(uint8_t priv[32]);
bool signerPublic(const uint8_t priv[32], uint8_t pub[65]);
String vapidToken(const uint8_t priv[32], const String& audience, uint32_t expires, const char* subject);
