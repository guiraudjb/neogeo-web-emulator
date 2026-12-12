/*
 * geolith_wasm.c — Minimal Emscripten WebAssembly frontend for Geolith
 * (Neo Geo AES / MVS emulator) using an open-source BIOS (ngdevkit nullbios).
 *
 * SPDX-License-Identifier: BSD-3-Clause
 */

#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#else
#define EMSCRIPTEN_KEEPALIVE
#endif

#include "geo.h"
#include "geo_lspc.h"
#include "geo_m68k.h"
#include "geo_mixer.h"
#include "geo_neo.h"
#include "geo_rtc.h"
#include "geo_z80.h"

#define OUT_WIDTH   320
#define OUT_HEIGHT  224
#define CROP_TOP    16  /* LSPC_LINE_BORDER_TOP (8) + 8px top overscan */

/* Input bitmasks (active high from JS, converted to active low for Neo Geo) */
#define BTN_UP      (1u << 0)
#define BTN_DOWN    (1u << 1)
#define BTN_LEFT    (1u << 2)
#define BTN_RIGHT   (1u << 3)
#define BTN_A       (1u << 4)
#define BTN_B       (1u << 5)
#define BTN_C       (1u << 6)
#define BTN_D       (1u << 7)
#define BTN_START   (1u << 8)
#define BTN_SELECT  (1u << 9)
#define BTN_COIN    (1u << 10)
#define BTN_SERVICE (1u << 11)
#define BTN_TEST    (1u << 12)

static uint32_t *vbuf = NULL;
static uint8_t  *rgba_buf = NULL;
static int16_t  *abuf = NULL;
static size_t    audio_samples = 0;

static uint8_t  *loaded_rom = NULL;
static size_t    loaded_rom_size = 0;
static int       emulator_ready = 0;
static int       current_system = SYSTEM_MVS;
static int       current_region = REGION_EU;
static int       freeplay_enabled = 1;
static int       crop_overscan = 0; /* Full 320x224 by default to avoid clipping HUD/sprites near edges */
static unsigned  sprite_limit = 381; /* 381 removes 96 sprites/line dropout; selectable in UI */
static size_t    audio_rate = 44100;

static uint32_t  pad_state[2] = { 0, 0 };
static char      last_error[256] = { 0 };

static void wasm_log(int level, const char *fmt, ...) {
    char msg[256];
    va_list va;
    va_start(va, fmt);
    vsnprintf(msg, sizeof(msg), fmt, va);
    va_end(va);

    if (level == GEO_LOG_ERR) {
        strncpy(last_error, msg, sizeof(last_error) - 1);
        last_error[sizeof(last_error) - 1] = '\0';
        fprintf(stderr, "[Geolith ERR] %s", msg);
    } else if (level == GEO_LOG_WRN || level == GEO_LOG_INF) {
        fprintf(stdout, "[Geolith] %s", msg);
    }
}

static void wasm_audio_cb(size_t samps) {
    audio_samples = samps;
}

static unsigned wasm_input_js(unsigned port) {
    uint32_t st = (port < 2) ? pad_state[port] : 0;
    unsigned b = 0xff;

    if (st & BTN_UP)    b &= ~0x01u;
    if (st & BTN_DOWN)  b &= ~0x02u;
    if (st & BTN_LEFT)  b &= ~0x04u;
    if (st & BTN_RIGHT) b &= ~0x08u;
    if (st & BTN_A)     b &= ~0x10u;
    if (st & BTN_B)     b &= ~0x20u;
    if (st & BTN_C)     b &= ~0x40u;
    if (st & BTN_D)     b &= ~0x80u;

    /* Prevent opposing cardinal directions simultaneously */
    if (!(b & 0x01u) && !(b & 0x02u)) b |= 0x03u;
    if (!(b & 0x04u) && !(b & 0x08u)) b |= 0x0cu;

    return b;
}

static unsigned wasm_input_stat_a(void) {
    unsigned c = 0x07u;
    if (current_system == SYSTEM_MVS) {
        if ((pad_state[0] & BTN_COIN) || (pad_state[0] & BTN_SELECT))
            c &= ~0x01u; /* Coin 1 */
        if ((pad_state[1] & BTN_COIN) || (pad_state[1] & BTN_SELECT))
            c &= ~0x02u; /* Coin 2 */
        c |= 0x18u; /* Slots 3 & 4 inactive high */
    }
    if (pad_state[0] & BTN_SERVICE)
        c &= ~0x04u;
    return c;
}

static unsigned wasm_input_stat_b(void) {
    unsigned s = 0x0fu; /* Memory card inserted and writable */
    if (current_system != SYSTEM_MVS) {
        if (pad_state[0] & BTN_SELECT) s &= ~0x02u;
        if (pad_state[1] & BTN_SELECT) s &= ~0x08u;
    }
    if (pad_state[0] & BTN_START) s &= ~0x01u;
    if (pad_state[1] & BTN_START) s &= ~0x04u;
    return s;
}

static unsigned wasm_input_systype(void) {
    unsigned t = 0xc0u;
    if (pad_state[0] & BTN_TEST)
        t &= ~0x40u;
    return t;
}

static unsigned wasm_input_dipsw(void) {
    unsigned d = 0xffu;
    if (freeplay_enabled)
        d &= ~0x40u;
    return d;
}

static void unload_current(void) {
    if (emulator_ready) {
        geo_bios_unload();
        geo_mixer_deinit();
        geo_deinit();
        emulator_ready = 0;
    }
    if (loaded_rom) {
        free(loaded_rom);
        loaded_rom = NULL;
        loaded_rom_size = 0;
    }
}

EMSCRIPTEN_KEEPALIVE
int neogeo_init(int sample_rate) {
    if (sample_rate >= 22050 && sample_rate <= 96000) {
        audio_rate = (size_t)sample_rate;
    }

    if (!vbuf) {
        vbuf = (uint32_t *)calloc(LSPC_WIDTH * LSPC_SCANLINES, sizeof(uint32_t));
    }
    if (!rgba_buf) {
        rgba_buf = (uint8_t *)calloc(OUT_WIDTH * OUT_HEIGHT * 4, 1);
    }
    if (!abuf) {
        abuf = (int16_t *)calloc(4096, sizeof(int16_t));
    }

    if (!vbuf || !rgba_buf || !abuf) {
        strncpy(last_error, "Out of memory allocating buffers", sizeof(last_error) - 1);
        return 0;
    }

    geo_log_set_callback(wasm_log);
    geo_rtc_set_callback(NULL);
    return 1;
}

EMSCRIPTEN_KEEPALIVE
int neogeo_load(const uint8_t *bios_ptr, size_t bios_size,
                const uint8_t *rom_ptr, size_t rom_size,
                int system_type, int region) {
    last_error[0] = '\0';
    unload_current();

    if (!vbuf && !neogeo_init((int)audio_rate)) {
        return 0;
    }

    if (!bios_ptr || bios_size == 0) {
        strncpy(last_error, "BIOS buffer is empty", sizeof(last_error) - 1);
        return 0;
    }
    if (!rom_ptr || rom_size < 4096) {
        strncpy(last_error, "ROM buffer is too small (invalid .neo file)", sizeof(last_error) - 1);
        return 0;
    }

    current_system = (system_type == SYSTEM_AES) ? SYSTEM_AES : SYSTEM_MVS;
    current_region = (region >= REGION_US && region <= REGION_EU) ? region : REGION_EU;

    memset(vbuf, 0, LSPC_WIDTH * LSPC_SCANLINES * sizeof(uint32_t));
    memset(rgba_buf, 0, OUT_WIDTH * OUT_HEIGHT * 4);
    memset(abuf, 0, 4096 * sizeof(int16_t));
    audio_samples = 0;

    geo_set_system(current_system);
    geo_set_region(current_region);
    geo_init();

    geo_lspc_set_buffer(vbuf);
    geo_lspc_set_palette(0); /* Authentic resistor network palette */
    geo_lspc_set_sprlimit(sprite_limit);

    geo_mixer_set_buffer(abuf);
    geo_mixer_set_callback(wasm_audio_cb);
    geo_mixer_set_rate(audio_rate);
    geo_mixer_set_raw(0);
    geo_mixer_init();

    /* Load BIOS archive from memory (miniz extracts sp-s2.sp1 / neo-epo.bin, 000-lo.lo, sfix.sfix, sm1.sm1) */
    if (!geo_bios_load_mem((void *)bios_ptr, bios_size)) {
        if (last_error[0] == '\0') {
            strncpy(last_error, "Failed to load BIOS archive", sizeof(last_error) - 1);
        }
        geo_mixer_deinit();
        geo_deinit();
        return 0;
    }

    /* Copy ROM data because geo_neo_load keeps direct pointers and byte-swaps P-ROM in place */
    loaded_rom = (uint8_t *)malloc(rom_size);
    if (!loaded_rom) {
        strncpy(last_error, "Failed to allocate ROM memory", sizeof(last_error) - 1);
        geo_bios_unload();
        geo_mixer_deinit();
        geo_deinit();
        return 0;
    }
    memcpy(loaded_rom, rom_ptr, rom_size);
    loaded_rom_size = rom_size;

    if (!geo_neo_load(loaded_rom, loaded_rom_size)) {
        if (last_error[0] == '\0') {
            strncpy(last_error, "Invalid .neo cartridge image", sizeof(last_error) - 1);
        }
        free(loaded_rom);
        loaded_rom = NULL;
        loaded_rom_size = 0;
        geo_bios_unload();
        geo_mixer_deinit();
        geo_deinit();
        return 0;
    }

    geo_input_set_callback(0, wasm_input_js);
    geo_input_set_callback(1, wasm_input_js);
    geo_input_sys_set_callback(0, wasm_input_stat_a);
    geo_input_sys_set_callback(1, wasm_input_stat_b);
    geo_input_sys_set_callback(2, wasm_input_systype);
    geo_input_sys_set_callback(3, wasm_input_dipsw);

    geo_reset(1);
    emulator_ready = 1;
    return 1;
}

EMSCRIPTEN_KEEPALIVE
void neogeo_reset(int hard) {
    if (!emulator_ready) return;
    geo_reset(hard ? 1 : 0);
}

EMSCRIPTEN_KEEPALIVE
void neogeo_set_input(int port, uint32_t mask) {
    if (port == 0 || port == 1) {
        pad_state[port] = mask;
    }
}

EMSCRIPTEN_KEEPALIVE
void neogeo_set_freeplay(int enabled) {
    freeplay_enabled = enabled ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE
void neogeo_set_crop(int enabled) {
    crop_overscan = enabled ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE
void neogeo_set_sprlimit(int limit) {
    if (limit < 96) limit = 96;
    if (limit > 381) limit = 381;
    sprite_limit = (unsigned)limit;
    geo_lspc_set_sprlimit(sprite_limit);
}

EMSCRIPTEN_KEEPALIVE
void neogeo_run_frame_ex(int skip_video) {
    if (!emulator_ready) return;

    audio_samples = 0;
    geo_lspc_set_skip_render(skip_video ? 1u : 0u);
    geo_exec();
    geo_lspc_set_skip_render(0u);

    if (skip_video) {
        return;
    }

    /* Convert XRGB8888 (0xFFRRGGBB) from vbuf into Canvas RGBA8888 */
    const int x_start = crop_overscan ? 8 : 0;
    const int x_end   = crop_overscan ? (OUT_WIDTH - 8) : OUT_WIDTH;

    for (int y = 0; y < OUT_HEIGHT; ++y) {
        const uint32_t *src = &vbuf[(y + CROP_TOP) * LSPC_WIDTH];
        uint8_t *dst = &rgba_buf[y * OUT_WIDTH * 4];

        for (int x = 0; x < OUT_WIDTH; ++x) {
            if (x < x_start || x >= x_end) {
                dst[0] = 0;
                dst[1] = 0;
                dst[2] = 0;
                dst[3] = 255;
            } else {
                uint32_t px = src[x];
                dst[0] = (uint8_t)((px >> 16) & 0xffu); /* R */
                dst[1] = (uint8_t)((px >> 8)  & 0xffu); /* G */
                dst[2] = (uint8_t)(px & 0xffu);         /* B */
                dst[3] = 255;                           /* A */
            }
            dst += 4;
        }
    }
}

EMSCRIPTEN_KEEPALIVE
void neogeo_run_frame(void) {
    neogeo_run_frame_ex(0);
}

EMSCRIPTEN_KEEPALIVE
uint8_t *neogeo_get_frame_ptr(void) {
    return rgba_buf;
}

EMSCRIPTEN_KEEPALIVE
int neogeo_get_width(void) {
    return OUT_WIDTH;
}

EMSCRIPTEN_KEEPALIVE
int neogeo_get_height(void) {
    return OUT_HEIGHT;
}

EMSCRIPTEN_KEEPALIVE
int16_t *neogeo_get_audio_ptr(void) {
    return abuf;
}

EMSCRIPTEN_KEEPALIVE
int neogeo_get_audio_samples(void) {
    return (int)audio_samples;
}

EMSCRIPTEN_KEEPALIVE
size_t neogeo_state_size(void) {
    if (!emulator_ready) return 0;
    return geo_state_size();
}

EMSCRIPTEN_KEEPALIVE
const void *neogeo_state_save(void) {
    if (!emulator_ready) return NULL;
    return geo_state_save_raw();
}

EMSCRIPTEN_KEEPALIVE
int neogeo_state_load(const void *data) {
    if (!emulator_ready || !data) return 0;
    return geo_state_load_raw(data);
}

EMSCRIPTEN_KEEPALIVE
const char *neogeo_get_last_error(void) {
    return last_error;
}
