// يربط الشيت بالموقع بالاتجاهين: الطلبات تجي من الموقع، وتغيير الحالة هنا يروح للموقع.
// انسخه من الأدمن > الإعدادات > Google Sheets، لأن الرمز والرابط هناك ينحطون مكانهم تلقائياً.
const KEY = '__KEY__'
const SITE = '__SITE__'

// آخر عمود مخفي: آخر حالة متفق عليها وية الموقع. إذا اختلفت عن "الحالة"، فصاحب المتجر غيّرها هنا.
const HEADERS = ['رقم الطلب', 'الاسم', 'الموبايل', 'المحافظة', 'العنوان', 'الساعة', 'العدد', 'المجموع', 'ملاحظات', 'التاريخ', 'الحالة', 'حالة الموقع']
const WIDTHS = [85, 160, 125, 105, 260, 220, 65, 120, 220, 165, 110, 110]
const WIDTH = HEADERS.length
const NOTES = 9
const STATUS = 11
const SYNCED = 12
const MAIN = 'الكل'
const TABS = ['مؤكد', 'ملغي'] // كل وحدة تعرض طلبات بنفس حالتها
const COLORS = { 'جديد': ['#fff3cd', '#6b4e00'], 'مؤكد': ['#d6f0df', '#0f5a2c'], 'ملغي': ['#fbdcdc', '#8f1d1d'] }

/** شغلها مرة وحدة من زر Run: ترتب الشيت وتفعّل زر الحالة. */
function setup() {
  locked(() => {
    const book = SpreadsheetApp.getActive()
    refresh(book, prepare(book))
    watchEdits(book)
  })
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents)
    if (body.key !== KEY) return reply({ ok: false, error: 'key' })
    locked(() => {
      const book = SpreadsheetApp.getActive()
      const all = prepare(book)
      if (!body.orders.length) watchEdits(book) // تجربة الربط من الأدمن
      collect(book, all)
      save(all, body.orders)
      refresh(book, all)
    })
    return reply({ ok: true })
  } catch (err) {
    return reply({ ok: false, error: String(err) })
  }
}

/** تشتغل وحدها وية أي تعديل بالشيت. */
function onSheetEdit(e) {
  const sheet = e.range.getSheet()
  if (sheet.getName() !== MAIN && !TABS.includes(sheet.getName())) return
  locked(() => {
    const book = SpreadsheetApp.getActive()
    const all = prepare(book)
    if (sheet.getName() !== MAIN) copyNotes(sheet, e.range, all)
    collect(book, all)
    push(book, all)
    refresh(book, all)
  })
}

/** طلبين أو تعديلين بنفس اللحظة ما يكتبون فوق بعض. */
function locked(work) {
  const lock = LockService.getScriptLock()
  lock.waitLock(20000)
  try {
    work()
    SpreadsheetApp.flush()
  } finally {
    lock.releaseLock()
  }
}

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON)
}

function watchEdits(book) {
  if (ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'onSheetEdit')) return
  ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(book).onEdit().create()
}

// ---------- القراءة والكتابة ----------
function read(sheet) {
  const count = sheet.getLastRow() - 1
  return count > 0 ? sheet.getRange(2, 1, count, WIDTH).getValues() : []
}

function fit(sheet, rows) {
  const missing = rows + 1 - sheet.getMaxRows()
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing + 500)
}

/** كلام الزبون يبقى كلام: إذا بدا بـ = ما يتحول لمعادلة. */
function safe(value) {
  return typeof value === 'string' && /^[=+\-@']/.test(value) ? "'" + value : value
}

/** الطلب الموجود يتحدث بمكانه، والجديد ينضاف، والأحدث دائماً فوق. */
function save(sheet, orders) {
  if (!orders.length) return
  const ids = read(sheet).map((r) => Number(r[0]))
  const added = []
  orders.forEach((o) => {
    const order = [o.id, o.name, o.phone, o.province, o.address, o.watch, o.quantity, o.total].map(safe)
    const state = [new Date(o.time), o.status, o.status]
    const at = ids.indexOf(o.id)
    if (at < 0) return added.push([...order, '', ...state])
    sheet.getRange(at + 2, 1, 1, order.length).setValues([order]) // الملاحظات ما تنلمس
    sheet.getRange(at + 2, NOTES + 1, 1, state.length).setValues([state])
  })
  if (!added.length) return
  const count = ids.length + added.length
  fit(sheet, count)
  sheet.getRange(ids.length + 2, 1, added.length, WIDTH).setValues(added)
  sheet.getRange(2, 1, count, WIDTH).sort({ column: 1, ascending: false })
}

/** صفحات مؤكد وملغي تنكتب من جديد من صفحة الكل. */
function refresh(book, all) {
  const rows = read(all)
  buttons(all, rows.length)
  TABS.forEach((status) => {
    const sheet = book.getSheetByName(status)
    const shown = rows.filter((r) => r[STATUS - 1] === status).map((r) => r.map(safe))
    fit(sheet, shown.length)
    sheet.getRange(2, 1, sheet.getMaxRows() - 1, WIDTH).clearContent()
    if (shown.length) sheet.getRange(2, 1, shown.length, WIDTH).setValues(shown)
    buttons(sheet, shown.length)
  })
}

/** زر الحالة يطلع على الأسطر اللي بيها طلبات بس. */
function buttons(sheet, count) {
  sheet.getRange(2, STATUS, sheet.getMaxRows() - 1, 1).clearDataValidations()
  if (!count) return
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(COLORS), true).setAllowInvalid(false).build()
  sheet.getRange(2, STATUS, count, 1).setDataValidation(rule)
}

// ---------- من الشيت للموقع ----------
/** الملاحظة اللي تنكتب بصفحة مؤكد أو ملغي تنحفظ بصفحة الكل. */
function copyNotes(sheet, range, all) {
  const first = range.getColumn()
  if (first > NOTES || first + range.getNumColumns() - 1 < NOTES) return
  const ids = read(all).map((r) => r[0])
  read(sheet).slice(Math.max(range.getRow() - 2, 0), range.getRow() + range.getNumRows() - 2).forEach((row) => {
    const at = ids.indexOf(row[0])
    if (at >= 0) all.getRange(at + 2, NOTES).setValue(safe(row[NOTES - 1]))
  })
}

/** الحالة اللي تغيرت بصفحة مؤكد أو ملغي تنتقل لصفحة الكل. */
function collect(book, all) {
  const ids = read(all).map((r) => r[0])
  TABS.forEach((tab) => read(book.getSheetByName(tab)).forEach((row) => {
    const at = ids.indexOf(row[0])
    if (at >= 0 && row[STATUS - 1] !== row[SYNCED - 1] && COLORS[row[STATUS - 1]]) all.getRange(at + 2, STATUS).setValue(row[STATUS - 1])
  }))
}

/** يرسل الحالات المتغيرة للموقع. إذا الموقع رفض، الحالة ترجع مثل ما كانت. */
function push(book, all) {
  const changed = read(all)
    .map((r, i) => ({ row: i + 2, id: r[0], status: r[STATUS - 1], synced: r[SYNCED - 1] }))
    .filter((c) => c.id && c.status !== c.synced)
  const valid = changed.filter((c) => COLORS[c.status])
  const results = {}
  for (let i = 0; i < valid.length; i += 10) Object.assign(results, send(valid.slice(i, i + 10)))

  const failed = []
  changed.forEach((c) => {
    if (results[c.id] === 'ok') return all.getRange(c.row, SYNCED).setValue(c.status)
    all.getRange(c.row, STATUS).setValue(c.synced)
    failed.push(`طلب ${c.id}: ${results[c.id] === 'not_enough' ? 'الكمية ما تكفي' : 'ما وصل للموقع، جرّب مرة ثانية'}`)
  })
  if (failed.length) book.toast(failed.join('\n'), 'الحالة ما تغيرت', 10)
}

function send(changes) {
  const options = {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({ key: KEY, changes: changes.map((c) => ({ id: c.id, status: c.status })) }),
  }
  // إعادة نفس التغيير ما تأثر، فنجرب مرتين
  for (let i = 0; i < 2; i++) {
    try {
      const res = UrlFetchApp.fetch(SITE + '/api/sheet', options)
      if (res.getResponseCode() === 200) return JSON.parse(res.getContentText()).results
    } catch (err) {
      console.error(err)
    }
  }
  return {}
}

// ---------- الشكل ----------
function prepare(book) {
  let all = book.getSheetByName(MAIN)
  const ready = (sheet) => sheet && String(sheet.getRange(1, 1, 1, WIDTH).getValues()[0]) === String(HEADERS)
  if (ready(all) && TABS.every((tab) => ready(book.getSheetByName(tab)))) return all

  book.setSpreadsheetTimeZone('Asia/Baghdad')
  if (!all) {
    const first = book.getSheets()[0]
    const empty = book.getSheets().length === 1 && first.getLastRow() === 0
    all = empty ? first.setName(MAIN) : book.insertSheet(MAIN, 0)
  }
  if (!ready(all)) {
    const old = oldRows(all)
    design(all)
    if (old.length) {
      fit(all, old.length)
      all.getRange(2, 1, old.length, WIDTH).setValues(old)
    }
  }
  TABS.forEach((tab, i) => design(book.getSheetByName(tab) || book.insertSheet(tab, i + 1)))
  book.setActiveSheet(all)
  return all
}

/** ترتيب أعمدة قديم: ناخذ كل عمود باسمه، فلا طلب ولا ملاحظة تضيع. */
function oldRows(sheet) {
  if (sheet.getLastRow() < 2) return []
  const [head, ...rows] = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues()
  return rows.filter((r) => r[0]).map((r) => HEADERS.map((name) => {
    const at = head.indexOf(name === 'حالة الموقع' && !head.includes(name) ? 'الحالة' : name)
    return at < 0 ? '' : safe(r[at])
  }))
}

function design(sheet) {
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach((p) => p.remove())
  sheet.clear().clearNotes()
  sheet.clearConditionalFormatRules()
  const rows = sheet.getMaxRows()
  sheet.getRange(1, 1, rows, WIDTH).clearDataValidations()
  sheet.setRightToLeft(true).setHiddenGridlines(true).setFrozenRows(1)
  WIDTHS.forEach((width, i) => sheet.setColumnWidth(i + 1, width))
  sheet.hideColumns(SYNCED)
  sheet.setRowHeight(1, 40)

  const column = (n) => sheet.getRange(2, n, rows - 1, 1)
  sheet.getRange(1, 1, rows, WIDTH).setFontFamily('Cairo').setFontSize(11).setVerticalAlignment('middle')
  sheet.getRange(1, 1, 1, WIDTH).setValues([HEADERS])
    .setBackground('#17372d').setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center')
  sheet.getRange(2, 1, rows - 1, WIDTH).setHorizontalAlignment('right').setWrap(true)
    .setBorder(null, null, true, null, null, true, '#e2e6e3', SpreadsheetApp.BorderStyle.SOLID)
  ;[1, 3, 4, 7, 10, 11].forEach((n) => column(n).setHorizontalAlignment('center'))
  sheet.getRange(2, 2, rows - 1, 5).setNumberFormat('@') // نص، حتى الصفر ببداية الموبايل ما يروح
  column(8).setNumberFormat('#,##0" د.ع"').setFontWeight('bold')
  column(10).setNumberFormat('yyyy/mm/dd  hh:mm am/pm')

  const state = column(STATUS).setFontWeight('bold')
  sheet.setConditionalFormatRules(Object.keys(COLORS).map((status) =>
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(status)
      .setBackground(COLORS[status][0]).setFontColor(COLORS[status][1]).setRanges([state]).build()))
  // باقي الأعمدة تجي من الموقع، فكوكل ينبه إذا حاول أحد يعدلها
  sheet.protect().setWarningOnly(true).setUnprotectedRanges([sheet.getRange('I2:I'), sheet.getRange('K2:K')])
}
