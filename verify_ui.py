from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True)
    tab = b.new_page(viewport={"width":1250,"height":875})
    tab.set_default_timeout(8000)
    errors = []
    tab.on("pageerror", lambda err: errors.append(str(err)))
    tab.on("dialog", lambda d: d.accept())
    tab.goto(Path("ProjectX-Studio-1.6.html").resolve().as_uri())
    def wait(s="运行完成"):
        try:
            tab.wait_for_function('s=>document.getElementById("state").innerText===s',arg=s)
        except Exception:
            print(ascii([errors,tab.inner_text("#state"),tab.inner_text("#out")[:200]]))
            raise

    wait()
    assert "240" in tab.inner_text("#out")
    tab.screenshot(path="../px16.png")
    import subprocess, json
    tab.fill("#budget","4230")
    tab.click("#tourRun")
    tab.wait_for_function('document.getElementById("tourResult").innerText.includes("210")')
    tab.locator("summary",has_text="Windows 原生验证").click()
    for btn,name in [("nativePxb","workshop.pxb"),("nativeInput","workshop.json")]:
        with tab.expect_download() as dl:
            tab.click("#"+btn)
        assert dl.value.suggested_filename==name
        if btn=="nativePxb":
            exe=dl.value.path()
            assert exe.read_bytes()==Path("native/workshop.pxb").read_bytes()
        else:
            inp=dl.value.path()
            assert json.loads(inp.read_bytes())["file.batch"]["budget"]==4230
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        code=Path(d)/"workshop.pxb"
        code.write_bytes(exe.read_bytes())
        result=subprocess.check_output([str(Path("pxvm.exe").resolve()),"json",str(code),"--input",str(inp)])
    for payload,expected in [(result,"六项结果一致"),(b"{}","不一致"),(b"x","无法读取")]:
        tab.set_input_files("#nativeFile",{"name":"test.json","mimeType":"application/json","buffer":payload})
        tab.wait_for_function('s=>document.getElementById("nativeStatus").innerText.includes(s)',arg=expected)
    tab.fill("#budget","4700")
    assert tab.inner_text("#nativeStatus")==""
    tab.locator("summary",has_text="Windows 原生验证").click()
    for k, token in [("trace","240"),("ast","capacity"),("tokens","capacity"),("disasm","SEARCH"),("steps","CALL")]:
        tab.click('[data-mode="'+k+'"]')
        wait("运行完成" if k=="trace" else "解析完成")
        assert token in tab.inner_text("#out"), k
    tab.click("#compare")
    wait("两种结果一致")
    with tab.expect_download() as dl:
        tab.click("#compile")
    data=dl.value.path().read_bytes()
    assert dl.value.suggested_filename=="capacity.pxb"
    assert data==Path("bytecode/capacity.pxb").read_bytes()
    tab.set_input_files("#upload","bytecode/capacity.pxb")
    wait("已验证")
    assert tab.locator("#src").evaluate("el=>el.readOnly") and "SEARCH" in tab.input_value("#src")
    assert tab.is_disabled("#compile") and tab.is_disabled("#compare")
    tab.click("#run")
    wait()
    assert "240" in tab.inner_text("#out")
    tab.set_input_files("#upload",{"name":"broken.pxb","mimeType":"application/octet-stream","buffer":data[:-1]+bytes([data[-1]^1])})
    wait("检查失败")
    assert "CRC" in tab.inner_text("#out")
    for f in ["recursion","sets","filter","primes","geometry","planning"]:
        tab.select_option("#examples",f+".px")
        wait()
        assert not tab.is_disabled("#compile")
    tab.fill("#src",'let n: Int = "no"')
    tab.click("#check")
    wait("检查失败")
    assert "Int" in tab.inner_text("#out")
    tab.fill("#src",'print(input("demo").latency_ms)')
    tab.click("#run")
    wait("检查失败")
    assert "未授权" in tab.inner_text("#out")
    tab.click("#grantPanel summary")
    tab.check("#allowInput")
    tab.click("#compare")
    wait("两种结果一致")
    assert tab.inner_text("#out")=="142"
    tab.fill("#src","print(21 * 2)")
    assert not tab.is_checked("#allowInput")
    tab.click("#check")
    wait("检查通过")
    tab.select_option("#engine","ast")
    tab.press("#src","Control+Enter")
    wait()
    assert tab.inner_text("#out")=="42"
    with tab.expect_download() as dl:
        tab.click("#save")
    assert dl.value.path().read_text()=="print(21 * 2)"
    tab.set_input_files("#upload","examples/sets.px")
    tab.wait_for_function('document.getElementById("file").innerText.includes("sets.px")')
    assert tab.inner_text("#state")=="待运行"
    tab.click("#run")
    wait()
    assert "[1, 3, 5]" in tab.inner_text("#out")
    tab.fill("#src","pri")
    tab.check("#allowInput")
    tab.press("#src","Control+Space")
    tab.click("#suggestions button")
    assert tab.input_value("#src")=="print" and not tab.is_checked("#allowInput")
    tab.fill("#src","let signalValue = 1\nsig")
    tab.click("#suggest")
    tab.click("#suggestions button")
    assert tab.input_value("#src").endswith("signalValue")
    tab.select_option("#examples","curve.px")
    wait("Wasm 验证通过")
    assert "4.125" in tab.inner_text("#out")
    with tab.expect_download() as dl:
        tab.click("#wasmSave")
    assert dl.value.suggested_filename=="curve.wasm"
    assert dl.value.path().read_bytes()==Path("scalar/curve.wasm").read_bytes()
    tab.fill("#wasmValues","not_a_number")
    tab.click("#wasmTest")
    wait("检查失败")
    tab.select_option("#examples","deviation.px")
    wait("Wasm 验证通过")
    assert "5 组输入与 PXVM 一致" in tab.inner_text("#out")
    tab.screenshot(path="../px16-wasm.png")
    tab.fill("#wasmValues","319737")
    with tab.expect_download() as dl:
        tab.click("#appSave")
    assert dl.value.suggested_filename=="deviation.html"
    app=dl.value.path().read_bytes()
    assert app==Path("ProjectX-Deviation-1.6.html").read_bytes(),(len(app),app[2500:2750])
    assert b"319737" not in app and b"fn kernel" not in app
    demo=b.new_page(viewport={"width":390,"height":760})
    demo.on("pageerror", lambda err: errors.append(str(err)))
    demo.goto(Path("ProjectX-Deviation-1.6.html").resolve().as_uri())
    assert "超出范围 2 组" in demo.inner_text("#status")
    assert demo.evaluate("document.documentElement.scrollWidth<=innerWidth")
    demo.fill("#values","95,105,110")
    demo.click("button")
    assert "超出范围 1 组" in demo.inner_text("#status")
    demo.fill("#values","abc")
    demo.click("button")
    assert demo.inner_text("#error") and not demo.inner_text("#rows")
    demo.close()
    tab.fill("#src","fn kernel(x:Int)->Int{return x*2}")
    with tab.expect_download() as dl:
        tab.click("#appSave")
    with tempfile.TemporaryDirectory() as d:
        custom=Path(d)/"custom.html"
        custom.write_bytes(dl.value.path().read_bytes())
        demo=b.new_page()
        demo.goto(custom.as_uri())
        assert demo.input_value("#values")=="0"
        demo.fill("#values","21")
        demo.click("button")
        assert demo.inner_text("#rows tr td:last-child")=="42"
        demo.close()
    tab.set_viewport_size({"width":390,"height":780})
    assert tab.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors,errors
    print("UI OK")
    b.close()
