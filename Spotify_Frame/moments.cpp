#include "moments.h"

#include <LittleFS.h>
#include <esp_heap_caps.h>

static Moment* table = nullptr;
static int count = 0;
static const char DIR_ITEMS[] = "/gf/i";
static const size_t ITEM_MAX = REEL_MAX_PACKED + 4096;
static const size_t STORE_MAX = 7000000;   // of a 10 MB partition the verses also live on

struct Header { char magic[4]; uint16_t entry, n; uint32_t sum; };

static uint32_t sumOf(const Moment* m, int n) {
  uint32_t h = 2166136261u;
  const uint8_t* p = (const uint8_t*)m;
  for (size_t i = 0; i < size_t(n) * sizeof(Moment); i++) h = (h ^ p[i]) * 16777619u;
  return h;
}

static String fileOf(const char* id) { return String(DIR_ITEMS) + "/" + id + ".m"; }

bool momentIdOk(const char* id) {
  if (!id || strlen(id) != 11) return false;
  for (const char* p = id; *p; p++) if (!isalnum((unsigned char)*p) && *p != '-' && *p != '_') return false;
  return true;
}

int momentsCount() { return count; }
Moment* momentAt(int i) { return i >= 0 && i < count ? &table[i] : nullptr; }
Moment* momentById(const char* id) {
  for (int i = 0; i < count; i++) if (!strncmp(table[i].id, id, sizeof table[i].id)) return &table[i];
  return nullptr;
}

bool momentsSave() {
  if (!table) return false;
  File f = LittleFS.open("/gf/table.new", "w");
  if (!f) return false;
  Header h = {{'G', 'F', 'M', '1'}, sizeof(Moment), uint16_t(count), sumOf(table, count)};
  const size_t body = size_t(count) * sizeof(Moment);
  const bool ok = f.write((const uint8_t*)&h, sizeof h) == sizeof h && f.write((const uint8_t*)table, body) == body;
  f.close();
  // Read the size back: a full disk shows up here, not in write().
  File c = LittleFS.open("/gf/table.new", "r");
  const bool whole = c && c.size() == sizeof h + body;
  c.close();
  return ok && whole && LittleFS.rename("/gf/table.new", "/gf/table");
}

// The JSON part of an item, checked and turned into a table row.
static const char* describe(const uint8_t* item, size_t n, Moment& m, size_t& reelAt) {
  if (n < 24 || n > ITEM_MAX) return "size";
  const size_t meta = item[0] | item[1] << 8;
  if (meta < 2 || meta > 2048 || meta + 2 + 18 > n) return "header";
  JsonDocument d;
  if (deserializeJson(d, (const char*)item + 2, meta, DeserializationOption::NestingLimit(3))) return "header";
  const char* id = d["id"] | "";
  const char* kind = d["k"] | "";
  if (!momentIdOk(id) || strlen(kind) < 1 || strlen(kind) >= sizeof m.kind) return "header";
  for (const char* p = kind; *p; p++) if (!isalnum((unsigned char)*p)) return "header";
  memset(&m, 0, sizeof m);
  strcpy(m.id, id);
  strcpy(m.kind, kind);
  m.made = d["m"] | 0u;
  m.show = d["s"] | 0u;
  m.hold = constrain((int)(d["h"] | 240), 1, 1440);
  if (d["n"] | false) m.flags |= M_NIGHT;
  const char* text = d["x"] | "";
  size_t k = 0;
  while (text[k] && k < sizeof m.text - 1) { m.text[k] = (uint8_t)text[k] < 32 ? ' ' : text[k]; k++; }
  while (k && text[k] && ((uint8_t)text[k] & 0xC0) == 0x80) k--;    // never split a character
  m.text[k] = 0;
  reelAt = 2 + meta;
  return nullptr;
}

size_t momentsBytes() {
  size_t n = 0;
  File d = LittleFS.open(DIR_ITEMS);
  for (File f = d ? d.openNextFile() : File(); f; f = d.openNextFile()) n += (f.size() + 4095) & ~size_t(4095);
  return n;
}

static void rebuild() {
  count = 0;
  File d = LittleFS.open(DIR_ITEMS);
  std::vector<uint8_t> item;
  for (File f = d ? d.openNextFile() : File(); f && count < MOMENTS_MAX; f = d.openNextFile()) {
    if (f.size() > ITEM_MAX) continue;
    item.resize(f.size());
    size_t at;
    if (f.read(item.data(), item.size()) != item.size() || describe(item.data(), item.size(), table[count], at)) continue;
    // Their history went with the table. Say they were shown, so a hundred old
    // notes do not all play again.
    table[count].shown = table[count].show ? table[count].show : table[count].made;
    if (!table[count].shown) table[count].shown = 1;
    count++;
  }
  std::sort(table, table + count, [](const Moment& a, const Moment& b) { return a.made < b.made; });
  momentsSave();
  Serial.printf("moments: rebuilt the table from %d files\n", count);
}

bool momentsBegin() {
  if (!table) table = (Moment*)ps_malloc(sizeof(Moment) * MOMENTS_MAX);
  if (!table) return false;
  memset(table, 0, sizeof(Moment) * MOMENTS_MAX);
  count = 0;
  LittleFS.mkdir("/gf");
  LittleFS.mkdir(DIR_ITEMS);
  File f = LittleFS.open("/gf/table", "r");
  Header h = {};
  bool ok = f && f.read((uint8_t*)&h, sizeof h) == sizeof h && !memcmp(h.magic, "GFM1", 4) && h.entry == sizeof(Moment) &&
            h.n <= MOMENTS_MAX && f.read((uint8_t*)table, h.n * sizeof(Moment)) == h.n * sizeof(Moment) && sumOf(table, h.n) == h.sum;
  if (f) f.close();
  if (ok) count = h.n; else rebuild();
  // A cut between writing a file and writing the table leaves a file nobody
  // knows about. The sender will send it again, so just clear it away.
  std::vector<String> strays;
  File d = LittleFS.open(DIR_ITEMS);
  for (File e = d ? d.openNextFile() : File(); e; e = d.openNextFile()) {
    String name = e.name();
    name = name.substring(name.lastIndexOf('/') + 1);
    if (!name.endsWith(".m") || !momentById(name.substring(0, name.length() - 2).c_str())) strays.push_back(name);
  }
  for (const String& s : strays) LittleFS.remove(String(DIR_ITEMS) + "/" + s);
  Serial.printf("moments: %d kept\n", count);
  return true;
}

bool momentsRemove(const char* id) {
  Moment* m = momentById(id);
  if (!m) return false;
  const int i = m - table;
  memmove(m, m + 1, (count - i - 1) * sizeof(Moment));
  count--;
  const bool ok = momentsSave();
  LittleFS.remove(fileOf(id));
  return ok;
}

// Let go of the oldest one she has seen and did not heart.
static bool makeRoom() {
  int pick = -1;
  for (int i = 0; i < count && pick < 0; i++) if (table[i].shown && !table[i].until && !(table[i].flags & M_HEART)) pick = i;
  for (int i = 0; i < count && pick < 0; i++) if (table[i].shown && !table[i].until) pick = i;
  if (pick < 0) return false;
  char id[12];
  strcpy(id, table[pick].id);
  return momentsRemove(id);
}

const char* momentsAdd(const uint8_t* item, size_t n, bool& isNew) {
  isNew = false;
  if (!table) return "storage";
  Moment m;
  size_t at;
  if (const char* why = describe(item, n, m, at)) return why;
  if (momentById(m.id)) return nullptr;
  Reel r;
  if (const char* why = reelOpen(r, item + at, n - at)) return why;
  if (r.grey) m.flags |= M_GREY;
  reelClose(r);
  size_t used = momentsBytes();
  while (count >= MOMENTS_MAX || used + n > STORE_MAX) { if (!makeRoom()) return "storage"; used = momentsBytes(); }
  File f = LittleFS.open(fileOf(m.id), "w");
  if (!f) return "storage";
  const bool wrote = f.write(item, n) == n;
  f.close();
  File c = LittleFS.open(fileOf(m.id), "r");
  const bool whole = wrote && c && c.size() == n;
  if (c) c.close();
  if (!whole) { LittleFS.remove(fileOf(m.id)); return "storage"; }
  table[count++] = m;
  if (!momentsSave()) { count--; LittleFS.remove(fileOf(m.id)); return "storage"; }
  isNew = true;
  return nullptr;
}

bool momentsLoadFile(const char* id, std::vector<uint8_t>& item) {
  if (!momentIdOk(id)) return false;
  File f = LittleFS.open(fileOf(id), "r");
  if (!f || f.size() > ITEM_MAX) return false;
  item.resize(f.size());
  const bool ok = f.read(item.data(), item.size()) == item.size();
  f.close();
  return ok;
}

const char* momentsOpenReel(const char* id, Reel& reel) {
  std::vector<uint8_t> item;
  Moment m;
  size_t at;
  if (!momentsLoadFile(id, item)) return "missing";
  if (const char* why = describe(item.data(), item.size(), m, at)) return why;
  return reelOpen(reel, item.data() + at, item.size() - at);
}

Moment* momentsDue(uint32_t now, bool night) {
  Moment* best = nullptr;
  for (int i = 0; i < count; i++) {
    Moment& m = table[i];
    if (m.shown || (m.show && (!now || m.show > now)) || (night && !(m.flags & M_NIGHT))) continue;
    const uint32_t a = m.show ? m.show : m.made, b = best ? (best->show ? best->show : best->made) : 0;
    if (!best || a < b) best = &m;
  }
  return best;
}
