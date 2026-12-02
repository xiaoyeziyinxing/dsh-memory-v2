import fs from 'node:fs'

const L2 = JSON.parse(fs.readFileSync('C:/Users/18109/.dsh/storages/memory/L2.json','utf8')).items
const dir = 'C:/Users/18109/.dsh/memory-v2'
const dry = process.env.DRY_RUN === '1'

const existing = new Set()
for (const dom of ['emotional','work']) for (const tier of ['shallow','surface','deep','short','long']) {
  const p = dir + '/' + dom + '/' + tier + '.jsonl'
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p,'utf8').split(/\r?\n/).filter(Boolean)) {
    try { const o = JSON.parse(line); existing.add((o.text||'').replace(/\s/g,'').slice(0,60)) } catch {}
  }
}

const SKELETON = /【现在】|对方最后一次说话|时间以这里为准|You are a helpful assistant|唤醒条件|潜水不变|潜水条件|SurfCore|本轮已停止|@default-workspace|pwsh 完成|edit 完成|grep 完成|read 完成|赞播比|like_rate|候选里|dry 验证|【状态】|【待续】|wire the|Root cause is|I'll read|```|\"text\"\s*:|importance\"\s*:|已读已确认|消息标记已读|seq \\d+|This is a|Let me check|I'll check/
const SECRET = /sk-[A-Za-z0-9]{20}|Bearer\s+[A-Za-z0-9._-]{20}|api[_ -]?key\s*[:=]\s*\S{12}|password\s*[:=]\s*\S{8}/i
const FEEL = /陪|关心|喜欢|难过|抱|想你|惦记|吃饭|值班|备勤|晚安|重要的人|笨蛋|心情|她说|他说|她|他|撒娇|吃醋|心疼|陪着|陪你/
const WORK = /插件|备份|网盘|百度网盘|同步|B站|b站|视频|点赞|评论|oid|README|bridge|桥接|config|脚本|部署|端口|npm|node|仓库|GitHub|记忆系统|分层|关键词|检索|token|接口|patch|bundle|worktree|任务板|代码/ 

const emo = [], work = []
let drop = { short:0, skeleton:0, secret:0, dup:0 }
for (const it of L2) {
  let t = String(it.text||it.content||it.summary||it.body||'').trim()
  if (t.length < 10) { drop.short++; continue }
  if (SKELETON.test(t)) { drop.skeleton++; continue }
  if (SECRET.test(t)) { drop.secret++; continue }
  t = t.replace(/<\/?item>/g,'').trim()
  const fp = t.replace(/\s/g,'').slice(0,60)
  if (!fp || existing.has(fp)) { drop.dup++; continue }
  existing.add(fp)
  const at = Number(it.createdAt||it.at||it.ts||0) || Date.now()
  if (FEEL.test(t) && !WORK.test(t)) emo.push({text:t,at})
  else if (WORK.test(t)) work.push({text:t,at})
  else emo.push({text:t,at})
}
console.log('情感对话', emo.length, '工作讨论', work.length, '丢弃', JSON.stringify(drop))
console.log('---- 情感样本 ----')
for (const k of emo.slice(0,6)) console.log('  · ' + k.text.replace(/\n/g,' ').slice(0,100))
console.log('---- 工作样本 ----')
for (const k of work.slice(0,6)) console.log('  · ' + k.text.replace(/\n/g,' ').slice(0,100))
if (dry) { console.log('DRY_RUN 结束'); process.exit(0) }
if (emo.length + work.length < 500 || emo.length + work.length > 2200) { console.log('数量异常，拒绝'); process.exit(3) }
const bak = dir + '.bak-' + Date.now()
fs.cpSync(dir, bak, { recursive:true })
console.log('备份', bak)
const { createV2Memory } = await import('./v2.mjs')
const mem = createV2Memory({ dir, logFile: dir + '/v2.log' })
let ne=0, nw=0
for (const k of emo) if (mem.write({domain:'emotional',text:k.text,createdAt:k.at,source:'import-l2-dialogue'}).ok) ne++
for (const k of work) if (mem.write({domain:'work',text:k.text,createdAt:k.at,source:'import-l2-dialogue'}).ok) nw++
console.log('导入 情感', ne, '工作', nw)
console.log('统计', JSON.stringify(mem.stats()))