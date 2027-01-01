// يشغّل كود الشيت نفسه على نسخة مبسطة من Google Sheets.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

function fakeGoogle() {
  const sheets = []
  const triggers = []
  const sent = []
  const toasts = []
  const site = { answer: (c) => Object.fromEntries(c.map(({ id }) => [id, 'ok'])) }
  const chain = (own = {}) => new Proxy(own, { get: (t, k, self) => (k in t ? t[k] : () => self) })
  const makeSheet = (name) => {
    let max = 5
    const rows = []
    const buttons = new Set()
    const filled = (v) => v !== '' && v !== undefined
    const sheet = chain({
      rows, buttons,
      getName: () => name,
      setName: (n) => { name = n; return sheet },
      getMaxRows: () => max,
      insertRowsAfter: (_, n) => { max += n },
      getLastRow: () => rows.reduce((last, r, i) => (r?.some(filled) ? i : last), 0),
      getLastColumn: () => Math.max(0, ...rows.filter(Boolean).map((r) => r.findLastIndex(filled))),
      getProtections: () => [],
      clear: () => { rows.length = 0; return sheet },
      getRange(r, c, h = 1, w = 1) {
        if (typeof r === 'string') return chain()
        assert.ok(h > 0 && w > 0 && r + h - 1 <= max, 'خارج حدود الشيت')
        const range = chain({
          getSheet: () => sheet, getRow: () => r, getColumn: () => c, getNumRows: () => h, getNumColumns: () => w,
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => rows[r + i]?.[c + j] ?? '')),
          setValue: (v) => range.setValues([[v]]),
          setValues(values) {
            assert.deepEqual([values.length, values[0].length], [h, w])
            // كوكل يشيل الـ ' الأولى ويحسب الباقي نص
            values.forEach((v, i) => v.forEach((x, j) => ((rows[r + i] ??= [])[c + j] = typeof x === 'string' && x[0] === "'" ? x.slice(1) : (assert.ok(!String(x).startsWith('='), 'معادلة'), x))))
            return range
          },
          clearContent: () => { for (let i = r; i < r + h; i++) delete rows[i] },
          clearDataValidations: () => { buttons.clear(); return range },
          setDataValidation: () => { for (let i = r; i < r + h; i++) buttons.add(i) },
          sort({ column, ascending }) {
            rows.splice(r, h, ...rows.slice(r, r + h).sort((a, b) => (ascending ? 1 : -1) * (a[column] - b[column])))
          },
        })
        return range
      },
    })
    return sheet
  }
  sheets.push(makeSheet('Sheet1'))
  const book = chain({
    getSheets: () => sheets,
    getSheetByName: (n) => sheets.find((s) => s.getName() === n) ?? null,
    insertSheet: (n, at) => { const s = makeSheet(n); sheets.splice(at, 0, s); return s },
    toast: (text) => toasts.push(text),
  })
  const context = vm.createContext({
    console,
    LockService: { getScriptLock: () => chain() },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      newTrigger: (fn) => chain({ create: () => triggers.push({ getHandlerFunction: () => fn }) }),
    },
    UrlFetchApp: {
      fetch(url, { payload }) {
        const { key, changes } = JSON.parse(payload)
        sent.push({ url, key, changes })
        const results = site.answer(changes)
        return { getResponseCode: () => (results ? 200 : 500), getContentText: () => JSON.stringify({ results }) }
      },
    },
    SpreadsheetApp: {
      getActive: () => book, flush() {}, BorderStyle: {}, ProtectionType: {},
      newConditionalFormatRule: () => chain(), newDataValidation: () => chain(),
    },
    ContentService: { createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }), MimeType: {} },
  })
  const source = readFileSync(new URL('../sheet/Code.gs', import.meta.url), 'utf8')
  vm.runInContext(source.replace('__KEY__', 'k1').replace('__SITE__', 'https://shop.test'), context)
  const tab = (name) => sheets.find((s) => s.getName() === name)
  return {
    sheets, sent, toasts, triggers, site, tab, context,
    post: (orders, key = 'k1') => context.doPost({ postData: { contents: JSON.stringify({ key, orders }) } }),
    edit(name, id, column, value) {
      const row = tab(name).rows.findIndex((r) => r?.[1] === id)
      const range = tab(name).getRange(row, column)
      range.setValue(value)
      context.onSheetEdit({ range })
    },
    show: (name, column = 1) => tab(name).rows.slice(2).filter(Boolean).map((r) => r[column]),
  }
}
const order = (id, over = {}) => ({ id, time: 0, status: 'جديد', name: 'علي', phone: '07701234567', province: 'واسط', address: 'الهورة', watch: 'ساعة', quantity: 1, total: 35000, ...over })
const OK = { ok: true }

test('كود الشيت: ثلاث صفحات، الأحدث فوق، والتعديل بنفس السطر', () => {
  const g = fakeGoogle()
  assert.equal(g.post([], 'غلط').error, 'key')
  assert.equal(g.sheets.length, 1)
  assert.deepEqual([g.post([]), g.post([])], [OK, OK])
  assert.deepEqual(g.sheets.map((s) => s.getName()), ['الكل', 'مؤكد', 'ملغي'])
  assert.equal(g.triggers.length, 1)
  assert.deepEqual(g.tab('الكل').rows[1].slice(10, 12), ['التاريخ', 'الحالة'])

  assert.deepEqual(g.post([1, 2, 3, 4, 5, 6].map((id) => order(id))), OK) // أكثر من أسطر الشيت
  assert.deepEqual(g.show('الكل'), [6, 5, 4, 3, 2, 1])
  assert.equal(g.tab('الكل').buttons.size, 6)
  g.edit('الكل', 2, 9, 'ملاحظة على 2')
  assert.deepEqual(g.post([order(2, { status: 'مؤكد', name: '=HYPERLINK("x")' }), order(7)]), OK)
  assert.deepEqual(g.show('الكل'), [7, 6, 5, 4, 3, 2, 1])
  assert.deepEqual(g.show('مؤكد'), [2])
  const row = g.tab('مؤكد').rows[2]
  assert.deepEqual([row[2], row[9], row[11]], ['=HYPERLINK("x")', 'ملاحظة على 2', 'مؤكد'])
  assert.equal(g.sent.length, 0)
})

test('زر الحالة: من أي صفحة يوصل للموقع وينقل الطلب', () => {
  const g = fakeGoogle()
  g.post([order(1), order(2), order(3)])
  g.edit('الكل', 2, 11, 'مؤكد')
  assert.deepEqual(g.sent, [{ url: 'https://shop.test/api/sheet', key: 'k1', changes: [{ id: 2, status: 'مؤكد' }] }])
  assert.deepEqual([g.show('مؤكد'), g.show('ملغي')], [[2], []])
  g.edit('مؤكد', 2, 11, 'ملغي')
  assert.deepEqual(g.sent[1].changes, [{ id: 2, status: 'ملغي' }])
  assert.deepEqual([g.show('مؤكد'), g.show('ملغي'), g.show('الكل', 11)], [[], [2], ['جديد', 'ملغي', 'جديد']])
  g.edit('ملغي', 2, 9, 'الزبون غيّر رأيه')
  assert.deepEqual(g.show('الكل', 9), ['', 'الزبون غيّر رأيه', ''])
  assert.equal(g.sent.length, 2, 'الملاحظة ما ترسل شي')
})

test('زر الحالة: إذا الموقع رفض أو عطل، الحالة ترجع', () => {
  const g = fakeGoogle()
  g.post([order(1, { status: 'ملغي' })])
  g.site.answer = () => ({ 1: 'not_enough' })
  g.edit('ملغي', 1, 11, 'مؤكد')
  assert.deepEqual([g.show('ملغي'), g.show('مؤكد'), g.show('الكل', 11)], [[1], [], ['ملغي']])
  assert.match(g.toasts[0], /الكمية ما تكفي/)
  g.site.answer = () => null
  g.edit('الكل', 1, 11, 'مؤكد')
  assert.deepEqual(g.show('الكل', 11), ['ملغي'])
  assert.match(g.toasts[1], /ما وصل للموقع/)
})

test('تغيير بالشيت وطلب جديد بنفس اللحظة: ولا واحد يضيع', () => {
  const g = fakeGoogle()
  g.post([order(1, { status: 'مؤكد' })])
  // انكتبت الحالة، وقبل ما يشتغل onSheetEdit وصل طلب جديد وتحركت الأسطر
  const range = g.tab('مؤكد').getRange(2, 11)
  range.setValue('ملغي')
  g.post([order(2)])
  g.context.onSheetEdit({ range })
  assert.deepEqual(g.sent[0].changes, [{ id: 1, status: 'ملغي' }])
  assert.deepEqual([g.show('الكل'), g.show('ملغي')], [[2, 1], [1]])
})

test('setup ينقل ترتيب الأعمدة القديم بدون ما يضيع شي', () => {
  const g = fakeGoogle()
  const old = g.sheets[0].setName('الكل')
  const date = new Date(0)
  old.getRange(1, 1, 2, 11).setValues([
    ['رقم الطلب', 'التاريخ', 'الحالة', 'الاسم', 'الموبايل', 'المحافظة', 'العنوان', 'الساعة', 'العدد', 'المجموع', 'ملاحظات'],
    [1, date, 'مؤكد', 'علي', '07701234567', 'بغداد', 'الكرخ', 'ساعة', 1, 35000, 'مهم'],
  ])
  g.context.setup()
  assert.deepEqual(g.tab('الكل').rows[2].slice(1), [1, 'علي', '07701234567', 'بغداد', 'الكرخ', 'ساعة', 1, 35000, 'مهم', date, 'مؤكد', 'مؤكد'])
  assert.deepEqual(g.show('مؤكد'), [1])
  assert.equal(g.triggers.length, 1)
  assert.equal(g.sent.length, 0)
})
