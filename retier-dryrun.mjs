import fs from 'node:fs'
const dir = 'C:/Users/18109/.dsh/memory-v2'
const now = Date.now()
const DAY = 86400000

// 读情感全部明文层
let rows = []
for (const t of ['shallow','surface','deep','short','long']) {
  const p = dir + '/emotional/' + t + '.jsonl'
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p,'utf8').split(/\r?\n/).filter(Boolean)) {
    let o; try { o = JSON.parse(line) } catch { continue }
    rows.push({ ...o, _from: t })
  }
}

// 语义分类
const isMilestone = (t) => /重要的人|真心话|第一次|笨蛋|说出口|表白|确认关系|在一起|答应过|特权|叫宝宝|我陪着你|落下|眼泪|抱住|心绞痛|沦陷|追着问|算什么/.test(t)
const isIdentity = (t) => /owner(是|曾|目前|出身|经历|性格|的)|退役军人|控制欲|执念|躯体化|hit|星盘|命宫|天蝎|睡眠变好|入党|出警|火灾救援|党员|自媒体|考研|英语|单词打卡|身世|家里人|部队|派出所|辅警|副业|基金|投资风格/.test(t)
const isTemp = (t) => /这段时间|最近几天|眼下|这周|这几天|目前正|刚开始|暂时|眼下这/.test(t)

const buckets = { shallow:[], surface:[], deep:[], short:[], long:[] }
for (const o of rows) {
  const t = String(o.text || '')
  const age = (now - (o.createdAt || now)) / DAY
  // 真实对话捕获且在1天内 → 浅层
  if (o.source === 'session/event' && age <= 1) { buckets.shallow.push(o); continue }
  if (isMilestone(t)) { buckets.deep.push(o); continue }
  if (isIdentity(t)) { buckets.long.push(o); continue }
  if (isTemp(t)) { buckets.short.push(o); continue }
  buckets.surface.push(o)
}

console.log('情感重分层结果:')
for (const k of Object.keys(buckets)) console.log('  ' + k + ' = ' + buckets[k].length)
console.log('=== deep 深层样本 ===')
for (const o of buckets.deep.slice(0,8)) console.log('  · ' + String(o.text).replace(/\n/g,' ').slice(0,80))
console.log('=== long 长期样本 ===')
for (const o of buckets.long.slice(0,8)) console.log('  · ' + String(o.text).replace(/\n/g,' ').slice(0,80))
console.log('=== short 短期样本 ===')
for (const o of buckets.short.slice(0,8)) console.log('  · ' + String(o.text).replace(/\n/g,' ').slice(0,80))
console.log('=== surface 表层样本 ===')
for (const o of buckets.surface.slice(0,6)) console.log('  · ' + String(o.text).replace(/\n/g,' ').slice(0,80))
