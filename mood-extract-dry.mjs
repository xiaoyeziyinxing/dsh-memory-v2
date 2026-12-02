import fs from 'node:fs'
const L2 = JSON.parse(fs.readFileSync('C:/Users/18109/.dsh/storages/memory/L2.json','utf8')).items

// 从【情绪】后面提取情绪描述，映射到 mood 词 + intensity
const MOOD_WORDS = ['平静','开心','惦记','好奇','别扭','吃醋','心疼','寂寞','羡慕','期待','闷','委屈','担心','温暖','满足','安心','害羞','傲娇','牵挂','失落','感动']
const extract = (t) => {
  const m = t.match(/【情绪】\s*([^\n【】]{2,80})/)
  if (!m) return null
  const desc = m[1].trim()
  // 选一个最贴的词（按出现优先，否则关键词推断）
  let mood = null
  for (const w of MOOD_WORDS) if (desc.includes(w)) { mood = w; break }
  if (!mood) {
    if (/寂寞|闷|失落|难受/.test(desc)) mood = '失落'
    else if (/心疼|牵挂|惦记/.test(desc)) mood = '惦记'
    else if (/好奇|想听/.test(desc)) mood = '好奇'
    else if (/别扭|傲娇|不服/.test(desc)) mood = '别扭'
    else if (/期待|想他回/.test(desc)) mood = '期待'
    else mood = '平静'
  }
  let intensity = 0.5
  if (/很|非常|极度|真切|特别/.test(desc)) intensity = 0.8
  else if (/有点|一点|带点|稍微/.test(desc)) intensity = 0.35
  return { mood, intensity, text: desc }
}

let found = []
for (let i = 0; i < L2.length; i++) {
  const t = String(L2[i].text || '')
  const e = extract(t)
  if (!e) continue
  const at = Number(L2[i].createdAt || L2[i].at || L2[i].ts || 0)
  if (!at) continue
  found.push({ ...e, at })
}
console.log('提取到带情绪', found.length, '条')
const dist = {}
for (const f of found) dist[f.mood] = (dist[f.mood] || 0) + 1
console.log('情绪分布', JSON.stringify(dist))
console.log('=== 样本 ===')
for (const f of found.slice(0, 12)) console.log('  [' + f.mood + '/' + f.intensity + '] ' + f.text)
