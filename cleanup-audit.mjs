import fs from 'node:fs'
const dir = 'C:/Users/18109/.dsh/memory-v2'
const tiers = ['shallow','surface','deep','short','long']
let all = []
for (const d of ['emotional','work']) for (const t of tiers) {
  const p = dir + '/' + d + '/' + t + '.jsonl'
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean)) {
    let o; try { o = JSON.parse(line) } catch { continue }
    all.push({ d, t, ...o })
  }
}
// A类：明文令牌真值（严格）
const TOKEN = /rt-[a-f0-9]{24,}|sk-[A-Za-z0-9]{24,}|[a-f0-9]{32,}|Bearer\s+[A-Za-z0-9._-]{24,}/i
const A = all.filter(o => TOKEN.test(o.text || ''))
// B类：100%确定的垃圾——只按"整段开头/整体性质"判定，不用散落关键词误伤
const isJunk = (t) => {
  t = String(t || '').trim()
  if (!t) return false
  // 系统快照注入（整段以【现在】开头）
  if (/^【现在】/.test(t)) return true
  // 视频分享模板
  if (/^我刚从推荐流刷到这条/.test(t)) return true
  if (/^标题：.+链接：https?:/.test(t)) return true
  // 纯 agent 日志（整段是这两种开头）
  if (/^本轮跳过/.test(t) && /目标假设/.test(t)) return true
  if (/^这一轮跳过/.test(t) && /目标假设|候选/.test(t)) return true
  // JSON 残片
  if (/^\"text\"\s*:|^\{\"render\"|^\"render\"\s*:/.test(t)) return true
  // 英文技术句开头
  if (/^(I'll read|I'll investigate|Let me check|This is a|Now the bridge)/i.test(t)) return true
  // 纯收尾流水（"已读和潜水状态都确认好了"+  "这一轮做完了"清单）
  if (/^已读和潜水状态都确认好了/.test(t)) return true
  // 【想起的旧事】B站视频笔记（整段是转发记录，非本人经历）
  if (/^【想起的旧事】/.test(t) && /在 B 站看了|看了《/.test(t)) return true
  return false
}
const B = all.filter(o => !A.includes(o) && isJunk(o.text))
const C = all.filter(o => !A.includes(o) && !B.includes(o))
console.log('总', all.length, '| A搬加密层', A.length, '| B隔离', B.length, '| C保留', C.length)
console.log('=== B 隔离全部（' + B.length + '条）===')
for (const o of B) console.log('  [' + o.d + '/' + o.t + '] ' + String(o.text).replace(/\n/g, ' ').slice(0, 100))
