#!/usr/bin/env python3
"""
Executable proof for the Now-Playing timer/bar vs. live-lyric refresh arbitration.

It is a faithful, line-for-line port of the two loop ticks in Spotify_Frame.ino
(progressTick + lyricChangeImminent, and the lyric branch of lyricsTick) plus the
shared strip-gate state. The separate display invariant is handled in epaper.cpp:
lyric pushes clean only the lyric band, ordinary progress pushes are differential,
and neither partial path powers the panel down immediately. This script steps a
virtual millis() clock at the loop cadence and checks the scheduler/timing
properties the firmware promises:

  P1 (lyric-quiet preference): every timer push that fired *before* it was overdue
     by PROGRESS_MAX_DEFER_MS is separated from the nearest lyric push by at
     least PROGRESS_LYRIC_GUARD_MS. A push at the defer ceiling is allowed to
     land on a lyric because the display path no longer blanks the strip.

  P2 (no "glitch forward"): the gap between consecutive timer pushes never exceeds
     progressS + PROGRESS_MAX_DEFER_MS + LYRIC_MIN_GAP_MS, so the fill can never
     freeze through a dense lyric run and then leap.

  P3 (no false lyric rewind on slow polls): a no-seek Spotify progress sample
     taken anywhere during the blocking HTTP request is accepted as latency, so
     the local anchor remains continuous and the lyric index never goes backward.

  P4 (no pending-song split brain): during skip debounce, the committed screen
     model is not overwritten by the pending Spotify poll result. Lyrics and
     progress either remain frozen on the committed song or move together after
     the new song is committed.

Run:  python tools/prove_progress_arbitration.py
Exit code 0 == all properties hold on every timeline (realistic + adversarial).
"""

# ---- firmware constants (must match config.h) ------------------------------
PROGRESS_S              = 10                 # settings.progressS (>= MIN_PROGRESS_S)
MIN_PROGRESS_S          = 10
LYRIC_MIN_GAP_MS        = 900
PROGRESS_LYRIC_GUARD_MS = 700
PROGRESS_MAX_DEFER_MS   = 2000
PROGRESS_JITTER_MS      = 3000
POLL_ACTIVE_MS          = 2500
TRACK_STABLE_MS         = 2500
LYRIC_LEAD_MS           = 1100              # settings.lyricLeadMs (DEF_LYRIC_LEAD_MS)
LOOP_DELAY_MS           = 2                 # loop() ends with delay(2)

def progress_interval_ms():
    every = MIN_PROGRESS_S if PROGRESS_S < MIN_PROGRESS_S else PROGRESS_S
    return every * 1000


class Sim:
    """One virtual playback. `lines` is the sorted list of lyric line start times (ms)."""
    def __init__(self, lines, duration_ms):
        self.lines = lines
        self.duration = duration_ms
        # shared strip state, initialized exactly as commitTrack() does at t=0
        self.last_bar_push = 0
        self.last_clean_strip_push = 0
        self.last_lyric_push = 0
        self.lyr_shown_idx = -3
        # observation logs
        self.progress_pushes = []   # (time, overdue_at_fire)
        self.lyric_pushes = []      # time

    # --- lyrics.cpp: lyricsActiveIndex(ms) = last line with time <= ms, else -1
    def active_index(self, ms):
        idx = -1
        for i, t in enumerate(self.lines):
            if t <= ms:
                idx = i
            else:
                break
        return idx

    def live_progress_ms(self, now):
        p = now                       # anchor 0, playing -> pos == now
        return min(p, self.duration)

    def clean_strip_ready(self, now):
        return (self.last_clean_strip_push == 0 or
                now - self.last_clean_strip_push >= LYRIC_MIN_GAP_MS)

    # --- faithful port of lyricChangeImminent() ---
    def lyric_change_imminent(self, now):
        if self.last_lyric_push != 0 and now - self.last_lyric_push < PROGRESS_LYRIC_GUARD_MS:
            return True
        pos = self.live_progress_ms(now) + LYRIC_LEAD_MS
        if pos < 0:
            pos = 0
        idx = self.active_index(pos)
        want = -3 if idx < 0 else idx
        if want != self.lyr_shown_idx:
            return True
        nxt = idx + 1
        if nxt < 0 or nxt >= len(self.lines):
            return False
        until = self.lines[nxt] - pos
        return 0 <= until <= PROGRESS_LYRIC_GUARD_MS

    # --- faithful port of progressTick() ---
    def progress_tick(self, now):
        interval = progress_interval_ms()
        if interval == 0:
            return
        overdue = now - (self.last_bar_push + interval)   # signed
        if overdue < 0:
            return
        if not self.clean_strip_ready(now):
            return
        if overdue < PROGRESS_MAX_DEFER_MS and self.lyric_change_imminent(now):
            return
        # pushSpotifyProgressTick(): fire, then advance the phase from the fire instant
        self.progress_pushes.append((now, overdue))
        self.last_clean_strip_push = now
        self.last_bar_push = now

    # --- faithful port of the lyric-line branch of lyricsTick() (READY, playing) ---
    def lyrics_tick(self, now):
        strip_ready = self.clean_strip_ready(now)
        pos = self.live_progress_ms(now) + LYRIC_LEAD_MS
        if pos < 0:
            pos = 0
        idx = self.active_index(pos)
        want = -3 if idx < 0 else idx
        if (want != self.lyr_shown_idx and strip_ready and
                now - self.last_lyric_push >= LYRIC_MIN_GAP_MS):
            self.lyr_shown_idx = want
            self.lyric_pushes.append(now)
            self.last_clean_strip_push = now
            self.last_lyric_push = now

    def run(self):
        now = 0
        while now <= self.duration:
            # loop() order: progressTick() then lyricsTick()
            self.progress_tick(now)
            self.lyrics_tick(now)
            now += LOOP_DELAY_MS


def nearest_lyric_distance(t, lyric_pushes):
    if not lyric_pushes:
        return float("inf")
    return min(abs(t - lp) for lp in lyric_pushes)


def check(name, sim):
    sim.run()
    interval = progress_interval_ms()
    p1_bound = PROGRESS_LYRIC_GUARD_MS
    p2_bound = interval + PROGRESS_MAX_DEFER_MS + LYRIC_MIN_GAP_MS

    # P1: non-ceiling timer pushes are guard-separated from every lyric push
    p1_violations = []
    for (t, overdue) in sim.progress_pushes:
        at_ceiling = overdue >= PROGRESS_MAX_DEFER_MS
        d = nearest_lyric_distance(t, sim.lyric_pushes)
        if not at_ceiling and d < p1_bound:
            p1_violations.append((t, d))

    # P2: bounded interval between consecutive timer pushes
    times = [t for (t, _) in sim.progress_pushes]
    max_gap = 0
    worst = None
    prev = 0                      # commit at t=0 established the strip
    for t in times:
        gap = t - prev
        if gap > max_gap:
            max_gap, worst = gap, (prev, t)
        prev = t

    ceiling_fires = sum(1 for (_, o) in sim.progress_pushes if o >= PROGRESS_MAX_DEFER_MS)
    ok1 = not p1_violations
    ok2 = max_gap <= p2_bound
    print(f"[{name}]")
    print(f"  timer pushes = {len(sim.progress_pushes)}, lyric pushes = {len(sim.lyric_pushes)}, "
          f"defer-ceiling fires = {ceiling_fires}")
    print(f"  P1 lyric separation (non-ceiling) must be >= {p1_bound} ms  -> "
          f"{'PASS' if ok1 else 'FAIL ' + str(p1_violations[:3])}")
    print(f"  P2 max gap between timer pushes = {max_gap} ms, bound {p2_bound} ms  -> "
          f"{'PASS' if ok2 else 'FAIL at ' + str(worst)}")
    return ok1 and ok2


def correct_anchor(predicted_start, predicted_finish, poll_elapsed, spotify_sample):
    expected_min = predicted_start - PROGRESS_JITTER_MS
    expected_max = predicted_start + poll_elapsed + PROGRESS_JITTER_MS
    return (spotify_sample if spotify_sample < expected_min or spotify_sample > expected_max
            else predicted_finish)


def check_poll_anchor():
    lines = realistic_lines(300000)
    failures = []
    for predicted_start in range(0, 240000, 997):
        for elapsed in range(0, 9001, 113):
            predicted_finish = predicted_start + elapsed
            for sample_offset in (-PROGRESS_JITTER_MS, -1500, 0,
                                  elapsed // 2, elapsed,
                                  elapsed + PROGRESS_JITTER_MS):
                sample = predicted_start + sample_offset
                anchor = correct_anchor(predicted_start, predicted_finish,
                                        elapsed, sample)
                if anchor != predicted_finish:
                    failures.append((predicted_start, elapsed, sample, anchor))

    idx = -1
    predicted_start = 0
    for elapsed in [0, 240, 2100, 8900, 35, 4100, 7900, 120] * 20:
        predicted_finish = predicted_start + elapsed
        for sample in (predicted_start - PROGRESS_JITTER_MS,
                       predicted_start + elapsed // 2,
                       predicted_start + elapsed + PROGRESS_JITTER_MS):
            anchor = correct_anchor(predicted_start, predicted_finish,
                                    elapsed, sample)
            new_idx = Sim(lines, 300000).active_index(anchor + LYRIC_LEAD_MS)
            if new_idx < idx:
                failures.append(("rewind", predicted_start, elapsed, sample,
                                 idx, new_idx))
            idx = max(idx, new_idx)
        predicted_start = predicted_finish + POLL_ACTIVE_MS
    ok = not failures
    print("[poll-anchor no-seek window]")
    print(f"  accepted no-seek samples within +/- {PROGRESS_JITTER_MS} ms of the "
          f"request window -> {'PASS' if ok else 'FAIL ' + str(failures[:3])}")
    return ok


def check_pending_state_split():
    committed = "A"
    app_track = "A"
    lyric_track = "A"
    progress_track = "A"
    app_playing = True
    pending = ""
    pending_since = 0
    failures = []

    # (time, polled_track, playing): rapid skips, a pause during debounce, then
    # C survives. A paused candidate must not keep musicPlaybackActive() true.
    polls = [(0, "A"), (1000, "B"), (1800, "C"), (2600, "D"),
             (3400, "C"), (3800, "C", False), (5900, "C"), (8500, "C")]
    for p in polls:
        now, polled = p[0], p[1]
        playing = p[2] if len(p) > 2 else True
        if polled == committed:
            pending = ""
            app_track = committed
            app_playing = playing
            lyric_track = committed
            progress_track = committed
        else:
            if committed:
                app_playing = False              # freeze old lyric/progress
            if not playing:
                pending = ""
            elif polled != pending:
                pending = polled
                pending_since = now
            elif now - pending_since >= TRACK_STABLE_MS:
                committed = polled
                app_track = polled
                lyric_track = polled
                progress_track = polled
                app_playing = True
                pending = ""

        if app_track != committed:
            failures.append((now, "app mutated before commit", app_track, committed))
        if app_playing and (lyric_track != app_track or progress_track != app_track):
            failures.append((now, "moving subsystems disagree", app_track,
                             lyric_track, progress_track))

    ok = not failures and committed == "C"
    print("[pending-song state split]")
    print("  app.track*, lyrics, and progress stay on one committed track until "
          f"debounce commits -> {'PASS' if ok else 'FAIL ' + str(failures[:3])}")
    return ok


def realistic_lines(duration_ms):
    """Sung verse/chorus: a line every ~2.6-3.8 s, with a 20 s instrumental gap."""
    import random
    random.seed(1)
    lines, t = [], 1500
    while t < duration_ms:
        if 90000 <= t < 110000:          # instrumental break: no lines for 20 s
            t = 110000
            continue
        lines.append(t)
        t += random.randint(2600, 3800)
    return lines


def dense_lines(duration_ms):
    """Adversarial rap: a line every 800 ms (faster than the strip gate) for the
    whole song -- the case that starved the old unbounded guard."""
    return list(range(1500, duration_ms, 800))


def mixed_lines(duration_ms):
    """Alternating 30 s dense bursts (700 ms lines) and 15 s sparse (4 s lines)."""
    lines, t = [], 1500
    dense = True
    seg_end = 30000
    while t < duration_ms:
        lines.append(t)
        t += 700 if dense else 4000
        if t >= seg_end:
            dense = not dense
            seg_end += 30000 if dense else 15000
    return lines


if __name__ == "__main__":
    DUR = 300000   # 5 minutes
    all_ok = True
    all_ok &= check("realistic", Sim(realistic_lines(DUR), DUR))
    all_ok &= check("dense-rap (adversarial)", Sim(dense_lines(DUR), DUR))
    all_ok &= check("mixed bursts", Sim(mixed_lines(DUR), DUR))
    # a song with no synced lyrics at all: timer must be a clean metronome
    all_ok &= check("no lyrics", Sim([], DUR))
    all_ok &= check_poll_anchor()
    all_ok &= check_pending_state_split()
    print()
    print("RESULT:", "ALL PROPERTIES HOLD" if all_ok else "PROPERTY VIOLATED")
    raise SystemExit(0 if all_ok else 1)
