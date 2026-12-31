from pathlib import Path
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page(viewport={"width":1100,"height":900})
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(Path("Discovery04.html").resolve().as_uri())
    print(errors,ascii(page.locator("#cards").inner_text()),ascii(page.locator('#readout').inner_text()))
    assert page.locator('svg').count()==1 and not errors
    page.screenshot(path="../screen04.png")
    for k in ['server','wave','step','switch','spike','steady']:
        page.select_option('#scene',k)
        page.click('#next')
        page.click('#event')
        assert 'NaN' not in page.locator("#graph").inner_html()
    page.fill("#formula","avg(x)")
    page.click("#apply")
    assert page.locator("#err").inner_text()
    page.click("#reset")
    page.set_input_files('#upload','readings.csv')
    page.wait_for_function("document.querySelector('#input').value.startsWith('reading')")
    page.click("#go")
    with page.expect_download() as d:
        page.click("#download")
    assert Path(d.value.path()).read_bytes()==Path('example.csv').read_bytes()
    page.set_viewport_size({"width":390,"height":790})
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors
    print("browser checks passed")
    browser.close()


