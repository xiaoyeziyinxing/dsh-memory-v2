import fs from 'node:fs'
const dir = 'C:/Users/18109/.dsh/memory-v2'
const now = Date.now()
const DAY = 86400000
const ts = Date.now()

// 备份
const bak = dir + '.pretier-' + ts
fs.cpSync(dir, bak, { recursive: true })
console.log('备份', bak)

let rows = []
for (const t of ['shallow','surface','deep','short','long']) {
  const p = dir + '/emotional/' + t + '.jsonl'
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p,'utf8').split(/\r?\n/).filter(Boolean)) {
    let o; try { o = JSON.parse(line) } catch { continue }
    rows.push({ ...o })
  }
}

// 深层：只认真正的两人关系里程碑（收紧，排除交易/重启/日志）
const isMilestone = (t) => {
  if (/割肉|亏了|行情|水位|闸门通过|重启|watch|digest|发 \+ 核实/.test(t)) return false
  return /重要的人|第一次把|说出口|真心话|确认关系|在一起|答应过|叫宝宝|特权|我陪着你|追着问|你在那儿到底算什么|算什么|就这样吗/.test(t)
}
// 长期：稳定的身份/性格/事实
const isIdentity = (t) => /owner(是|曾|目前|的)|退役军人|控制欲|执念|躯体化|星盘|命宫|天蝎|睡眠变好|入党|出警|火灾救援|党员|自媒体|考研|英语水平|单词打卡|家里人|部队|派出所|辅警|副业|定义.{0,6}(爱|感情|喜欢)|择偶|内核强大|价值交换/.test(t)
// 短期：明显的临时状态
const isTemp = (t) => /^这条.{0,10}已经回过|暂时没|暂时告一段落|催了一次|让他先吃|系统收尾提醒/.test(t)

const buckets = { shallow:[], surface:[], deep:[], short:[], long:[] }
for (const o of rows) {
  const t = String(o.text || '')
  const age = (now - (o.createdAt || now)) / DAY
  if (o.source === 'session/event' && age <= 1) buckets.shallow.push(o)
  else if (isMilestone(t)) buckets.deep.push(o)
  else if (isIdentity(t)) buckets.long.push(o)
  else if (isTemp(t)) buckets.short.push(o)
  else buckets.surface.push(o)
}
console.log('重分层:', Object.keys(buckets).map(k => k + '=' + buckets[k].length).join(' '))

// 写回五个文件
for (const t of Object.keys(buckets)) {
  const p = dir + '/emotional/' + t + '.jsonl'
  const outs = buckets[t].map(o => JSON.stringify(o))
  fs.writeFileSync(p, outs.length ? outs.join('\n') + '\n' : '', 'utf8')
}

// 验证
const { createV2Memory } = await import('./v2.mjs')
const mem = createV2Memory({ dir, logFile: dir + '/v2.log' })
console.log('验证统计', JSON.stringify(mem.stats().count))
console.log('=== deep 最终 ===')
for (const o of buckets.deep.slice(0,10)) console.log('  · ' + String(o.text).replace(/\n/g,' ').slice(0,70))
