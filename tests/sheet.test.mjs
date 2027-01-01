// يشغّل كود الشيت نفسه على نسخة مبسطة من Google Sheets.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

function fakeGoogle() {
  const sheets = []
  const chain = (own = {}) => new Proxy(own, { get: (t, k, self) => (k in t ? t[k] : () => self) })
  const makeSheet = (name) => {
    let max = 5
    const rows = []
    const cell = (r, c) => rows[r]?.[c] ?? ''
    const sheet = chain({
      rows, formulas: {},
      getName: () => name,
      setName: (n) => { name = n; return sheet },
      getMaxRows: () => max,
      insertRowsAfter: (_, n) => { max += n },
      getLastRow: () => rows.reduce((last, r, i) => (r?.some((v) => v !== '' && v !== undefined) ? i : last), 0),
      getRange(r, c, h = 1, w = 1) {
        if (typeof r === 'string') return chain({ setFormula: (f) => { sheet.formulas[r] = f } })
        assert.ok(r + h - 1 <= max, 'خارج حدود الشيت')
        const range = chain({
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => cell(r + i, c + j))),
          setValues(values) {
            assert.deepEqual([values.length, values[0].length], [h, w])
            values.forEach((v, i) => v.forEach((x, j) => ((rows[r + i] ??= [])[c + j] = x)))
            return range
          },
          sort({ column, ascending }) {
            const part = rows.slice(r, r + h).sort((a, b) => (ascending ? 1 : -1) * (a[column] - b[column]))
            rows.splice(r, h, ...part)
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
  })
  const context = vm.createContext({
    LockService: { getScriptLock: () => chain() },
    SpreadsheetApp: { getActive: () => book, flush() {}, BorderStyle: {}, newConditionalFormatRule: () => chain() },
    ContentService: { createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }), MimeType: {} },
  })
  vm.runInContext(readFileSync(new URL('../sheet/Code.gs', import.meta.url), 'utf8').replace('__KEY__', 'k1'), context)
  return { sheets, post: (body) => context.doPost({ postData: { contents: JSON.stringify(body) } }) }
}
const order = (id, over = {}) => ({ id, time: 0, status: 'جديد', name: 'علي', phone: '07701234567', province: 'واسط', address: 'الهورة', watch: 'ساعة', quantity: 1, total: 35000, ...over })

test('كود الشيت: ثلاث صفحات، الأحدث فوق، والتعديل بنفس السطر', () => {
  const { sheets, post } = fakeGoogle()
  assert.equal(post({ key: 'غلط', orders: [] }).error, 'key')
  assert.equal(sheets.length, 1)
  assert.deepEqual(post({ key: 'k1', orders: [] }), { ok: true })
  assert.deepEqual(sheets.map((s) => s.getName()), ['الكل', 'مؤكد', 'ملغي'])
  assert.match(sheets[1].formulas.A2, /C2:C="مؤكد"/)

  const [{ rows }] = sheets
  const ids = () => rows.slice(2).map((r) => r[1])
  assert.deepEqual(post({ key: 'k1', orders: [1, 2, 3, 4, 5, 6].map((id) => order(id)) }), { ok: true }) // أكثر من أسطر الشيت
  assert.deepEqual(ids(), [6, 5, 4, 3, 2, 1])
  rows[6][11] = 'ملاحظة على طلب 2'
  post({ key: 'k1', orders: [order(2, { status: 'مؤكد', name: '=HYPERLINK("x")' }), order(7)] })
  assert.deepEqual(ids(), [7, 6, 5, 4, 3, 2, 1])
  const second = rows[7]
  assert.deepEqual([second[1], second[3], second[4], second[11]], [2, 'مؤكد', `'=HYPERLINK("x")`, 'ملاحظة على طلب 2'])
  assert.equal(sheets.length, 3)
})
