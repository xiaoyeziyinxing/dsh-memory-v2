# dsh-memory-v2 设计说明

从 dsh-memory-tiers 1.3.1 克隆改造，2026-11-30 定案。原插件保持可用，本副本是独立新插件 dsh-memory-v2，可并存。

## 架构

老引擎六层流水线（index.mjs / memory.mjs / llm.mjs / settings.mjs / client.mjs / star.mjs）原样保留作底座参考，不动。新心智层叠在 v2.mjs（核心）+ v2-index.mjs（cordis 工具入口）。

## 记忆结构：领域 × 六层 + 心境

两条领域，各有六层：

| 层 | 情感记忆 emotional | 工作记忆 work |
|---|---|---|
| 浅层 shallow | 近期对话记忆 | 近期工作记忆 |
| 表层 surface | 长时间对话记忆 | 长时间工作记忆 |
| 深层 deep | 较久对话记忆 | 较久工作记忆 |
| 短期 short | 短期内可完成的约定 | 短期内可完成的工作 |
| 长期 long | 长期才能完成的约定 | 长期才能完成的工作 |
| 关键 key | 人格、主人信息等（加密） | 账号密码、密钥等（加密） |

另加心境层（mood.jsonl）：记每次对话当时的心情，按时间戳跟记忆关联。不叫情感层，避免跟情感记忆撞名。

## 关键层加密

Windows DPAPI（DataProtectionScope.CurrentUser）：密钥跟登录账户绑死，不另存、拷到别的机器解不开。密文落盘 vault/<domain>.enc，用时才解密，取完即用。两领域关键层分开存放，机制相同。

## 工作流程（v2_recall）

1. 分析一天内聊天记录（v2_topics 提高频关键词）
2. 从提问提取多个关键词
3. 进记忆系统做关键词检索：浅→表→深→短期→长期，从近到远
4. 命中即停；没命中一路翻到底
5. 都没中就查关键层（用时解密兜底）
6. 按命中记忆的时间戳，去心境层找当时心情
7. 返回 记忆/当时心情/关键词/检索层/当前心情，交给模型结合当前对话思考回复

## 七个工具

v2_write / v2_recall / v2_mood_write / v2_topics / v2_key_put / v2_key_get / v2_stats

## 安装与接入

用 pnpm add "link:<本目录绝对路径>" 装进 profile，或由插件管理器安装。重载后 v2_ 系列工具即可用。数据默认在 ~/.dsh/memory-v2（或跟随 memory-tiers 的 storage.dir 下 __v2 子目录）。

QQ / 抖音 / B站对接：本版先做纯记忆内核，不硬编码任何平台 SDK。桥接层把各平台消息喂进来时按 source 字段标注，记忆按领域分层；对外发送/发布仍走各平台既有通道，改桥接不动内核。这一步按owner授权后续再定。

## 已知边界

- DPAPI 仅 Windows；换平台需换加密后端
- 关键词为中文滑窗 + 英文词，不是语义向量；精确语义检索仍可复用老引擎 search
- 自动分层只按时间（≤1天浅、≤30天表、>30天深）；约定/任务的 short/long 需写入时显式指定

## 记忆星图（v2 专属）

两套插件并存，路径不冲突：
- 原插件：/dsh-memory/star（老六层，没动）
- v2 专属：/dsh-memory/v2/star，数据 /dsh-memory/v2/star/data

星图按 领域(情感/工作) × 六层 渲染成球状星云，可拖拽旋转、滚轮缩放、点节点看全文、侧栏按层过滤、显示最近心境。关键(加密)层只显示条数，内容替换为占位，绝不进星图或前端。

实现：v2-star.mjs（数据快照+渲染）+ v2-star.template.html（页面模板），挂在 v2-index.mjs 的 webServer 路由，仅允许本机访问。


## 2026-11-30 只读诊断后的优化（保留既定设计，只补缺陷）

- 检索不再"命中即停"：从近到远逐层收集多候选（每层默认 2 条，参数 perTier 可调），按匹配度排序交给模型结合当下心情再挑一层；层序只作同分优先。原工作流其余步骤不变。
- matchScore 不再把心情词当匹配依据，改用正文+写入关键词打分，降低"字面同、语义不同"的误命中（情感层尤其明显）。
- 关键层兜底不再把明文塞进召回：只回键名提示，取值必须显式调 v2_key_get；keywords 也清空，防止密钥值从小字段漏出。
- 心境绑定定粒度：默认只认记忆时间戳 ±10 分钟内的最近一条心情，同会话优先（v2_mood_write / v2_recall 新增可选 sessionId）；窗口可用 recall 的 moodWindowMs 调。超出窗口返回"当时心情：无记录"，不跨天错配。
- 星图数据接口的 Host 信任正则从宽松匹配改为只认 localhost / 127.0.0.1 / [::1]。
- 改前备份：~/.dsh/_backups/memory-v2-before-fix-20261130-2041/（v2.mjs、v2-index.mjs、v2-star.mjs、V2-DESIGN.md）。

## 2026-11-30 对话对接修复（致命缺陷）

- 症状：v2 只有纯内核 + 7 个工具，入口 v2-index.mjs 没有任何 session/event 订阅，记忆不会从真实对话长出来，七层/检索/时间戳全空转（V2-DESIGN.md 原「先做纯内核」那一步一直没接）。
- 修复：v2-index.mjs 挂 ctx.on('session/event')，只收 source.kind==='user' 的真人输入，剥掉 QQ 桥接模板/代码块/疑似凭据，turn/end 带时间戳+sessionId+source 写入浅层；cwd 含default workspace/work/项目 的归 work，其余归 emotional。挂载用 try/catch，失败只告警不影响工具。
- 修复：v2.mjs 新增 promoteTiers()，按 createdAt 真实年龄把条目搬到应有的层（≤1天浅 / ≤30天表 / >30天深），入口装载即跑一次并每 6 小时跑一次；此前 autoTier 只在写入那一刻算一次，浅→表→深不会随时间触发。
- 情感记忆仍不直接参与检索：matchScore 只用正文+写入关键词，心情词只作时间戳关联，不进匹配打分。
- 改前备份：~/.dsh/_backups/memory-v2-before-capture-20261130-2122/（v2-index.mjs / v2.mjs / V2-DESIGN.md）。
- 生效：改的是 cordis 服务端插件源码，需重载/重启 DSH 后挂载的新 hook 才生效。


## 2026-11-30 全平台聊天集成（systemPrompt 注入）

- 新增 v2-inject.mjs：每轮装配提示词时，从会话事件取最后一条真人消息（剥桥接信封、挡机器人/回显/自言自语），走 v2 命中即停检索，把命中的一条记忆+当时心情注入 <v2-memory> 段。
- 人格仍由 dsh-agent-soul 管；v2 段只负责六层记忆召回，order=255，required=true。
- 全平台生效：任何 DSH 会话（本地/QQ桥/B站等）装配提示词时都会走这段，不用另建聊天插件。
- 来源隔离：只给主人本人会话（session-* / private:OWNER_QQ）注入；group:*、bili-*、他人私聊一律不拿主人记忆去回应。
- 检索规则已改回命中即停：层在外、领域在内，从浅到深，命中即停；全没中查关键层兜底，只回键名提示。
