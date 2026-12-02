import fs from 'node:fs'
import path from 'node:path'
import { createV2Memory } from './v2.mjs'

const dir = 'C:/Users/18109/.dsh/memory-v2'
const tiers = ['shallow','surface','deep','short','long']
const ts = Date.now()

// 0. 全量备份
const bak = dir + '.preclean-' + ts
fs.cpSync(dir, bak, { recursive: true })
console.log('备份', bak)

// 1. 读全部
let all = []
for (const d of ['emotional','work']) for (const t of tiers) {
  const p = dir + '/' + d + '/' + t + '.jsonl'
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean)) {
    let o; try { o = JSON.parse(line) } catch { continue }
    all.push({ file: d + '/' + t + '.jsonl', d, t, ...o })
  }
}

// 2. 分类（与 dry-run 完全一致）
const TOKEN = /rt-[a-f0-9]{24,}|sk-[A-Za-z0-9]{24,}|[a-f0-9]{32,}|Bearer\s+[A-Za-z0-9._-]{24,}/i
const A = all.filter(o => TOKEN.test(o.text || ''))
const isJunk = (t) => {
  t = String(t || '').trim()
  if (!t) return false
  if (/^【现在】/.test(t)) return true
  if (/^我刚从推荐流刷到这条/.test(t)) return true
  if (/^标题：.+链接：https?:/.test(t)) return true
  if (/^本轮跳过/.test(t) && /目标假设/.test(t)) return true
  if (/^这一轮跳过/.test(t) && /目标假设|候选/.test(t)) return true
  if (/^\"text\"\s*:|^\{\"render\"|^\"render\"\s*:/.test(t)) return true
  if (/^(I'll read|I'll investigate|Let me check|This is a|Now the bridge)/i.test(t)) return true
  if (/^已读和潜水状态都确认好了/.test(t)) return true
  if (/^【想起的旧事】/.test(t) && /在 B 站看了|看了《/.test(t)) return true
  return false
}
const B = all.filter(o => !A.includes(o) && isJunk(o.text))
const Bset = new Set(B.map(o => o.id))
const Aset = new Set(A.map(o => o.id))
const C = all.filter(o => !Bset.has(o.id) && !Aset.has(o.id))
console.log('分类 A', A.length, 'B', B.length, 'C', C.length)

// 3. A类：明文令牌写进加密关键层，再从明文删除
const mem = createV2Memory({ dir, logFile: dir + '/v2.log' })
let keyWritten = 0
for (const o of A) {
  const r = mem.write({ domain: o.d, tier: 'key', text: o.text, createdAt: o.createdAt, source: 'cleanup-to-key' })
  if (r.ok) keyWritten++
}
console.log('搬入加密层', keyWritten, '/', A.length)

// 4. B类：移到隔离目录（保留原文，不删除）
const qdir = 'C:/Users/18109/.dsh/memory-v2-quarantine-' + ts
fs.mkdirSync(qdir, { recursive: true })
for (const o of B) {
  const sub = path.join(qdir, o.d, o.t)
  fs.mkdirSync(sub, { recursive: true })
  fs.appendFileSync(path.join(sub, o.file.split('/').pop()), JSON.stringify(o) + '\n', 'utf8')
}
fs.writeFileSync(path.join(qdir, 'README.txt'),
  '记忆隔离区 ' + new Date(ts).toISOString() + '\n' +
  '这里是整理时移出的低价值条目：视频分享模板、系统快照、agent日志、JSON残片。\n' +
  '原文件已备份在 ' + bak + '。确认不需要后可整个删掉本目录。\n' +
  '共 ' + B.length + ' 条。\n', 'utf8')
console.log('隔离', B.length, '条 →', qdir)

// 5. 重写各 jsonl，只保留 C
let removed = 0
for (const d of ['emotional','work']) for (const t of tiers) {
  const p = dir + '/' + d + '/' + t + '.jsonl'
  const keep = C.filter(o => o.file === d + '/' + t + '.jsonl')
  const outs = keep.map(o => {
    const { file, ...rest } = o
    return JSON.stringify(rest)
  })
  fs.writeFileSync(p, outs.length ? outs.join('\n') + '\n' : '', 'utf8')
  removed += (all.filter(o => o.file === d + '/' + t + '.jsonl').length - keep.length)
}
console.log('从主库移出', removed, '条')

// 6. 验证
const st = mem.stats()
console.log('清理后统计', JSON.stringify(st.count))
let total = 0; for (const k in st.count) total += st.count[k]
console.log('总计', total)
// 明文层不应再有令牌真值
let leak = 0
for (const d of ['emotional','work']) for (const t of tiers) {
  const p = dir + '/' + d + '/' + t + '.jsonl'
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p,'utf8').split(/\r?\n/).filter(Boolean)) {
    if (TOKEN.test(line)) leak++
  }
}
console.log('明文层残留令牌', leak)
