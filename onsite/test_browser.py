"""Only fictitious lines and bookings. Load the same sandboxed template and XLSX bytes as the app."""
from pathlib import Path
from io import BytesIO
import base64
import shutil
import tempfile

from openpyxl import Workbook, load_workbook
from playwright.sync_api import sync_playwright, expect
from build import build


def sheet(name, rows):
    book = Workbook()
    for row in rows:
        book.active.append(row)
    buf = BytesIO()
    book.save(buf)
    return file(name, buf.getvalue())


def file(name, data):
    return {'name':name+'.xlsx', 'mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'buffer':data}


def samples(mixed, clipped=False):
    one = [['예매번호','공연명','공연일','공연시간','예매자명','연락처','SMS수신여부','이메일주소','이메일수신여부','좌석수','승인상태']]
    two = [['좌석idx','공연명','공연일','공연시간','예매번호','관람자명','연락처','성별','나이','지역','티켓수','좌석등급','권종','구매가격','결제방법']]
    orders = [('A','032-000-0000','수신','봄'),('B','0320000000','수신거부','봄'),('C','+82 32 000 0000','수신','여름')]
    if mixed:
        orders += [('D','010-0000-0001','수신','봄'),('E','010-0000-0002','수신거부','봄'),('F','032-000-0001','미확인','봄')]
    for code, phone, consent, show in orders:
        session = [show, '2026-01-01', '14:00']
        if clipped:
            session[0] = show + ' 공연 - 특별편'
        one.append([code,*session,code,phone,consent,'','',2 if code=='A' else 1,'카드수기결제 \n ,  승인' if code=='A' else ''])
        if clipped:
            one[-1][1] = show + ' 공연' + {'A':'..','B':'…','C':'�..'}.get(code,'...')
        for i in range(2 if code=='A' else 1):
            two.append([code+str(i),*session,code,code,phone,'여',32,'인천',1,'R','할인' if i else '일반',8000 if i else 10000,'신용카드'])
    if clipped:
        for rows in (one,two):
            rows[0].append('아이디')
            for row in rows[1:]:
                row.append('customer@example.lon..' if rows is one else 'customer@example.longdomain')
    return [sheet('seats',two),sheet('customers',one)]


def test(page, path):
    page.set_default_timeout(6000)
    payload = (path/'index.html').read_text(encoding='utf-8')
    template = payload.split('<template id="buyerTemplate">',1)[1].split('</script></template>',1)[0]+'</script>'
    js=(path/'assets/vendor/sheetjs/xlsx-0.20.3.min.js').read_text(encoding='utf-8')
    html = '<!doctype html><html lang="ko"><head>'+template.replace('<!-- BUYER_LIBRARY -->','<script>'+js+'</script>')+'</body></html>'
    requests,errors=[],[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda route: route.fulfill(content_type='text/html',body='<iframe sandbox="allow-scripts allow-downloads" width="1120" height="1600"></iframe>') if route.request.url=='https://test.invalid/' else route.abort())
    page.goto('https://test.invalid/')
    page.on('request',lambda r:requests.append(r.resource_type))
    page.locator('iframe').evaluate('(el,html)=>{el.srcdoc=html}',html)
    f=page.frame_locator('iframe').locator
    def view(name):
        page.locator('iframe').evaluate('(el,name)=>el.contentWindow.postMessage({buyerView:name},"*")',name)
    def save(selector):
        with page.expect_download() as event:
            f(selector).click()
        data=event.value.path().read_bytes()
        return data,[list(s.values) for s in load_workbook(BytesIO(data))]
    def mode(value):
        f('#exOnsite').select_option(value)
    expect(f('#buyerWork')).to_be_visible()
    f('#buyerInput').set_input_files(samples(True, clipped=True))
    expect(f('#buyerSave')).to_be_enabled()
    _,(roster,detail)=save('#buyerSave')
    expect(f('#buyerWork')).not_to_contain_text('대조 오류')
    assert len(roster)==4 and all(r[7]=='봄 공연 - 특별편' for r in roster[1:])
    assert len(detail)==8 and all(r[2]==('여름' if r[5]=='C' else '봄')+' 공연 - 특별편' for r in detail[1:])
    f('#buyerReset').click()
    f('#buyerInput').set_input_files(samples(False))
    expect(f('#buyerSave')).to_be_enabled()
    expect(f('#buyerRosterCount')).to_have_text('0행')
    expect(f('#buyerDetailCount')).to_have_text('4행')
    expect(f('#buyerPreview tbody tr')).to_have_count(4)
    _,(roster,detail)=save('#buyerSave')
    assert detail[0][-2:]==('결제수단','승인상태')
    assert all(r[-2]=='신용카드' and (r[-1] or '')==('카드수기결제, 승인' if r[5]=='A' else '') for r in detail[1:])
    assert len(roster)==1 and len(detail)==5
    f('#buyerReset').click()
    # Drop a second batch over the table, outside the original upload area.
    expect(f('#buyerTable th').first).to_have_text('번호')
    f('#buyerInput').set_input_files(samples(True)[:1])
    expect(f('#buyerShows tr')).to_have_count(2)
    booking=samples(True)[1]
    f('#buyerShows td').first.evaluate("""(target,data)=>{
      const transfer=new DataTransfer();
      const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      transfer.items.add(new File([bytes],'customers.xlsx'));
      for(const type of ['dragover','drop']){
        const event=new DragEvent(type,{dataTransfer:transfer,bubbles:true,cancelable:true});
        if(target.dispatchEvent(event)) throw Error('File drop not handled');
      }
    }""",base64.b64encode(booking['buffer']).decode())
    expect(f('#buyerShows tr td:first-child')).to_have_text(['1','2'])
    expect(f('#buyerSave')).to_be_enabled()
    data,(roster,detail)=save('#buyerSave')
    assert {r[2] for r in roster[1:]}=={'D','E','F'}
    assert len(detail)==8 and sum(r[12] for r in detail[1:])==68000
    f('#buyerUse').click()
    view('extract')
    expect(f('#exOnsite')).to_have_value('exclude')
    expect(f('#exSms')).to_have_value('yes')
    expect(f('#exAmount')).to_have_text('10,000원')
    f('#extractAdvanced > summary').click()
    mode('only')
    expect(f('#exSms')).to_be_disabled()
    expect(f('#exAmount')).to_have_text('38,000원')
    expect(f('#exBookings')).to_have_text('3건')
    expect(f('#exSeats')).to_have_text('4매')
    expect(f('#extractNotice')).not_to_contain_text('미확인')
    f('#extractCustom').click()
    f('#extractAll').click()
    _,(out,)=save('#extractSave')
    result=[dict(zip(out[0],r)) for r in out[1:]]
    assert {r['예매번호']:r['구매금액'] for r in result}=={'A':18000,'B':10000,'C':10000}
    assert all(r['SMS수신여부']=='해당 없음' and r['예매 건수']==1 for r in result)
    f('#exAmountScope').select_option('contact')
    expect(f('#exAmount')).to_have_text('38,000원')
    mode('include')
    expect(f('#exSms')).to_have_value('yes')
    expect(f('#exAmount')).to_have_text('48,000원')
    f('#exSms').select_option('')
    expect(f('#exAmount')).to_have_text('68,000원')
    f('#exPick-exclude summary').click()
    f('#exPick-exclude').get_by_label('봄',exact=True).check()
    expect(f('#exAmount')).to_have_text('10,000원')
    f('#extractClear').click()
    expect(f('#exOnsite')).to_have_value('exclude')
    expect(f('#exSms')).to_have_value('yes')
    f('#extractReset').click()
    f('#extractInput').set_input_files([file('roundtrip',data),file('duplicate',data)])
    expect(f('#exAmount')).to_have_text('10,000원')
    f('#extractAdvanced > summary').click()
    mode('only')
    expect(f('#exAmount')).to_have_text('38,000원')
    assert not errors, errors
    assert not requests, requests
    print('PASS: empty contact sheet, office phone variants, split fares, guest and SMS filters, exclusions, deduplication, download, re-import and offline processing')


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    root=Path(tmp)/'client'
    build(root,'032-000-0000')
    browser=p.chromium.launch(executable_path=shutil.which('google-chrome'))
    test(browser.new_page(viewport={'width':1300,'height':900}),root)
    browser.close()
