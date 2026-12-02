import fs from 'node:fs'
const dir = 'C:/Users/18109/.dsh/memory-v2'
const files = ['emotional/shallow.jsonl','emotional/surface.jsonl','work/shallow.jsonl','work/surface.jsonl']
const RE_TPL_A = /【现在】[\s\S]{0,80}【当前角色】/
const RE_TPL_B = /［统一人设卡/
const RE_TPL_C = /【身份底座】/
const RE_TPL_D = /【人格核心】/
const RE_PROBE = /机制探针|只做工具清单自检|READ-ONLY inventory task|你是一个中文配音导演/
function isTemplate(t) {
  if (RE_TPL_A.test(t)) return true
  if (RE_TPL_B.test(t)) return true
  if (RE_TPL_C.test(t)) { if (RE_TPL_D.test(t)) return true }
  return false
}
function isProbe(t) { return RE_PROBE.test(t) }
let total = 0
let dropped = 0
let kept = 0
const report = []
for (const f of files) {
  const p = dir + '/' + f
  if (fs.existsSync(p) === false) continue
  const lines = fs.readFileSync(p, 'utf8').split('\n')
  const out = []
  let df = 0
  for (const line of lines) {
    if (line.trim() === '') continue
    total++
    let o = null
    try { o = JSON.parse(line) } catch (e) { o = null }
    if (o === null) { out.push(line); kept++; continue }
    const t = String(o.text === undefined ? '' : o.text)
    const bad = (t.length > 400) ? (isTemplate(t) ? true : isProbe(t)) : false
    if (bad) { df++; dropped++; continue }
    out.push(line); kept++
  }
  fs.writeFileSync(p, out.join('\n') + '\n')
  report.push(f + ' 删除 ' + df + ' 条')
}
console.log('总条数 ' + total + ' 删除 ' + dropped + ' 保留 ' + kept)
for (const r of report) console.log('  ' + r)
