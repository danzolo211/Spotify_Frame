#include "ota_core.h"

#include <assert.h>
#include <stdio.h>
#include <string>

using namespace graceframe::ota;

int main() {
  const std::string hash(64, 'a');
  auto body = [&](const char* seq, const char* length) {
    return std::string(ManifestHeader) + seq + "\n" + length + "\n" + hash + "\n";
  };
  Manifest result;
  auto parse = [&](const std::string& bytes) { return parseManifest(bytes.data(), bytes.size(), result); };
  assert(parse(body("17", "4096")));
  assert(result.sequence == 17 && result.size == 4096);
  assert(result.sha256[0] == 0xaa && result.sha256[31] == 0xaa);
  assert(parse(body("4294967295", "3145728")));
  assert(!parse(body("4294967296", "4096")));
  assert(!parse(body("01", "4096")));
  assert(!parse(body("0", "4096")));
  assert(!parse(body("17", "4095")));
  assert(!parse(body("17", "3145729")));
  assert(!parse(body("17", "4096") + "x"));
  auto corrupt = body("17", "4096");
  corrupt[corrupt.size() - 2] = 'Q';
  assert(!parse(corrupt));
  corrupt = body("17", "4096");
  corrupt.pop_back();
  assert(!parse(corrupt));

  Journal journal;
  assert(decideRelease(17, 17, journal) == ReleaseDecision::Current);
  assert(decideRelease(18, 17, journal) == ReleaseDecision::Install);
  journal.pending = 18;
  journal = recordRollback(journal, journal.pending);
  assert(journal.pending == 0 && journal.rejectedThrough == 18);
  assert(decideRelease(18, 17, journal) == ReleaseDecision::Rejected);
  assert(decideRelease(19, 17, journal) == ReleaseDecision::Install);
  puts("Compiled OTA parser and update journal checks passed.");
}
