//! The part of an SSD1683 that GraceFrame uses: two picture memories, the window
//! and cursor, the update command, and BUSY held for as long as the glass takes.
use esp_part::prelude::*;

const ROW: usize = 50;
const SIZE: usize = 15000;

struct Panel {
    pins: [Option<u32>; 6], // CS CLK DIN DC RST BUSY
    data: bool,
    reset_low: bool,
    command: u8,
    args: Vec<u8>,
    window: [usize; 4],
    at: (usize, usize),
    now: Vec<u8>,
    before: Vec<u8>,
    glass: Vec<u8>,
    fresh: bool,
    mode: u8,
    lut: bool,
    counts: [u32; 3], // full, partial, four-tone
    busy: Option<u64>,
    busy_said: bool,
    clock: u64,
    fault: String,
}

impl Default for Panel {
    fn default() -> Self {
        Panel { pins: [None; 6], data: false, reset_low: false, command: 0, args: vec![], window: [0, 49, 0, 299], at: (0, 0),
            now: vec![0xFF; SIZE], before: vec![0xFF; SIZE], glass: vec![0xFF; SIZE], fresh: false, mode: 0, lut: false,
            counts: [0; 3], busy: None, busy_said: false, clock: 0, fault: String::new() }
    }
}

impl Panel {
    fn wrong(&mut self, why: String) {
        if self.fault.is_empty() { self.fault = why.replace(' ', "_"); }
    }
    fn byte(&mut self, b: u8) {
        let word = |a: &[u8]| a[0] as usize | (a[1] as usize) << 8;
        match self.command {
            0x24 | 0x26 => {
                let (x, y) = self.at;
                if x < ROW && y < 300 {
                    if self.command == 0x24 { self.now[y * ROW + x] = b } else { self.before[y * ROW + x] = b }
                } else { self.wrong(format!("wrote outside the picture at {x},{y}")); }
                if x >= self.window[1] { self.at = (self.window[0], if y >= self.window[3] { self.window[2] } else { y + 1 }) } else { self.at.0 += 1 }
            }
            _ => {
                self.args.push(b);
                let a = self.args.clone();
                match (self.command, a.len()) {
                    (0x44, 2) => { self.window[0] = a[0] as usize; self.window[1] = a[1] as usize }
                    (0x45, 4) => { self.window[2] = word(&a); self.window[3] = word(&a[2..]) }
                    (0x4E, 1) => self.at.0 = a[0] as usize,
                    (0x4F, 2) => self.at.1 = word(&a),
                    (0x22, 1) => self.mode = a[0],
                    (0x32, 100) => self.lut = true,
                    (0x11, 1) if a[0] != 3 => self.wrong(format!("entry mode {:#x}", a[0])),
                    _ => {}
                }
            }
        }
    }
    fn begin(&mut self, c: u8, now: u64) {
        self.command = c;
        self.args.clear();
        match c {
            0x12 => { self.window = [0, 49, 0, 299]; self.at = (0, 0); self.lut = false; self.hold(now, 10) }
            0x20 => {
                let draws = self.mode & 0x04 != 0;
                if draws {
                    let kind = if self.lut && self.mode & 0x10 == 0 { 2 } else if self.mode & 0x08 != 0 { 1 } else { 0 };
                    self.counts[kind] += 1;
                    self.glass = self.now.clone();
                    self.fresh = true;
                    self.hold(now, [1240, 455, 2400][kind]);
                } else { self.hold(now, 60) }
            }
            _ => {}
        }
    }
    fn hold(&mut self, now: u64, ms: u64) { self.busy = Some(now + ms * 1_000_000); self.busy_said = false }
}

impl Device for Panel {
    const NAME: &'static str = "panel";
    const ON_BUS: bool = true;
    fn configure(&mut self, c: &PartConfig) {
        for (i, n) in ["CS", "CLK", "DIN", "DC", "RST", "BUSY"].iter().enumerate() { self.pins[i] = c.pins.get(*n).copied(); }
    }
    fn claims(&self) -> Vec<Claim> {
        let spi = SpiClaim { cs_pin: self.pins[0], clk_pin: self.pins[1], mosi_pin: self.pins[2], ..Default::default() };
        let mut all = vec![Claim { what: Some(claim::What::Spi(spi)) }];
        all.extend(self.pins[5].and_then(drives_pin));
        for i in [3, 4] { all.extend(self.pins[i].and_then(watches_pin)); }
        all
    }
    fn on_pins(&mut self, levels: u64, now: u64) {
        self.clock = now;
        let up = |p: Option<u32>| p.map(|p| levels >> p & 1 != 0).unwrap_or(false);
        self.data = up(self.pins[3]);
        let low = !up(self.pins[4]);
        if low && !self.reset_low { self.window = [0, 49, 0, 299]; self.at = (0, 0); self.lut = false; self.busy = None; }
        self.reset_low = low;
    }
    fn on_bus(&mut self, r: &BusRequest) -> Option<BusReply> {
        let Some(bus_request::Op::Spi(spi)) = &r.op else { return None };
        if self.data { for b in spi.tx.clone() { self.byte(b) } } else { for b in spi.tx.clone() { self.begin(b, self.clock) } }
        (spi.rx_len > 0).then(|| BusReply { correlation_id: r.correlation_id, ack: true, data: vec![0; spi.rx_len as usize], op: BusOp::Spi as i32 })
    }
    fn poll(&mut self, now: u64) -> Option<EmulatorMessage> {
        self.clock = now;
        let pin = self.pins[5]?;
        let end = self.busy?;
        if !self.busy_said { self.busy_said = true; return Some(drive(pin, true, now)); }
        self.busy = None;
        Some(drive(pin, false, end.max(now)))
    }
    fn state(&self) -> Option<State> {
        Some(State::new().set("full", self.counts[0]).set("partial", self.counts[1]).set("grey", self.counts[2])
            .set("busy", self.busy.is_some()).set("fault", if self.fault.is_empty() { "none" } else { &self.fault }))
    }
    fn render(&mut self) -> Option<&[u8]> { Some(&self.glass) }
}
esp_part::export_part!(Panel, buffer = 32768);
