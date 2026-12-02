#!/usr/bin/env node
/**
 * cleanup-shallow-emotion.mjs - 情感浅层「模板污染」清洗（2026-12-01）
 *
 * 只做一件事：把 shallow.jsonl 里那些整段提示词/人设卡/记忆卡转储挑出来移出。
 * 不删真实对话条目，不动其他层，不动 mood.jsonl。
 *
 * 用法：
 *   node cleanup-shallow-emotion.mjs              # 默认 dry-run，只列不动
 *   node cleanup-shallow-emotion.mjs --dry-run    # 同上，显式
 *   node cleanup-shallow-emotion.mjs --execute    # 真执行（先自动备份）
 *
 * 安全护栏：
 *   - 没有 --execute 一律只读，一个字节都不写
 *   - 执行前强制备份到 shallow.jsonl.bak-emotion-YYYYMMDD-HHMMSS
 *   - 备份失败就中止，不做任何修改
 *   - 只移除判定为模板的条目，其余原样保留（含顺序）
 *   - 写文件用无 BOM UTF-8
 */
import { readFileSync, writeFileSync, copyFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { detectTemplate } from './v2-emotion-split.mjs'

function dshHome() { return process.env.DSH_HOME || join(homedir(), '.dsh') }
const FILE = join(dshHome(), 'memory-v2', 'emotional', 'shallow.jsonl')

const argv = process.argv.slice(2)
const EXECUTE = argv.includes('--execute')
const DRY = argv.includes('--dry-run') || !EXECUTE

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
}

function main() {
  console.log('='.repeat(72))
  console.log('shallow 模板污染清洗　模式：' + (EXECUTE ? '【执行】' : '【dry-run 只读预演】'))
  console.log('目标文件：' + FILE)
  console.log('='.repeat(72))

  if (!existsSync(FILE)) {
    console.log('文件不存在，无事可做。')
    return 0
  }
  console.log('当前大小：' + statSync(FILE).size + ' 字节')

  const raw = readFileSync(FILE, 'utf8')
  const lines = raw.split('\n')
  const kept = []
  const victims = []
  let idx = 0
  let bad = 0

  for (const ln of lines) {
    if (!ln.trim()) continue
    idx++
    let o
    try {
      o = JSON.parse(ln)
    } catch {
      bad++
      kept.push(ln) // 解析不了的原样留着，绝不因为解析失败删数据
      continue
    }
    const text = String(o.text || '')
    const d = detectTemplate(text)
    if (d.template) {
      victims.push({
        id: String(o.id || ''),
        len: text.length,
        source: String(o.source || ''),
        createdAt: Number(o.createdAt) || 0,
        reason: d.reason,
        head: text.slice(0, 46).replace(/\s+/g, ' '),
      })
      continue
    }
    kept.push(ln)
  }

  console.log('\n总条目：' + idx + '（解析失败 ' + bad + ' 条，已原样保留）')
  console.log('判定为模板污染：' + victims.length + ' 条')
  console.log('保留：' + kept.length + ' 条')

  if (victims.length) {
    console.log('\n── 判定为模板污染的条目 ──')
    for (const v of victims) {
      const when = v.createdAt ? new Date(v.createdAt).toISOString().replace('T', ' ').slice(0, 19) : '(无时间)'
      console.log('  id=' + v.id + '  len=' + v.len + '  source=' + (v.source || '(空)') + '  ' + when)
      console.log('     原因：' + v.reason)
      console.log('     开头：' + v.head + '…')
    }
  } else {
    console.log('\n没有需要清洗的条目。')
    return 0
  }

  if (DRY) {
    console.log('\n' + '-'.repeat(72))
    console.log('这是 dry-run，什么都没改。')
    console.log('确认无误后执行：node cleanup-shallow-emotion.mjs --execute')
    console.log('-'.repeat(72))
    return 0
  }

  // ── 执行：先备份，备份成功才动 ──
  const bak = FILE + '.bak-emotion-' + stamp()
  try {
    copyFileSync(FILE, bak)
  } catch (e) {
    console.error('\n备份失败，已中止，未做任何修改：' + e.message)
    return 1
  }
  if (!existsSync(bak) || statSync(bak).size !== statSync(FILE).size) {
    console.error('\n备份校验失败（大小不一致），已中止，未做任何修改。')
    return 1
  }
  console.log('\n已备份：' + bak + '（' + statSync(bak).size + ' 字节）')

  const out = kept.length ? kept.join('\n') + '\n' : ''
  try {
    writeFileSync(FILE, out, { encoding: 'utf8' })
  } catch (e) {
    console.error('写入失败：' + e.message + '　备份在：' + bak)
    return 1
  }

  // 回读校验
  const after = readFileSync(FILE, 'utf8').split('\n').filter(Boolean).length
  console.log('清洗完成：' + idx + ' 条 → ' + after + ' 条（移除 ' + victims.length + ' 条）')
  console.log('备份文件：' + bak)
  console.log('如需回滚：把备份文件复制回 ' + FILE)
  return 0
}

process.exitCode = main()
