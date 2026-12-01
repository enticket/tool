from browser_support import accept_app_messages
"""Browser image/review flow with synthetic providers; never calls Meta or publishes."""
import base64
import os
from pathlib import Path
import urllib.request
from email import policy
from email.parser import BytesParser
from playwright.sync_api import sync_playwright, expect

from browser_support import install_library_routes, wait_for_js

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
    page = browser.new_page()
    errors, calls = [], []
    state = {'allowed': True, 'instagram_error': False, 'network_error': False, 'job': None, 'caption_error':False, 'publish_count': 0, 'published_image': b''}
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    accept_app_messages(page)
    install_library_routes(page)
    page.route('https://accounts.google.com/gsi/client', lambda route: route.fulfill(content_type='application/javascript', body='''
      window.google={accounts:{oauth2:{initTokenClient(opts){return {requestAccessToken(){opts.callback({access_token:'synthetic-google-token',expires_in:3600});}}},revoke(){}}}};
    '''))
    page.route('https://www.googleapis.com/oauth2/v3/userinfo', lambda route: route.fulfill(json={'email': 'staff@example.test'}))
    def api(route):
        path = route.request.url.split('/api/')[1]
        if path == 'session':
            route.fulfill(status=401,json={'error':'invalid_token'}); return
        if path == 'session/logout':
            route.fulfill(json={'ok':True}); return
        calls.append(path)
        assert route.request.method == 'POST'
        message = BytesParser(policy=policy.default).parsebytes(('Content-Type: '+route.request.headers['content-type']+'\r\n\r\n').encode()+route.request.post_data_buffer)
        fields = {part.get_param('name', header='content-disposition'): part.get_payload(decode=True) for part in message.iter_parts()}
        assert fields.pop('access_token',None) == (b'synthetic-google-token' if path == 'session/login' else None)
        if not state['allowed']:
            route.fulfill(status=403, json={'error': 'not_allowed'}); return
        if path == 'session/login':
            route.fulfill(json={'ok': True, 'allowed': True,'email':'staff@example.test'}); return
        assert path.startswith('instagram/')
        if path == 'instagram/connection':
            if state['instagram_error']:
                route.fulfill(status=503, json={'error': 'instagram_token_invalid'}); return
            route.fulfill(json={'ok': True, 'connected': True, 'account': {'id': '123', 'username': 'en__ticket', 'checkedAt': '2026-11-05T04:00:00Z'}}); return
        if path == 'instagram/caption':
            assert fields['file'].startswith(b'\xff\xd8')
            if state['caption_error']:
                status, code = state['caption_error']
                route.fulfill(status=status,json={'error':code}); return
            route.fulfill(json={'ok':True,'caption':'🎭 자동 공연\n📞 문의 | [문의 연락처]','missing':['inquiry'],'fields':{'title':'자동 공연','tags':'#엔티켓'}}); return
        if path == 'instagram/prepare':
            assert fields['file'].startswith(b'\xff\xd8')
            state['published_image'] = fields['file']
            assert fields['caption'] == b'' if fields['channel'] == b'story' else '확인한 문구 #엔티켓' in fields['caption'].decode()
            state['job'] = {'ok': True, 'draftId': fields['draft_id'].decode(), 'fingerprint': 'reviewed-image-digest', 'status': 'prepared', 'account': {'id': '123', 'username': 'en__ticket'}, 'channel': fields['channel'].decode()}
            route.fulfill(json=state['job']); return
        if path == 'instagram/publish':
            assert fields['fingerprint'] == b'reviewed-image-digest'
            assert fields['confirm'] == b'publish'
            assert 'file' not in fields
            state['publish_count'] += 1
            state['job'].update(status='published', mediaId='777')
            if state['network_error']:
                route.abort(); return
        route.fulfill(json=state['job'])
    page.route('**/api/**', api)
    page.goto(os.environ.get('TOOL_URL', 'http://127.0.0.1:8787'), wait_until='networkidle')
    page.locator('[data-tab="instagram"]').click()
    expect(page.locator('#igWork')).to_be_hidden()
    assert not calls
    page.locator('#gLoginBtn').click()
    expect(page.locator('#igWork')).to_be_visible()
    state['instagram_error'] = True
    page.locator('#igCheck').click()
    expect(page.locator('#igConnection')).to_contain_text('만료되었거나 취소')
    state['instagram_error'] = False
    page.locator('#igCheck').click()
    expect(page.locator('#igConnection')).to_contain_text('@en__ticket')
    def expect_reset():
        expect(page.locator('#igReview')).to_be_hidden()
        expect(page.locator('#igPreview')).to_be_hidden()
        expect(page.locator('#igEmpty')).to_be_visible()
        expect(page.locator('#igPrepare')).to_be_disabled()
        expect(page.locator('#igCaption')).to_have_value(page.locator('#igCaption').evaluate('(el)=>el.defaultValue'))
        expect(page.locator('#igText')).to_be_empty()
        expect(page.locator('#igZoom')).to_have_value('100')
        expect(page.locator('#igX')).to_have_value('0')
        expect(page.locator('#igY')).to_have_value('0')
        expect(page.locator('#igBackgroundMode')).to_be_checked()
        expect(page.locator('#igFormat')).to_have_value('frame')
        assert page.locator('#igFile').input_value() == ''
        assert not page.locator('#igPreview').get_attribute('src')
        expect(page.locator('#igConnectionBadge')).to_have_text('연결 확인 완료')

    fixture = page.evaluate('''() => {const c=document.createElement('canvas'); c.width=675;c.height=900;const ctx=c.getContext('2d');ctx.fillStyle='#602b89';ctx.fillRect(0,0,675,900);ctx.fillStyle='#edd039';ctx.fillRect(0,450,675,450);return c.toDataURL('image/png').split(',')[1];}''')
    page.locator('#igFile').set_input_files({'name': 'poster.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(fixture)})
    expect(page.locator('#igPrepare')).to_be_enabled()
    expect(page.locator('#igFormat')).to_have_value('frame')
    expect(page.locator('#igBackgroundMode')).to_be_checked()
    # At the poster's horizontal color boundary, the side margin blends both colors.
    edge,above,below=page.locator('#igPreview').evaluate("""async img=>{
        await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
        const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
        return [[8,675],[540,670],[540,680]].map(([x,y])=>ctx.getImageData(x,y,1,1).data[1]);
    }""")
    assert above+20<edge<below-20,(edge,above,below)
    expect(page.locator('#igField_inquiry')).to_be_hidden()
    page.locator('#igCaptionDetails summary').click()
    expect(page.locator('#igField_inquiry')).to_be_visible()
    image_before_caption = page.locator('#igPreview').get_attribute('src')
    page.locator('#igAutoCaption').click()
    expect(page.locator('#igField_title')).to_have_value('자동 공연')
    assert page.locator('#igPreview').get_attribute('src') == image_before_caption
    expect(page.locator('#igMissing_inquiry')).to_be_visible()
    expect(page.locator('#igCaptionPreview')).to_contain_text('자동 공연')
    assert state['publish_count']==0
    for status, code, message in [(429,'caption_rate_limited','사용 한도'),
                                  (503,'caption_verification_required','프로젝트의 인증'),
                                  (503,'caption_service_busy','일시적으로')]:
        state['caption_error'] = (status, code)
        page.locator('#igAutoCaption').click()
        expect(page.locator('#igCaptionStatus')).to_contain_text(message)
        expect(page.locator('#igField_title')).to_have_value('자동 공연')
        expect(page.locator('#igMissing_inquiry')).to_be_visible()
        assert state['publish_count'] == 0
    state['caption_error']=False
    page.locator('#igField_schedules').fill('2026.11.20.(금) 오후 7시\n2026.11.21.(토) 오후 3시')
    page.locator('#igField_tags').fill('#하나 #둘 #셋 #넷 #다섯 #여섯')
    expect(page.locator('#igCaptionPreview')).to_contain_text('2026.11.21.(토) 오후 3시')
    expect(page.locator('#igCaptionPreview')).not_to_contain_text('📞 문의')
    assert page.locator('#igCaption').input_value().count('#')==5
    expect(page.locator('#igMissing_tags')).to_be_visible()
    page.locator('#igField_title').fill('지울 문구')
    page.get_by_text('이미지 조절',exact=True).click()
    page.get_by_text('크기·위치 조절',exact=True).click()
    desktop_viewport = page.viewport_size
    for width in (320, 390):
        page.set_viewport_size({'width': width, 'height': 740})
        expect(page.locator('#igAdjustmentPreview')).to_be_visible()
        assert page.locator('#igAdjustmentPreview').get_attribute('src') == image_before_caption
        assert page.locator('#igZoom').bounding_box()['height'] >= 44
        assert page.locator('#igField_title').evaluate('(e) => getComputedStyle(e).fontSize') == '16px'
    page.set_viewport_size(desktop_viewport)
    expect(page.locator('#igAdjustmentPreview')).to_be_hidden()
    page.locator('#igZoom').fill('50')
    page.locator('#igReset').click()
    expect_reset()
    page.locator('#igFile').set_input_files({'name': 'poster.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(fixture)})
    expect(page.locator('#igPrepare')).to_be_enabled()
    page.locator('#igField_title').fill('확인한 문구 #엔티켓')
    page.locator('#igText').fill('엔티켓 테스트')
    expect(page.locator('#igPrepare')).to_be_enabled()
    expect(page.locator('#igCaptionPreview')).to_contain_text('확인한 문구')
    assert page.locator('#igPreview').evaluate('(img)=>[img.naturalWidth,img.naturalHeight]') == [1080, 1350]
    expect(page.locator('#igPreview')).to_be_visible()
    assert page.locator('#igPreview').bounding_box()['height']<=300
    if page.locator('#igChannel').input_value()=='feed':
        expect(page.locator('#igCaptionToggle')).to_be_visible()
        expect(page.locator('#igCaptionToggle')).to_have_attribute('aria-expanded','false')
        page.locator('#igCaptionToggle').click()
        expect(page.locator('#igCaptionToggle')).to_have_attribute('aria-expanded','true')
        page.locator('#igCaptionToggle').click()
    else:
        expect(page.locator('#igCaptionToggle')).to_be_hidden()
    with page.expect_download() as download:
        page.locator('#igDownload').click()
    preview = Path(download.value.path()).read_bytes()
    page.locator('#igPrepare').click()
    expect(page.locator('#igReviewImage')).to_be_visible()
    assert page.locator('#igReviewImage').get_attribute('src')==page.locator('#igPreview').get_attribute('src')
    assert page.locator('#igReviewCaption').text_content()==(page.locator('#igCaption').input_value() if page.locator('#igChannel').input_value()=='feed' else '')
    expect(page.locator('#igPublish')).to_be_disabled()
    expect(page.locator('#igReviewAccount')).to_contain_text('@en__ticket')
    expect(page.locator('#igField_title')).to_be_disabled()
    assert bytes(preview) == state['published_image']
    assert state['publish_count'] == 0
    page.locator('#igConfirm').check()
    page.locator('#igReviewClose').click()
    expect(page.locator('#igReview')).to_be_hidden()
    expect(page.locator('#igField_title')).to_be_enabled()
    expect(page.locator('#igField_title')).to_have_value('확인한 문구 #엔티켓')
    expect(page.locator('#igNew')).to_have_count(0)
    page.locator('#igPrepare').click()
    expect(page.locator('#igConfirm')).not_to_be_checked()
    page.locator('#igConfirm').check()
    expect(page.locator('#igPublish')).to_be_enabled()
    page.locator('#igPublish').click()
    expect(page.locator('#igStatus')).to_contain_text('게시 완료')
    expect(page.locator('#igPublish')).to_be_disabled()
    assert state['publish_count'] == 1
    expect_reset()
    expect(page.locator('#igRecover')).to_have_count(0)
    page.locator('#igFile').set_input_files({'name': 'next.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(fixture)})
    page.locator('[name=ig-channel-choice][value=story]').check()
    # Checking an older completed post must preserve the new image being edited.
    expect(page.locator('#igPreview')).to_be_visible()
    expect(page.locator('#igPrepare')).to_be_enabled()
    expect(page.locator('#igCaptionLabel')).to_be_hidden()
    expect(page.locator('#igStoryNote')).to_be_visible()
    wait_for_js(page, "document.getElementById('igPreview').naturalHeight===1920")
    expect(page.locator('#igPreview')).to_be_visible()
    assert page.locator('#igPreview').bounding_box()['height']<=300
    if page.locator('#igChannel').input_value()=='feed':
        expect(page.locator('#igCaptionToggle')).to_be_visible()
        expect(page.locator('#igCaptionToggle')).to_have_attribute('aria-expanded','false')
        page.locator('#igCaptionToggle').click()
        expect(page.locator('#igCaptionToggle')).to_have_attribute('aria-expanded','true')
        page.locator('#igCaptionToggle').click()
    else:
        expect(page.locator('#igCaptionToggle')).to_be_hidden()
    page.locator('#igPrepare').click()
    expect(page.locator('#igReviewImage')).to_be_visible()
    assert page.locator('#igReviewImage').get_attribute('src')==page.locator('#igPreview').get_attribute('src')
    assert page.locator('#igReviewCaption').text_content()==(page.locator('#igCaption').input_value() if page.locator('#igChannel').input_value()=='feed' else '')
    expect(page.locator('#igReviewAccount')).to_contain_text('스토리')
    expect(page.locator('#igPublish')).to_be_disabled()
    assert state['publish_count'] == 1
    state['network_error'] = True
    page.locator('#igConfirm').check()
    page.locator('#igPublish').click()
    expect(page.locator('#igStatus')).to_contain_text('결과를 확정하지 못했습니다')
    expect(page.locator('#igPublish')).to_be_disabled()
    expect(page.locator('#igReview')).to_be_visible()
    expect(page.locator('#igPreview')).to_be_visible()
    page.locator('#igReviewClose').click()
    page.locator('#igReset').click()
    expect_reset()
    assert state['publish_count'] == 2
    page.locator('#gLogoutBtn').click()
    expect(page.locator('#igWork')).to_be_hidden()
    assert not page.locator('#igPreview').get_attribute('src')
    assert page.locator('#igCaption').input_value() == page.locator('#igCaption').evaluate('(el)=>el.defaultValue')
    state['allowed'] = False
    page.locator('#gLoginBtn').click()
    expect(page.locator('#igGate')).to_contain_text('로그인이 필요한 기능입니다')
    expect(page.locator('#igWork')).to_be_hidden()
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    print('PASS: Google gate, manual reset, automatic reset after publish/recovery, preserved account/receipt/new edits, exact JPEG review, explicit confirmation, feed/story, logout and mobile (mocked providers)')
    browser.close()
