// a small made-up firmware: a pump that keeps a tank full and tells about it on a serial line.
#![no_std]
#![no_main]
#![allow(static_mut_refs)]
use core::ptr::{read_volatile, write_volatile};

const UART: usize = 0x4000_4400;
const ADC: usize = 0x4001_2400;
const PORT: usize = 0x4001_0c00;

static mut TICKS: u32 = 0;
static mut LEVELS: [u16; 8] = [0; 8];
static mut LIMITS: (u16, u16) = (300, 700);
static mut RUNNING: bool = false;

#[no_mangle]
static STATES: [&str; 6] = ["idle", "filling the tank", "tank is full", "no water", "sensor does not answer", "stopped by hand"];

#[inline(never)]
fn send(byte: u8) {
    unsafe {
        while read_volatile(UART as *const u32) & 0x80 == 0 {}
        write_volatile((UART + 4) as *mut u32, byte as u32);
    }
}
#[inline(never)]
fn text(text: &str) { for byte in text.bytes() { send(byte); } }
#[inline(never)]
fn number(mut value: u32) {
    let mut digits = [0u8; 10];
    let mut count = 0;
    loop {
        digits[count] = b'0' + (value % 10) as u8;
        value /= 10;
        count += 1;
        if value == 0 { break; }
    }
    while count > 0 { count -= 1; send(digits[count]); }
}
#[inline(never)]
fn level() -> Option<u16> {
    unsafe {
        write_volatile((ADC + 8) as *mut u32, 1 << 22);
        let mut patience = 5000;
        while read_volatile(ADC as *const u32) & 2 == 0 {
            patience -= 1;
            if patience == 0 { return None; }
        }
        let place = TICKS as usize % 8;
        LEVELS[place] = read_volatile((ADC + 0x4c) as *const u32) as u16;
        let sum: u32 = LEVELS.iter().map(|&one| one as u32).sum();
        Some((sum / 8) as u16)
    }
}
#[inline(never)]
fn pump(on: bool) {
    unsafe {
        if on != RUNNING {
            write_volatile((PORT + if on { 0x10 } else { 0x14 }) as *mut u32, 1 << 5);
            RUNNING = on;
        }
    }
}
#[inline(never)]
fn step(state: usize) -> usize {
    let Some(now) = level() else { pump(false); return 4; };
    let (low, high) = unsafe { LIMITS };
    match state {
        5 => 5,
        _ if now < low => { pump(true); 1 }
        _ if now > high => { pump(false); 2 }
        1 if unsafe { TICKS } > 60_000 => { pump(false); 3 }
        _ => state,
    }
}
#[no_mangle]
pub extern "C" fn start() -> ! {
    let mut state = 0;
    text("pump controller 1.4\r\n");
    loop {
        let next = step(state);
        if next != state {
            text("at ");
            number(unsafe { TICKS });
            text(": ");
            text(STATES[next % 6]);
            text("\r\n");
            state = next;
        }
    }
}
#[no_mangle]
pub extern "C" fn tick() { unsafe { TICKS = TICKS.wrapping_add(1); } }
#[no_mangle]
pub extern "C" fn received() {
    match unsafe { read_volatile((UART + 4) as *const u32) } as u8 {
        b'+' => unsafe { LIMITS.1 = LIMITS.1.saturating_add(10) },
        b'-' => unsafe { LIMITS.1 = LIMITS.1.saturating_sub(10) },
        b's' => pump(false),
        _ => text("press + or - or s\r\n"),
    }
}
#[no_mangle]
pub extern "C" fn fault() -> ! { pump(false); text("fault\r\n"); loop {} }
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { fault() }
