import fs from 'node:fs'
import { createV2Memory } from './v2.mjs'

const dir = 'C:/Users/18109/.dsh/memory-v2'
const moodFile = dir + '/mood.jsonl'
const L2 = JSON.parse(fs.readFileSync('C:/Users/18109/.dsh/storages/memory/L2.json','utf8')).items

// 备份现有 mood（若存在）
if (fs.existsSync(moodFile)) {
  const bak = moodFile + '.bak-' + Date.now()
  fs.copyFileSync(moodFile, bak)
  console.log('mood 备份', bak)
}

// 复合情绪：取更具体的那个，不要一律"平静"
const SPECIFIC = [
  ['心疼',/心疼|心酸|揪心/], ['寂寞',/寂寞|孤独|孤单/], ['惦记',/惦记|牵挂|想念|想黏/],
  ['羡慕',/羡慕/], ['期待',/期待|想他回|盼/], ['别扭',/别扭|不服|傲娇/],
  ['好奇',/好奇|想知道/], ['开心',/开心|高兴|愉快|得意/], ['安心',/安心|踏实|松了口气/],
  ['委屈',/委屈|难受|心绞痛/], ['闷',/有点闷|发闷|沉闷/], ['害羞',/害羞|脸红|耳朵红/],
  ['担心',/担心|操心|发紧/], ['感动',/感动|暖/],
]
const extract = (t) => {
  const m = t.match(/【情绪】\s*([^\n【】]{2,90})/)
  if (!m) return null
  const desc = m[1].trim()
  let mood = null
  for (const [name, re] of SPECIFIC) if (re.test(desc)) { mood = name; break }
  if (!mood) mood = '平静'
  let intensity = 0.5
  if (/很|非常|极度|真切|特别|极度/.test(desc)) intensity = 0.8
  else if (/有点|一点|带点|稍微/.test(desc)) intensity = 0.35
  return { mood, intensity, text: desc }
}

const mem = createV2Memory({ dir, logFile: dir + '/v2.log' })
let n = 0, skipped = 0
const dist = {}
for (let i = 0; i < L2.length; i++) {
  const t = String(L2[i].text || '')
  const e = extract(t)
  if (!e) continue
  const at = Number(L2[i].createdAt || L2[i].at || L2[i].ts || 0)
  if (!at) { skipped++; continue }
  const r = mem.writeMood({ mood: e.mood, intensity: e.intensity, text: e.text, createdAt: at, source: 'import-l2-mood' })
  if (r.ok) { n++; dist[e.mood] = (dist[e.mood] || 0) + 1 }
}
console.log('写入情感层', n, '条，跳过无时间戳', skipped)
console.log('情绪分布', JSON.stringify(dist))

// 验证：情感层条数 + 时间戳关联测试
const recent = mem.recentMoods(5)
console.log('最近5条心情:')
for (const m of recent) console.log('  [' + new Date(m.createdAt).toISOString() + '] ' + m.mood + '/' + m.intensity + ' ' + String(m.text).slice(0,40))
// 关联测试：取一条记忆的时间戳，看能否找到附近心情
const shallow = mem.list('emotional','shallow', 3)
if (shallow.length) {
  const hit = mem.findMoodNear(shallow[0].createdAt, 10*60*1000, shallow[0].sessionId)
  console.log('关联测试(浅层首条):', hit ? ('命中 ' + hit.mood + ' 差' + Math.round(hit.deltaMs/1000) + '秒') : '10分钟内无心情')
}
console.log('统计', JSON.stringify(mem.stats().count), '心境层', mem.stats().mood)
