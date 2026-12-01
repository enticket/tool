from browser_support import install_library_routes, wait_for_js
"""Navigation state, persistence, grouped menu access and mobile collapse."""
import os, urllib.request
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium')
    page=browser.new_page(viewport={'width':1280,'height':900})
    install_library_routes(page)
    page.route('https://accounts.google.com/gsi/client',lambda r:r.fulfill(content_type='application/javascript',body="window.google={accounts:{oauth2:{initTokenClient(){return {requestAccessToken(){}}}}}}"))
    page.route('**/api/session',lambda r:r.fulfill(status=401,json={'error':'invalid_token'}))
    page.goto(os.environ.get('TOOL_URL','http://127.0.0.1:8787'),wait_until='networkidle')
    expect(page.locator('#navToggle')).to_have_attribute('aria-expanded','true')
    page.locator('#navToggle').click()
    expect(page.locator('#navToggle')).to_have_attribute('aria-expanded','false')
    wait_for_js(page, "Math.abs(document.querySelector('.gnb').getBoundingClientRect().width-72)<1")
    expect(page.locator('[data-tab=sms] .nav-label')).to_be_hidden()
    page.locator('[data-tab=sms]').click()
    expect(page.locator('#panel-sms')).to_be_visible()
    page.reload(wait_until='networkidle')
    expect(page.locator('#navToggle')).to_have_attribute('aria-expanded','false')
    page.screenshot(path='/tmp/nav-collapsed.png')
    page.locator('[data-tab=settlement]').click()
    expect(page.locator('#panel-settlement')).to_be_visible()
    expect(page.locator('#navToggle')).to_have_attribute('aria-expanded','false')
    other = page.locator('[data-tab=oseal]')
    other.hover()
    assert other.evaluate("el=>getComputedStyle(el,'::before').content") == 'none'
    assert other.evaluate("el=>getComputedStyle(el).backgroundColor") != 'rgba(0, 0, 0, 0)'
    assert page.locator('[data-subtab=settlement]').evaluate("el=>getComputedStyle(el,'::before').width") == '2px'
    page.locator('[data-tab=oseal]').click()
    expect(page.locator('#panel-oseal')).to_be_visible()
    expect(page.locator('#navToggle')).to_have_attribute('aria-expanded','false')
    page.locator('#navToggle').click()
    expect(page.locator('#navToggle')).to_have_attribute('aria-expanded','true')
    page.locator('[data-tab=oseal]').click()
    expect(page.locator('#panel-oseal')).to_be_visible()
    toggle = page.locator('#navToggle')
    nav = page.locator('#mainNav')
    for width,height in [(320,568),(390,844),(780,360)]:
        page.set_viewport_size({'width':width,'height':height})
        expect(nav).to_be_hidden()
        assert toggle.bounding_box()['height'] >= 44
        heading_top = page.locator('.panel-view.active h2').bounding_box()['y']
        toggle.click()
        expect(nav).to_be_visible()
        assert nav.bounding_box()['y'] + nav.bounding_box()['height'] <= height
        assert page.locator('.panel-view.active h2').bounding_box()['y'] == heading_top
        page.locator('[data-tab=settlement]').click()
        expect(nav).to_be_visible()
        page.locator('[data-tab=oseal]').click()
        expect(nav).to_be_hidden()
        expect(page.locator('#panel-oseal h2')).to_be_focused()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        toggle.click()
        page.keyboard.press('Escape')
        expect(toggle).to_be_focused()
        expect(nav).to_be_hidden()
    toggle.click()
    page.locator('[data-tab=sms]').click()
    expect(page.locator('#panel-sms h2')).to_be_focused()
    expect(nav).to_be_hidden()
    page.reload(wait_until='networkidle')
    expect(page.locator('#panel-sms')).to_be_visible()
    expect(nav).to_be_hidden()
    page.screenshot(path='/tmp/nav-mobile.png')
    browser.close()
print('PASS: navigation collapse, icon actions, saved preference, grouped menus and mobile')
