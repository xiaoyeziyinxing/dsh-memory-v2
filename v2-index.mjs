// v2-index.mjs - dsh-memory-v2 的 cordis 入口
// 只挂新心智层的工具；老引擎 index.mjs/memory.mjs 保持不动当底座。
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, mkdirSync } from 'node:fs'
import { createV2Memory } from './v2.mjs'
import { buildV2Payload, renderV2Html } from './v2-star.mjs'
import { mountStar } from './v2-star-route.mjs'
import { registerV2RecallSegment } from './v2-inject.mjs'
import { createMoodAutoWriter } from './v2-mood-auto.mjs'
import { createEmotionSplitter } from './v2-emotion-split.mjs'

export const name = 'memory-v2'
export const inject = ['tools', 'systemPrompt']

function dshHome() { return process.env.DSH_HOME || join(homedir(), '.dsh') }
function dataDir() {
  const h = dshHome()
  try {
    const cfg = JSON.parse(readFileSync(join(h, 'memory-tiers', 'config.json'), 'utf8'))
    if (cfg && cfg.storage && cfg.storage.dir) return join(String(cfg.storage.dir), '__v2')
  } catch {}
  return join(h, 'memory-v2')
}

export function apply(ctx) {
  const dir = dataDir()
  const logDir = join(dshHome(), 'memory-v2')
  try { mkdirSync(dir, { recursive: true }) } catch {}
  try { mkdirSync(logDir, { recursive: true }) } catch {}
  const mem = createV2Memory({ dir, logFile: join(logDir, 'v2.log') })
  ctx.logger?.info?.('[memory-v2] 心智记忆就绪：' + dir)

  // ── 全平台对话注入：每轮走加权多候选检索，带心情注入 systemPrompt ──
  try {
    const sp = typeof ctx.get === 'function' ? ctx.get('systemPrompt') : ctx.systemPrompt
    if (sp && typeof sp.context === 'function') { registerV2RecallSegment(ctx, sp, mem); ctx.logger?.info?.('[memory-v2] 记忆注入段已挂载') }
    else ctx.logger?.warn?.('[memory-v2] systemPrompt 不可用，注入段未挂载')
  } catch (e) { ctx.logger?.warn?.('[memory-v2] 记忆注入挂载失败: ' + e.message) }

  // ── 对话对接（致命缺陷修复）：session/event → v2 记忆 ──
  // 原来 v2 只是纯内核 + 7 个工具，没有任何 ctx.on('session/event')，
  // 记忆不会从真实对话里长出来——七层/检索/时间戳全是空转。
  // 这里复用老引擎的抓取模式：只收真人输入 → 剥掉桥接模板/代码块/凭据 →
  // turn/end 写入浅层，带时间戳、会话 id、来源。工作会话按 cwd 分到 work，其余 emotional。
  let captureOff = () => {}
  let lastSid = ''
  try {
    if (typeof ctx.on !== 'function') throw new Error('ctx.on 不可用')
    const buffers = new Map()
    const MAX_BUF = 12000
    const MAX_ASST = 4000
    const takeText = (blocks) => {
      if (typeof blocks === 'string') return blocks.trim()
      if (!Array.isArray(blocks)) return ''
      return blocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text).join('\n').trim()
    }
    // bridge-strip v2 (2026-12-01): QQ 桥接的提示词以【现在】开头，旧逻辑只认【当前时间】+【提醒】，
    // 结果整块人设卡/记忆卡被当成对话写进记忆库。新版从【本次消息快照】的 JSON 里取真实文本。
    const RE_BRIDGE = new RegExp('^\u3010(\u73b0\u5728|\u5f53\u524d\u65f6\u95f4)\u3011')
    const RE_BRIDGE2 = new RegExp('^\u3010\u4e3b\u52a8\u627e\u4e3b\u4eba')
    const MARK_SNAP = '\u3010\u672c\u6b21\u6d88\u606f\u5feb\u7167\u3011'
    const MARK_WAKE = '\n\u3010\u5524\u9192\u3011'
    const stripBridge = (t) => {
      const a = RE_BRIDGE.test(t)
      if (a) {
      } else {
        const b = RE_BRIDGE2.test(t)
        if (!b) return t
      }
      const i = t.indexOf(MARK_SNAP)
      if (i < 0) return ''
      const j = t.indexOf('\n', i)
      if (j < 0) return ''
      let rest = t.slice(j + 1).trim()
      const k = rest.indexOf(MARK_WAKE)
      if (k >= 0) rest = rest.slice(0, k).trim()
      try {
        const o = JSON.parse(rest)
        const arr = Array.isArray(o.messages) ? o.messages : []
        const texts = []
        for (const m of arr) {
          if (!m) continue
          const raw = m.text
          const x = String(raw ? raw : '').trim()
          if (x) texts.push(x)
        }
        if (texts.length) return texts.join('\n')
      } catch (e) {}
      return ''
    }
    const stripFences = (t) => t.includes('```')
      ? t.replace(/```[\s\S]*?```/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
      : t
    const looksLikeSecret = (t) => /密码|口令|token|api[_-]?key|secret|私钥|密钥|password|bearer/i.test(t)
    const classifyDomain = (cwd) => {
      const s = String(cwd || '')
      if (/default workspace/i.test(s)) return 'work'
      return /项目|project/i.test(s) ? 'work' : 'emotional'
    }
    // ── 心情自动抽取（2026-12-01 补）──
    // 只读这一轮的 user + assistant 文本，判出情绪就 writeMood 一条。
    // 方案甲：纯规则，零 await、零网络，异常全吞，绝不影响 turn/end。
    const moodAuto = createMoodAutoWriter({
      mem,
      logger: (m) => { try { mem.log && mem.log(m) } catch {} },
    })
    // ── 情绪分离（2026-12-01 补）──
    // 浅层原来存的是整段对话原文，情绪颗粒混在长文里检索不到。
    // 这里把「谁有什么情绪、因为什么」挑出来单独成条，仍然写 tier=shallow，
    // 只用 source='emotion-split' 区分，不动 tier 枚举、不动分层与压缩。
    const emotionSplit = createEmotionSplitter({
      mem,
      logger: (m) => { try { mem.log && mem.log(m) } catch {} },
    })

    const flush = (sid, sessionObj) => {
      const buf = buffers.get(sid)
      if (!buf || (!buf.user.length && !buf.asst.length)) { buffers.delete(sid); return }
      buffers.delete(sid)
      const cwd = sessionObj?.header?.cwd || sessionObj?.cwd || ''
      const domain = classifyDomain(cwd)
      const at = Date.now()
      const sidStr = String(sid || '')

      // ① 先抽心情：拿本轮用户话优先，判不出再看我这边的回复。
      //    放在写浅层之前，任何一步失败都不影响后面的记忆写入。
      try {
        moodAuto.consider({
          sessionId: sidStr,
          userText: buf.user.join('\n'),
          assistantText: buf.asst.join('\n'),
        })
      } catch (e) { ctx.logger?.warn?.('[memory-v2] 心情抽取失败（已忽略）: ' + e.message) }

      // ② 情绪分离前置：净化。剥掉整段提示词/人设卡/记忆卡转储（长度阈值 + 特征串双重判定），
      //    模板里若带【本次消息快照】就把真实对话捷取出来，否则整条丢弃。
      //    净化结果同时供下面写浅层用；情绪颗粒在写浅层之后单独落盘。
      const cleaned = []
      try {
        for (const raw of buf.user) {
          const san = emotionSplit.sanitize(raw)
          if (san.dropped) {
            mem.log && mem.log('SPLIT-DROP ' + domain + ' len=' + String(raw || '').length + ' ' + san.reason)
            continue
          }
          if (san.salvaged) mem.log && mem.log('SPLIT-SALVAGE ' + domain + ' ' + san.reason)
          cleaned.push(san.text)
        }
      } catch (e) {
        // 净化这一路挂了就退回原文本，绝不因此丢掉真实对话
        for (const raw of buf.user) cleaned.push(String(raw || ''))
        ctx.logger?.warn?.('[memory-v2] 情绪净化失败（已退回原文）: ' + e.message)
      }

      // ③ 再写浅层（语义不变：仍只记真人输入，只是先过了模板净化）
      for (const raw of cleaned) {
        const text = stripFences(raw).slice(0, 2000)
        // TEMPLATE-GUARD: 写入浅层前的最后一道闸，防止提示词/人设卡混进 session/event
        if (text.length >= 400) {
          if (emotionSplit.detectTemplate(text).template) {
            continue
          }
        }
        if (text.length < 3 || looksLikeSecret(text)) continue
        try {
          const r = mem.write({ domain, tier: 'shallow', text, createdAt: at, sessionId: sidStr, source: 'session/event' })
          mem.log && mem.log('CAPTURE ' + domain + ' ' + r.id)
        } catch (e) { ctx.logger?.warn?.('[memory-v2] 对话写入失败: ' + e.message) }
      }

      // ④ 情绪颗粒单独成条：仍写 tier=shallow，source='emotion-split'，keywords 带情绪词。
      //    纯规则零 await、零网络，异常全吞，绝不因为模型服务不可用卡住 turn/end。
      try {
        const sp = emotionSplit.consider({ sessionId: sidStr, domain, texts: cleaned, createdAt: at })
        if (sp && sp.particles && sp.particles.length) {
          mem.log && mem.log('SPLIT ' + domain + ' written=' + (sp.written || []).length + ' dropped=' + (sp.dropped || []).length)
        }
      } catch (e) { ctx.logger?.warn?.('[memory-v2] 情绪分离失败（已忽略）: ' + e.message) }
    }
    const handler = (sessionObj, event) => {
      try {
        const sid = sessionObj?.id || 'default'
        lastSid = String(sid)
        const d = event?.data || {}
        if (event.type === 'user/message') {
          // user/message 有多种来源，只有 source.kind === 'user' 是真人在说话
          if (d.source?.kind !== 'user') return
          const t = stripBridge(takeText(d.content ?? d.message?.content))
          if (!t) return
          const buf = buffers.get(sid) || { user: [], asst: [] }
          buf.user.push(t)
          buffers.set(sid, buf)
          const total = buf.user.reduce((n, x) => n + x.length, 0)
          if (total > MAX_BUF || buf.user.length > 40) buf.user.splice(0, buf.user.length - 40)
          return
        }
        // assistant/message：一轮里可能有多条（工具循环），全收，
        // 供 turn/end 时抽心情用；不写进浅层（浅层只记真人输入，维持原语义）。
        if (event.type === 'assistant/message') {
          const t = stripFences(takeText(d.content ?? d.message?.content))
          if (!t) return
          const buf = buffers.get(sid) || { user: [], asst: [] }
          buf.asst.push(t)
          // 只留最后几条，够判语气就行，不让长回复把内存顶满
          const joined = buf.asst.join('\n')
          if (joined.length > MAX_ASST) buf.asst = [joined.slice(-MAX_ASST)]
          if (buf.asst.length > 6) buf.asst.splice(0, buf.asst.length - 6)
          buffers.set(sid, buf)
          return
        }
        if (event.type === 'turn/end') flush(sid, sessionObj)
      } catch (e) { ctx.logger?.warn?.('[memory-v2] session/event 处理异常: ' + e.message) }
    }
    captureOff = ctx.on('session/event', handler)
    ctx.logger?.info?.('[memory-v2] 对话对接已挂载：session/event → v2 浅层 + 每轮心情抽取(auto-turn) + 情绪分离(emotion-split)')
  } catch (e) {
    ctx.logger?.warn?.('[memory-v2] 对话对接挂载失败: ' + e.message)
  }

  // ── 浅→表→深随时间推移（既定淡出机制，原来只在写入时算一次）──
  let promoteTimer = null
  try {
    mem.promoteTiers && mem.promoteTiers()
    promoteTimer = setInterval(() => {
      try { mem.promoteTiers && mem.promoteTiers() }
      catch (e) { ctx.logger?.warn?.('[memory-v2] 分层推移失败: ' + e.message) }
    }, 6 * 60 * 60 * 1000)
    if (promoteTimer.unref) promoteTimer.unref()
    ctx.on('dispose', () => {
      try { if (promoteTimer) clearInterval(promoteTimer); captureOff() } catch { /* 已卸 */ }
    })
  } catch (e) { ctx.logger?.warn?.('[memory-v2] 分层推移挂载失败: ' + e.message) }

  const output = { schema: {}, render: (_a, v) => [{ type: 'text', text: String(v == null ? '' : v) }] }
  const tools = [
    {
      name: 'v2_write',
      description: '写一条记忆到情感或工作领域的六层之一。domain=emotional(情感)/work(工作)；tier=shallow浅层/surface表层/deep深层/short短期约定或工作/long长期约定或工作/key关键(自动加密)。不填tier按时间自动分层；约定类请显式写short或long。',
      parameters: { type: 'object', properties: {
        text: { type:'string', description:'一条独立可读的记忆' },
        domain: { type:'string', description:'emotional 或 work，默认 emotional' },
        tier: { type:'string', description:'shallow/surface/deep/short/long/key' },
        mood: { type:'string', description:'这条记忆当时的心情（可选）' },
        importance: { type:'number', description:'0~1' },
      }, required: ['text'] }, output,
      async execute(a = {}) {
        const r = mem.write(a)
        return r.ok ? ('已记入 ' + r.domain + '/' + r.tier + (r.encrypted ? '（已加密）' : '') + ' [' + r.id + ']') : ('写入失败：' + r.error)
      },
    },
    {
      name: 'v2_recall',
      description: '核心工作流检索：分析提问→提关键词→全层收集候选(浅/表/深/短期/长期)后统一加权排序，返回 topN 候选与分数明细→按时间戳找关联心情→结合当下思考回复。关键层只回键名提示，明文用 v2_key_get 取。',
      parameters: { type: 'object', properties: {
        query: { type:'string', description:'本轮对话或要回忆的内容' },
        domain: { type:'string', description:'只查某领域 emotional/work，留空两边都查' },
        currentMood: { type:'string', description:'本轮现算的当前心情' },
        keywords: { type:'array', items:{type:'string'}, description:'可指定关键词，留空自动提取' },
        sessionId: { type:'string', description:'当前会话 id，用于把心情精确绑定到这段对话' },
        perTier: { type:'number', description:'每层最多取几个候选，默认2' },
      }, required: ['query'] }, output,
      async execute(a = {}) {
        const r = mem.recall(a.query, a)
        const m = r.memory
        const lines = [
          '关键词：' + (r.keywords.join('、') || '（无）'),
          '检索层：' + (r.layersSearched.join(' → ') || '（未检索）') + (r.exhausted ? '（一路翻到底，没命中）' : ''),
          m ? ('首选记忆 [' + m.id + '] ' + m.domain + '/' + m.tier + (m.encrypted ? '（关键层，明文请用 v2_key_get 取）' : '') + '：' + m.text) : '没找到相关记忆。',
        ]
        if (r.candidates && r.candidates.length > 1) {
          lines.push('其他候选（按匹配度排序）：')
          for (const c of r.candidates.slice(1)) {
            lines.push('  - [' + c.id + '] ' + c.domain + '/' + c.tier + ' 匹配' + c.score + '：' + c.text)
          }
        }
        lines.push(r.mood ? ('当时心情：' + r.mood.mood + '（强度 ' + r.mood.intensity + '）') : '当时心情：无记录')
        lines.push('当前心情：' + (r.currentMood || '未提供'))
        return lines.join('\n') + '\n（候选已按加权排序；关键层明文不要直接说出口）'
      },
    },
    {
      name: 'v2_mood_write',
      description: '往心境层记一条当时的心情，带时间戳，供日后按记忆时间找关联心情。',
      parameters: { type:'object', properties: {
        mood: { type:'string', description:'心情词，如 平静/开心/揪心/疲惫' },
        intensity: { type:'number', description:'强度 0~1' },
        text: { type:'string', description:'为什么是这个心情（可选）' },
        sessionId: { type:'string', description:'当前会话 id，写进去才能和同会话的记忆精确绑定' },
      }, required: ['mood'] }, output,
      async execute(a = {}) {
        const sid = a.sessionId ? a.sessionId : lastSid
        const r = mem.writeMood({ mood: a.mood, intensity: a.intensity, text: a.text, sessionId: sid })
        return '心境已记 [' + r.id + ']：' + a.mood
      },
    },
    {
      name: 'v2_topics',
      description: '分析一段聊天记录提取高频关键词（工作流第一步）。传入一天内的聊天记录文本。',
      parameters: { type:'object', properties: {
        text: { type:'string', description:'一天内的聊天记录文本' },
        limit: { type:'number', description:'返回关键词个数，默认12' },
      }, required: ['text'] }, output,
      async execute(a = {}) {
        const ks = mem.topicsFromDay(a.text, Math.min(30, Number(a.limit) || 12))
        return ks.length ? ('高频关键词：' + ks.join('、')) : '没能提取出关键词。'
      },
    },
    {
      name: 'v2_key_put',
      description: '往关键层存一条高密级信息（账号密码、密钥、人格、主人信息）。DPAPI 加密落盘，用时才取。',
      parameters: { type:'object', properties: {
        key: { type:'string', description:'键名，如 volc-key' },
        value: { type:'string', description:'值' },
        domain: { type:'string', description:'work(默认) 或 emotional' },
      }, required: ['key','value'] }, output,
      async execute(a = {}) {
        const r = mem.keyPut(a.key, a.value, a.domain || 'work')
        return r.ok ? ('已加密存入关键层 [' + r.id + ']：' + a.key) : ('失败：' + r.error)
      },
    },
    {
      name: 'v2_key_get',
      description: '从关键层用时取回一条高密级信息（当场解密）。取完即用，不要写进长期记忆。',
      parameters: { type:'object', properties: {
        key: { type:'string', description:'键名' },
        domain: { type:'string', description:'work(默认) 或 emotional' },
      }, required: ['key'] }, output,
      async execute(a = {}) {
        const it = mem.keyGet(a.key, a.domain || 'work')
        return it ? it.text : '关键层里没有这个键。'
      },
    },
    {
      name: 'v2_stats',
      description: '查看心智记忆的领域×六层分布、心境条数。排查"为什么想不起来"时先调这个。',
      parameters: { type:'object', properties: {} }, output,
      async execute() {
        const s = mem.stats()
        const lines = ['心智记忆分布：']
        for (const k of Object.keys(s.count)) if (s.count[k]) lines.push('  ' + k + ' = ' + s.count[k])
        lines.push('  心境层 = ' + s.mood, '数据目录 ' + s.dir)
        return lines.join('\n')
      },
    },
  ]

  let n = 0
  for (const t of tools) {
    try { ctx.tools.register(t); n++ }
    catch (e) { ctx.logger?.warn?.('[memory-v2] 工具注册失败 ' + t.name + ': ' + e.message) }
  }

  // ── 专属星图：/dsh-memory/v2/star（独立模块 + 自检日志）──
  mountStar({ ctx, dir, mem, logDir })

  ctx.logger?.info?.('[memory-v2] 装载完成：' + n + '/' + tools.length + ' 个工具')
}
