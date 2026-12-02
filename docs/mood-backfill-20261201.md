# 情感记忆全量筛出 · 执行记录（2026-12-01 下午）

主人原话：「随便吧，记忆中的情感都筛出来」。

## 一、心境层（mood.jsonl）回填
- 起点：240 条（全是 import-l2-mood 历史导入，auto-turn 只写过 1 条）
- 根因：v2-mood-auto.mjs 只在新对话 turn/end 判情绪，从不回扫历史；且原词表只认极端词
- 做法：用扩词后的 extractMood 扫 emotional/work 的 shallow+surface+deep 共 1107 条 → 判出 242 → 二次过滤（弱信号/技术语境/回声短句）226 → 写入 221（去重跳 5）
- 再过滤技术词与无主语句，剔 49 条误判
- 结果：464 条
- 备份：mood.jsonl.bak-backfill-1796101539672、mood.jsonl.bak-prune-1796101575210

## 二、情绪分离（emotion-split）回填
- 起点：0 条（日志里全是 SPLIT-DROP，正常；近几轮用户话多是技术任务句）
- 词表扩充（v2-emotion-split.mjs，备份 v2-emotion-split.mjs.bak-vocab-*）：
  - 新增 9 组：无奈/释然/满足/好奇/平淡/惦记/别扭/低落/惊讶
  - 修正决绝组：给「认了」加负向后顾，堵住「确认了一遍」被判决绝
  - 修掉一处词条编码错误（惦记被写成乱码）
- 回填：扫 1107 条 → 候选 195 → 四道闸（非往事复述/强度≥0.4/中文占比≥50%/无代码与系统味）→ 176 → 写入 174（去重跳 2）
- 结果：shallow 从 86 涨到 260，其中 emotion-split 174
- 备份：emotional/shallow.jsonl.bak-split-*

## 三、当前总量
- mood.jsonl：464
- emotional/shallow：260（session/event 50、emotion-split 174、import-l2-dialogue 7、空 source 29）
- 分布（mood）：平静103 开心54 满足51 惦记48 温暖23 疲惫20 好奇20 释然19 期待16 寂寞16 安心15 无奈13 崩溃10 焦虑10 别扭9 生气7 委屈7 担心4 心疼4 感动3 难过2 闷2 惊讶2 信任2 羡慕1 感激1 低落1 平淡1

## 四、要注意
- 改动只在文件层，要重启 DSH 才生效（新词表、新分组才会被加载）
- 所有临时脚本已清；.bak 备份保留可回滚
