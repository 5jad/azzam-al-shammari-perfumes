// يستلم الطلبات من الموقع ويرتبها بثلاث صفحات: الكل، مؤكد، ملغي.
// انسخه من الأدمن > الإعدادات > Google Sheets، لأن الرمز هناك ينحط مكانه تلقائياً.
const KEY = '__KEY__'
const HEADERS = ['رقم الطلب', 'التاريخ', 'الحالة', 'الاسم', 'الموبايل', 'المحافظة', 'العنوان', 'الساعة', 'العدد', 'المجموع', 'ملاحظات']
const WIDTHS = [85, 165, 80, 160, 125, 105, 260, 220, 65, 120, 220]
const DATA = HEADERS.length - 1 // كل الأعمدة من الموقع، إلا الملاحظات فهي لصاحب المتجر
const COLORS = { 'جديد': ['#fff3cd', '#6b4e00'], 'مؤكد': ['#d6f0df', '#0f5a2c'], 'ملغي': ['#fbdcdc', '#8f1d1d'] }

function doPost(e) {
  const lock = LockService.getScriptLock()
  try {
    const body = JSON.parse(e.postData.contents)
    if (body.key !== KEY) return reply({ ok: false, error: 'key' })
    lock.waitLock(20000) // طلبين بنفس اللحظة ما يكتبون بنفس السطر
    const book = SpreadsheetApp.getActive()
    const all = prepare(book)
    save(all, body.orders)
    SpreadsheetApp.flush()
    return reply({ ok: true })
  } catch (err) {
    return reply({ ok: false, error: String(err) })
  } finally {
    lock.releaseLock()
  }
}

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON)
}

/** الطلب الموجود يتحدث بمكانه، والجديد ينضاف، والأحدث دائماً فوق. */
function save(sheet, orders) {
  if (!orders.length) return
  const count = sheet.getLastRow() - 1
  const ids = count > 0 ? sheet.getRange(2, 1, count, 1).getValues().map((r) => Number(r[0])) : []
  const added = []
  orders.forEach((o) => {
    const row = [o.id, new Date(o.time), o.status, o.name, o.phone, o.province, o.address, o.watch, o.quantity, o.total].map(safe)
    const at = ids.indexOf(o.id)
    if (at >= 0) sheet.getRange(at + 2, 1, 1, DATA).setValues([row])
    else added.push(row)
  })
  if (!added.length) return
  const start = ids.length + 2
  const missing = start + added.length - 1 - sheet.getMaxRows()
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing + 500)
  sheet.getRange(start, 1, added.length, DATA).setValues(added)
  // الملاحظات تتحرك وية طلبها
  sheet.getRange(2, 1, ids.length + added.length, HEADERS.length).sort({ column: 1, ascending: false })
}

/** كلام الزبون يبقى كلام: إذا بدا بـ = ما يتحول لمعادلة. */
function safe(value) {
  return typeof value === 'string' && /^[=+\-@']/.test(value) ? "'" + value : value
}

function prepare(book) {
  const found = book.getSheetByName('الكل')
  if (found && book.getSheetByName('ملغي')) return found // وإلا أول تشغيل انقطع، فنكمله
  book.setSpreadsheetTimeZone('Asia/Baghdad')
  const first = book.getSheets()[0]
  const empty = book.getSheets().length === 1 && first.getLastRow() === 0
  const all = found || (empty ? first.setName('الكل') : book.insertSheet('الكل', 0))
  design(all)
  all.getRange('C1').setNote('الحالة تتغير من صفحة الأدمن، وتتحدث هنا وحدها.')
  all.protect().setWarningOnly(true).setUnprotectedRanges([all.getRange('K2:K')])
  ;['مؤكد', 'ملغي'].forEach((status, i) => {
    const sheet = book.getSheetByName(status) || book.insertSheet(status, i + 1)
    design(sheet)
    // تتحدث وحدها من صفحة "الكل"
    sheet.getRange('A2').setFormula(`=IFERROR(FILTER('الكل'!A2:K, 'الكل'!C2:C="${status}"), "")`)
    sheet.protect().setWarningOnly(true)
  })
  book.setActiveSheet(all)
  return all
}

function design(sheet) {
  const rows = sheet.getMaxRows()
  sheet.setRightToLeft(true).setFrozenRows(1)
  sheet.setHiddenGridlines(true)
  WIDTHS.forEach((width, i) => sheet.setColumnWidth(i + 1, width))
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
    .setBackground('#17372d').setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center')
  sheet.setRowHeight(1, 40)

  const body = sheet.getRange(2, 1, rows - 1, HEADERS.length)
  sheet.getRange(1, 1, rows, HEADERS.length).setFontFamily('Cairo').setFontSize(11).setVerticalAlignment('middle')
  body.setHorizontalAlignment('right').setWrap(true)
    .setBorder(null, null, true, null, null, true, '#e2e6e3', SpreadsheetApp.BorderStyle.SOLID)
  sheet.getRange(2, 4, rows - 1, 5).setNumberFormat('@') // نص، حتى الصفر ببداية الموبايل ما يروح
  sheet.getRange(2, 2, rows - 1, 1).setNumberFormat('yyyy/mm/dd  hh:mm am/pm')
  sheet.getRange(2, 10, rows - 1, 1).setNumberFormat('#,##0" د.ع"').setFontWeight('bold')
  ;[1, 2, 3, 5, 9].forEach((column) => sheet.getRange(2, column, rows - 1, 1).setHorizontalAlignment('center'))

  const state = sheet.getRange(2, 3, rows - 1, 1).setFontWeight('bold')
  sheet.setConditionalFormatRules(Object.keys(COLORS).map((status) =>
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(status)
      .setBackground(COLORS[status][0]).setFontColor(COLORS[status][1]).setRanges([state]).build()))
}
