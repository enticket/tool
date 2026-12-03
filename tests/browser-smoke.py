from browser_support import accept_app_messages
"""Local-only onboarding smoke checks; no authenticated service writes."""
import base64
import json
import ssl
import os
import tempfile
import zipfile
import urllib.request
from pathlib import Path
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright, expect

TEMP = tempfile.TemporaryDirectory(prefix='enticket-browser-')
ROOT = Path(TEMP.name)
from browser_support import install_library_routes, wait_for_js
from settlement_styles import assert_settlement_styles

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), headless=True)
    page = browser.new_page(accept_downloads=True)
    errors = []
    failed = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('requestfailed', lambda request: failed.append(request.url.split('?')[0]))
    install_library_routes(page)
    backend_requests = []
    def block_backend(route):
        backend_requests.append(route.request.url)
        route.abort()
    page.route('**/*.workers.dev/**', block_backend)
    page.route('https://accounts.google.com/**', block_backend)
    page.route('**/api/**', block_backend)
    page.on('dialog', lambda dialog: dialog.accept())
    accept_app_messages(page)
    response = page.goto(os.environ.get('TOOL_URL', 'http://127.0.0.1:8000'), wait_until='networkidle')
    expect(page.locator('#gLoginBtn')).to_be_hidden()
    assert page.locator('[data-cloud-only]:visible').count() == 0
    assert page.evaluate('gdrive.isLoggedIn() === false && gdrive.isAllowed() === false')
    assert response.status == 200
    assert page.evaluate('typeof XLSX !== "undefined" && typeof fflate !== "undefined"')
    for tab in ['excel', 'sms', 'poster', 'settlement', 'oseal']:
        page.locator(f'[data-tab="{tab}"]').click()
        expect(page.locator(f'#panel-{tab}')).to_be_visible()
    print('PASS: HTTP, CDN dependencies, all five tabs')

    fixture = page.evaluate('''() => {
      const wb = XLSX.utils.book_new();
      const rows = [
        ['공연명','공연일','공연시간','좌석수','관람자명','연락처','예매번호'],
        ['환경검증','2026-10-13','19:00',1,'테스트가','01000000001','TEST001'],
        ['환경검증','2026-10-13',null,1,'테스트나','01000000002','TEST002'],
        ['환경검증','2026-10-13','19:00',1,'테스트가','01000000001','TEST003']
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'fixture');
      return XLSX.write(wb, {type:'base64',bookType:'xlsx'});
    }''')
    file = {'name':'synthetic.xlsx', 'mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'buffer':base64.b64decode(fixture)}
    page.locator('[data-tab="excel"]').click()
    page.locator('#xlFileInput').set_input_files(file)
    expect(page.locator('#xlOutput table tr')).to_have_count(4)
    with page.expect_download() as event:
        page.locator('#xlDownload').click()
    event.value.save_as(ROOT / 'cleaned.xlsx')
    output = base64.b64encode((ROOT / 'cleaned.xlsx').read_bytes()).decode()
    rows = page.evaluate('''data => {
      const wb=XLSX.read(data,{type:'base64'});
      return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {header:1});
    }''', output)
    assert len(rows) == 4 and rows[0] == ['공연명','공연일','공연시간','좌석수','관람자명','연락처','예매번호'], rows
    assert all(row[0] == '환경검증' for row in rows[1:]), rows
    from openpyxl import load_workbook
    roster = load_workbook(ROOT / 'cleaned.xlsx').active
    assert any(cell.value in (None, '') for cell in roster['C'][1:])
    for row in roster:
        for cell in row:
            assert cell.font.sz == 10
            for side in ('left', 'right', 'top', 'bottom'):
                edge = getattr(cell.border, side)
                assert edge.style == 'thin' and edge.color.rgb == 'FFB7B7B7', cell.coordinate
    assert roster.sheet_properties.pageSetUpPr.fitToPage and int(roster.page_setup.paperSize) == 9
    assert roster.page_setup.fitToWidth == 1 and roster.page_setup.fitToHeight == 0
    assert '$A$1:$G$4' in str(roster.print_area) and roster['A2'].alignment.wrap_text
    print('PASS: booking XLSX upload, three-row conversion, XLSX download/readback')

    page.locator('[data-tab="sms"]').click()
    page.locator('#smsFileInput').set_input_files(file)
    expect(page.locator('#smsCount')).to_contain_text('2명')
    with page.expect_download() as event:
        page.locator('#smsDlTxt').click()
    event.value.save_as(ROOT / 'sms.txt')
    lines = (ROOT / 'sms.txt').read_text().splitlines()
    assert len(lines) == 2 and all('테스트' in line for line in lines), lines
    assert any('010-0000-0001' in line for line in lines), lines
    with page.expect_download() as event:
        page.locator('#smsDlXlsx').click()
    event.value.save_as(ROOT / 'sms.xlsx')
    sms = load_workbook(ROOT / 'sms.xlsx').active
    assert sms.title == '문자발송명단' and sms.max_row == 3
    assert sorted(cell.value for cell in sms['B'][1:]) == ['010-0000-0001', '010-0000-0002']
    assert '$A$1:$B$3' in str(sms.print_area) and int(sms.page_setup.paperSize) == 9
    assert sms.sheet_properties.pageSetUpPr.fitToPage and (sms.page_setup.fitToWidth,sms.page_setup.fitToHeight) == (1,0)
    for row in sms:
        for cell in row:
            assert cell.font.sz == 10 and all(getattr(cell.border, side).style == 'thin' and getattr(cell.border, side).color.rgb == 'FFB7B7B7' for side in ('left','right','top','bottom'))
    print('PASS: SMS duplicate removal and TXT download')

    # Generate a synthetic canvas fixture, without editing user images.
    png = page.evaluate('''() => {
      const c=document.createElement('canvas'); c.width=100; c.height=200;
      c.getContext('2d').fillRect(0,0,100,200); return c.toDataURL().split(',')[1];
    }''')
    page.locator('[data-tab="poster"]').click()
    page.locator('.imgdrop[data-box="poster"] input').set_input_files({'name':'synthetic.png','mimeType':'image/png','buffer':base64.b64decode(png)})
    cards = page.locator('.imgbox-results[data-box="poster"] .card')
    expect(cards).to_have_count(2)
    expect(cards.nth(0)).to_contain_text('238×476px')
    expect(cards.nth(1)).to_contain_text('650×1300px')
    with page.expect_download() as event:
        cards.nth(0).locator('.dl').click()
    event.value.save_as(ROOT / 'poster.jpg')
    assert (ROOT / 'poster.jpg').read_bytes()[:2] == b'\xff\xd8'
    print('PASS: two poster sizes, aspect ratio, JPEG download')
    reset_images = page.locator("#panel-poster .ig-footer #imClear")
    reset_images.click()
    expect(cards).to_have_count(0)
    expect(reset_images).to_be_disabled()
    # Exercise actual settlement generation, then use its output for sealing.
    page.locator('[data-tab="settlement"]').click()
    settlement_fixture = page.evaluate("""() => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
        ['공연명','공연일','공연시간','권종','판매가격','수량','좌석등급'],
        ...[
          ['일반',6000,'A석'], ['일반',4000,'S석'], ['일반',3000,'R석'],
          ['일반',4000,'R석'], ['단체',4000,'R석'], ['할인',1000,'VIP'], ['일반',8000,'일반석']
        ].map(([type,price,grade])=>['이관검증','2026-10-14','19:00',type,price,1,grade])
      ]), '판매');
      return XLSX.write(wb, {type:'base64', bookType:'xlsx'});
    }""")
    page.locator('#sessions input[type=file]').first.set_input_files({
        'name':'sales.xlsx', 'mimeType':file['mimeType'], 'buffer':base64.b64decode(settlement_fixture)})
    channel = page.locator('#sessions .channel').first
    expect(channel.locator('.ch-head').get_by_role('status')).to_have_text('7행 · 7장')
    editor = channel.locator('.map-row')
    edit = channel.get_by_role('button', name='엔티켓 컬럼 수정')
    expect(editor).to_be_hidden()
    edit.press('Enter')
    price_column = editor.get_by_label('구매가격')
    price_column.select_option('-1')
    expect(channel.get_by_role('status')).to_have_text('컬럼 확인 필요')
    price_column.select_option(label='판매가격')
    expect(channel.get_by_role('status')).to_have_text('7행 · 7장')
    edit.press('Enter')
    expect(editor).to_be_hidden()
    expect(page.locator('#genSettlement')).to_be_enabled()
    price_mode = page.get_by_role('switch', name='금액별 정산')
    table = page.locator('#output table')
    headers = table.locator('thead tr').first.locator('th')
    assert headers.all_text_contents()[1:5] == ['공연일시', '등급', '권종', '판매(원)']
    expected_order = [
        ['VIP','할인',1000], ['R석','단체',4000], ['R석','일반',4000], ['R석','일반',3000],
        ['S석','일반',4000], ['A석','일반',6000], ['일반석','일반',8000],
    ]
    detail_rows = table.locator('tbody tr:not(.total)')
    def preview_order():
        return detail_rows.evaluate_all("""rows => rows.map(row => {
          const type = row.querySelector('td.l');
          return [type.previousElementSibling.textContent, type.textContent,
                  Number(type.nextElementSibling.textContent.replace(/[₩,]/g,''))];
        })""")
    assert preview_order() == expected_order
    boundaries = table.locator('tr.grade-start')
    expect(boundaries).to_have_count(4)
    assert boundaries.first.locator('td').first.evaluate(
        'cell => getComputedStyle(cell).borderTop') == '1px solid rgb(85, 85, 85)'
    first = detail_rows.first
    merged = first.locator('td[rowspan]')
    ticket = first.locator('td.l')
    background = 'e => getComputedStyle(e).backgroundColor'
    ticket.hover()
    highlighted = ticket.evaluate(background)
    for index in range(2):
        cell = merged.nth(index)
        assert cell.evaluate(background) != highlighted
        cell.hover()
        assert cell.evaluate(background) == highlighted
        assert ticket.evaluate(background) != highlighted

    price_mode.check()
    assert headers.all_text_contents()[1:3] == ['공연일시', '판매(원)']
    expect(table.get_by_role('columnheader', name='등급', exact=True)).to_have_count(0)
    expect(table.get_by_role('columnheader', name='권종', exact=True)).to_have_count(0)
    expect(detail_rows).to_have_count(5)
    expect(detail_rows.first.locator('td').nth(2)).to_have_text('₩8,000')
    expect(detail_rows.nth(2).locator('td').first).to_have_text('₩4,000')
    expect(detail_rows.nth(2).locator('td').nth(1)).to_have_text('3')
    expect(table).not_to_contain_text('R석')
    expect(page.locator('#liveGrossSales')).to_have_text('₩30,000')
    price_mode.uncheck()
    assert preview_order() == expected_order
    expect(page.locator('#liveGrossSales')).to_have_text('₩30,000')
    expect(page.get_by_role('button',name='드라이브 저장',include_hidden=True)).to_have_count(0)
    page.evaluate('''()=>{
      const write=writeStyledWorkbook;
      window.writeStyledWorkbook=wb=>{window.__expectedSettlement=structuredClone(wb.Sheets[wb.SheetNames[0]]);return write(wb);};
    }''')
    with page.expect_download() as event:
        page.locator('#genSettlement').click()
    settlement_path = ROOT / 'settlement.xlsx'
    event.value.save_as(settlement_path)
    assert zipfile.is_zipfile(settlement_path)
    encoded = base64.b64encode(settlement_path.read_bytes()).decode()
    exported_order = page.evaluate("""([encoded,count])=>{
      const wb = XLSX.read(encoded,{type:'base64'}), sheet = wb.Sheets[wb.SheetNames[0]];
      return Array.from({length:count},(_,i)=>['H','J','M'].map(col=>sheet[col+(16+i)].v));
    }""", [encoded,len(expected_order)])
    assert exported_order == expected_order
    assert_settlement_styles(settlement_path, page.evaluate('window.__expectedSettlement'))
    print('PASS: settlement 30,000 gross / 28,020 payout, XLSX generation')

    price_mode.check()
    page.locator('#addSession').click()
    second = page.locator('#sessions .node').nth(1)
    second.locator('input[type=file]').first.set_input_files({
        'name':'second.xlsx', 'mimeType':file['mimeType'], 'buffer':base64.b64decode(settlement_fixture)})
    expect(page.locator('#liveGrossSales')).to_have_text('₩60,000')
    with page.expect_download() as event:
        page.locator('#genSettlement').click()
    event.value.save_as(ROOT / 'multi.xlsx')
    multi = load_workbook(ROOT / 'multi.xlsx').active
    assert 'D14:L15' in multi.merged_cells and multi['B21'].value == 2
    assert multi['M21'].border.top.style == 'medium' and multi['M21'].border.top.color.rgb == 'FF92D050'
    assert multi['M20'].border.bottom.style is None and multi.row_dimensions[20].height == 17.25
    price_mode.uncheck()

    from io import BytesIO
    from openpyxl import Workbook
    def upload_grade(round_node, grade):
        book = Workbook()
        book.active.append(['권종', '판매가격', '수량', '좌석등급'])
        book.active.append(['일반', 10000, 2, grade])
        buf = BytesIO()
        book.save(buf)
        filename = f'{grade or "미지정"}.xlsx'
        round_node.locator('input[type=file]').first.set_input_files({
            'name':filename, 'mimeType':file['mimeType'], 'buffer':buf.getvalue()})
        expect(round_node.locator('.ch-drop.loaded')).to_contain_text(filename)

    def download_grade_sheet():
        with page.expect_download() as event:
            page.locator('#genSettlement').click()
        return load_workbook(BytesIO(Path(event.value.path()).read_bytes())).active

    upload_grade(page.locator('#sessions .node').first, '일반석')
    upload_grade(second, None)
    grade_header = table.get_by_role('columnheader', name='등급', exact=True)
    expect(grade_header).to_have_count(0)
    expect(table.locator('tr.total td').first).to_have_attribute('colspan','4')
    basic = download_grade_sheet()
    assert basic['I14'].value == '권종' and basic['I16'].value == '일반'
    assert {'D14:H15', 'I14:L15'} <= {str(r) for r in basic.merged_cells.ranges}
    upload_grade(second, '2층')
    expect(grade_header).to_have_count(1)
    assert table.locator('td.seat-grade').all_text_contents() == ['일반석','2층']
    graded = download_grade_sheet()
    assert [graded[f'H{r}'].value for r in (14,16,17)] == ['등급','일반석','2층']
    second.locator('.ch-eye').first.click()
    expect(grade_header).to_have_count(0)

    page.locator('[data-tab="oseal"]').click()
    expect(page.locator('#osealWork')).to_be_hidden()
    page.locator('#localStampInput').set_input_files({
        'name':'invalid.png', 'mimeType':'image/png', 'buffer':b'not an image'})
    expect(page.locator('#localStampStatus')).to_contain_text('실패')
    expect(page.locator('#osealWork')).to_be_hidden()
    stamp_file = {'name':'synthetic-stamp.png','mimeType':'image/png','buffer':base64.b64decode(png)}
    page.locator('#localStampInput').set_input_files(stamp_file)
    expect(page.locator('#osealWork')).to_be_visible()
    # Excel stores repeated formulas as a leader and self-closing follower tags.
    shared_path = ROOT / 'shared-formulas.xlsx'
    with zipfile.ZipFile(settlement_path) as src, zipfile.ZipFile(shared_path, 'w') as dst:
        for entry in src.infolist():
            content = src.read(entry)
            if entry.filename == 'xl/worksheets/sheet1.xml':
                for r in range(16, 22):
                    formula = f'<f>SUM(P{r}:AD{r})</f>'.encode()
                    assert content.count(formula) == 1
                    shared = (b'<f t="shared" si="0" ref="AE16:AE21">SUM(P16:AD16)</f>'
                              if r == 16 else b'<f t="shared" si="0"/>')
                    content = content.replace(formula, shared)
            dst.writestr(entry, content)
    page.locator('#osealFileInput').set_input_files(shared_path)
    expect(page.locator('#osealStatus')).to_contain_text('변환 완료')
    def assert_seal_amounts():
        preview = page.locator('#osealPreview')
        for amount in ('30,000', '1,980', '28,020'):
            expect(preview).to_contain_text(amount)
    assert_seal_amounts()
    expect(page.locator('#osealPreview')).to_contain_text('2026-10-14 19:00')
    # In the basic form the ticket counts have an accounting fill without a currency symbol.
    # The first two detail rows share one thin border, including their merged channel cells.
    sheet_preview = page.locator('#osealPreview .oseal-sheet')
    expect(sheet_preview.locator('.oseal-grid')).to_have_count(1)
    geometry = sheet_preview.evaluate("""sheet => {
      const row = sheet.querySelector('table').rows[18];
      let column = 0;
      const quantity = Array.from(row.cells).find(td => (column += td.colSpan) > 15);
      const box = quantity.getBoundingClientRect(), x = (box.left + box.right) / 2;
      const range = document.createRange();
      range.selectNodeContents(quantity);
      const number = range.getBoundingClientRect();
      const borders = Array.from(sheet.querySelector('.oseal-grid').children).filter(line => {
        const rect = line.getBoundingClientRect();
        return line.style.borderTopWidth && rect.left < x && x < rect.right
          && rect.top <= box.top + 0.1 && rect.bottom >= box.top - 0.1;
      });
      return {rightAligned: box.right - number.right < number.left - box.left,
              widths: borders.map(line => line.style.borderTopWidth)};
    }""")
    assert geometry == {'rightAligned': True, 'widths': ['1px']}, geometry
    exported = load_workbook(settlement_path, data_only=True).active
    assert [exported[ref].value for ref in ('B11','M11','AD5')] == [30000,1980,28020]
    # Saving with openpyxl clears the formula caches, like older tool exports.
    legacy = load_workbook(settlement_path)
    legacy.active.title = '공연장 정산'
    legacy.create_sheet('요약')['A1'] = "='공연장 정산'!$AD$5"
    legacy_path = ROOT / 'legacy.xlsx'
    legacy.save(legacy_path)
    page.locator('#osealFileInput').set_input_files(legacy_path)
    expect(page.locator('#osealFname')).to_contain_text('legacy')
    assert_seal_amounts()
    for width, height in [(320, 740), (740, 320), (1280, 900)]:
        page.set_viewport_size({'width': width, 'height': height})
        wait_for_js(page, """() => {
          const wrap = document.querySelector('.prev-wrap'), sheet = wrap.firstElementChild;
          const style = getComputedStyle(wrap);
          const available = wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return Math.abs(sheet.getBoundingClientRect().width - Math.min(available, sheet.offsetWidth)) < 2
            && wrap.scrollWidth <= wrap.clientWidth + 1;
        }""")
    with page.expect_download() as event:
        page.locator('#osealDlXlsx').click()
    sealed_path = ROOT / 'sealed.xlsx'
    event.value.save_as(sealed_path)
    sealed = load_workbook(sealed_path)
    assert sealed['요약']['A1'].value == "='공연장 정산'!$AD$7"
    assert '$A$1:' in str(sealed.active.print_area)
    with zipfile.ZipFile(sealed_path) as archive:
        assert any(name.startswith('xl/media/') for name in archive.namelist())
        assert any('원 본 대 조 필' in archive.read(name).decode('utf-8')
                   for name in archive.namelist() if name.endswith('.xml'))
    with page.expect_download() as event:
        page.locator('#osealDlPdf').click()
        wait_for_js(page, "/PDF (저장 완료|생성 실패)/.test(document.getElementById('osealStatus').textContent)")
        assert 'PDF 저장 완료' in page.locator('#osealStatus').inner_text(), page.locator('#osealStatus').inner_text()
    event.value.save_as(ROOT / 'sealed.pdf')
    assert (ROOT / 'sealed.pdf').read_bytes().startswith(b'%PDF-')
    page.locator('#osealFileInput').set_input_files({'name':'wrong.xls','mimeType':'application/vnd.ms-excel','buffer':b''})
    expect(page.locator('#osealStatus')).to_contain_text('xlsx 파일만')
    expect(page.locator('#osealBtnRow')).to_be_hidden()
    expect(page.locator('#osealPreview')).to_be_empty()
    print('PASS: local stamp + generated settlement -> sealed XLSX and PDF')

    page.locator('#panel-oseal .ig-footer #osealReset').click()
    expect(page.locator('#osealPreview')).to_be_empty()
    expect(page.locator('#osealStatus')).to_be_empty()
    expect(page.locator('#osealWork')).to_be_hidden()
    expect(page.locator('#osealBtnRow')).to_be_hidden()
    assert not page.evaluate('gdrive.hasLocalStamp()')
    page.locator('#localStampInput').set_input_files(stamp_file)
    expect(page.locator('#osealWork')).to_be_visible()
    for tab, button, output in [('excel','xlReset','xlOutput'), ('sms','smsReset','smsOutput'),
                                ('settlement','settlementReset','output')]:
        page.locator(f'.tab[data-tab="{tab}"]').click()
        assert page.locator('#'+output).inner_text().strip()
        page.locator('#'+button).click()
        expect(page.locator('#'+output)).to_be_empty()
    expect(page.locator('#sessions .node')).to_have_count(1)
    expect(page.locator('#genSettlement')).to_be_disabled()
    page.locator('[data-tab="oseal"]').click()
    page.reload(wait_until='networkidle')
    expect(page.locator('#panel-oseal')).to_be_visible()
    assert not page.evaluate('gdrive.hasLocalStamp()')
    assert page.evaluate("Object.keys(localStorage).every(key=>key==='enticket-nav-collapsed') && sessionStorage.length === 0")
    assert not backend_requests, backend_requests
    assert not failed, failed
    print('PASS: clearing/reloading forgets stamp; no login, Worker or API calls')
    page.set_viewport_size({'width':390,'height':844})
    page.locator('#navToggle').click()
    page.locator('[data-tab="settlement"]').click()
    page.locator('[data-subtab="settlement"]').click()
    page.locator('#suppToggle').click()
    row = page.locator('.etc-row2').first
    price = row.locator('[data-f="단가"]').bounding_box()
    quantity = row.locator('[data-f="수량"]').bounding_box()
    assert price['y'] == quantity['y'] and price['x'] < quantity['x']
    page.locator('#navToggle').click()
    page.locator('[data-tab="settlement"]').click()
    page.locator('[data-tab="oseal"]').click()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    print('PASS: no JavaScript runtime errors')
    print('Unverified optional external requests:', json.dumps(failed))
    browser.close()
