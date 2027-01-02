from pathlib import Path
import json,sys
from playwright.sync_api import sync_playwright,expect
from tempfile import TemporaryDirectory

with sync_playwright() as w, TemporaryDirectory() as tmp:
    b=w.chromium.launch(channel="chrome",headless=True)
    en_page=b.new_page(locale="en-US",offline=True)
    en_page.goto(Path(sys.argv[1] if len(sys.argv)>1 else "playground/index.html").resolve().as_uri())
    expect(en_page.locator("#overview h1")).to_have_text("Refund policy preview")
    en_page.close()
    p=b.new_page(locale="zh-CN",viewport={'width':1340,'height':960},offline=True)
    p.set_default_timeout(4000)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.on("request",lambda r:errors.append(r.url[:35]) if r.url.startswith(("http:","https:")) else None)
    p.goto(Path(sys.argv[1] if len(sys.argv)>1 else "playground/index.html").resolve().as_uri())
    loc=p.locator
    expect(loc("#pv-kpis")).to_contain_text("70,602.29")
    assert loc("#pv-html").evaluate('e=>getComputedStyle(e).backgroundColor')=="rgb(8, 121, 103)"
    assert loc("#pv-reset").evaluate('e=>getComputedStyle(e).color')=="rgb(114, 230, 199)"
    p.screenshot(path=Path(tmp)/"preview21.png")
    p.click("#pv-test")
    expect(loc("#pv-result")).to_contain_text("E_CAP_UNDECLARED")
    expect(loc("#pv-kpis")).to_contain_text("70,602.29")
    p.click("[data-kind=looser]")
    expect(loc("#pv-size")).to_have_text("20 / 185")
    p.click("#pv-next")
    expect(loc("#pv-count")).to_have_text("11–20 / 20")
    p.click("[data-kind=all]")
    p.fill("#pv-find","r0004")
    expect(loc("#pv-body tr")).to_have_count(1)
    expect(loc("#pv-body")).to_contain_text("$400.01")
    p.click("#pv-reset")
    p.click("[data-amount='450']")
    expect(loc("#pv-amount")).to_have_text("$450")
    expect(loc("#pv-kpis")).to_contain_text("85.8%")
    for ext in ("html","json"):
        with p.expect_download() as d:p.click("#pv-"+ext)
        target=Path(tmp)/d.value.suggested_filename
        assert target.name=="provum-refund-450."+ext
        d.value.save_as(target)
        raw=target.read_text(encoding="utf8")
        if ext=="html":
            report=b.new_page(offline=True)
            report.goto(target.as_uri())
            expect(report.locator('tbody tr')).to_have_count(142)
            expect(report.locator('pre')).to_contain_text('o.amount > 450')
            report.close()
        else:
            data=json.loads(raw)
            assert len(data["samples"])==142 and data["review"]["net"]==78
            assert data["hashes"]["candidate_bytecode_sha256"] in (Path(tmp)/'provum-refund-450.html').read_text(encoding='utf8')
    print("PASS Search, paging, HTML + JSON downloads, shared bytecode hash")
    p.click("#pv-lang")
    expect(loc("#pv-kpis")).to_contain_text("Net reviews")
    p.set_viewport_size({'width':375,'height':812})
    for lang in ['en','zh-CN']:
        assert p.evaluate('document.documentElement.scrollWidth')<=375
        p.screenshot(path=Path(tmp)/("mobile21"+lang+".png"))
        if lang=='en':p.click("#pv-lang")
    p.set_viewport_size({'width':1340,'height':960})
    print("PASS Phone viewport & bilingual overview")
    p.locator("#pv-slider").fill("250")
    expect(loc("#pv-kpis")).to_contain_text("禁止签名")
    p.click("#pv-open")
    assert "o.amount > 250" in p.input_value("#code")
    p.click("#step-seal")
    expect(loc("#seal-result")).to_contain_text("E_SEAL_VERIFY_FAILED")
    p.click("#back-overview")
    p.click("#pv-reset")
    p.click("#pv-open")
    p.click("#step-seal")
    expect(loc("#seal-result")).to_contain_text("SEALED")
    p.click("#btn-audit")
    expect(loc("#panel-seal")).to_contain_text("AUDIT PASS")
    print("PASS 250 blocked, 400 sealed and audited")
    p.click("#step-impact")
    # Exercise the actual controls, not just generated source.
    for limit, rate in [(375, "79.1"), (350, "77")]:
        p.locator("#imp-amt").fill(str(limit))
        assert "require pass >= 80%" in p.input_value("#code")
        expect(loc("#panel-impact")).to_contain_text(rate+"%")
        expect(loc("#panel-impact")).to_contain_text("cannot be sealed")
        p.click("#step-seal")
        expect(loc("#seal-result")).to_contain_text("E_SEAL_VERIFY_FAILED")
        p.click("#step-impact")
    p.locator("#imp-amt").fill("400")
    expect(loc("#panel-impact")).not_to_contain_text("cannot be sealed")
    original = p.input_value("#code")
    for policy in ["min_pass 0.925", "require pass >= 92.5%"]:
        p.fill("#code", "# require pass >= 70%\\n"+original.replace("require pass >= 80%",policy))
        p.click("#step-impact")
        p.once("dialog",lambda d:d.accept())
        p.locator("#imp-amt").fill("450")
        assert "require pass >= 92.5%" in p.input_value("#code"), p.input_value("#code")[-230:]
        expect(loc("#panel-impact")).to_contain_text("cannot be sealed")
    p.click('[data-file="refund_v2.pv"]')
    p.click("#step-impact")
    assert "require pass >= 80%" in p.input_value("#code")
    print("PASS 375 and 350 refused, 400 restored, custom 92.5% preserved")
    p.locator("#imp-leak").check()
    expect(loc("#panel-impact")).to_contain_text("E_CAP_UNDECLARED")
    p.click("#imp-remove-leak")
    p.locator("#imp-amt").fill('450')
    assert "pass >= 80%" in p.input_value("#code")
    p.click("#back-overview")
    p.click("#pv-editor")
    assert "o.amount > 450" in p.input_value("#code")
    p.click("#back-overview")
    p.once("dialog",lambda d:d.accept())
    p.click("#pv-story")
    expect(loc("#story-bar")).to_be_visible()
    for i in range(1,8):
        p.evaluate('(i)=>ProvumPlayground.story.goTo(i)',i)
        if i==5: assert "o.amount > 250" in p.input_value("#code")
        if i==6: expect(loc("#seal-result")).to_contain_text("SEALED")
    expect(loc("#panel-seal")).to_contain_text("E_AUDIT_BAD_SIGNATURE")
    p.click("#back-overview")
    expect(loc("#overview")).to_be_visible()
    assert not errors, str(errors)[:200]
    print('PASS Access refusal, preserved 80%, editor, 8 story acts, modified receipt refused, zero network requests')
    b.close()
