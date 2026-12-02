"""Check the downloaded workbook against the dimensions and styles of the basic form."""
import zipfile
import xml.etree.ElementTree as ET
from openpyxl import load_workbook

NS = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}


def assert_settlement_styles(path, expected):
    with zipfile.ZipFile(path) as archive:
        sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    cells = {cell.get('r'): cell for cell in sheet.findall('.//s:sheetData/s:row/s:c', NS)}
    for tag in ('row', 'c', 'f', 'v'):
        assert all('{http://www.w3.org/XML/1998/namespace}space' not in el.attrib
                   for el in sheet.iterfind('.//s:' + tag, NS)), tag
    for ref, value in expected.items():
        if ref.startswith('!'):
            continue
        assert int(cells[ref].get('s', 0)) == value['s'], ref
        if value.get('f'):
            assert cells[ref].get('t') != 'e', ref
            assert cells[ref].find('s:f', NS).text == value['f'], ref
    ws = load_workbook(path).active
    for ref, name, size in [('B1','나눔고딕',26), ('F2','나눔고딕',10), ('B6','굴림',9),
                            ('B13','굴림',10), ('M14','맑은 고딕',10)]:
        assert (ws[ref].font.name, ws[ref].font.sz) == (name, size), ref
    header = next(c.row for c in ws['B'] if c.value == '4. 기타거래내역')
    total = next(c.row for c in ws['B'] if c.row > header and c.value == '합계')
    for r in range(header + 2, total):
        assert isinstance(ws[f'J{r}'].value, (int, float))
        assert ws[f'N{r}'].value == 0 and ws[f'N{r}'].data_type == 'n'
        assert ws[f'AH{r}'].value == f'=J{r}*N{r}'
    assert ws['B1'].font.bold and ws['B1'].border.top.style == 'medium'
    assert ws['B2'].border.left.style == 'thick'
    assert ws['M16'].border.bottom.color.rgb == 'FF92D050'
    assert ws.row_dimensions[1].height == 54.95 and ws.column_dimensions['A'].width == 3.625
    assert ws.page_setup.fitToWidth == 1 and ws.page_setup.fitToHeight == 0
    assert ws.page_margins.top == ws.page_margins.bottom == 0.75
    assert len(ws.merged_cells.ranges) == len(expected['!merges'])
    print('PASS: basic form fonts, borders, dimensions, print settings and exported formulas')
