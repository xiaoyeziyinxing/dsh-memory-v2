/**
 * backfill-mood.mjs — 历史记忆 → 心境层（mood.jsonl）一次性回填
 *
 * 背景：mood.jsonl 里 240 条全是旧系统 import-l2-mood 导入，auto-turn = 0。
 * 真正带情绪的文字散落在 emotional/ 与 work/ 的 shallow/surface/deep/short/long 里。
 * 这个脚本把它们逐条过 extractMood，判出来的回填进心境层。
 *
 * 三条硬规矩：
 *   1. createdAt 用原记忆条目的时间，不用当前时间——这是历史心情。
 *   2. source 固定 'backfill-mood'，和 import-l2-mood / auto-turn 三者可区分。
 *   3. 只追加 mood.jsonl，绝不删改已有条目；emotional/ 与 work/ 只读。
 *
 * 去重两层：
 *   A. 按原记忆 id 记账（状态文件），重跑不会重复写。
 *   B. 同 domain + 同 mood + 时间相近（默认 30 分钟）合并成一条，避免刷出几十条一样的心情。
 *
 * 用法：
 *   node backfill-mood.mjs              干跑，只统计 + 打前 20 条样例
 *   node backfill-mood.mjs --apply      真写（写前自动备份 mood.jsonl）
 */

import { readFileSync, writeFileSync, existsSync, copyFileSync, appendFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

import { extractMood } from './v2-mood-auto.mjs'

// ---------------------------------------------------------------------------
// 回填专用精度过滤
//
// 词表本身没问题——它是给「单轮短对话」设计的。但记忆条目是长篇摘要，
// 里面混着系统提示词、文件路径、表情名、转述和同形词，直接套用会大量误伤：
//   确认了 → 认了      压成了零 → 成了      配置没动 → 没动
//   DSH 崩了 → 崩溃（技术故障，不是心情）
//   手脚麻木 → 麻木（躯体症状，不是情绪）
//   「一定会很幸福」→ 开心（别人的假设句，不是我们的心情）
// 所以回填前再筛一道。只影响这个脚本，不动 v2-mood-auto.mjs 的词表。
// ---------------------------------------------------------------------------

const RE_META = /【现在】|【当前角色】|【身份底座】|【会话令牌】|时间以这里为准|判定理由|生效条件已确认|验证基底|五要素齐全|【你是谁|【人设/
const RE_STICKER = /【[^】]*_[^】]*】|@[A-Za-z]:\\/

/** 命中词紧前一个字构成别的词 → 不是情绪。 */
const PRE_REJECT = {
  '认了': /[确否默承]/,
  '成了': /[合压变活当集分组件养造形达完生]/,
  '没动': /[配置水位数据参数设置文件进度金额价格仓位节奏]/,
  '算了': /[预核结清盘打]/,
}

/** 技术语境：崩溃/崩了 附近出现这些词就是程序挂了，不是心情。 */
const RE_TECH = /程序|进程|端口|服务|插件|DSH|dsh|node|配置|启动|报错|异常|日志|接口|API|数据库|脚本|依赖|版本|内存|超时|环境|编译|语法|路由|缓存|项目|星图|引擎|框架|仓库|分支/
const CRASH_WORDS = new Set(['崩溃', '崩了', '炸了', '完蛋了', '顶不住', '麻了'])

/** 躯体化：手脚麻木、四肢麻木 是症状，不是情绪低落。 */
const RE_BODY = /^(手脚|四肢|肢体|身体|浑身|半边)/

/** 别人的假设句/转述：「一定会很幸福」「要是……就幸福了」不是我们的心情。 */
const RE_HYPOTHETICAL = /会|一定|要是|如果|相信|假如/

/** 值班单独出现只是排班事实，得配上累/忙/困才算疲惫。 */
const BUSY_FACTS = new Set(['值班'])

/** 这些命中词出现在表情名/表情描述里就不算。 */
const STICKER_WORDS = new Set(['委屈', '期待', '开心', '生气'])

/**
 * 判一条记忆文本里的命中是不是真情绪。
 * @returns {{ok: boolean, why: string}}
 */
function looksReal(text, hit, mood) {
  if (RE_META.test(text)) return { ok: false, why: 'meta' }
  if (RE_STICKER.test(text)) return { ok: false, why: 'sticker' }

  const i = text.indexOf(hit)
  if (i < 0) return { ok: false, why: 'nohit' }
  const pre = text.slice(Math.max(0, i - 12), i)
  const post = text.slice(i + hit.length, i + hit.length + 12)

  const preRe = PRE_REJECT[hit]
  if (preRe) {
    const last = pre.slice(-1)
    if (preRe.test(last)) return { ok: false, why: 'wordform' }
    // 「zip 没动」「config.json 成了」：紧邻的前一个字不是中文，多半在说文件/参数
    if (!/[\u4e00-\u9fa5]/.test(last)) return { ok: false, why: 'wordform' }
    // 短词在技术语境里（回退成了默认值、配置没动）也不是情绪
    if (RE_TECH.test(pre + hit + post)) return { ok: false, why: 'tech' }
  }

  if (CRASH_WORDS.has(hit)) {
    if (RE_TECH.test(pre + hit + post)) return { ok: false, why: 'tech' }
  }

  if (hit === '麻木') {
    if (RE_BODY.test(pre.slice(-2))) return { ok: false, why: 'body' }
    if (/无力|发麻|刺痛/.test(post)) return { ok: false, why: 'body' }
  }

  if (hit === '幸福') {
    if (RE_HYPOTHETICAL.test(pre + post)) return { ok: false, why: 'hypothetical' }
  }

  if (BUSY_FACTS.has(hit)) {
    if (!/累|忙|困|熬夜|通宵|乏/.test(text)) return { ok: false, why: 'fact' }
  }

  // 「认了错」「认错」是承认错误，不是「认了」那种认命式释然
  if (hit === '认了') {
    if (/^错/.test(post)) return { ok: false, why: 'wordform' }
  }

  // 「给你定了」「你定个」不是把决定权交出来
  if (hit === '你定') {
    if (/^了|^个|^下/.test(post)) return { ok: false, why: 'wordform' }
    if (/给$|帮$/.test(pre)) return { ok: false, why: 'wordform' }
  }

  if (STICKER_WORDS.has(hit)) {
    if (/表情|_[a-z]+|】/.test(post)) return { ok: false, why: 'stickerword' }
    if (/表情|贴图|梗/.test(pre)) return { ok: false, why: 'stickerword' }
  }

  return { ok: true, why: 'pass' }
}

const HERE = dirname(fileURLToPath(import.meta.url))

function homeDir() {
  if (process.env.USERPROFILE) return process.env.USERPROFILE
  if (process.env.HOME) return process.env.HOME
  return ''
}

const DATA_DIR = join(homeDir(), '.dsh', 'memory-v2')
const MOOD_PATH = join(DATA_DIR, 'mood.jsonl')
const STATE_PATH = join(HERE, '.backfill-mood-state.json')

const SOURCE = 'backfill-mood'
const DOMAINS = ['emotional', 'work']
const TIERS = ['shallow', 'surface', 'deep', 'short', 'long']

/** 合并窗口：同 domain 同 mood 且时间差在这个范围内，合成一条。 */
const MERGE_WINDOW_MS = 30 * 60 * 1000
/** 数量上限：超过就按 intensity 从高到低截断。 */
const MAX_ENTRIES = 800
/** text 里原记忆引用最多多少字。 */
const QUOTE_MAX = 120

const APPLY = process.argv.includes('--apply')
/**
 * --rebuild-state：不写 mood.jsonl，只按当前过滤+合并规则全量重建记账。
 * 用途：早先版本合并时只记了代表条目的 id，被吸收的条目会在重跑时复活；
 * 这个模式把它们一次性补齐，之后重跑就是 0 新增。
 */
const REBUILD = process.argv.includes('--rebuild-state')

function uid() { return randomUUID().replace(/-/g, '').slice(0, 10) }
function str(v) {
  if (v === undefined) return ''
  if (v === null) return ''
  return String(v)
}

/** 计数器自增：键不存在记 1，存在则加 1。 */
function bump(obj, key) {
  const prev = obj[key]
  if (prev === undefined) obj[key] = 1
  else obj[key] = prev + 1
}

function readJsonl(p) {
  if (!existsSync(p)) return []
  const out = []
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch (e) { /* 坏行跳过 */ }
  }
  return out
}

function clip(s, n) {
  const t = str(s).replace(/\s+/g, ' ').trim()
  if (t.length <= n) return t
  return t.slice(0, n - 1) + '…'
}

function pad2(n) { return String(n).padStart(2, '0') }

function stamp(d) {
  return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' +
    pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds())
}

function fmtTime(ts) {
  if (!Number.isFinite(ts)) return '无时间'
  if (ts <= 0) return '无时间'
  const d = new Date(ts)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

function tally(list, keyFn) {
  const m = new Map()
  for (const x of list) {
    const k = keyFn(x)
    const prev = m.get(k)
    if (prev === undefined) m.set(k, 1)
    else m.set(k, prev + 1)
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}

// ---------- 1. 收集 ----------

const candidates = []
const perFile = []
let scanned = 0
let skippedNoTime = 0
let skippedNoText = 0
let rawHits = 0
const filtered = {}

for (const dom of DOMAINS) {
  for (const tier of TIERS) {
    const p = join(DATA_DIR, dom, tier + '.jsonl')
    const rows = readJsonl(p)
    let hit = 0
    for (const row of rows) {
      scanned++
      const text = str(row.text)
      if (!text.trim()) { skippedNoText++; continue }
      const at = Number(row.createdAt)
      if (!Number.isFinite(at)) { skippedNoTime++; continue }
      if (at <= 0) { skippedNoTime++; continue }

      const m = extractMood(text)
      if (!m) continue
      rawHits++
      const real = looksReal(text, m.hit, m.mood)
      if (!real.ok) { bump(filtered, real.why); continue }
      // 引用片段太短（「没动」这种），只是词表碎片，不成一句情绪。
      // 只量引号里那段原文，不含「→ mood」后缀。
      const qm = str(m.text).match(/「([^」]*)」/)
      const bare = qm ? qm[1].replace(/\s/g, '') : ''
      if (bare.length < 6) { bump(filtered, 'fragment'); continue }
      hit++
      candidates.push({
        memId: str(row.id),
        domain: dom,
        tier: tier,
        mood: m.mood,
        intensity: m.intensity,
        weak: m.weak ? true : false,
        quote: m.text,
        createdAt: at,
        sessionId: str(row.sessionId),
      })
    }
    perFile.push({ file: dom + '/' + tier, rows: rows.length, hit: hit })
  }
}

// ---------- 2a. 与 mood.jsonl 现有条目对账 ----------
// mood.jsonl 里可能已经有别的回填跑过（source=backfill-memory）。
// 它的去重键是 createdAt|mood，这里沿用同一个键，避免同一条记忆写两遍。

const existing = readJsonl(MOOD_PATH)

function dedupKey(createdAt, mood) { return String(createdAt) + '|' + String(mood) }

const alreadyWritten = new Set()
for (const m of existing) {
  if (String(m.source) === 'import-l2-mood') continue
  alreadyWritten.add(dedupKey(m.createdAt, m.mood))
}

// ---------- 2. 去重 A：按原记忆 id 记账 ----------

let state = { done: {}, version: 1 }
if (existsSync(STATE_PATH)) {
  try {
    const parsed = JSON.parse(readFileSync(STATE_PATH, 'utf8'))
    if (parsed) {
      if (typeof parsed.done === 'object') {
        if (parsed.done) state = parsed
      }
    }
  } catch (e) { /* 状态文件坏了当空的 */ }
}

const seenMem = new Set()
let skippedAlready = 0
const fresh = []
for (const c of candidates) {
  if (!c.memId) { fresh.push(c); continue }
  if (state.done[c.memId]) { skippedAlready++; continue }
  if (seenMem.has(c.memId)) continue
  seenMem.add(c.memId)
  fresh.push(c)
}

// 再按 mood.jsonl 已有键筛一遍（另一路回填写过的就不再写）
const freshDedup = []
let skippedInMood = 0
for (const c of fresh) {
  if (REBUILD) { freshDedup.push(c); continue }
  if (alreadyWritten.has(dedupKey(c.createdAt, c.mood))) { skippedInMood++; continue }
  freshDedup.push(c)
}

// ---------- 3. 去重 B：同 domain + 同 mood + 时间相近合并 ----------
// 先按 domain 分组再按时间排，保证同 domain 的条目彼此相邻，合并才有效。

freshDedup.sort((a, b) => {
  if (a.domain < b.domain) return -1
  if (a.domain > b.domain) return 1
  return a.createdAt - b.createdAt
})

const merged = []
for (const c of freshDedup) {
  const prev = merged[merged.length - 1]
  let canMerge = false
  if (prev) {
    if (prev.domain === c.domain) {
      if (prev.mood === c.mood) {
        if (c.createdAt - prev.createdAt <= MERGE_WINDOW_MS) canMerge = true
      }
    }
  }

  if (canMerge) {
    prev.count++
    if (c.memId) prev.memIds.push(c.memId)
    if (c.intensity > prev.intensity) {
      prev.intensity = c.intensity
      prev.quote = c.quote
      prev.weak = c.weak
      prev.tier = c.tier
    }
    if (c.sessionId) {
      if (!prev.sessionId) prev.sessionId = c.sessionId
    }
    continue
  }

  merged.push({
    memId: c.memId,
    memIds: [c.memId],
    domain: c.domain,
    tier: c.tier,
    mood: c.mood,
    intensity: c.intensity,
    weak: c.weak,
    quote: c.quote,
    createdAt: c.createdAt,
    sessionId: c.sessionId,
    count: 1,
  })
}

// ---------- 4. 数量控制 ----------

let truncated = 0
let picked = merged
if (merged.length > MAX_ENTRIES) {
  const ranked = merged.slice().sort((a, b) => b.intensity - a.intensity)
  const keep = new Set(ranked.slice(0, MAX_ENTRIES))
  truncated = merged.length - MAX_ENTRIES
  picked = merged.filter((x) => keep.has(x))
}

picked.sort((a, b) => a.createdAt - b.createdAt)

// ---------- 5. 组装 mood 条目 ----------

function buildItem(x) {
  const tag = '回溯·' + x.domain + '/' + x.tier
  let mergeNote = ''
  if (x.count > 1) mergeNote = '·合并' + x.count + '条'
  const body = tag + mergeNote + ' ' + x.quote
  return {
    id: uid(),
    mood: x.mood,
    intensity: x.intensity,
    text: clip(body, QUOTE_MAX),
    createdAt: x.createdAt,
    source: SOURCE,
    sessionId: x.sessionId,
  }
}

const items = picked.map(buildItem)

// ---------- 6. 统计 ----------

const byMood = tally(picked, (x) => x.mood)
const byDomain = tally(picked, (x) => x.domain)
const byTier = tally(picked, (x) => x.domain + '/' + x.tier)
const weakCount = picked.filter((x) => x.weak).length
const mergeSaved = freshDedup.length - merged.length

const existingBySource = tally(existing, (x) => {
  const s = str(x.source)
  if (!s) return '(空)'
  return s
})

console.log('='.repeat(66))
console.log(APPLY ? '模式：APPLY（会真写）' : '模式：DRY-RUN（只统计，不写盘）')
console.log('='.repeat(66))
console.log('数据目录：' + DATA_DIR)
console.log('')

console.log('【扫描】')
console.log('  记忆总条数        ' + scanned)
console.log('  无正文跳过        ' + skippedNoText)
console.log('  无时间跳过        ' + skippedNoTime)
let rate = 0
if (scanned) rate = Math.round((candidates.length / scanned) * 1000) / 10
console.log('  词表初判命中      ' + rawHits + '  （' + rate + '% 命中率按初判算）')
console.log('  精度过滤拦下      ' + (rawHits - candidates.length))
for (const pair of Object.entries(filtered).sort((a, b) => b[1] - a[1])) {
  console.log('      ' + pair[0].padEnd(14) + pair[1])
}
console.log('  过滤后保留        ' + candidates.length + '  （真回填率 ' +
  (scanned ? Math.round((candidates.length / scanned) * 1000) / 10 : 0) + '%）')
console.log('  已回填过跳过      ' + skippedAlready)
console.log('  mood.jsonl 已有跳过 ' + skippedInMood + '  （别的回填先写过的）')
console.log('')

console.log('【逐文件命中】')
for (const r of perFile) {
  let fr = 0
  if (r.rows) fr = Math.round((r.hit / r.rows) * 1000) / 10
  console.log('  ' + r.file.padEnd(20) + String(r.rows).padStart(5) + ' 条  → 命中 ' +
    String(r.hit).padStart(4) + ' (' + fr + '%)')
}
console.log('')

console.log('【去重】')
console.log('  合并前            ' + freshDedup.length)
console.log('  时间邻近合并掉    ' + mergeSaved + '  （同 domain 同 mood，30 分钟内）')
console.log('  合并后            ' + merged.length)
console.log('')

console.log('【数量控制】')
console.log('  上限              ' + MAX_ENTRIES)
let truncNote = '无'
if (truncated > 0) truncNote = truncated + ' 条（按 intensity 从高到低保留）'
console.log('  截断              ' + truncNote)
console.log('  实际将写入        ' + picked.length + ' 条')
console.log('  其中弱信号        ' + weakCount + ' 条')
console.log('')

console.log('【按 mood 分布】')
for (const pair of byMood) console.log('  ' + pair[0].padEnd(8) + pair[1])
console.log('')

console.log('【按 domain 分布】')
for (const pair of byDomain) console.log('  ' + pair[0].padEnd(12) + pair[1])
console.log('')

console.log('【按 domain/tier 分布】')
for (const pair of byTier) console.log('  ' + pair[0].padEnd(22) + pair[1])
console.log('')

console.log('【时间跨度】')
if (picked.length) {
  console.log('  ' + fmtTime(picked[0].createdAt) + '  →  ' + fmtTime(picked[picked.length - 1].createdAt))
}
console.log('')

console.log('【前 20 条样例】')
for (const it of items.slice(0, 20)) {
  console.log('  ' + fmtTime(it.createdAt) + '  ' + it.mood + ' ' + it.intensity + '  ' + it.text)
}
console.log('')

console.log('【mood.jsonl 现状】')
console.log('  现有条数          ' + existing.length)
for (const pair of existingBySource) console.log('  source=' + pair[0] + '  ' + pair[1])
console.log('')

// ---------- 7. 落盘 ----------

if (REBUILD) {
  const rebuilt = {}
  for (const x of merged) {
    for (const mid of x.memIds) {
      if (!mid) continue
      rebuilt[mid] = { at: x.createdAt, mood: x.mood }
    }
  }
  writeFileSync(STATE_PATH, JSON.stringify({ done: rebuilt, version: 1, updatedAt: new Date().toISOString() }), 'utf8')
  console.log('【重建记账】' + Object.keys(rebuilt).length + ' 条记忆 id → ' + STATE_PATH)
  console.log('未写 mood.jsonl。现在重跑 dry-run 应为 0 新增。')
  process.exit(0)
}

if (!APPLY) {
  console.log('DRY-RUN 结束，未写任何文件。确认无误后加 --apply 执行。')
  process.exit(0)
}

if (!items.length) {
  console.log('没有可回填的条目，不写盘。')
  process.exit(0)
}

const backupPath = MOOD_PATH + '.bak-backfill-' + stamp(new Date())
copyFileSync(MOOD_PATH, backupPath)
console.log('【备份】' + backupPath)

appendFileSync(MOOD_PATH, items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
console.log('【写入】追加 ' + items.length + ' 条到 mood.jsonl')

for (const x of picked) {
  for (const mid of x.memIds) {
    if (!mid) continue
    state.done[mid] = { at: x.createdAt, mood: x.mood }
  }
}
state.updatedAt = new Date().toISOString()
writeFileSync(STATE_PATH, JSON.stringify(state), 'utf8')
console.log('【记账】' + STATE_PATH + '  已记 ' + Object.keys(state.done).length + ' 条记忆 id')

// ---------- 8. 校验 ----------

const after = readJsonl(MOOD_PATH)
const afterBySource = tally(after, (x) => {
  const s = str(x.source)
  if (!s) return '(空)'
  return s
})
const afterByMood = tally(after, (x) => x.mood)

const idSeen = new Set()
let dupId = 0
for (const x of after) {
  if (idSeen.has(x.id)) dupId++
  idSeen.add(x.id)
}

const contentSeen = new Set()
let dupContent = 0
for (const x of after) {
  if (x.source !== SOURCE) continue
  const key = x.createdAt + '|' + x.text
  if (contentSeen.has(key)) dupContent++
  contentSeen.add(key)
}

let keepOriginal = 0
for (const pair of afterBySource) {
  if (pair[0] === 'import-l2-mood') keepOriginal = pair[1]
}

console.log('')
console.log('='.repeat(66))
console.log('【校验】')
console.log('  新总数            ' + after.length + '  （原 ' + existing.length + '，+' + (after.length - existing.length) + '）')
console.log('  按 source 分布：')
for (const pair of afterBySource) console.log('    ' + pair[0].padEnd(18) + pair[1])
console.log('  按 mood 分布（全量）：')
for (const pair of afterByMood) console.log('    ' + pair[0].padEnd(8) + pair[1])
console.log('  id 重复           ' + dupId)
console.log('  backfill 内容重复 ' + dupContent)
let origNote = '需人工核对'
if (keepOriginal >= 240) origNote = '是（' + keepOriginal + ' 条）'
console.log('  原有 240 条是否完整保留：' + origNote)
console.log('='.repeat(66))
