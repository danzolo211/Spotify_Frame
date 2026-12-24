#include "crypt.h"

#include <mbedtls/ecdsa.h>
#include <mbedtls/ecp.h>
#include <mbedtls/gcm.h>
#include <mbedtls/hkdf.h>
#include <mbedtls/md.h>

static const char DIGITS[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

String b64url(const uint8_t* p, size_t n) {
  String out;
  out.reserve(n * 4 / 3 + 4);
  for (size_t i = 0; i < n; i += 3) {
    const uint32_t v = p[i] << 16 | (i + 1 < n ? p[i + 1] << 8 : 0) | (i + 2 < n ? p[i + 2] : 0);
    out += DIGITS[v >> 18];
    out += DIGITS[v >> 12 & 63];
    if (i + 1 < n) out += DIGITS[v >> 6 & 63];
    if (i + 2 < n) out += DIGITS[v & 63];
  }
  return out;
}

bool unb64url(const char* s, size_t n, std::vector<uint8_t>& out) {
  out.clear();
  if (n % 4 == 1) return false;
  out.reserve(n * 3 / 4 + 1);
  uint32_t v = 0;
  int bits = 0;
  for (size_t i = 0; i < n; i++) {
    const char c = s[i];
    int d = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26
          : c >= '0' && c <= '9' ? c - '0' + 52 : c == '-' ? 62 : c == '_' ? 63 : -1;
    if (d < 0) return false;
    v = v << 6 | d;
    if ((bits += 6) >= 8) { bits -= 8; out.push_back(v >> bits & 255); }
  }
  return true;
}

static int entropy(void*, unsigned char* p, size_t n) { esp_fill_random(p, n); return 0; }

bool derive(const uint8_t key[32], const char* info, uint8_t* out, size_t n) {
  static const char salt[] = "graceframe/1";
  return mbedtls_hkdf(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const uint8_t*)salt, sizeof salt - 1,
                      key, 32, (const uint8_t*)info, strlen(info), out, n) == 0;
}

bool seal(const uint8_t key[32], const uint8_t* p, size_t n, std::vector<uint8_t>& box) {
  box.resize(13 + n + 16);
  box[0] = 1;
  esp_fill_random(&box[1], 12);
  mbedtls_gcm_context c;
  mbedtls_gcm_init(&c);
  const bool ok = !mbedtls_gcm_setkey(&c, MBEDTLS_CIPHER_ID_AES, key, 256) &&
                  !mbedtls_gcm_crypt_and_tag(&c, MBEDTLS_GCM_ENCRYPT, n, &box[1], 12, nullptr, 0, p, &box[13], 16, &box[13 + n]);
  mbedtls_gcm_free(&c);
  return ok;
}

bool unseal(const uint8_t key[32], const uint8_t* box, size_t n, std::vector<uint8_t>& out) {
  if (n < 30 || box[0] != 1) return false;
  out.resize(n - 29);
  mbedtls_gcm_context c;
  mbedtls_gcm_init(&c);
  const bool ok = !mbedtls_gcm_setkey(&c, MBEDTLS_CIPHER_ID_AES, key, 256) &&
                  !mbedtls_gcm_auth_decrypt(&c, out.size(), box + 1, 12, nullptr, 0, box + n - 16, 16, box + 13, out.data());
  mbedtls_gcm_free(&c);
  return ok;
}

struct Curve {
  mbedtls_ecp_group g;
  mbedtls_ecp_point q;
  mbedtls_mpi d, r, s;
  bool ok;
  Curve() {
    mbedtls_ecp_group_init(&g); mbedtls_ecp_point_init(&q);
    mbedtls_mpi_init(&d); mbedtls_mpi_init(&r); mbedtls_mpi_init(&s);
    ok = !mbedtls_ecp_group_load(&g, MBEDTLS_ECP_DP_SECP256R1);
  }
  ~Curve() {
    mbedtls_mpi_free(&s); mbedtls_mpi_free(&r); mbedtls_mpi_free(&d);
    mbedtls_ecp_point_free(&q); mbedtls_ecp_group_free(&g);
  }
};

bool makeSigner(uint8_t priv[32]) {
  Curve c;
  return c.ok && !mbedtls_ecp_gen_privkey(&c.g, &c.d, entropy, nullptr) && !mbedtls_mpi_write_binary(&c.d, priv, 32);
}

bool signerPublic(const uint8_t priv[32], uint8_t pub[65]) {
  Curve c;
  size_t n = 0;
  return c.ok && !mbedtls_mpi_read_binary(&c.d, priv, 32) && !mbedtls_ecp_mul(&c.g, &c.q, &c.d, &c.g.G, entropy, nullptr) &&
         !mbedtls_ecp_point_write_binary(&c.g, &c.q, MBEDTLS_ECP_PF_UNCOMPRESSED, &n, pub, 65) && n == 65;
}

String vapidToken(const uint8_t priv[32], const String& audience, uint32_t expires, const char* subject) {
  static const char head[] = "{\"typ\":\"JWT\",\"alg\":\"ES256\"}";
  const String claims = "{\"aud\":\"" + audience + "\",\"exp\":" + String(expires) + ",\"sub\":\"" + subject + "\"}";
  const String body = b64url((const uint8_t*)head, sizeof head - 1) + "." + b64url((const uint8_t*)claims.c_str(), claims.length());
  uint8_t digest[32], sig[64];
  Curve c;
  if (!c.ok || mbedtls_md(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const uint8_t*)body.c_str(), body.length(), digest) ||
      mbedtls_mpi_read_binary(&c.d, priv, 32) || mbedtls_ecdsa_sign(&c.g, &c.r, &c.s, &c.d, digest, 32, entropy, nullptr) ||
      mbedtls_mpi_write_binary(&c.r, sig, 32) || mbedtls_mpi_write_binary(&c.s, sig + 32, 32)) return "";
  return body + "." + b64url(sig, 64);
}
