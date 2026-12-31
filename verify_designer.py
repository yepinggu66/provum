"""Smoke-test exported applications with real WebAssembly and Chrome offline."""
import json
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

with tempfile.TemporaryDirectory() as folder, sync_playwright() as p:
    root = Path(folder)
    layout = Path("workspace/deviation.layout.json")
    settings = json.loads(layout.read_text(encoding="utf-8"))
    browser = p.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 390, "height": 800}, offline=True)
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def export(src, name):
        target = root / (name + ".html")
        preset = root / (name + ".json")
        preset.write_text(json.dumps(settings), encoding="utf-8")
        subprocess.run([str(Path("pxvm.exe").resolve()), "design", str(src), str(preset), str(target)],
                       check=True, timeout=20)
        page.goto(target.as_uri())

    export("workspace/deviation.px", "deviation")
    results = page.locator("#rows td:last-child")
    bars = page.locator("#plot span")
    assert page.title() == settings["title"]
    assert results.all_inner_texts() == ["true", "false", "false", "false", "true"]
    assert bars.count() == 5
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.fill("#values", "95，105 111")
    assert bars.count() == 0 and results.count() == 0
    page.click("#go")
    assert results.all_inner_texts() == ["false", "false", "true"]
    for bad in ["abc", "", "1e999", "0 " * 33]:
        page.fill("#values", bad)
        page.click("#go")
        assert page.locator("#status.error").count() and bars.count() == 0
    settings.update(order=["input", "button", "chart"], values="-5, 0, 3")
    source = root / "signed.px"
    source.write_text("fn kernel(x: Float) -> Float { return x }", encoding="utf-8")
    export(source, "signed")
    assert not page.is_visible("#table") and not page.is_visible("#title")
    assert bars.count() == 3
    assert bars.first.evaluate("e=>e.style.bottom") == "0%"
    assert bars.last.evaluate("e=>e.style.bottom") == "62.5%"
    assert not errors, errors
    browser.close()
    print("PASS V1.8 offline designer, mobile viewport, invalid values, signed bars, hidden widgets")
