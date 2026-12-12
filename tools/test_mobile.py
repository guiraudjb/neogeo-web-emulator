#!/usr/bin/env python3
"""
Automated mobile browser verification for Neo Geo Web Emulator.
Tests auto-launch, open-source BIOS boot, non-blank canvas rendering,
portrait (390x844) & landscape (844x390) responsive fullscreen layout,
and real touch controls (joystick + A/B/C/D + COIN + START).
"""

import argparse
import functools
import http.server
import socketserver
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def inspect_canvas(page):
    return page.evaluate(
        """() => {
            const c = document.getElementById('screen');
            const ctx = c.getContext('2d');
            const data = ctx.getImageData(0, 0, c.width, c.height).data;
            let nonBlack = 0;
            const colors = new Set();
            for (let i = 0; i < data.length; i += 4) {
                const r = data[i], g = data[i+1], b = data[i+2];
                if (r > 8 || g > 8 || b > 8) {
                    nonBlack++;
                    if (colors.size < 64) {
                        colors.add((r << 16) | (g << 8) | b);
                    }
                }
            }
            return {
                width: c.width,
                height: c.height,
                nonBlackPixels: nonBlack,
                distinctColors: colors.size,
                state: window.__neogeoState ? {
                    running: window.__neogeoState.running,
                    rom: window.__neogeoState.rom,
                    framesRendered: window.__neogeoState.framesRendered,
                    inputMask: window.__neogeoState.inputMask,
                } : null,
            };
        }"""
    )


def check_layout(page, label: str):
    metrics = page.evaluate(
        """() => {
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const stick = document.getElementById('virtual-stick').getBoundingClientRect();
            const btnA = document.querySelector('.btn-a').getBoundingClientRect();
            const btnD = document.querySelector('.btn-d').getBoundingClientRect();
            const screen = document.getElementById('screen').getBoundingClientRect();
            return {
                vw, vh,
                scrollW: document.documentElement.scrollWidth,
                scrollH: document.documentElement.scrollHeight,
                screen: { x: screen.x, y: screen.y, w: screen.width, h: screen.height },
                stick: { x: stick.x, y: stick.y, w: stick.width, h: stick.height },
                btnA: { x: btnA.x, y: btnA.y, w: btnA.width, h: btnA.height },
                btnD: { x: btnD.x, y: btnD.y, w: btnD.width, h: btnD.height },
            };
        }"""
    )
    print(f"[{label}] layout metrics:", metrics)
    assert metrics["scrollW"] <= metrics["vw"] + 2, f"{label}: horizontal overflow {metrics['scrollW']} > {metrics['vw']}"
    assert metrics["scrollH"] <= metrics["vh"] + 2, f"{label}: vertical overflow {metrics['scrollH']} > {metrics['vh']}"
    assert metrics["screen"]["w"] >= 200 and metrics["screen"]["h"] >= 150, f"{label}: screen too small: {metrics['screen']}"
    assert metrics["stick"]["w"] >= 100 and metrics["stick"]["y"] + metrics["stick"]["h"] <= metrics["vh"] + 2, f"{label}: stick out of bounds: {metrics['stick']}"
    assert metrics["btnA"]["w"] >= 45 and metrics["btnD"]["y"] + metrics["btnD"]["h"] <= metrics["vh"] + 2, f"{label}: buttons out of bounds: {metrics['btnD']}"


def run_touch_sequence(page):
    """Simulate real pointer/touch presses on COIN, START, joystick, and button A."""
    # 1) Insert coin (required by MVS nullbios to go from CREDIT 0 -> CREDIT 1)
    coin_btn = page.locator("button[data-btn='COIN']:visible").first
    coin_box = coin_btn.bounding_box()
    assert coin_box is not None, "Visible COIN button not found"

    page.mouse.move(coin_box["x"] + coin_box["width"] / 2, coin_box["y"] + coin_box["height"] / 2)
    page.mouse.down()
    page.wait_for_timeout(180)
    mask_coin = page.evaluate("() => window.__neogeoState.inputMask")
    page.mouse.up()
    print("COIN inputMask while pressed:", hex(mask_coin))
    assert (mask_coin & (1 << 10)) != 0, f"COIN bit not set in inputMask: {hex(mask_coin)}"

    page.wait_for_timeout(700)

    # 2) Press START to enter game
    start_btn = page.locator("button[data-btn='START']:visible").first
    box = start_btn.bounding_box()
    assert box is not None, "Visible START button not found"

    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.wait_for_timeout(200)
    mask_start = page.evaluate("() => window.__neogeoState.inputMask")
    page.mouse.up()
    print("START inputMask while pressed:", hex(mask_start))
    assert (mask_start & (1 << 8)) != 0, f"START bit not set in inputMask: {hex(mask_start)}"

    page.wait_for_timeout(1200)

    # 3) Drag virtual joystick right
    stick_box = page.locator("#virtual-stick").bounding_box()
    cx = stick_box["x"] + stick_box["width"] / 2
    cy = stick_box["y"] + stick_box["height"] / 2
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx + 36, cy)
    page.wait_for_timeout(220)
    mask_stick = page.evaluate("() => window.__neogeoState.inputMask")
    page.mouse.up()
    print("STICK RIGHT inputMask while held:", hex(mask_stick))
    assert (mask_stick & (1 << 3)) != 0, f"RIGHT bit not set in inputMask: {hex(mask_stick)}"

    page.wait_for_timeout(300)

    # 4) Press button A
    btn_a = page.locator(".btn-a").bounding_box()
    page.mouse.move(btn_a["x"] + btn_a["width"] / 2, btn_a["y"] + btn_a["height"] / 2)
    page.mouse.down()
    page.wait_for_timeout(220)
    mask_a = page.evaluate("() => window.__neogeoState.inputMask")
    page.mouse.up()
    print("BTN A inputMask while pressed:", hex(mask_a))
    assert (mask_a & (1 << 4)) != 0, f"A bit not set in inputMask: {hex(mask_a)}"

    page.wait_for_timeout(900)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--web-dir", type=Path, default=Path("web"))
    parser.add_argument("--out-dir", type=Path, default=Path("build/mobile-screenshots"))
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    httpd, port = start_server(args.web_dir)
    url = f"http://127.0.0.1:{port}/"
    print(f"Serving {args.web_dir} at {url}")

    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1) Mobile Portrait (iPhone 13/14: 390x844)
            context = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
                user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
            )
            page = context.new_page()
            page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
            page.on("console", lambda msg: errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)

            page.goto(url, wait_until="networkidle")
            page.wait_for_function("() => window.__neogeoState && window.__neogeoState.running && window.__neogeoState.framesRendered >= 90", timeout=30000)

            check_layout(page, "portrait")
            boot_stats = inspect_canvas(page)
            print("[portrait boot] canvas stats:", boot_stats)
            page.screenshot(path=str(args.out_dir / "mobile-portrait-boot.png"))

            assert boot_stats["nonBlackPixels"] > 500, f"Screen appears blank after boot: {boot_stats}"
            assert boot_stats["distinctColors"] >= 2, f"Screen has too few colors: {boot_stats}"

            # Interact with touch controls
            run_touch_sequence(page)
            play_stats = inspect_canvas(page)
            print("[portrait playing] canvas stats:", play_stats)
            page.screenshot(path=str(args.out_dir / "mobile-portrait-playing.png"))
            assert play_stats["state"]["framesRendered"] > boot_stats["state"]["framesRendered"] + 30

            # Verify hardware LSPC frameskip path (neogeo_run_frame_ex(1)) works cleanly
            page.select_option("#select-frameskip", "1", force=True)
            page.wait_for_timeout(450)
            fs_stats = page.evaluate(
                "() => ({ mode: window.__neogeoState.frameskipMode, skipped: window.__neogeoState.framesSkipped, rendered: window.__neogeoState.framesRendered })"
            )
            print("[portrait frameskip=1] stats:", fs_stats)
            assert fs_stats["mode"] == "1" and fs_stats["skipped"] >= 5, f"Frameskip did not engage: {fs_stats}"
            page.select_option("#select-frameskip", "auto", force=True)
            context.close()

            # 2) Mobile Landscape (844x390)
            ctx_land = browser.new_context(
                viewport={"width": 844, "height": 390},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
                user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
            )
            page_land = ctx_land.new_page()
            page_land.on("pageerror", lambda err: errors.append(f"landscape pageerror: {err}"))
            page_land.on("console", lambda msg: errors.append(f"landscape console.error: {msg.text}") if msg.type == "error" else None)

            page_land.goto(url, wait_until="networkidle")
            page_land.wait_for_function("() => window.__neogeoState && window.__neogeoState.running && window.__neogeoState.framesRendered >= 90", timeout=30000)

            check_layout(page_land, "landscape")
            run_touch_sequence(page_land)
            land_stats = inspect_canvas(page_land)
            print("[landscape] canvas stats:", land_stats)
            assert land_stats["nonBlackPixels"] > 500, f"Landscape screen appears blank: {land_stats}"
            page_land.screenshot(path=str(args.out_dir / "mobile-landscape.png"))
            ctx_land.close()

            browser.close()
    finally:
        httpd.shutdown()

    if errors:
        raise SystemExit(f"Browser errors detected:\n" + "\n".join(errors))

    print("ALL MOBILE CHECKS PASSED!")


if __name__ == "__main__":
    main()
