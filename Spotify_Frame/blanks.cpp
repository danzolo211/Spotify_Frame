#include "blanks.h"
// In a file of its own so that no other file's compiler can see the zeros and
// decide for itself what they will always be.
[[gnu::used]] extern const Blanks blanks = {"GF-BLANKS-V1", {}, 0, {}, {}, {}, {}, {}, {}, {}, {}, {}};
static_assert(sizeof(Blanks) == 2084, "tools/install/blanks.py has the same table");
