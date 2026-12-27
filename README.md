# ci-central

NebulaLab 系列仓库的 AI PR Review 唯一中央实现。业务仓库只保留稳定 caller；模型、供应商、协议、fallback、prompt、预算、重试和仓库审核策略全部由本仓库维护。

## 边界

```text
业务仓库 .github/workflows/pr-agent.yml
  ├─ PR 与 /review 触发
  ├─ 按 PR 合并自动与手动触发的并发组，新触发取消旧运行
  ├─ uses: ptjworks/ci-central/.github/workflows/pr-review.yml@<完整 40 位 SHA>
  └─ 只映射 PR_AGENT_LANE_{A,B,C}_{KEY,API_BASE}
                         │
                         ▼
ci-central
  ├─ .github/workflows/pr-review.yml
  ├─ review-action/config/repositories/*.json
  ├─ review-action/src + dist
  ├─ scripts/
  └─ test/
```

caller 不得传入模型、供应商、fallback、prompt、token/context 预算、重试策略或仓库审核策略。`ci-center` 不放完整 NebulaLab，也不长期放 NebulaLab worktree。

## 路由表（schema 2，2026-11-18；2026-12-02 起去 Command Code；2026-12-05 起 Lane B 末尾加 Gemini；2026-12-24 起全部仓库 A 改用 Muse Ember 1.1、B 改走 Go 的 DeepSeek V4.1 Flash；2026-12-26 起全站 B 兜底升级 Gemini Helium、NebulaLab B 加 Gemini Helium 首审；2026-12-27 起全站八仓 Go 槽位升级双 key 顺序接管）

每条 Lane 只配一个模型（可选首审）和一张按顺序尝试的供应商表 `routes`。前一家没有产生可用审核时，不论原因（额度用尽、超时、5xx、限流、认证、网络、出口被拒、空正文、不完整输出或证据契约失败），同一请求发给下一家；每家一次，成功即停止。2026-12-02 起（用户决定）开源仓库只经 OpenCode Go 审核；2026-12-05 起（用户决定）每个仓库的 Lane B 在路由表最后多一家 Google，由 Gemini 兜底（2026-12-05 至 2026-12-26 为 Gemini 4 Hydrogen，2026-12-26 起全站升级为 Gemini Helium，见下方“Lane B 的 Gemini 兜底与 NebulaLab 首审”）；2026-12-24 起（用户决定）全部八个仓库的 Lane B 统一改走 OpenCode Go 上的 DeepSeek V4.1 Flash（高思考、1800 秒窗口、不分片）：NebulaLab 停用 Anthropic API（撤下 Sonnet 5.5 首审与 Haiku 5.5），其余七个仓库停用 Go 上的 Claude Haiku 5.5 及分片配置；2026-12-26 起（用户决定，方案 A）全站八个仓库的 Lane B 末尾兜底均由 Gemini 4 Hydrogen 升级为 Gemini Helium（`gemini-helium`，高思考、900 秒窗口、26 万字符预算），同时 NebulaLab 的 Lane B 增加 Google 上的 Gemini Helium 作为首审（`first_pass.provider: "google"`，后续轮次仍走 Go 上的 DeepSeek V4.1 Flash，失败后仍由 Google 上的 Gemini Helium 兜底），其余七个仓库不设首审且无需改动 Secret；**2026-12-27 起**全站八个仓库的全部 15 个 OpenCode Go Secret 槽位（全部 8 仓的 `PR_AGENT_LANE_A_KEY` + 其余 7 仓的 `PR_AGENT_LANE_C_KEY`）升级为两行双 key 顺序接管（第 1 行主用 1Password Dev `OpenCode Go for AI review`，第 2 行仅在主 key 因账号原因失败时备用 1Password Dev `opencodego for group`）。开源仓库的 A、C 与 NebulaLab 的 A 仍只有 Go 一家，Go 全部 key 额度用尽或故障时发布诊断。NebulaLab 在 Lane B 首审先走 Google 付费 API（后续轮次走 Go、末尾回落 Google）、Lane C 先走 OpenAI 付费 API（Go 排在后面兜底），全部八个仓库的 Lane A 均完全一致且只经 Go；当前没有任何线上仓库使用 Anthropic API、`anthropic-messages` 协议、`claude-haiku-5-5`、`effort` 或 `shard`（相关机制与校验仍在 runner 中保留并由冻结测试覆盖）。Command Code 路由（2026-10 起）和付费最后兜底（`"when": "plans_spent"`，2026-11-03 起）自 2026-12-02 起不再使用：这些机制与校验仍留在 runner 代码里，但没有任何线上配置用到，它们的测试改用冻结的旧配置（`test/fixtures/command-code-*.json`）。每家用哪个 Secret 槽位由 `key_slots` 决定（见“配置契约”），配置里不再写“借哪条 Lane 的槽位”；2026-12-24 起 NebulaLab 的 `key_slots.B` 从 `["anthropic", "google"]` 简化为普通单供应商槽位 `["google"]`，全站八个仓库重新实现每个槽位只放一家供应商（两家 JSON bundle 机制仍在 runner 代码里保留并由冻结配置测试覆盖）；2026-12-26 起 NebulaLab 的 `PR_AGENT_LANE_B_KEY` 为两行普通 Google key（第 1 行 `100$` 专用 key 承担首审，第 2 行 `40$` 共享 key 仅做账号故障接管）。

NebulaLab：

| Lane | 模型 | 尝试顺序 | 是否阻塞 |
|---|---|---|---|
| A | Muse Ember 1.1（思考等级 xhigh） | 只经 Go（两个账号按顺序；self-hosted 经已批准代理，GitHub 托管直连） | 计入两路 quorum |
| B | 首审 Gemini Helium（思考等级 high，开报告校准，900 秒窗口，26 万字符预算，经 Google）；之后 DeepSeek V4.1 Flash（思考等级 high，开报告校准，1800 秒窗口，120 万字符预算，不分片）；最后一家兜底同为 Gemini Helium（思考等级 high，开报告校准，900 秒窗口，26 万字符预算） | 首审 Google（两个账号按顺序，经 szlab Mihomo）；之后 Go（两个账号按顺序，szlab 直连，借用 Lane A 槽位）→ Google（两个账号按顺序，经 szlab Mihomo；首审全部 key 额度用尽时本轮跳过） | 计入两路 quorum |
| C | 首审 GPT-6.2 Sol（high），之后 GPT-6.1 Terra（high） | OpenAI（两个账号按顺序）→ Go 上的 GPT-6 Luna（两个账号按顺序，借用 Lane A 槽位） | advisory；有效时计入 quorum |

其余七个仓库（ci-central、tools、resume-form-assistant-plugin、NebulaLab-Docs、NebulaLab-Plugins、AI-Thesis-Polisher、NebulaGraph-License-Service；2026-12-02 起只经 Go，2026-12-05 起 Lane B 末尾加 Google，2026-12-24 起 A/B 切换 Muse Ember 1.1 与 DeepSeek V4.1 Flash，2026-12-26 起 B 兜底由 Gemini 4 Hydrogen 升级为 Gemini Helium，2026-12-27 起 A/C 的 Go 槽位升级双 key 顺序接管）：

| Lane | 模型 | 尝试顺序 | 是否阻塞 |
|---|---|---|---|
| A | Muse Ember 1.1（思考等级 xhigh） | 只经 Go（两个账号按顺序；self-hosted 经已批准代理，GitHub 托管直连） | 计入两路 quorum |
| B | DeepSeek V4.1 Flash（思考等级 high，开报告校准，1800 秒窗口，120 万字符预算，不分片）；最后一家换成 Gemini Helium（思考等级 high，开报告校准，900 秒窗口，26 万字符预算） | Go（两个账号按顺序，self-hosted 直连，借用 Lane A 槽位）→ Google（self-hosted 经 szlab Mihomo，GitHub 托管直连） | 计入两路 quorum |
| C | Step 5（思考等级 xhigh） | 只经 Go（两个账号按顺序） | advisory；有效时计入 quorum |

| 供应商 | 提示词缓存 |
|---|---|
| OpenAI | Sol、Terra 和 Luna 使用 Responses 显式断点，仅缓存固定审查规则，默认 30 分钟。 |
| Anthropic | 2026-12-24 起线上配置已停用 Anthropic API 及 `anthropic-messages`（机制保留）：Anthropic Messages 在固定 `system` 文本块上设置 `cache_control`，默认 5 分钟。 |
| OpenCode Go | 同一仓库、PR 和 Lane 使用稳定的 `x-opencode-session`；Luna 使用 Responses 显式断点（此前的 Haiku 使用 Anthropic Messages 显式断点，2026-12-24 起已退役），DeepSeek、Step 5、Hy4 Flash 和 Muse Ember 1.1 使用供应商的自动缓存（2026-12-02 前的 Lane A Muse 同样）。 |
| Google | Gemini Helium（2026-12-26 前为 Gemini 4 Hydrogen）不设显式缓存（不建 `cachedContents`）。 |

显式断点之后的 PR 上下文和 diff 按普通输入计费。SDK 的 `finished` 日志提供 `provider`、`cache_read_tokens` 和 `cache_write_tokens`，`null` 表示供应商未报告该项。各供应商的 `input_tokens` 口径可能不同，Anthropic Messages 的输入计数不含缓存读写。 [OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching) · [Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) · [OpenCode Go](https://opencode.ai/docs/console/go/) · [Command Code](https://commandcode.ai/docs/provider)

首审只发给配置的单一供应商（默认为路由表第一家，也可通过 `first_pass.provider` 指定为路由表中的另一家，如 2026-12-26 起 NebulaLab Lane B 指定的 `google`），不跨供应商；该槽位有多把 key 时因账号原因按顺序换 key。首审失败时同一轮由主模型按路由表审核且不写首审标记，下一个提交再试首审（若首审槽位全部 key 均因额度或余额用完失败，则写入 6 小时暂停标记并跳过本轮对同一槽位兜底路由的重复调用）。实际由后面某家生成时，评论脚注和横幅写明是哪家、哪个模型 ID（多 key 槽位同时附 `· key i/N`）。2026-12-02 起不再使用 Command Code（它自 2026-11-18 起就没有余额）。八份配置均使用 `min_valid_lanes=2`，任何两路有效即可；绿色检查不能证明每条 Lane 都成功。唯一的放宽是额度降级（2026-12-05 起，所有仓库，不加配置字段）：有效路数不足门槛、但至少一路有效，并且其余每一路都已发布诊断、它的每一次尝试都只因套餐额度、API 余额或花费上限用完而失败时，本轮放行；日志写 `Quorum gate: degraded`，状态表在“有效发布”后加一句“额度降级放行：其余 Lane 均因额度或余额用完未生成，本轮 N 路有效即可（门槛 2）”。超时、限流（包括 Gemini 的 429 限流）、5xx、输出不完整、证据校验失败、凭据缺失、评论发布失败都不算额度原因，有一路是这些就按门槛失败。

Lane B 的 Gemini 兜底与 NebulaLab 首审（2026-12-05 启用 Gemini 4 Hydrogen 兜底，2026-12-26 升级为 Gemini Helium 并在 NebulaLab 增加首审）：2026-12-05 Go 与 Anthropic 的额度同时用完，所有仓库都没有可用的 AI 审核。用户为 CI 单独开了一把 Gemini API key（1Password Dev `Google Gemini API - AI Review-40$`，原名 `Google Gemini API - AI Review`，每月约 $40），最初只用来兜底，不做主力。每个仓库 Lane B 的路由表最后加一家 Google，2026-12-05 至 2026-12-26 使用 Gemini 4 Hydrogen（`gemini-4-hydrogen`）；**2026-12-26 起**全部八个仓库的 Lane B 兜底均升级为 **Gemini Helium**（`gemini-helium`，`Gemini Helium`，标准档、`thinking_level: "high"`、输出上限 65536、报告校准、diff 预算 26 万字符、单次 900 秒，定价同为 $1.50/$7.50，思考 token 少 40% 以上且速度更快），同时 NebulaLab 的 Lane B 额外启用 Google `gemini-helium` 首审（详见下方 2026-12-26 实测与选型）。兜底路由用自己的 `model`，评论脚注写成 `Lane B: gemini-helium via google (deepseek-v4.1-flash on opencode-go unavailable)`（多 key 槽位如 NebulaLab 另附 `· key i/N`；2026-12-26 前为 `gemini-4-hydrogen`，2026-12-24 前开源仓库主模型为 `claude-haiku-5-5`）并加横幅，状态表的“实际服务模型”一栏同样标出。这是“兜底只换供应商、不换模型”的第二个例外，第一个是 NebulaLab Lane C 的 GPT-6 Luna；用户 2026-12-05 批准。增量复审和“diff 未变就复用”承认 Gemini 生成的审核，与承认 Luna 的一样（兜底记录里 `model` 仍是 Lane 的模型、`served_model` 是 `gemini-helium`；NebulaLab 首审记录里 `model` 与 `served_model` 均为 `gemini-helium`、`served_provider` 为 `google`，第 2 轮常规模型 `deepseek-v4.1-flash` 正常复核首审发现并将首审报告折叠保留在评论底部）。是否做增量复审，按这条 Lane 自己的模型判断（2026-12-24 起全部八个仓库的 DeepSeek V4.1 Flash 均为 120 万字符，与此前开源仓库的 Haiku 相同）。真轮到 Gemini、而它的 26 万字符装不下自上次审核以来的全部改动时，Gemini 在自己的预算内对本轮做完整审核，不审截短的增量材料；记录写 `full`，评论横幅写“增量材料超出 `Gemini Helium` 的上下文预算，本轮由它完整审核”，状态表写“增量材料超出兜底模型预算，完整审核”。#104 曾改为按最小预算决定整路是否增量，最终复审指出这会让从不请求 Gemini 的轮次也在 Go 上做完整审核、多耗 Go 额度，2026-12-06 改为现在的做法（用户选定方案 a）。某一家所需的槽位未配置时，这条 Lane 即使其余各家都是额度用完，也不算“只因额度失败”，状态表显示“审核未生成”并写明哪个槽位未配置，不进入降级放行。历史实测（2026-12-05，Gemini 4 Hydrogen，已于 2026-12-26 由 Gemini Helium 取代）：思考等级按事先定下的规则在 szlab 上实测，6 个真实 PR（NebulaLab #2279/#2278/#2280、resume-form-assistant-plugin #659/#658、ci-central #103）用生产请求形状重放，high 6/6 有效、最长 205 秒、平均每次 $0.31（小 PR $0.07，大 PR $0.41）；medium 5/5 有效、约快 2.5 倍、费用约一半，但漏掉了 high 在 #658 上找到的真问题（`scripts/bench-gate.mjs` 新指标无法 `--update`），因此用 high。费用由 Google 自己的花费上限控制：用户在 AI Studio 的 Spend 页面给共享 `40$` key 的项目设每月 $38（比 $40 少留 $2，吸收约 10 分钟的结算延迟），2026-12-26 起 NebulaLab 另配专用 `100$` key 放在第 1 行承担每月约 $64–$71 的首审开销，避免挤占其余七个仓库的 `40$` 兜底额度；runner 不记账、不重试、不用 Flex。花费上限或预付余额用完时，Gemini 那一次按额度失败处理（402、`"credit":"exhausted"` 算 API 余额用完；429 先看 `details[].violations` 的 `quotaId`/`quotaMetric`：按分钟或按秒的是限流，按天的算日额度；没有这类标识时，消息明确说花费上限（spend cap）的才算月额度。Gemini 各种 429 常带的“please check your plan and billing details”不说明是哪种限制，不作依据——ci-central #104 的 Lane B 审核指出旧规则会把带这句话的限流当成月额度，从而误开降级放行），评论显示 Gemini 额度用完；其余各路也都是额度原因时按上一段降级放行。Gemini 正常结束但内容被拦或写到上限（`finishReason` 为 `SAFETY`、`RECITATION`、`MAX_TOKENS`）既不算有效，也不算额度失败。

全部八个仓库的 Lane B（2026-12-24 统一切至 Go DeepSeek V4.1 Flash；2026-12-26 方案 A 上线）：2026-12-24 起 NebulaLab 停用 Anthropic 官方 API（撤下 `first_pass` Sonnet 5.5 与 Haiku 5.5），其余七个仓库同步停用 Go 上的 Claude Haiku 5.5 与分片配置，全部统一改用 OpenCode Go 上的 DeepSeek V4.1 Flash（`deepseek-v4.1-flash`，`openai-chat-completions`，`reasoning_effort: "high"`，输出上限 `196608`，diff 预算 `1200000` 字符，开启 `reporting_calibration`，保留严格 JSON Schema，不配置 `shard`；单次请求上限与模型预算均为 1800 秒 / 30 分钟，以吸收 1214 等慢流）。Go 上的 DeepSeek V4.1 Flash 采用平价输入计费（$0.15/1M，没有 Haiku 超过 10 万 token 按 5 倍计价的长上下文档）、1M 上下文 / 384K 输出，且标注 `training: false`、`zdr: true`、`limited_regions: false`，无需分片。2026-12-26 起（方案 A，基于 `model-bench-20261226-helium` 实测，见下文 2026-12-26 条目）：
- **NebulaLab（`TshyGO/NebulaLab`）**：Lane B 新增 Google **`gemini-helium`** 首审（`first_pass.provider: "google"`、`protocol: "google-generate-content"`、`thinking_level: "high"`、`max_output_tokens: 65536`、`diff_char_budget: 260000`、`reporting_calibration: true`、单次 900 秒，自托管 runner 经 szlab Mihomo `http://192.168.122.1:17890`）；后续轮次（或首审未能服务时同一轮回退）走 `opencode-go` 上的 `deepseek-v4.1-flash`（已在 `DIRECT_GO_MODELS` 中，szlab 直连，借用 Lane A 槽位的 Go key），再失败才走 `routes[1]` 的 Google `gemini-helium`（900 秒、26 万字符预算，经 szlab Mihomo；若首审已耗尽该 Google 槽位全部 key 的额度/余额则本轮跳过重复调用）。`PR_AGENT_LANE_B_KEY` 为两行普通 Google key（第 1 行 1Password Dev `Google Gemini API - AI Review-100$`，第 2 行 `Google Gemini API - AI Review-40$`，按顺序使用）。
- **其余七个仓库**：不设 `first_pass`，路由保持 `opencode-go`（`deepseek-v4.1-flash`，自托管 `NebulaGraph-License-Service` 直连、GitHub 托管直连，借用 Lane A 槽位）→ `google`（`gemini-helium`，`thinking_level: "high"`，输出上限 65536，diff 预算 26 万字符，单次 900 秒；2026-12-24 至 2026-12-26 曾用 `gemini-4-hydrogen`；自托管经 szlab Mihomo，GitHub 托管直连）。七个仓库的 `key_slots.B` 仍为普通单行 `["google"]`（`Google Gemini API - AI Review-40$`），无需改动任何 Secret。
- 全部八个仓库的 `key_slots.B` 均为 `["google"]`（NebulaLab 从 2026-12-05 至 2026-12-24 的 `["anthropic", "google"]` 两家 bundle 简化而来，切流时需随 caller 改固定版本一并把 `PR_AGENT_LANE_B_KEY` / `PR_AGENT_LANE_B_API_BASE` 从旧的两家 bundle 改为两行普通 Google 值，见 [迁移说明](docs/nebulalab-openai-c-migration.md)）。

历史（2026-12-24 前）：此前 NebulaLab 的 Lane B 使用 Anthropic 官方 API（每月赠送额度）：首审由 Sonnet 5.5 完成，之后的提交由 Haiku 5.5 审核，首审结果折叠保留在同一条 Lane B 评论底部；2026-10-15 在 #1133/#1237/#1241 上实测，Sonnet 被核实的发现全部成立，Haiku 独有的发现（含两条 P1）全部是误报。首审时的 diff 中位数已是最终 diff 的 97%，因此每个 PR 只做一次首审。2026-11-19 决定把首审改为 effort xhigh 并开报告校准，NebulaLab 固定到包含这一改动的中央版本后生效。依据是在 6 个首个提交上原样重放的生产请求（输入与生产相差不超过 20 token），这些提交上生产 Sonnet（high）一条都没报：
- high：12 次里 10 次零发现。
- 只提到 xhigh：找到 3 个真问题。
- 只开校准：12 条里 1 条是真问题，其余是小问题或误报。
- 两者一起：21 条里 11 条是真问题（其中 10 个作者后来修了），最长 386 秒。

成本按生产首审的平均输入（约 3.8 万 token）计算：每次约从 $0.11 升到 $0.42，多出的部分主要是约 3 万输出 token。按每月约 200 次首审算，每月约多 $60。回放的 6 个 PR 比平均大，实测是 $0.21 → $0.53。

当时 xhigh 加校准时，单次最多用了 5.3 万输出 token（上限 12 万），最长 386 秒（首审时限 900 秒）。首审若失败，同一轮由 Haiku 审核，下一个提交再试首审。Anthropic 额度用完（402）时，Haiku 改走 Go；Go 也没有生成时，由 Google 上的 Gemini 4 Hydrogen 兜底。max 不可用：每次 11–13 分钟，三分之一的请求用完 12 万输出 token 仍没给出结果。以上 Anthropic 路由与首审配置已于 2026-12-24 退役。

`slow_resend`（用户 2026-11-19 决定）是为 MiniMax M3.1 Flash 做的：Go 上每个 MiniMax 请求随机落到快或慢的后端，2026-11-18 的测试中位约 140 token/秒，但同一秒发出的两个相同请求一个 178、一个 62；2026-11-19 上午生产里两次都落到慢的（34、47 token/秒），同一 runner、同一出口上的 Muse 同时是 100–113，resume-form-assistant-plugin #539 因此在 900 秒时限内没写完。直连和代理在 szlab 上测得 155 与 160 token/秒，与线路无关。规则是：从第一个流式事件起算 60 秒，正文加思考不足 350 字符/秒（约 75 token/秒）就中止，同一请求、同一把 key 在 Go 上再发一次，只给剩下的时间、不再检查快慢；重发换一个会话标识（`x-opencode-session` 末尾加 `-resend`，与早先 MiMo 的未受理重发相同），网关若按会话把请求固定在同一后端，也能重新抽一次；速度按未取整的值与阈值比较；重发也没写完才走 Command Code。由重发生成的评论有横幅说明第一次的速度，状态表在重发期间显示“首次请求输出过慢已中止，同模型在同一供应商重发中”。这项设置上线前，Lane C 已在 2026-11-20 改用 DeepSeek V4.1 Flash（见下方“C 改用 DeepSeek V4.1 Flash”），目前没有 Lane 配置它：DeepSeek 前 60 秒的速度（71–704 字符/秒）预测不了它何时写完，有一次第 60 秒只有 100 字符/秒，最后用 701 秒、平均 174 token/秒写完。机制与配置校验保留，测试用一份冻结的 MiniMax 时期配置（`test/fixtures/slow-resend-config.json`）。

审核没生成时，状态表按顺序写出每一家没能服务的原因，例如“anthropic API 余额已用完；opencode-go 未在 900 秒内写完”；重发后因别的原因失败时写成“opencode-go 输出过慢已重发一次，重发结果：HTTP 503”。此前只写最后一家的原因，#539 因此看起来像是 Command Code 的问题。评论横幅与处理建议同样区分主次失败：仅在全部尝试都因额度失败，或主路由本身因额度失败时显示“额度用尽，不是限流”横幅；若主路由为非额度失败而备用路由报额度/余额不足，则降级为次级提示，折叠详情与处理建议保留非额度失败，不被未充值备用路由的 400 覆盖；全部因额度失败时按实际类型区分套餐重置与 API 余额补充。

一个槽位里同一供应商的多把 key（不同账号）一律按顺序使用：所有 PR、每一轮提交都从第 1 把开始，第 1 把成功时绝不调用第 2 把（脚注带 `· key 1/2`）；后面的 key 只接前一把因账号原因（套餐额度用尽如 `429 GoUsageLimitError`/`insufficient_quota`、计费/余额用尽如 `402`/`billing_error`/`"credit":"exhausted"`、认证被拒如 `401`/`403` 认证错误，或 `429` 限流）没能服务的那次请求，之后才轮到下一家供应商；供应商侧或非账号故障（`5xx`、`403 RegionError`/`unsupported_country_region_territory`、超时/截止、不完整流、报告证据契约失败）不切换第 2 把 key（例如 Lane B 直接转给 Google `gemini-helium`）。当前有三类多账号槽位：
- **OpenAI（2026-11-10 起）**：NebulaLab 的 Lane C（`PR_AGENT_LANE_C_KEY`）放两个 OpenAI 账号，OpenAI 的 prompt 缓存按账号各自独立，按顺序使用让全部请求共用同一个账号的缓存；
- **Google（2026-12-26 起）**：NebulaLab 的 Lane B（`PR_AGENT_LANE_B_KEY`）放两把 Google key（第 1 行 1Password Dev `Google Gemini API - AI Review-100$`，第 2 行 `Google Gemini API - AI Review-40$`），使日常首审消耗留在专用 `100$` 账号内，不挤占其余七个仓库共享的 `40$` 兜底 key；
- **OpenCode Go（2026-12-27 起）**：全部八个仓库共 15 个 Go 槽位（全部 8 仓的 `PR_AGENT_LANE_A_KEY`，服务 Lane A `muse-ember-1.1`、借用 A 槽位的 Lane B `deepseek-v4.1-flash` 与 NebulaLab Lane C 兜底 `gpt-6-luna`；以及其余 7 仓的 `PR_AGENT_LANE_C_KEY`，服务 Lane C `step-5`）均放两把 Go key、每行一把严格按序使用——第 1 行主用 1Password Dev `OpenCode Go for AI review`（`credential`），第 2 行仅作账号故障备用的 1Password Dev `opencodego for group`（`credential`，`username`: `opencode go-Mao`）。

无论是主路由（`ownStage`）还是跨供应商兜底路由（`laterRoute`，例如 NebulaLab Lane C 借用 A 槽位的 `gpt-6-luna`），各 Lane 都独立执行这套顺序接管，日志与 PR 评论在截断前按最长优先脱敏任何回显的 key 值。runner 不跨运行记状态：第 1 把充值或额度重置后自动回到第 1 把；它用完期间，每次审核先收到它的一次即时失败再换第 2 把。Anthropic 曾放两个账号按 PR 号 2:1 分摊（2026-10-23），第 2 个账号 2026-11-05 起被拒、已从各槽位删除，按 PR 号分摊的机制随 schema 2 一起删除；以后再放两个账号，也按顺序使用。

槽位与 runner（2026-12-27 更新）：全部八个仓库的 A 槽位与其余七个仓库的 C 槽位（共 15 个 Go 槽位）均放两行普通 Go key（第 1 行 1Password Dev `OpenCode Go for AI review`、第 2 行 `opencodego for group`，每行一把、按顺序使用），B 槽位都放 Google 的普通 key（base `https://generativelanguage.googleapis.com/v1beta`）：2026-12-26 起 NebulaLab 的 B 槽位放两把 Google key（第 1 行 `Google Gemini API - AI Review-100$`、第 2 行 `Google Gemini API - AI Review-40$`，每行一把、按顺序使用），供 Lane B 的 Gemini Helium 首审与兜底共用；其余七个仓库的 B 槽位继续放单把 `Google Gemini API - AI Review-40$`。各仓库在 B 上请求的 Go key 统一按 `keySlotFor` 取自 Lane A 槽位（本 Lane 槽位里没有该供应商，就按 A、B、C 顺序取第一个有的）。NebulaLab 的 C 槽位放 OpenAI（两个账号，每行一把），它在 C 上兜底用的 Go key 同样取自 Lane A 槽位（同样按两行 Go key 顺序接管）。2026-12-24 起 NebulaLab 的 B 槽位不再使用 Anthropic 与 Google 两家的 version-1 JSON bundle（2026-12-05 至 2026-12-24 曾启用），线上已无仓库使用两家 bundle；NebulaLab 切流时需随 caller 改 pin 一并把 B 槽位从旧 bundle 改为两行普通 Google 值。NebulaLab 与 NebulaGraph-License-Service 跑在自托管 runner 上：Google 只经 szlab Mihomo（见“Lane A 数据政策与专用出口”），OpenAI 经已批准的审核代理，Go 的请求按各模型的出口规则走直连或已批准代理（两个自托管仓库的 Lane B `deepseek-v4.1-flash` 与 NebulaGraph-License-Service 的 Lane C `step-5` 均在 `DIRECT_GO_MODELS` 中直连 Go，Lane A `muse-ember-1.1` 与 NebulaLab 的 Lane C 兜底 `gpt-6-luna` 不在直连名单内、经已批准代理连 Go；Anthropic 的台湾专用节点规则仍在 runner 中保留，但线上暂无配置使用）；其余仓库（ci-central、tools、resume-form-assistant-plugin、NebulaLab-Docs、NebulaLab-Plugins、AI-Thesis-Polisher）跑在 GitHub 托管 runner 上，直连 Go 与 Google。此前的付费最后兜底（2026-11-03：B 的 Haiku on Anthropic、C 的 GPT-6.1 Sol/GPT-6 Luna on OpenAI）自 2026-12-02 起不再使用。

### 统一 SDK 接入

所有仓库的 B（DeepSeek V4.1 Flash）和开源仓库的 C（Step 5）使用官方 `openai` JavaScript SDK 的 Chat Completions SSE；所有仓库的 A（Muse Ember 1.1）与 NebulaLab 的 C（Sol、Terra，兜底 Luna）使用同一 SDK 的 Responses SSE；官方 `@anthropic-ai/sdk` 的 Messages SSE 适配层仍在 runner 中保留并由冻结测试覆盖（2026-12-24 起已无线上仓库配置 `anthropic-messages`）；各仓库 B 的 Gemini Helium（NebulaLab 首审与全站八仓末尾兜底；2026-12-26 前为 Gemini 4 Hydrogen）由同一个 SDK 客户端以 `models/{id}:streamGenerateContent?alt=sse` 流式请求 Google，认证头 `x-goog-api-key`。每次请求创建独立 client 和 Undici dispatcher，明确 `maxRetries: 0`、禁止重定向、按当前模型预算配置响应头/正文超时；外层 AbortSignal 覆盖连接、接收和完整流迭代。没有全局 dispatcher、跨 Lane 连接共享或参数修复重发；跨 Lane 使用密钥只有跨供应商兜底一种情况，即按配置使用另一条 Lane 的固定槽位。

连接阶段最多 30 秒且不超过模型总预算；IPv4/IPv6 地址探测间隔为 1 秒，避免跨区域连接被 Node 默认 250ms 探测窗口过早放弃。地址探测不重复发送审核请求，也不会增加模型的总时间预算。

SDK 负责 SSE 分帧、UTF-8 和 JSON 解码。适配层逐事件累计最终正文，只计数而不保存 `reasoning_content`、Responses reasoning item 等供应商私有思考；收到 choice 0 的 `finish_reason` 即确定审核结果，不等待 `[DONE]` 或 TCP EOF；Chat Completions 随后最多再读 1 秒 usage 尾帧，只用于 token 统计，尾帧缺失、超时、格式错误或错误事件都不改变已确定的结果。只有正文非空且 `finish_reason=stop` 才计入有效审核；断流、缺少结束原因、截断、错误事件均不能变成有效证据。Responses 仅将 `response.completed` 且状态 `completed` 的最终 `output_text` 归一为成功；incomplete、工具调用、refusal-only、错误和断流不算有效审核。

安全日志区分响应头时间、首个事件、首个正文、正文/思考字符数、结束原因和实际耗时；不记录请求正文、Key 或私有思考。原始响应限制为 32 MiB。所有仓库的 B 使用 DeepSeek V4.1 Flash（输出上限 196608，思考等级 high，单次 30 分钟），NebulaLab 的 C 兜底使用 GPT-6 Luna（输出上限 65536，单次 15 分钟），跨供应商兜底沿用同一模型的参数。各仓库 B 的 Gemini Helium（NebulaLab 首审与全站末尾兜底；2026-12-26 前为 Gemini 4 Hydrogen）用它自己的参数（输出上限 65536、思考等级 high），diff 按它自己的 26 万字符预算重新打包（不沿用主模型的 120 万），时限 15 分钟（路由表上每一家都获得完整窗口）。本地截止明确报 `REVIEW_DEADLINE`，不再把持续推理后的主动中止说成上游不可用。

SDK 对干净 EOF、`[DONE]` 和传输层 `AbortError` 都会静默结束迭代，因此适配层在原始正文层记录终止方式。流没有结束原因时仍报 `REVIEW_INCOMPLETE_STREAM`。失败评论只附 `code`、`http`、`end`、`last_event` 类型、`idle_before_end_ms` 和本地词汇内的 `body_error`；`finished` 日志记录全部脱敏证据：`incomplete_end`（`clean_close` 正常关流、`idle_close` 静默 60 秒以上后关流、`done_without_finish` 有 `[DONE]` 无结束原因、`transport_error` 被 SDK 吞掉的传输错误；未观察到正文结束时为 `unknown`）、`body_end`/`body_error`、`done_marker`、`frame_boundary`（是否停在完整 SSE 帧之后，零字节时为 null）、`max_gap_ms`、`idle_before_end_ms`、`last_event`（Chat Completions 为 `reasoning`、`content`、`no_choice:<键名>` 等，只含键名；Responses 为事件 type）以及 usage token 数；供应商报告套餐额度用尽时另记 `quota_exhausted`、`quota_window`（5h/weekly/monthly/daily）和校验过的 `quota_reset_at`，不记报错原文。TCP 断开或重置不属于这一类，仍报 `UND_ERR_SOCKET`/`ECONNRESET`。每个失败还带 `unserved`：请求在产生任何正文、推理或结束原因之前就失败时为 true，供“未受理重发”判断；`done_marker` 按数据块逐段扫描，`[DONE]` 之后再跟多少数据都不会漏判。上游接受请求后在结束原因前关流（`REVIEW_INCOMPLETE_STREAM`）时，失败评论的 Tried 列表写成 `HTTP 200, stream closed before the model finished after N s`，Action needed 说明这不是限流、额度或认证问题；此前它显示为 `HTTP request failed` 并提示检查请求或认证，NebulaLab #1296 因此被误读为限流。

依赖版本和 lockfile 在中央仓库管理；`npm run build` 打包 SDK 到 `review-action/dist/sdk-client.js`，真实审核只执行固定中央 SHA 的产物，不运行 npm、不下载依赖。CI 重建并比较产物，同时测试源码和产物的真实 TLS/SSE 行为。`SDK_LONG_HEADER_TEST=1` 可额外运行 310 秒响应头回归，验证请求不会被旧的 300 秒底层限制截断。

真实审核由固定 SHA 的 `actions/github-script` v8 执行，其 `action.yml` 声明 `using: node24`，不依赖 runner 的 shell Node 版本；添加 `setup-node` 也不会改变 JavaScript Action 自身运行时。配置解析 Action 独立使用 Node 20，不加载 SDK。2026-12-05 起 Lane B 的 Google Gemini 路由（2026-12-26 起为 Gemini Helium，含 NebulaLab 首审与全站兜底；此前为 Gemini 4 Hydrogen）一律走上面的流式请求；runner 里旧的单次 `generateContent` 分支只给 Lane 协议本身是 Google、且不经代理的 Lane 用（它不能走代理），目前没有配置这样用。

配置由 `github.repository` 自动选择：

```text
review-action/config/repositories/
├─ ptjworks__ci-central.json
├─ ptjworks__tools.json
├─ ptjworks__NebulaLab-Docs.json
├─ ptjworks__NebulaLab-Plugins.json
├─ ptjworks__resume-form-assistant-plugin.json
├─ ptjworks__AI-Thesis-Polisher.json
├─ TshyGO__NebulaGraph-License-Service.json
└─ TshyGO__NebulaLab.json
```

八个仓库都使用相同的三 Lane 拓扑（配置按 `owner/name` 查找；迁往 ptjworks 的三个仓库的 TshyGO 旧配置已在 2026-12-02 删除，永远读不到）；2026-12-26 起全部八个仓库的 Lane A（Go 上的 Muse Ember 1.1）完全一致，Lane B 常规模型与末尾兜底均为 Go 上的 DeepSeek V4.1 Flash（1800 秒、不分片）→ Google 上的 Gemini Helium（900 秒、26 万字符），差异在于 NebulaLab 的 Lane B 额外配置了 Google Gemini Helium 首审且 Lane C 为 OpenAI 首审 Sol / Terra → Go 上的 GPT-6 Luna，其余七个仓库 Lane B 无首审、Lane C 为 Go 上的 Step 5。`ci-central` 的 policy 更侧重 reusable workflow、Action 供应链、Secret 边界和失败可见性；其余仓库按各自代码与文档风险调整 prompt。业务仓 caller 固定到已审核的 ci-central commit；`ci-central` 自身使用同仓库相对 reusable workflow，使 owner 创建的 PR 能实际审核和验收本次 workflow 修改。自动审核只给 owner（TshyGO，不可变用户 ID `50545377`）在本仓库分支上开的 PR 映射 Lane 密钥，与迁移前只认 OWNER 时的范围相同。迁入 ptjworks 后，`author_association` 认不出 owner：以 owner 身份调 API 看到的是 MEMBER；而组织成员身份是私密的，workflow 事件里只看得到 owner 对仓库的直接 admin 权限，记为 COLLABORATOR。#80 的第一次自审就因此被跳过，所以改为按用户 ID 判断。其他人的 PR（含 fork PR）由有权限的人手动 `/review`。

三 Lane 中央审核是默认 AI review。GitHub Copilot 自动审核已在账号设置里关闭（2026-12-02）。CodeRabbit 只在 ptjworks/resume-form-assistant-plugin、ptjworks/AI-Thesis-Polisher、ptjworks/tools 和 ptjworks/ci-central 开启，后三个是两周试用，2026-12-16 复查去留；ptjworks/NebulaLab-Docs、ptjworks/NebulaLab-Plugins 与所有私有仓库关闭。本仓库的 `.coderabbit.yaml` 因此把 `reviews.auto_review.enabled` 设为 `true`，其余设置保持不变。

模型和路由表写在 Lane 里，同一个模型 ID 可以出现在不同 Lane。2026-10-18 用户取消了“禁止跨供应商兜底”（同一家供应商的额度用完或故障时，同家兜底救不回来），并决定每条 Lane 只换供应商、不换模型；同 Lane 换模型的 `fallbacks` 已随 schema 2 删除。当前有两个经用户批准的例外：一是 NebulaLab 的 Lane C（OpenAI 之后换成 Go 上的 GPT-6 Luna），二是各仓库 Lane B 末尾的 Google 兜底（2026-12-26 起为 Gemini Helium，此前为 Gemini 4 Hydrogen）；路由上的 `label` 或自带 `model.label` 会在评论里标明。结果都计入原 Lane。

## Lane A 数据政策与专用出口

Lane A 自 2026-12-24 起是 Muse Ember 1.1（`muse-ember-1.1`）：Go 的模型条目标注不用于训练（`training: false`），但非零数据留存（`zdr: false`），不能当作 ZDR 模型看待。2026-12-02 至 2026-12-24 期间的 Lane A 为 Hy4 Flash（Go 目录现已改名为 `Hy4.1 flash`，ID 仍为 `hy4-flash`），标注零数据留存、不用于训练；更早的 Lane A（Muse Contributor）会允许供应商将提示词及回答用于训练，非 ZDR，当时仅在用户明确选择并在 Go 后台 opt-in 后启用，发送 `store:false` 不会撤销 Contributor 的训练许可。（2026-12-02 起 Lane A 不再经 Command Code，以下为此前的记录：）跨供应商兜底时同一 Contributor 模型经 Command Code 发送，同样非 ZDR（Command Code 对 Muse 的 `x-cmd-zdr: 1` 返回 422 `cmd_zdr_no_providers`；Hy3、GLM 5.3、Kimi、Haiku 支持 ZDR，当前未强制开启）。Lane C 的 GPT-6 Luna 会把 diff 与提示词发给 Command Code 与 Go，两家对它的数据保留、训练条款和 ZDR 支持尚未核实（2026-10-19），不能当作 ZDR 模型看待；需要时先查两家文档或用 `x-cmd-zdr: 1` 实测。地区与数据政策拒绝不会被当成批准：本供应商拒绝后改问另一供应商上的同一模型，另一供应商也拒绝时发布诊断。

Go 请求带 `NebulaLab-CI-Review/1.0` User-Agent 与每仓库/PR/Lane 稳定的 `x-opencode-session`。A/B 的固定 base 为 `https://opencode.ai/zen/go/v1`；2026-12-02 起没有线上配置路由到 Command Code；runner 里的实现仍保留（直连、不带 `x-opencode-session`，基址 `https://api.commandcode.ai/provider/v1`）。跨供应商兜底的请求按目标供应商处理：C 改发 Go 上的 `gpt-6-luna` 时带本 Lane 的 `x-opencode-session`；它走 Responses、不在直连名单内，在 self-hosted 上与 Muse 一样经已批准的模型代理（2026-10-19 从 szlab 实测：GPT-6 Luna 从中国出口直连 Go 返回 403 `unsupported_country_region_territory`）。`RUNNER_ENVIRONMENT=github-hosted` 时直接连接并忽略 ambient proxy。明确的 `self-hosted` 环境中，`DIRECT_GO_MODELS` 内的 Chat Completions 模型（`kimi-k2.7-code`、`glm-5.3`、`hy3`、`minimax-m3.1-flash`、`deepseek-v4.1-flash`、`step-5`、`hy4-flash`）使用独立直连 Agent；2026-10-10 已从 ci-review 的中国出口验证 Kimi/GLM/Hy3 均返回非空最终内容及 `finish_reason=stop`，2026-11-19 验证 `deepseek-v4.1-flash` 从 szlab 直连 Go 24 次全部受理，2026-12-02 验证过的 `hy4-flash` 仍留在 `DIRECT_GO_MODELS` 内（12 次从 szlab 直连 Go 的请求全部 HTTP 200），2026-12-24 起全部仓库（包括自托管的 NebulaLab 与 NebulaGraph-License-Service）Lane B 的 `deepseek-v4.1-flash` 均直连 Go、不经代理。自 2026-12-24 起担任 Lane A 的 `muse-ember-1.1`（Go 标注 `limited_regions: true`，2026-12-24 从 szlab 直连实测返回 `403 RegionError`）与早先的 Muse Spark 1.3/1.2 同样不在 `DIRECT_GO_MODELS` 内，在 self-hosted 环境（NebulaLab 与 NebulaGraph-License-Service）使用已批准的模型代理：自托管 runner 可通过 `NEBULA_REVIEW_PROXY_URL=http://192.168.122.1:17890` 选择 szlab 内网 Mihomo；未设置该变量时，继续读取原有 `https_proxy` / `HTTPS_PROXY`，兼容 VPS `177.201.224.95:13128`。显式空值或不在白名单内的地址会拒绝请求，不会回退到 VPS 或直连。该变量只影响需要代理的模型，不修改 GitHub 的 runner 全局代理，也不改变直连名单内模型的直连。内网入口只允许明确的 self-hosted 环境，固定端口、不接受 URL 凭据、路径、查询或片段。未验证模型、其他协议和未知运行环境仍保留原代理要求，代理缺失或地址不匹配时拒绝直连。`muse-ember-1.1`（Responses，各仓库 Lane A）与 GPT-6 Luna（Responses，NebulaLab 的 Lane C 兜底）在 self-hosted 上均走已批准代理（此前走代理的 Claude Haiku 5.5 已于 2026-12-24 从所有线上配置退役）；代理失效时这类 Go 请求在本地被拒绝、不会发出：NebulaLab 的 C 仍有 OpenAI 在前，两个自托管仓库的 B（`deepseek-v4.1-flash`）与 NebulaGraph-License-Service 的 C（`step-5`）直连 Go 均不受此限制（B 兜底的 Gemini 仍经 szlab Mihomo），各仓库的 A 没有备用供应商，该 Lane 发布诊断。SDK 的代理认证只发往代理，不会在请求失败后切换出口重试。日志仅输出模型和 `direct` / `approved-proxy` 路由，不输出代理凭据。两路有效审查的 quorum 不变；Lane A 的 Muse Ember 1.1 自 2026-12-24 起在 self-hosted 环境经已批准模型代理连 Go、无可用已批准代理时失败关闭（GitHub 托管 runner 直连）；Lane A 失败时，另外两路有效审查仍满足两路 quorum。

VPS 的已有 Squid 只为 `opencode.ai` 配置 Mihomo parent 且 `never_direct`；GitHub 维持原路由。Mihomo 订阅更新、健康切换、故障不直连的服务器部署独立于本仓库，不保存节点、订阅或代理密码。

Google 出口（2026-12-05 起，Lane B 的 Gemini，2026-12-26 起升级为 Gemini Helium，含 NebulaLab 首审与全站兜底；此前为 Gemini 4 Hydrogen）：`RUNNER_ENVIRONMENT=github-hosted` 时直连 `generativelanguage.googleapis.com` 并忽略 ambient proxy，日志 `egress=github-hosted-direct`。明确的 `self-hosted` 环境（NebulaLab、NebulaGraph-License-Service）只接受 `NEBULA_REVIEW_PROXY_URL=http://192.168.122.1:17890`（szlab Mihomo，规则与 Anthropic 那段相同：固定地址和端口，不接受 URL 凭据、路径、查询或片段），日志 `egress=approved-proxy`；直连、VPS 代理、未设置或其他地址一律在本地拒绝，不发出请求，这一次记为出口失败（`Lane B sends Google requests from a self-hosted runner only through the szlab egress; refusing any other route.`），不算额度。szlab 网关（NebulaLab `deploy/egress/gateways/szlab.json`，17890 监听的 `linux-review` 规则）把 `generativelanguage.googleapis.com` 发往 `ROUTE-SPECIAL`：`EXIT-TW` → `EXIT-NEWORLD-NON-HK` → `REJECT`，不走香港，也不直连。2026-12-05 从 szlab 实测：经这个代理查模型信息与 `countTokens` 都返回 200，直连超时；基准测试的 11 次生成请求经同一代理全部 HTTP 200。Gemini API 的数据保留与训练条款未在本仓库核实，不当作 ZDR 模型看待。

## 固定 Secret 槽位

每个调用仓库一次性映射以下仓库级 GitHub Actions Secret：

```text
PR_AGENT_LANE_A_KEY
PR_AGENT_LANE_A_API_BASE
PR_AGENT_LANE_B_KEY
PR_AGENT_LANE_B_API_BASE
PR_AGENT_LANE_C_KEY
PR_AGENT_LANE_C_API_BASE
```

供应商迁移不改 caller。例如 Lane B 换供应商时：

1. 更新 Lane B 的 Key 与 API Base：普通槽位用 `scripts/set-lane-secret.ps1`，多账号槽位和两家的 bundle 槽位按 [迁移说明](docs/nebulalab-openai-c-migration.md#key-rotation) 整份重写。
2. 修改目标仓库 JSON：`key_slots.B` 列出槽位里的供应商，以及 Lane B 的 `protocol`、`model` 和 `routes`。
3. 用 `scripts/probe-provider.ps1` 做最小真实请求验证。probe 只探测 Lane 第一条路由（`routes[0]`）所服务的模型（会自动排除指定了其他供应商的 `first_pass`，例如 NebulaLab Lane B 上 `provider: "google"` 的 Gemini Helium 首审），验证不了路由自带模型的那一家（例如各仓库 Lane B 槽位里的 Google key：probe 会对传入的 base 按 `routes[0]` 的 OpenAI Chat Completions 协议发请求）；这种槽位以 caller 改固定版本的 PR 自己的审核为验收，兜底时评论脚注写 `via google`，首审时写 `gemini-helium (first pass)`。
4. 运行本地测试，提交并合并 `ci-central` PR。

密钥不写入配置、日志、命令参数或提交。脚本通过安全提示读取 Key，并从 stdin 交给 `gh secret set`。

脚本只写一把普通 Key。读取 Key 之前，它按中央配置检查每个目标，有一个不合适就整次拒绝，什么都不写：`key_slots` 里该槽位列了两家的，槽位是 version-1 JSON bundle，写入普通 Key 会让它失效；只列了一家多账号供应商（2026-12-27 起包括 `opencode-go`、`anthropic`、`openai`，以及 2026-12-26 起被任一 Lane 的 `first_pass.provider` 使用的 `google` 槽位）的，槽位是 `(a multi-account slot)`、每个账号一行 Key，只写一把会丢掉其他账号。仓库名按不区分大小写匹配配置；在 `review-action/config/repositories` 里找不到配置的目标，槽位格式未知，也会被拒绝。2026-12-27 起：全部八个仓库的 A 槽位（两行 Go）与其余七个仓库的 C 槽位（两行 Go）、`TshyGO/NebulaLab` 的 B 槽位（两行 Google：`100$` + `40$`）和 C 槽位（两行 OpenAI）全部是多账号槽位，线上仅剩其余七个仓库的 B 槽位（单把 `40$` Google key）是单行普通 Key。因此 `scripts/set-lane-secret.ps1` 对默认 8 仓库列表现会在 Lane A、Lane B、Lane C 上**全部拒绝**；只有对其余七个仓库写单把 Lane B Google 槽位时，才可通过 `-Repositories` 排除 `TshyGO/NebulaLab` 使用该脚本，其余所有多账号槽位（全部 8 仓的 Lane A Go、其余 7 仓的 Lane C Go、NebulaLab 的 Lane B Google 与 Lane C OpenAI）均须整份重写（两把 key，每行一把）。脚本里的两家 bundle 保护仍保留并由冻结配置测试覆盖，尽管当前没有线上仓库使用 bundle。Go 的两把 key（第 1 行 `OpenCode Go for AI review`、第 2 行 `opencodego for group`）在其余七个仓库的 A、C 槽位与 NebulaLab 的 A 槽位（共 15 个槽位）各有一份；共享的 `40$` Google Key 在其余七个仓库的 B 槽位及 NebulaLab 的 B 槽位第 2 行各有一份，专用 `100$` Google Key 在 NebulaLab 的 B 槽位第 1 行；轮换时每一处都要换，对照表见 [迁移说明](docs/nebulalab-openai-c-migration.md#key-rotation)。注意：NebulaLab 仓库的线上 `PR_AGENT_LANE_B_KEY` / `PR_AGENT_LANE_B_API_BASE` 需在切流时随 caller 改 pin 一起从旧的 Anthropic+Google bundle 切换为两行普通 Google 值。漏换的槽位，发往该供应商的请求会因认证被拒（Go 返回 401）：多 key 槽位里第 1 把被拒后会先按顺序尝试下一把 key，全部 key 均被拒时，开源仓库的 A、C 与 NebulaLab 的 A 没有下一家而发布诊断，B 上 Go 全部失败会转给 Gemini，Gemini 全部失败且它是最后一家时发布诊断。认证失败不算额度，不触发降级放行。

一个槽位可以放同一供应商的多把 key（不同账号、各自的额度），每行一把；空行和首尾空白会被忽略，GitHub 会对多行 Secret 的每一行分别打码。只有一行时行为与以前完全相同。多把 key 一律按顺序使用（见“路由表”）。旧版 runner 会把多行当成一把坏 key，所以必须先让 caller 固定到支持多行的 ci-central 版本，再写入多行 Secret。

### Caller 迁移状态

原有六个仓库 caller 已切换到固定 Lane A/B/C 槽位；NebulaGraph License Service 使用相同接口接入，其 caller 与六个 Actions Secrets 在业务仓库中配置。reusable workflow 不再声明或读取任何旧供应商命名 Secret；缺少固定槽位凭据的 Lane 会发布一条配置诊断，其他 Lane 继续审核。

### ci-central 已迁往 ptjworks（2026-10-27）

ci-central 已从 `TshyGO/ci-central` 转移到 `ptjworks/ci-central`，仓库 ID `1283955746` 不变。GitHub 不会把 `uses:` 对 reusable workflow 的调用重定向到新名字，所以六个业务仓 caller 在转移后立即改用了新名字，SHA 不变。

- reusable workflow 仍按仓库 ID 查出 ci-central 的当前名字，再用它检出 `review-action`、判定是不是同仓自审。以后再改名或转移，同一个 SHA 也不依赖旧名字的重定向。查出的名字只接受 `ptjworks/ci-central`；在旧名字上重建的仓库只会被当成外部 caller。
- `scripts/audit-review-callers.mjs` 按 ID 查当前名字。`uses:` 里遗留的 `TshyGO/ci-central`（不区分大小写）报 `stale_central_name`。
- 转移会清空 ruleset 的绕过名单，用户级和仓库角色级都一样。`Protect main branch` 的 `User:50545377:always` 是转移后手工恢复的。转入 ptjworks 还会按组织默认关掉 secret scanning 和推送保护。以后再转移，要先记下这些设置，转移后对照恢复。
- 以后不要在 `TshyGO` 下再建名为 `ci-central` 的仓库，否则旧名字残余的重定向会被永久删除。
- 迁移过程与各阶段 PR 记录在 ci-center 工作区的 `rollout-records-20261027/ci-central-ptjworks-move.md`。

### AI-Thesis-Polisher 已迁往 ptjworks（2026-10-28）

`TshyGO/AI-Thesis-Polisher` 已转移到 `ptjworks/AI-Thesis-Polisher`，仓库 ID `1190330270` 不变。中央按 caller 的完整仓库名取审核配置，所以顺序是：先合并 #81 加上新名字的配置，caller 固定到它的合并提交 `ee22faf`，再转移；转移后删除旧名字的配置。

- caller 的自动审核门槛同时从 `author_association == 'OWNER'` 改为按 owner 用户 ID `50545377` 判断，并要求 PR 来自本仓库分支。转入组织后 owner 在事件里显示为 COLLABORATOR，原条件会让自动审核全部跳过。
- 转移清空了 `Protect main branch` 的 `RepositoryRole:4:always` 绕过，也关掉了 secret scanning 和推送保护。三项都已按转移前恢复。

## Runner 选择

可选输入 `runner_tier` 决定这个 job 跑在哪个 runner 池：

| 值 | runs-on | 用途 |
|---|---|---|
| `hosted`（默认） | `ubuntu-latest` | GitHub 托管，计入 Actions 分钟额度 |
| `review` | `ai-pr-review` | 自建 runner（szlab 隔离 VM），执行分钟不计费 |
| `build` | `nebulalab-build` | 自建 runner，供需要 root/Docker 的重负载工作流使用 |

caller 只能选择档位，**不能传入任意 runner label**。这不是为了简洁：这个 job 会拿到 Lane A/B/C 的密钥，允许 caller 指定原始 label 就等于允许它把密钥路由到任意机器上。

未识别的值解析为 `ubuntu-latest`——回落到托管池永远是安全方向，而猜测一个 label 可能把密钥放到非预期的机器上。job 的第一步会显式拒绝非法值，因此配置错误仍然会响亮地失败，而不是悄悄跑在托管池上。

不传该输入的 caller 行为完全不变。

## 配置契约

每个仓库 JSON 包含：

- `review_policy`：系统 prompt、diff 预算、单次请求超时和单模型总预算。`max_attempts` 必须为 `1`：每个模型最多一次产生输出的请求，禁止同模型重试。
- `review_policy.ci_wait_policy` 可选 `best_effort`（默认）或 `strict`。仅 NebulaLab 启用 `strict`，自动审核必须先确认 CI 通过。手动 `/review` 跳过等待。
- `review_policy.ci_wait_minutes` 指自动审核等待 CI 的分钟数。范围 0 到 45，默认 10。仅 `best_effort` 允许用 0 关闭等待。NebulaLab 配置为 40，其他七个仓库沿用默认值。见“审核先等 CI”。
- `schema_version`：`2`。schema 1 的字段（Lane 的 `provider`、`credential_providers`、`primary`、`fallbacks`、`last_resort`、`key_weights`、`key_order`、`resend_unserved`，模型里的 `cross_provider`、`quota_overflow`）会被拒绝并指出替代字段，不会被悄悄忽略。
- `key_slots`：每个 Lane 槽位里放哪几家的 key，2026-12-24 起 NebulaLab 为 `{ "A": ["opencode-go"], "B": ["google"], "C": ["openai"] }`，其余七个仓库为 `{ "A": ["opencode-go"], "B": ["google"], "C": ["opencode-go"] }`。一家时是普通值（可多行多账号），两家时是 version-1 JSON bundle：Key 槽位是 `{"schema_version":1,"providers":{"anthropic":"<key>","google":"<key>"}}`，API Base 槽位同样形状、值是各家的 https base，两份的供应商必须与 `key_slots` 完全一致，bundle 里的一家仍可多行多账号。2026-12-24 起线上已无仓库使用两家 bundle（机制与校验仍在 runner 中保留并由冻结配置测试覆盖）。一家供应商可以出现在多个槽位；Lane 请求某家时先用自己的槽位，自己没有就按 A、B、C 的顺序用第一个有的。自己的槽位未配置或格式无效时，这条 Lane 不发请求，发布配置诊断。
- `lanes[].id`：固定 `A`、`B` 或 `C`，也是这条 Lane 自己的 Secret 槽位。
- `lanes[].routes`：一到三家供应商（2026-12-24 起线上配置用 `opencode-go`、`openai` 与 `google`；`anthropic`、`command-code` 与 `plans_spent` 均未在线上启用，仍保留并能通过校验），按顺序尝试，每家一次，彼此不同，都必须出现在某个槽位里。第一家只写 `provider`，第一家是 `opencode-go` 时还可以写 `slow_resend`：`{ "after_ms": 60000, "min_chars_per_second": 350 }` 表示从第一个流式事件起算 `after_ms`（10000–300000）内正文加思考的平均速度低于 `min_chars_per_second` 时中止，同一请求在 Go 上再发一次（每条 Lane 每轮至多一次，只用剩下的时间、不再检查快慢；剩下不到 60 秒则不重发，直接问下一家）；后面的可以写 `id`（该供应商上的模型 ID，例如 Command Code 的 `meta/muse-spark-1.3-contributor`）和 `label`（标明这是另一个模型，如 NebulaLab C 的 GPT-6 Luna）；或者改写自己的 `model`（完整模型配置，与 Lane 的模型同样校验，协议必须是该供应商支持的，`google` 只支持 `google-generate-content`），这时不能再写 `id` 或 `label`，路由的标签取模型的 `label`，评论像 Luna 那样标出换了模型。`google` 只服务自己的模型，作为后面的一家时必须写 `model`（2026-12-26 起各仓库 Lane B 为 Gemini Helium；2026-12-05 至 2026-12-26 曾为 Gemini 4 Hydrogen）。最后一家可以写 `"when": "plans_spent"`：必须是 anthropic 或 openai，排在 `opencode-go` 与 `command-code` 两家之后，所在 Lane 不能有 `first_pass`；可以带自己的 `model` 和 `first_pass`（完整模型配置，PR 还没有首审标记且本轮为完整审核时先发首审），模型协议必须是该付费 API 支持的（Anthropic 用 Messages，OpenAI 用 Responses 或 Chat Completions）。每一家都获得模型完整的时间窗口；Lane 协议本身是 Google 的 Lane 只能有一家（路由自带 `model` 的 Google 不受这条限制）。某家所在槽位未配置时跳过那一家。评论脚注写成 `Lane A: <模型> via <供应商> <模型 ID> (<第一家> unavailable)`（多 key 槽位另附 `· key i/N`）并加横幅说明，状态表显示“本供应商未产生可用审核，同模型经另一供应商运行中”。
- `lanes[].protocol`：`openai-chat-completions`、`openai-responses`、`anthropic-messages` 或 `google-generate-content`（2026-12-24 起已无线上配置使用 `anthropic-messages`，runner 支持、校验与冻结测试保留）。模型可用自己的 `protocol` 覆盖 Lane 协议（例如各仓库 Lane B 的 Gemini Helium 首审与兜底以 `google-generate-content` 覆盖 Lane 协议；机制本身不限于某个仓库）。
- `lanes[].advisory`：可选布尔值，默认 `false`。未配置 quorum 时，该 Lane 失败不单独阻塞；配置 `min_valid_lanes` 时所有有效 Lane 都计入数量，当前八个仓库均要求任意两路有效。至少保留一条非 advisory 的 Lane。
- `lanes[].request_timeout_ms` 与 `lanes[].model_budget_ms`：可选的 Lane 级预算覆盖；未配置时继承 `review_policy`，因此放大慢模型预算不会改变其他 Lane。
- 模型的 `request_timeout_ms`：可选单模型请求上限，优先于 Lane/仓库默认值，但仍受 Lane 的 `model_budget_ms` 限制。2026-12-24 起全部八个仓库 Lane B 的 Lane 级上限与总预算均为 1800000 ms：主模型 DeepSeek V4.1 Flash 不设模型级上限，直接继承 Lane 的 1800000 ms（30 分钟）窗口以吸收 1214 等慢流，Gemini Helium（2026-12-26 起用于 NebulaLab 首审与全站八仓兜底；此前兜底为 Gemini 4 Hydrogen）仍显式设为 900000 ms（15 分钟）。C 的 Lane 级请求上限与 `model_budget_ms` 在所有仓库均为 900000 ms，C 的模型继承；A 的 Lane 级上限与总预算为 600000 ms。路由表上的每一家都获得完整的窗口；Go 因输出过慢重发时，重发只得到第一次剩下的时间。
- `lanes[].model`：Lane 的模型，在路由表的每一家各请求一次。
- 模型的 `shard`（可选，2026-12-06 起）：`{ "request_chars": 120000, "request_tokens": 85000, "max_shards": 16, "concurrency": 3 }`，四个字段都必须写，`request_chars` 取 40000–1000000、`request_tokens` 取 20000–1000000、`max_shards` 取 2–16、`concurrency` 取 1–4，多写或少写字段都失败关闭。完整审核的单个请求估算超过 `request_tokens` 个 token 时，把 diff 分成至多 `max_shards` 片、每片单独请求，每片既不超过 `request_chars` 字符，估算也不超过 `request_tokens` 个 token，见“大 PR 分片审核、首审暂停与费用记录”。只能写在 Lane 的模型上：路由自带的模型与 `first_pass` 写了会被拒绝；Lane 有 `first_pass`、路由里有 `when` 或 `slow_resend`、模型的 `context_profile` 是 `kimi-k3-throttled` 时也不能分片。2026-12-24 起全部八个仓库的 Lane B 均改用 DeepSeek V4.1 Flash（Go 平价输入计费，无长上下文加价档）且不配置 `shard`，当前没有任何线上配置启用分片；机制、校验与冻结配置测试（`test/review-config.test.mjs`、`test/pr-review.test.mjs`）继续保留。
- 模型的 `context_profile` 与 `max_output_tokens`：Qwen、DeepSeek、GLM、Step 5、Hy4 Flash、Muse Ember 1.1 均使用完整上下文（Muse Ember 1.1 在 Go 目录中的输出上限为 270000，配置按 65536 上限发送；全部八个仓库 Lane B 的 DeepSeek V4.1 Flash 上下文 1M、输出上限 384K，配置按 196608 上限发送）。
- `omit_max_tokens`：仅用于明确要求省略 OpenAI `max_tokens` 的兼容端点。2026-09-16 起没有任何活动 Lane 使用它，字段保留给将来需要该请求形状的兼容端点；`openai-responses` 或 `google-generate-content` 协议下配置该字段会失败关闭。
- `omit_response_format`（布尔，仅 `openai-chat-completions`，其他协议或非布尔会失败关闭）：为 true 时 Chat Completions 请求不带严格 JSON schema 的 `response_format`，其余请求内容不变，回复仍走同一套报告解析和证据校验。2026-12-24 起各仓库 Lane A 改用 Responses 协议的 Muse Ember 1.1（使用 Responses 严格 `text.format.json_schema`）并移除该字段，目前没有任何活动 Lane 设置 `omit_response_format`，但字段、校验与 runner 支持继续保留；此前仅 2026-12-02 至 2026-12-24 期间各仓库 Lane A 的 Hy4 Flash 开启（用 #100、#99 的生产 Lane A 请求在 szlab 重放，带严格 schema 时 8 次中只有 5 次被接受，另外 3 次是在推理里完成审查后输出空骨架，如 `{"findings":[],"limitations":[],"reviewed_files":[],"summary":""}`，#100 自己的生产审核也因“invalid summary”失败；同样请求去掉 `response_format` 后 8 次全部被接受）。Step 5 与全部八个仓库 Lane B 的 DeepSeek V4.1 Flash 均保留严格 JSON schema（不开启）。
- `thinking_level`（`minimal`/`low`/`medium`/`high`/`xhigh`，2026-12-26 新增 `xhigh`）只允许配置在实际协议为 `google-generate-content` 的模型上，`effort`（`low`/`medium`/`high`/`xhigh`/`max`）只允许配置在 `anthropic-messages` 模型上（2026-12-24 起无线上配置使用，校验与 runner 支持保留），`reasoning_effort` 只允许配置在 `openai-responses`（发送为 `reasoning.effort`，2026-12-24 起各仓库 Lane A 的 Muse Ember 1.1 用 `xhigh`，NebulaLab Lane C 用 `high`）与 `openai-chat-completions`（发送为顶层 `reasoning_effort`，2026-11-20 为 DeepSeek 加入，2026-12-02 起开源仓库的 Step 5 用 `xhigh`，2026-12-02 至 2026-12-24 期间各仓库 Lane A 的 Hy4 Flash 曾用 `high`，2026-12-24 起全部八个仓库 Lane B 的 DeepSeek V4.1 Flash 用 `high`）模型上，`anthropic-messages` 模型不接受 `temperature`；违反时失败关闭。
- Gemini 经 Go 时由 SDK 客户端走 `streamGenerateContent?alt=sse`：Go 只在 `https://opencode.ai/inference/go/v1` 提供 Gemini，因此 Lane 的 `/zen/go/v1` base 会映射过去，并带 `x-opencode-session` 与该 Lane 的出口策略。直接接 Google API 时（2026-12-26 起各仓库 Lane B 的 Gemini Helium，含 NebulaLab 首审与全站兜底；2026-12-05 至 2026-12-26 曾为 Gemini 4 Hydrogen）同样流式请求 `https://generativelanguage.googleapis.com/v1beta` 的 `streamGenerateContent?alt=sse`，不带会话标识；只有 Lane 协议本身是 Google、第一家不是 `opencode-go` 且不经代理时，才保留原来的单次 `generateContent` 请求，目前没有配置这样用。
- 模型的 `reporting_calibration`（布尔）：在系统提示末尾追加“报告校准”，要求把有代码证据的可疑问题以 medium/low 置信度报告，而不是自行否决或放进 limitations。2026-12-02 起还要求每条发现说明哪项本应成立的行为被这次改动破坏，并先对照材料里写明的意图（PR 描述、作者或维护者的回复、关联 issue、README、代码注释；回复一项 2026-12-03 起加入）：有意引入的行为不算回归，对设计、成本或取舍的不同意见写进 limitations；但写明的意图不能豁免安全、权限或数据丢失问题。起因是 Muse 在 2026-12-02 的测试里 52 条发现有 33 条是把有意的设计当成回归。当前全部八个仓库的每一条活动 Lane、首审与兜底模型均开启：各仓库 Lane A 的 Muse Ember 1.1（2026-12-24 起；2026-12-02 至 2026-12-24 是 Hy4 Flash，更早是 Muse 1.3，下面的 Muse 数字是它的历史测量）、各仓库 Lane B 的 DeepSeek V4.1 Flash（2026-12-24 起）与 Google Gemini Helium（2026-12-26 起用于 NebulaLab 首审与全站兜底；此前兜底为 Gemini 4 Hydrogen），以及各仓库 Lane C 的模型（其余七个仓库的 Step 5、NebulaLab 的 GPT-6.2 Sol 首审与 GPT-6.1 Terra）（2026-12-02 起不再有付费兜底；路由表上的每一家沿用同一设置；GPT-6 Luna 沿用 Hy3 时的设置，2026-10-19 实测即带校准；MiniMax M3.1 Flash 在 2026-11-18、DeepSeek V4.1 Flash 在 2026-11-19 带校准实测）：上周生产中 Muse/Kimi/Hy3 有 76–87% 的有效审查报告 0 个问题；实测校准后 Muse 在 #1237/#1133/#1241 由 2/2/— 增至 5/4/3 条，Hy3 由 0/0/1 变为 1/2/1 条（逐条核对：1 条成立的边界情况、2 条误报；#1241 “批量导入未查看文件按内置默认解析”一条在 2026-10-16 复核时确认引擎会补出相同的默认参数，实际无影响），二者在干净改动上均无高置信度误报、难题仍 5/5。此前的 Haiku 不开启：它不校准已在大 PR 上报告 1–6 条，开启后 #1237 增至 8 条但干净改动出现 3 条（含 1 条高置信度误报）；effort xhigh/max 即使输出上限 120000 也会在大 PR 上把输出全部用于思考而无报告。
- Gemini 已知行为：Gemini 偶尔完全不思考（usage 不含 `thoughtsTokenCount`，约 15–30 秒返回）。目前只在 ci-central #63（diff 大量涉及模型思考内容的处理代码）上观察到：同一请求 6 次中 3 次不思考、3 次思考 1.2–3.1 万 tokens，固定或新 session 结果相同；同仓库 #61/#62 的 4 次与 NebulaLab PR 的二十多次均正常思考。评论脚注此时显示 `Thinking: 0 tokens`，便于在生产中统计频率。
- Claude 经 Go 的 `/messages`（Anthropic 协议）调用，使用官方 `@anthropic-ai/sdk`，以 `x-api-key` 认证；Lane base 必须以 `/v1` 结尾。请求固定开启 adaptive thinking，深度只由 `effort` 控制。（2026-12-24 起无线上仓库使用，runner 支持、校验与冻结测试保留。）
- Lane 可选 `first_pass`（与其他模型同样校验，id 不得与模型相同）：PR 还没有首审时，它排在主模型前面先审，只发给配置的单一供应商，不跨供应商。2026-12-26 起 `first_pass` 支持可选字段 `provider`（默认为 `routes[0].provider`；指定时必须出现在 `lane.routes` 中、在 `key_slots` 中存在对应槽位，且所用协议为该供应商原生支持，例如 NebulaLab Lane B 的 `first_pass` 指定 `provider: "google"`、`protocol: "google-generate-content"`）。首审槽位有多把 key 时，因账号原因（额度/余额用完、认证被拒、429 限流）按顺序换 key。首审成功后 Lane 评论写入 `ai-pr-review-first-pass:v1` 标记块（记录 `model`、`served_model` 与 `served_provider`），第 2 轮及之后的提交走主模型并正常复核首审发现，同时把这段首审原样折叠在评论底部（评论超过 GitHub 长度上限时保留标记、正文改为提示查看编辑历史）。首审失败时同一轮由主模型按路由表审核且不写首审标记。仅当首审槽位里的**全部** key 均因额度或余额用完失败（且无保留的 `partial` 结果）时（2026-12-06 起引入，2026-12-26 适配多 key 槽位），评论另写一行 `ai-pr-review-first-pass-held:v1` 标记（Lane、head、时间，`FIRST_PASS_HOLD_MS` = 6 小时），6 小时内的自动轮次不再请求首审，按常规计划审核（可以是增量复审），并原样带着这个标记；同时在本轮主模型回退时，若 `routes[1]` 指向同一个已耗尽额度的供应商与槽位（如 NebulaLab Lane B 的 Google 槽位），直接跳过避免重复请求；6 小时后的自动轮次再试首审，手动 `/review` 随时再试。超时、5xx、限流、认证被拒、输出不完整等非全槽位额度耗尽的失败不写这个标记，也不跳过本轮的 `routes[1]`，下一个提交照旧再试首审。见“大 PR 分片审核、首审暂停与费用记录”。
- NebulaLab 的 C 路：OpenAI `gpt-6.2-sol` 首审（high），随后 OpenAI `gpt-6.1-terra`（high）；OpenAI 没有可用审核时改用 Go 的 `gpt-6-luna`（同一协议、思考等级和输出预算），路由上的 `label` 标识实际出报告的 Luna。`key_slots.C` 为 `["openai"]`（普通值，两个账号每行一把）。凭据格式、迁移顺序和回滚见 [迁移说明](docs/nebulalab-openai-c-migration.md)。
- 多把 key：槽位里同一家的多把 key 一律按顺序使用（见“路由表”）。某把 key 因账号原因失败（套餐额度用尽如 `429 GoUsageLimitError`/`insufficient_quota`、计费/余额耗尽如 `402`/`billing_error`/`"credit":"exhausted"`——2026-12-27 起同时覆盖 `opencode-go` 与 `openai`、认证被拒如 `401`/`403` 认证失败，或 `429` 限流）时，同一模型的同一请求换下一把没试过的 key 再发一次，之后才走路由表的下一家；供应商侧或非账号故障（`5xx`、`403 RegionError`/`unsupported_country_region_territory`、529 过载、超时/截止、不完整流、空正文、报告证据契约失败）换 key 也救不回来，直接留在当前 key 结束并走下一家（例如 Lane B 直接转给 Google `gemini-helium`）。同一轮里余额/额度耗尽或被拒的 key 不再作为后续模型的起点。2026-12-26 起，多 key 顺序切换不仅适用于主路由（`ownStage`）、独立 `first_pass.provider` 与付费兜底，也同样适用于跨供应商兜底路由（`laterRoute`，该路由在切往更后面的供应商之前会依次用完其槽位内的所有 key）；2026-12-27 起全站 8 仓的全部 15 个 OpenCode Go 槽位（全部 8 仓的 A 槽位 + 其余 7 仓的 C 槽位）均启用两行双 key 顺序接管，各 Lane 独立按序执行。评论脚注写成 `Lane C: <模型> · key 2/2`（第 1 把成功时为 `· key 1/2`，跨供应商兜底多 key 时同样附 `· key i/N`），换过 key 时加横幅说明，状态表显示“key 未能服务，同模型换同一 Secret 槽位的下一把 key 运行中”；日志与评论正文（包括截断前）按最长优先自动脱敏所有已加载 key，不出现 key 的任何片段。这是“不在本供应商重发”的第一个例外（用户 2026-10-23 批准）：换的是另一个账号，不是重试同一路由。第二个例外是 Go 上输出过慢时的一次重发（用户 2026-11-19 批准，见“路由表”下的说明），只在配了 `slow_resend` 的第一家上发生。2026-11-18 起不再按 PR 号分摊（`key_weights` 与 `key_order` 均已删除）。
- Anthropic 请求的出口（用户 2026-11-03 放宽；2026-12-24 起线上配置已停用 Anthropic，该出口策略在 runner 中保留）：GitHub 托管 runner（`RUNNER_ENVIRONMENT=github-hosted`）在 GitHub 自己的网络上，直接连接，日志写 `egress=github-hosted-direct`；从我们自己的机器（自托管 runner）发出时，只允许在 `NEBULA_REVIEW_PROXY_URL=http://192.168.122.1:17890` 时发出：szlab Mihomo 对 `anthropic.com` 只路由到用户的台湾专用节点，没有其他出口。自托管 runner 上的 VPS 代理或直连一律拒绝并发布诊断。

`review-action` 在发送模型请求前校验配置。文件名、`repository` 字段和 `github.repository` 必须一致；未知仓库会失败关闭，不会落回某个默认模型。

reusable workflow 先解析并校验 40 位中央 ref：外部 caller 必须把 `uses` 中的同一个完整 SHA 重复传入唯一的非策略输入 `central_workflow_sha`；如果 GitHub 提供 `github.job_workflow_sha` 或 `github.job_workflow_ref`，则严格校验 workflow 路径（必须以按仓库 ID 查出的 ci-central 当前名字开头）、40 位 SHA 及二者一致性。当前 GitHub 外部 reusable job 实测不会暴露这两个字段，此时会发出 warning，并以受审 caller 的显式 SHA 检出 `review-action`/仓库 JSON、写入 v2 evidence。此 fallback 无法在 called workflow 内独立证明 `uses` 也使用相同 SHA，因此 caller 文件的 code review 是信任边界；三个业务仓必须同时修改 `uses` 与 `with.central_workflow_sha`，禁止使用分支或 tag。仅当 `github.repository` 严格等于按仓库 ID `1283955746` 查出的 ci-central 当前名字，且同仓相对 caller 无法提供上述 SHA 时，才使用本次事件的 `github.sha`。中央配置也从这个当前名字检出；ID 查不到，或查出的名字不是 `ptjworks/ci-central` 时，失败关闭。

## 精度、去重与节流保证

- reusable job 按仓库和 PR 号启用 `cancel-in-progress: true`：自动 PR 事件与手动 `/review` 共享同一并发组，新触发取消旧运行，不会并发更新同一组评论。
- 上下文收集前、模型调用前、发布评论前分别核对 PR head SHA。
- 每条 Lane 评论都包含 v2 机器证据：Lane、完整 40 位 head SHA、解析后的中央 workflow SHA 和 `valid`、`diagnostic` 或 `partial` 状态。
- 每条 Lane 评论在标题下方醒目标出审核 commit、更新时间和运行链接；新提交仍原地更新同一条稳定评论，不会因时间线位置不变而隐藏审核新鲜度。
- 自动触发时，同一 head、同一 reusable workflow 版本、状态为 `valid` 的 Lane 可直接复用（严格模式下直接复用还要求目标分支名和 SHA 一致）。目标分支名不变、PR 自身 diff 与该 Lane 上次有效审核相同且评论仍显示那次审核时，也不调用模型（见“增量复审、重复审核跳过与额度诊断”）。缺失、诊断和不完整的 Lane，以及没有可信审核记录的旧版评论，会单独重跑；有可信记录且改动不大时只做增量复审。
- 显式 `/review` 一律对每条 Lane 做当前版本的完整审核：不受同 HEAD 去重和“diff 未变”跳过的限制，也不做增量复审。
- Lane 主模型在本供应商成功时绝不调用跨供应商兜底。
- 所有模型请求失败（包括超时、限流、认证、HTML 验证页、DNS/TLS、解析失败、空正文和不完整输出）都只把同一模型依路由表改发下一家，每家一次；槽位有多把 key 时，账号原因的失败先换另一把 key 发一次；所有路由都失败时，发布诊断或明确标记的不完整结果，不计为有效审核。未配置该 Lane 凭据时仍直接发布配置诊断，不发送请求。
- 不做退避重试，不做可选参数修复后重发，不跟随 HTTP 重定向。A/B/C 并行，每路一旦完整成功或主备均结束就立即校验 PR head/state 并发布稳定评论；不等待其他 Lane。最终 job 仍等待各路结束后执行原有 quorum/required 门禁，不因提早发布而提早放行。
- 当前开源仓库的 A、C 与 NebulaLab 的 A 只走 Go 一家（每槽位两把 Go key 按顺序，仅在第 1 把因账号原因失败时尝试第 2 把一次）；其余七个仓库的 B 先走 Go（借用 Lane A 槽位的两把 Go key 按顺序）、必要时再请求 Google 一次；NebulaLab 的 B 首审先请求 Google（两把 key 按顺序），后续轮次或首审失败后走 Go（借用 Lane A 槽位的两把 Go key 按顺序）、必要时再请求 Google（首审全 key 额度用尽时本轮跳过）；NebulaLab 的 C 先请求 OpenAI（两把 key 按顺序）、必要时再经 Lane A 槽位走 Go（两把 Go key 按顺序）；逐路即时发布：全部仓库 A 的 Muse Ember 1.1 每次 10 分钟，全部仓库 B 的 DeepSeek V4.1 Flash 每次 30 分钟（1800 秒），各仓库 B 的 Gemini Helium（NebulaLab 首审与全站兜底）与各仓库 C 的模型每次 15 分钟（`model_budget_ms` 是单次请求的上限，不是 Lane 的累计时长）；三路统一由 SDK 客户端流式接入。SDK 及连接层超时与模型预算匹配，但 DNS/TLS、网络或供应商错误仍可能提前失败。
- 全部八个仓库的 B（2026-12-24 起常规模型统一为 Go DeepSeek V4.1 Flash，2026-12-26 起全站兜底升级 Gemini Helium、NebulaLab 新增 Gemini Helium 首审，2026-12-27 起 Go 槽位升级双 key 顺序接管）：NebulaLab 尚无首审时先经 Lane B 槽位（两行普通 Google key，按顺序使用）调用 Google 上的 `gemini-helium`（`google-generate-content`、`thinking_level: "high"`、输出上限 65536、diff 预算 26 万字符、报告校准、900 秒窗口，自托管 runner 经 szlab Mihomo），首审成功后后续提交走主模型并复核首审发现；各仓库常规轮次（及 NebulaLab 首审未能服务时的同轮回退）均经 Lane A 槽位（两行普通 Go key，按顺序使用；由 `keySlotFor` 按 A、B、C 顺序借用）调用 Go 上的 `deepseek-v4.1-flash`（Chat Completions、`reasoning_effort: "high"`、输出上限 196608、diff 预算 120 万字符、报告校准、严格 JSON Schema、不分片、1800 秒窗口，自托管 runner 直连 Go），Go 未产生可用审核时（若是账号原因则先顺序尝试第 2 把 Go key；若是 `5xx`/超时/不完整流/证据契约等供应商侧故障则不切第 2 把 Go key 直接换路）经 Lane B 槽位（普通 Google key）改问 Google 上的 `gemini-helium`（900 秒、diff 预算 26 万字符，自托管 runner 经 szlab Mihomo、GitHub 托管 runner 直连；NebulaLab 若首审已耗尽该 Google 槽位全部 key 的额度/余额则本轮跳过重复调用），再失败才发布诊断。开源仓库的 C 调用 Go 上的 `step-5`（用户 2026-12-02 决定，取代 2026-11-20 选定的 DeepSeek V4.1 Flash high；Chat Completions、报告校准、`reasoning_effort: "xhigh"`、输出上限 65536、diff 预算 26 万字符；经 Lane C 槽位的两行 Go key 按顺序），不再改问其他供应商；NebulaLab 的 C 先经 Lane C 槽位调用 OpenAI（两把 key 按顺序），失败后经 Lane A 槽位（两把 Go key 按顺序）改问 Go 上的 `gpt-6-luna`。Go 的 `deepseek-v4.1-flash` 与 `step-5` 在自托管 runner 上直连（2026-11-19 从 szlab 直连 DeepSeek 24 次、2026-12-02 直连 Step 5 26 次，全部受理）。Step 5 与 DeepSeek V4.1 Flash 的上下文都是 1M tokens，开源仓库的 Step 5 暂沿用仓库默认、也是 2026-11-19 实测所用的 26 万字符 diff 预算（全部仓库 Lane B 的 DeepSeek V4.1 Flash 使用 120 万字符 diff 预算），超出部分按完整 hunk 省略并在 coverage 中注明；Gemini 专用的“两轮深审”合约只随 `google-generate-content` 协议发送。
- B/C 的选型（2026-10-14）：Go Plus 按模型分别计月额度（Haiku $60、Gemini 4 Argon $240 限时双倍），订阅固定，目标是把好模型的额度用满。旧组合在 NebulaLab 上 2 天内 Kimi 有 17 次 900 秒截止、Hy3 有 17 次在约 300 秒被上游关流（成功最长 299 秒），B 是 81 次运行里 66 次的最慢 Lane。新模型在 NebulaLab #1241/#1237/#1133（7–23 万输入 tokens）实测：Haiku 5.5 effort high 146–211 秒全部有效、发现 3/5/2 条；effort max 在三个大 PR 上把 65536 个输出 token 全部用于思考、无报告，因此固定 high。Gemini 4 Argon thinking high 87–215 秒全部有效、难题 4/5–5/5，但真实 PR 上报告的问题数为 0：思考摘要显示它追踪到了真实问题却判为不可操作。Gemini 系统提示在深审合约后追加“报告校准”（可疑但有代码证据的问题以 medium/low 置信度报告，不丢进 limitations）后，#1237/#1241 分别报告 4/1 条（思考约 3.4 万 tokens、269–346 秒、每次约 $0.75–0.93），干净改动仍 0 误报、难题 5/5。Gemini 单次约 $0.34–1.03，成本过高，2026-10-15 撤下。
- C 的选型（2026-10-15）：以质量为先、成本为门槛重测便宜与免费候选（同一组 #1237/#1241/#1133、合成难题与干净改动）。DeepSeek V4.1 Flash 在 6 次大 PR 中全部输出非 JSON；Qwen3.8 Flash 与 Step 5 Preview Free 大 PR 需 8–14 分钟；MiniMax M3 格式不稳且引用常不可校验（且只有显式发送 `thinking` 时才思考）；Omen Alpha 难题 1/5 且未在 Go 文档登记；Cat Jam Free 很快但真实 PR 几乎不报告、且不对中国地区开放；LongCat 2.5 Preview Free 13–15 分钟且频繁 429。校准后的 Hy3 115–156 秒完成全部大 PR、格式稳定，每次约 $0.02，因此作为 C 主模型，GLM 5.3 兜底。
- C 的备用（2026-10-16）：GLM 5.3 兜底在 Command Code 上 3 个大 PR 全部未完成，生产中 16 次仅 3 次正常结束，单价约 $1.40/$4.40 每百万 tokens。改为 GLM 5.3 Flash（约 $0.15/$0.50，GOAT 单独 $60 额度）：同一组 #1237/#1241/#1133 与合成难题、干净改动上，从 szlab 经 Command Code 实测 6–8 分钟完成全部大 PR（65–69 tok/s，每次先思考约 3 万 tokens）、合约有效，难题 4/5、干净改动 1 条低置信度；但它常把代码证据缩写成 `...` 或夹带注释，大 PR 上 7 条发现只有 1 条通过证据校验（其余列入“审查范围与限制”待人工核实，其中包括 #1237 已核实为真的 OSError→`INSUFFICIENT_STORAGE`）。同期 Hy3 为 97/42/272/176/181 秒、6 条发现全部通过校验，因此 Hy3 继续做主模型，GLM 5.3 Flash 只做备用。GLM 5.3 FlashX 更快（250–318 秒），但干净改动出现 2 条高置信度误报，未采用；Flash 加报告校准没有带来更多可校验的发现，且有 1 次在 476 秒无输出断流，因此不开启。
- C 的供应商（2026-10-15）：OpenCode Go 的额度是整个 workspace 共用一个池（5 小时/每周/每月），而不是按模型分别计；本周达到周上限后 A/B/C 全部返回 `GoUsageLimitError`。因此 C 整条迁到 Command Code GOAT 套餐（$10/月，含 Hy3、GLM 5.3、Kimi K2.7 Code、Muse Spark 1.3/1.2 Contributor、Claude Haiku 5.5 等模型额度；用量上限每 5 小时 $14、每 7 天 $35、每月 $70），模型与参数不变；Go 用尽时 C 仍能发布评审。早先记录的“Claude 与 Muse 在该套餐上返回 403”是在本地 PC 网络下测得，2026-10-15 从 szlab 重测四者均为 200，那条记录有误。随后 A/B 加入额度溢出：Go 返回额度耗尽时，同一模型经 Lane C 槽位改走 Command Code，Go 额度仍优先用满，两份订阅都用上，又不会因 Go 用尽而整周无审核。Go 用尽期间三路都消耗 GOAT 额度，7 天 $35 的上限可能先到；不够时升级 Command Code 套餐。
- 跨供应商兜底（2026-10-18）：Go 周额度用尽的同时 Command Code 的周额度也将用尽，同家兜底（Muse 1.2、Kimi、GLM 5.3 Flash）和只在额度耗尽时触发的溢出都救不回来。用户取消了“禁止跨供应商兜底”，并要求每条 Lane 只留一个兜底、不换模型：主模型失败就去另一家调同一模型。因此删去 Muse 1.2、Kimi、GLM 5.3 Flash 与 Lane C 的未受理重发，`quota_overflow` 改为任何失败都触发的 `cross_provider`；C 改问 Go 上的 Hy3，Lane C 的 `model_budget_ms` 回到 900000。
- C 改用 GPT-6 Luna（2026-10-19）：Command Code 的 GOAT 周额度于 10-19 用尽（返回 429 `RATE_LIMITED`，只有 message 写明 weekly usage limit 与重置时间），C 改问 Go 上的 Hy3 时仍常被上游关流（#1133 在 71 秒、#1296 在约 300 秒）。同日在 Go 上以本仓库 `dfe4da17` 的完整评审代码与提示词（含报告校准）重测同一组 #1237/#1241/#1133：GPT-6 Luna（只支持 Responses）3/3 有效、68–107 秒，三个 PR 合计发布 1 条发现，约 $0.10/$0.50 每百万 tokens；Hy3 2/3 有效（300、398 秒），发布 3/5 条且引用全部通过校验；Step 5 Preview 3/3 有效、137–263 秒，但 10 条发现中 8 条引用未通过校验，约 $1/$2.70；MiMo V2.6 Flash 1/3 有效，小 PR 也需约 437 秒；MiniMax M3.1 Flash Free 1/3 有效、630–900 秒，一次把 65536 个输出 token 用尽。用户决定 C 的定位是快速、稳定的第三路，深度发现由 A 的 Muse 与 B 的 Claude 承担，因此 C 改为 GPT-6 Luna，本家失败时经 Lane A 槽位改问 Go 上的同一模型。Command Code 上的 GPT-6 Luna 因当周额度用尽尚未实测；GPT-6 Luna 经 szlab 已批准代理出口能否受理，以合并后首个 exact-head Lane C 评论与日志验收。
- C 改用 MiniMax M3.1 Flash（2026-11-18，NebulaLab 以外）：Go 用量预计月底不到月额度的 30%，用户要求在不超额的前提下换更好的模型。Go Plus 是一个每月 $240 的额度池，每个模型按“标价 × 240 ÷ 该模型月额度”扣（GPT-6 Luna 与 Haiku 4 倍、Muse 2 倍、Hy4 1 倍、MiniMax M3.1 Flash 3 倍；GLM-5.3 在 11-22 前是 0.24 倍，之后回到约 2 倍）。从 szlab 以生产 Lane C 的请求形状（报告校准、26 万字符 diff 预算）在 ci-central #84/#86/#88/#69 修复前的版本（后来修掉的问题作为对照）、合成难题、干净改动上实测：GPT-6 Luna 7/7 有效、中位 71 秒，但 7 次都没有命中对照问题；GLM-5.3 在 52K–96K 字符的 PR 上 4/7 把 65536 个输出 token 全部用于思考、没有报告（中位 555 秒）；Hy4 中位 469 秒、每次约 $0.13 额度、合成难题 3/5 且干净改动有误报；MiniMax M3.1 Flash 7/7 有效、中位 304 秒（166–609 秒）、每个 PR 约 $0.08 额度，命中 4 次对照问题（#69 的额度诊断、#84 的配置缺失放行与 PowerShell 5.1 兼容、#86 的 bundle 示例），干净改动 0 条，难题 4/5。显式 `reasoning_effort` 反而让它想得更少（high 2/5、xhigh 3/5，`max` 与不传相同），因此不传思考等级。用户接受 C 变慢到约 3–10 分钟。预计每月多用约 $25 额度。
- C 改用 DeepSeek V4.1 Flash（2026-11-20，NebulaLab 以外）：MiniMax 上线后，Go 在 2026-11-19 的 5 次里有 4 次把它落到慢后端，Lane C 常在时限内写不完，用户认为它不合适。2026-11-19 晚（北京时间 23:27–00:50）从 szlab 以生产 Lane C 的请求形状，在同一组对照（ci-central #84/#86/#88/#69 修复前的版本、合成难题、跨文件契约题、两道干净改动）上每种配置跑 12 次：DeepSeek V4.1 Flash（high）大 PR 7 次中 6 次有效（1 次 900 秒截止），中位 612 秒（有效的 420–701 秒），每次思考约 6–12 万 token，速度 75–175 token/秒，慢在想得多而不是后端慢；对照问题按有效次数命中 4/5（#69 的诊断 2/2、#84 的配置缺失放行与 PowerShell 5.1 兼容各 1/1、#86 的 bundle 示例 0/1），是唯一抓到跨文件契约题租户隔离漏洞（P1）的配置之一，证据全部通过校验；误报为 #69 一条（称测试缺 `hy3` 的窗口，实际有）和两道干净改动共 3 条 P2；每个大 PR 约 $0.06 额度（Go 按 1.2 倍计，工作日 UTC 01–04、06–10 再翻倍）。MiniMax（不传思考等级）大 PR 只有 3/7 在 600 秒内完成、命中 2/6；MiniMax xhigh 7/7 在 600 秒内完成、命中 3/6，但常把证据包上反引号或把两行拼成一条，合成题的 7 条发现全部未通过校验；两者都漏了租户漏洞。DeepSeek max 大 PR 7 次中 5 次 900 秒截止；Qwen 3.8 Flash（Go 上只有 Messages）xhigh 大 PR 7 次中 5 次 900 秒截止。2026-10-15 记录的“DeepSeek V4.1 Flash 大 PR 全部输出非 JSON”是 10-17 更新之前的版本，这次 11 次完成的回复全部合约有效。因此 C 改为 DeepSeek V4.1 Flash high，时限保持 15 分钟（600 秒内只能完成 3/7），输出上限 196608（实测最多 122004），不配置 `slow_resend`；Command Code 上的同一模型是 `deepseek/deepseek-v4.1-flash`（2026-11-20 从其 `/models` 确认）。Command Code 没有余额，未实际生成过审核；同日从 szlab 探得它的 Chat Completions 在扣费前校验顶层 `reasoning_effort`（只收 `off`/`low`/`medium`/`high`/`xhigh`/`max`）：`high` 通过校验后才报余额不足，非法值直接返回 400 `param: reasoning_effort`。
- C 改用 Step 5 xhigh（2026-12-02，NebulaLab 以外，用户决定，取代上一条的 DeepSeek V4.1 Flash high，仍只经 Go）：同日在 szlab 以生产 Lane C 的请求形状直连 Go（无代理），Step 5 xhigh 在 7 个 ci-central 大 PR 上全部有效，中位 158 秒、最长 183 秒，最大输出 18169 token（ci-central #86）；Chat Completions 带 `system` 消息可用，26 次请求全部 HTTP 200。Go 的模型条目：上下文 1000000、输入 1000000、输出上限 65536，列表不给思考等级，但 Go 对 `reasoning_effort` 的 `high` 与 `xhigh` 有可测量的不同输出。配置：`reasoning_effort: "xhigh"`、输出上限 65536、报告校准、时限 900 秒不变，不配置 `slow_resend`，路由只有 Go；NebulaLab 的 Lane C 不变。
- A 改用 Hy4 Flash high（2026-12-02，所有仓库含 NebulaLab，用户决定，取代 Muse Spark 1.3 Contributor xhigh，仍只经 Go）：腾讯 Hy4 Flash 于 2026-11-30 发布。Go 的模型条目：上下文 1048576、输入上限 983040、输出上限 65536；思考等级只有 `none` 与 `high`；隐式（自动）缓存；标注零数据留存、不用于训练；推荐接口 Chat Completions，思考以 `reasoning_content` 返回。同日在 szlab 以 Lane A 的校准提示词、120 万字符 diff 预算、Chat Completions、`reasoning_effort: "high"`、`max_tokens` 65536 直连 Go（无代理）：12 次请求全部有效、全部 HTTP 200；7 个 ci-central 大 PR 的审核中位 150 秒、最长 189 秒，最大输出 31774 token（ci-central #86）；成立的发现 28 条、误报 6 条，Muse 为 19 条与 33 条。配置：`protocol: "openai-chat-completions"`、`model.id: "hy4-flash"`、`reasoning_effort: "high"`、`omit_response_format: true`（同日重放发现带严格 schema 时 8 次只有 5 次被接受、其余为空骨架，去掉后 8 次全部被接受）、输出上限 65536、diff 预算 120 万字符、报告校准、单次 10 分钟不变，路由只有 Go；`hy4-flash` 加入直连 Go 名单，自托管 runner 不经代理。Lane B、Lane C 与全部密钥槽位不变。
- A 改用 Muse Ember 1.1 xhigh（2026-12-24，所有仓库含 NebulaLab，取代上一条的 Hy4 Flash high，仍只经 Go）：Muse Ember 1.1（`muse-ember-1.1`，2026-12-16 发布）在 Go `/models` 目录（2026-12-24 核对）中仅支持 Responses，上下文 1048576、输出上限 270000（配置收紧至 65536），思考等级支持 `minimal`/`low`/`medium`/`high`/`xhigh`/`max`，标价每百万 token 输入 $0.07、缓存读 $0.002、输出 $0.35，Go/Go Plus 月用量 $60/$240；数据政策为 `training: false`、`zdr: false`（不用于训练但非 ZDR）；`limited_regions: true`（同日从 szlab 直连实测返回 HTTP 403 `RegionError`），不在 `DIRECT_GO_MODELS` 内，自托管 runner 经已批准模型代理出口并在无可用已批准代理时失败关闭，GitHub 托管 runner 直连（`hy4-flash` 仍留在 `DIRECT_GO_MODELS`；Go 目录已将其改名为 `Hy4.1 flash`，ID 不变）。同日从 szlab 实测对比 60 次请求（消耗 $0.55 Go 额度，对 250 条发现做双厂商盲评）：在当前 `5f729be` Lane A 提示词的 6 个真实 PR 快照（Suite R）上，`muse-ember-1.1` `xhigh`（严格 Responses schema）6/6 有效、0 空骨架，中位 125.8 秒（最长 146.4 秒），17 真 / 6 误报（精度 73.9%）、1/1 P1、命中 8/23 已知目标；`muse-ember-1.1` `high` 同样 6/6 有效、中位 69.8 秒（最长 81.8 秒），但精度较低（13 真 / 8 误报，61.9%，命中 8/23）且在 Suite K 干净/重试题上更吵（4/4 误报对 `xhigh` 的 2/2）；`hy4-flash`（`Hy4.1 flash`、`high`、`omit_response_format: true`）5/6 有效（1 次 `invalid arrays`），中位 189.3 秒（最长 304.9 秒），7 真 / 5 误报（58.3%）、命中 3/23，带严格 schema 时仅 4/6 有效（2 次空骨架）。在 12 道历史 `d325021` 基准题（Suite K）上，`muse-ember-1.1` `xhigh` 12/12 有效（中位 93.6 秒、最长 192.5 秒），`hy4-flash` `high`（无 schema）11/12 有效（1 次非法 JSON 语法，难题召回 3/5 对 `xhigh` 的 4/5）；18 项合计 `muse-ember-1.1` `xhigh` 18/18 有效对 `hy4-flash` 16/18 有效（Hy4 在 `ci-central` #109 线上审核中也出现过 `invalid arrays`）。配置：`protocol: "openai-responses"`（严格 `text.format.json_schema`，移除 `omit_response_format`）、`model.id: "muse-ember-1.1"`、`model.label: "Muse Ember 1.1"`、`reasoning_effort: "xhigh"`、`context_profile: "full"`、输出上限 65536、diff 预算 120 万字符、报告校准、单次 10 分钟（`request_timeout_ms` / `model_budget_ms` 均为 600000），路由仅 `opencode-go` 并使用供应商自动缓存；Lane B、Lane C 与全部密钥槽位不变。
- 路由简化（用户 2026-12-02 决定）：开源档（ci-central、tools、resume-form-assistant-plugin、NebulaLab-Docs、NebulaLab-Plugins、AI-Thesis-Polisher，以及 NebulaGraph-License-Service）只经 OpenCode Go，去掉 Command Code 路由和付费最后兜底；NebulaLab 仍先走 Anthropic 与 OpenAI，Go 作为兜底，同样去掉 Command Code。模型、effort、时限和预算不变。TshyGO 名下 NebulaLab-Docs、NebulaLab-Plugins、resume-form-assistant-plugin 三份配置已迁往 ptjworks，按 `owner/name` 查找永远读不到，一并删除。Copilot 自动审核已在账号设置里关闭；CodeRabbit 只在 resume-form-assistant-plugin、AI-Thesis-Polisher、tools、ci-central 开启（见“统一 SDK 接入”一节末尾的 CodeRabbit 说明）。Command Code 路由与最后兜底此前的细节见上方各条（2026-10-18 至 2026-11-20），自 2026-12-02 起不再使用。
- Lane B 加 Gemini 4 Hydrogen 兜底与额度降级（用户 2026-12-05 选定“方案一”；2026-12-26 起全站八仓兜底已升级为 Gemini Helium，见下方 2026-12-26 条目）：当天 Go 与 Anthropic 的额度同时用完，所有仓库没有可用审核。各仓库 Lane B 的路由表最后加 Google 上的 Gemini 4 Hydrogen（思考等级 high，依据与费用见“路由表”一节的“Lane B 的 Gemini 兜底与 NebulaLab 首审”），开源仓库的 B 槽位改放 Google 的 key，NebulaLab 的 B 槽位改为 Anthropic 与 Google 的 bundle；门槛加额度降级（见“路由表”与“合并前门禁”）。A、C 与其余参数不变。考虑过、未选的做法：门槛不变、开源仓库 A、B 两路都加 Gemini（同一模型审两遍，评论几乎重复，开源仓库花费翻倍）；A/B/C 三路都加（NebulaLab 每次停额度要花 $30 以上）；用 `service_tier: flex` 半价（可能被丢弃返回 503、需要重试，兜底不可靠）。代价是开源仓库额度用完期间只有一路审核。
- NebulaLab Lane B 改用 Go 上的 DeepSeek V4.1 Flash（用户 2026-12-24 决定；2026-12-26 起叠加 Gemini Helium 首审且兜底升级为 Gemini Helium）：停用 Anthropic API（撤下首审 Sonnet 5.5 与 Haiku 5.5），改为 OpenCode Go 上的 `deepseek-v4.1-flash`（`openai-chat-completions`、`reasoning_effort: "high"`、输出上限 196608、diff 预算 120 万字符、报告校准、保留严格 JSON Schema、不分片、1800 秒 / 30 分钟窗口以吸收 1214 等慢流，因已在 `DIRECT_GO_MODELS` 中而在自托管 szlab runner 上直连 Go，借用 Lane A 槽位的 Go key），失败后经 Lane B 槽位兜底到 Google 上的 `gemini-4-hydrogen`（`thinking_level: "high"`、输出上限 65536、diff 预算 26 万字符、900 秒窗口，经 szlab Mihomo `http://192.168.122.1:17890`）。`key_slots.B` 从 `["anthropic", "google"]` 简化为普通单供应商槽位 `["google"]`，与七个开源仓库对齐，线上不再有两家 JSON bundle 槽位；切流时 NebulaLab 仓库需随 caller 改 pin 一并把 `PR_AGENT_LANE_B_KEY` / `PR_AGENT_LANE_B_API_BASE` 改为普通 Google 值。
- 其余七个仓库 Lane B 同步改用 Go 上的 DeepSeek V4.1 Flash（用户 2026-12-24 决定；2026-12-26 起末尾兜底升级为 Gemini Helium）：`ci-central`、`tools`、`resume-form-assistant-plugin`、`NebulaLab-Docs`、`NebulaLab-Plugins`、`AI-Thesis-Polisher` 与 `NebulaGraph-License-Service` 的 Lane B 全部从 Go 上的 `claude-haiku-5-5`（`anthropic-messages`、`effort: "high"`、分片）迁至与 NebulaLab 一致的 `deepseek-v4.1-flash`（`openai-chat-completions`、`reasoning_effort: "high"`、输出上限 196608、diff 预算 120 万字符、报告校准、严格 JSON Schema、1800 秒窗口、不分片），末尾仍由 Google 兜底（2026-12-24 至 2026-12-26 为 `gemini-4-hydrogen`，2026-12-26 起升级为 `gemini-helium`，900 秒、26 万字符）。Go 上的 DeepSeek V4.1 Flash 为平价输入计费（$0.15/1M，无 Haiku 的 10 万 token 5 倍长上下文档）、1M 上下文 / 384K 输出，且标注 `training: false`、`zdr: true`、`limited_regions: false`，不再需要分片，自托管 `NebulaGraph-License-Service` 的 Lane B 也随之从代理切换为直连 Go；七个仓库的 `key_slots` 与线上 Secret 均无需改动。至此线上不再使用 `claude-haiku-5-5`、`anthropic-messages`、`effort` 或 `shard`（runner 支持、校验与冻结测试保留）。
- Lane B 方案 A 上线：NebulaLab 加 Google Gemini Helium 首审，全站八仓兜底升级 Gemini Helium（用户 2026-12-26 决定）：
  - **基准实测（`model-bench-20261226-helium`）**：在 6 个真实 NebulaLab PR（共 410 个 hunk，0 省略）上做双厂商盲评（GPT-6.3 Astra xhigh + Gemini 4 Neon xhigh），`gemini-helium`（`high`）全面胜过 `deepseek-v4.1-flash`（`high`）：13 真 / 2 误报（精度 86.7%）、5 条裁判 P0/P1、中位 124.6 秒，对比 `deepseek-v4.1-flash` 的 9 真 / 2 误报（精度 81.8%）、3 条裁判 P0/P1、中位 393.2 秒（速度约快 3.2 倍）；而 `gemini-helium` 的 `medium`（仅 1 条真发现）与 `low`（0 条真发现）在真实 NebulaLab PR 上明显偏弱。按 NebulaLab 12 月首审量（约 377–417 次/月）推算，仅首审用 `gemini-helium`（`high`）单次约 $0.17、月费约 $64–$71，充裕地落在专用 Google `100$` key 预算内，不会触及共享的 `40$` 兜底 key。
  - **NebulaLab 配置**：Lane B 增加 `first_pass` 为 Google `gemini-helium`（`Gemini Helium`，`provider: "google"`、`protocol: "google-generate-content"`、`thinking_level: "high"`、`max_output_tokens: 65536`、`diff_char_budget: 260000`、`reporting_calibration: true`、单次 900 秒，自托管 runner 经 szlab Mihomo `http://192.168.122.1:17890`）；后续轮次走 `opencode-go` 上的 `deepseek-v4.1-flash`（`high`、1800 秒、120 万字符预算，szlab 直连，借用 Lane A 槽位），第 2 轮自动复核第 1 轮 `gemini-helium` 的发现并折叠保留首审报告；末尾兜底 `routes[1]` 同步升级为 Google `gemini-helium`（`high`、900 秒、26 万字符）。`TshyGO/NebulaLab` 的 `PR_AGENT_LANE_B_KEY` 为两行普通 Google 槽位（第 1 行 1Password Dev `Google Gemini API - AI Review-100$`，第 2 行 `Google Gemini API - AI Review-40$`，按顺序使用）。
  - **其余七个仓库配置**：`ci-central`、`tools`、`resume-form-assistant-plugin`、`NebulaLab-Docs`、`NebulaLab-Plugins`、`AI-Thesis-Polisher`、`NebulaGraph-License-Service` 的 Lane B 末尾兜底全部由 `gemini-4-hydrogen`（`Gemini 4 Hydrogen`）升级为 `gemini-helium`（`Gemini Helium`，`thinking_level: "high"`，同为 $1.50/$7.50 定价，思考 token 少 40% 以上且更快），不设 `first_pass`，保持单把 `Google Gemini API - AI Review-40$`，无需改动任何 Secret。
  - **Runner 与运维脚本配套改动**：支持 `first_pass.provider`（须在 `lane.routes` 与 `key_slots` 中存在且协议匹配）；首审与跨供应商兜底路由（`laterRoute`）均支持槽位内多 key 账号失败按顺序切换；仅当首审槽位全部 key 均因额度/余额用完失败时才写入 6 小时暂停标记（`FIRST_PASS_HOLD_MS`），并在本轮主模型回退时跳过对同一已耗尽 Google 槽位的重复兜底调用；`thinking_level` 校验新增接受 `xhigh`；`scripts/set-lane-secret.ps1` 检测并拒绝向任一被 `first_pass.provider` 使用的 `google` 槽位（NebulaLab Lane B）覆盖写入单把 key，仍允许用 `-Repositories` 排除 NebulaLab 后更新其余七仓；`scripts/probe-provider.ps1` 仅探测 `routes[0]` 服务的模型，自动排除指定了其他供应商的 `first_pass`。
- 全站八仓 OpenCode Go 槽位升级双 key 顺序接管（2026-12-27）：
  - **15 个 Go 槽位全量启用双 key**：全部 8 个仓库（`ptjworks/ci-central`、`TshyGO/NebulaLab`、`ptjworks/NebulaLab-Docs`、`ptjworks/NebulaLab-Plugins`、`ptjworks/resume-form-assistant-plugin`、`ptjworks/AI-Thesis-Polisher`、`ptjworks/tools`、`TshyGO/NebulaGraph-License-Service`）的 `PR_AGENT_LANE_A_KEY`（服务 Lane A `muse-ember-1.1`、借用 A 槽位的 Lane B `deepseek-v4.1-flash` 与 NebulaLab Lane C 兜底 `gpt-6-luna`）以及 7 个非 NebulaLab 仓库的 `PR_AGENT_LANE_C_KEY`（服务 Lane C `step-5`）均写入两把 OpenCode Go key、每行一把严格按序使用：第 1 行主用 1Password Dev `OpenCode Go for AI review`（`credential`），第 2 行仅作备用 1Password Dev `opencodego for group`（`credential`，`username`: `opencode go-Mao`）。
  - **顺序接管与失败分类加固（`review-action/src/review-runner.js`）**：跨运行无状态，每个 PR 和每次提交都先请求第 1 把 key，成功时绝不调用第 2 把（脚注 `· key 1/2`）；仅在第 1 把明确因账号原因失败时尝试第 2 把一次——包括套餐额度用尽（`429 GoUsageLimitError` / `insufficient_quota`）、计费/余额失败（`402`、`billing_error`、`"credit":"exhausted"`，本次对 `opencode-go` 与 `openai` 一并补齐识别并保留套餐元数据）、认证被拒（`401`、`403` 认证错误）或 `429` 限流。供应商侧或非账号故障（`5xx`、`403 RegionError` / `unsupported_country_region_territory`、超时/截止、不完整流、报告证据契约失败）不切换第 2 把 key（Lane B 直接转给 Google `gemini-helium`）。`ownStage`（Lane A、Lane B 的 Go 路由、非 NebulaLab Lane C）与 `laterRoute` 跨供应商兜底（NebulaLab Lane C 借用 A 槽位的 `gpt-6-luna`）各 Lane 独立执行顺序接管；日志与 PR 评论（含截断前与重叠 key 场景）自动脱敏任何回显的 key 值。
  - **运维脚本保护（`scripts/set-lane-secret.ps1`）**：将普通 `opencode-go` 槽位与 `anthropic`、`openai` 及首审 `google` 槽位一并划为多账号槽位（`(a multi-account slot)`）。因此在默认 8 仓库列表上，该脚本现对 Lane A、Lane B、Lane C 均拒绝单 key 覆盖写入；仅其余 7 个非 NebulaLab 仓库的单把 Lane B Google 槽位（`40$`）在使用 `-Repositories` 排除 `TshyGO/NebulaLab` 时放行，全部 15 个 Go 槽位及 NebulaLab 的 Lane B/C 槽位均须整份重写。
- C 的选型（2026-10-06）：在同一套真实业务 PR（NebulaLab #1106、resume #235）与带隐藏缺陷的合成审核上实测 15 个 Go 模型。MiMo V2.6 Pro 在业务 PR 上需 24–28 分钟（22–42 tok/s），已不适合作为必跑 Lane；Hy3 在难度最高的合成题上与 MiMo V2.6 Pro、GLM 5.3 同样命中 5/5 隐藏缺陷且不误报干扰项，真实 PR 约 3–4 分钟、每次约 $0.015。Kimi K2.7 Code 同样快且能发现实质问题，但引用位置常需校验扣下，作 C 的同 Lane 备用。
- B 的选型（2026-10-06）：GLM 5.3 审核最严谨，但在业务 PR 上每次 6–15 分钟、约 $0.20–0.26；按每月约 850 次审核会单独吃掉约 $170，接近 Go Plus 月额度（约 $180 模型用量），而额度耗尽会同时阻断共用同一账户的 A/B/C。B 因此改为 Kimi K2.7 Code（真实 PR 4–6 分钟、约 $0.10–0.14，曾命中其他模型才发现的关键问题），GLM 5.3 只在 Kimi 失败时兜底；预计每月约 $130–135。Muse Spark 1.3 在同一套实测中难题 5/5、零误报、真实 PR 1–1.5 分钟，继续作为 A。
- 每个模型在每个供应商上最多一次产生输出的请求，单次窗口是截止上限（全部仓库 A 的 Muse Ember 1.1 10 分钟、B 的 DeepSeek V4.1 Flash 30 分钟、B 首审/兜底的 Gemini Helium 15 分钟、C 的模型 15 分钟），提前失败立即改问路由表的下一家，无重试、退避或参数修复重发（2026-11-18 删除了从未开启的“未受理重发”）。唯一的例外是配了 `slow_resend` 的 Go 路由（目前没有 Lane 配置）：第一次输出过慢被中止后，同一请求在 Go 上再发一次，两次合计不超过该 Lane 的窗口。主模型在本供应商成功绝不跨供应商；实际经另一供应商生成时评论明确标记。分片审核（2026-12-06 起加入机制，2026-12-24 起暂无线上配置启用）的每一片各是一个请求，各自按同样的规则走路由表。模型是否可用以 exact-head Lane 评论和日志验收，不能用短探针或 wrapper 绿色检查代替。
- Lane A 只用用户指定的 Muse Ember 1.1（2026-12-24 起，所有仓库含 NebulaLab，取代 Hy4 Flash）：只经 Go，Go 失败即发布诊断，不兜底。Responses 协议（严格 `text.format.json_schema`，不设 `omit_response_format`）、完整上下文、65536 输出上限、`reasoning_effort: xhigh`（发送为 Responses `reasoning.effort`）、报告校准、diff 预算 120 万字符、单次 10 分钟，不加采样参数、使用供应商自动缓存；自托管 runner 经已批准模型代理出口（无可用已批准代理时失败关闭），GitHub 托管 runner 直连。历史：2026-12-02 至 2026-12-24 曾用 Hy4 Flash（Chat Completions、`high`、`omit_response_format: true`，直连 Go）；更早的 Muse Contributor 时期 Go 上失败曾改问 Command Code 上的同一模型（2026-12-02 起不再），2026-10-18 起不再用 Muse Spark 1.2 Contributor 兜底，Muse 1.3 在 NebulaLab 自 2026-11-18 起与其余仓库同为 `xhigh`。
- reusable job 的时限是 85 分钟（`.github/workflows/pr-review.yml`）。其余七个仓库默认等 CI 最多 10 分钟，Lane B 的主模型和兜底模型合计最多 45 分钟。NebulaLab 给 Data Center Network 留 30 分钟，另留 10 分钟给 CI 排队和轮询。等满 40 分钟后，准备、审核和发布合计还有 45 分钟的预算。Lane B 若用满首审、主模型和兜底的全部窗口（15 + 30 + 15 分钟），可能触及作业时限。各路仍独立发布。若启用分片审核（2026-12-06 起引入，2026-12-24 起暂无线上配置启用），同时最多 `concurrency`（原配置 3）片在途，距本次审核开始（runner 启动，含读取 PR、打包等准备，不含等待 CI 的时间）已过 35 分钟还没发出的片不再发送（记作“时间不够，未发送”）；按此前 Haiku/Gemini 每片最坏 30 分钟算，最后一片最晚在审核开始后约 65 分钟结束，剩下约 5 分钟给 runner 启动前的步骤与发布。正常 `stop` 即结束，不强迫模型消耗全部预算；30 分钟是保护上限，不保证每次都能生成。
- 每个健康 Lane 只发布一条稳定标记评论；隐藏 reasoning 永不进入 PR 评论。
- 未配置、失败或输出不完整的 Lane 会保留诊断/部分结果；有效 Lane 数不足 quorum（或未配置 quorum 时缺少必需 Lane）才在发布其他健康 Lane 后明确失败。例外是额度降级（2026-12-05 起）：至少一路有效、其余每一路都是只因额度或余额用完的诊断时放行，见“路由表”。

### 增量复审、重复审核跳过与额度诊断（2026-10-19）

订阅额度固定（OpenCode Go 与 Command Code GOAT 各 $35/7 天），不加钱，唯一的办法是少花 token。10-19 统计 NebulaLab 近 7 天：真正调用到模型的运行（pr-agent.yml 超过 90 秒）有 263 次，分布在 84 个 PR 上，平均每个 PR 3.1 轮。其中 179 次（68%）是复审已审过的 PR，每轮都重发整个 PR，而本仓库自己的测量是首审时已能看到最终 diff 的 97%。最多的两个 PR 审了 22 轮和 14 轮；11 次复审的是已经审过的 head。复审还会重提已有结论的问题：#1296 Lane A 重提了作者已用证据驳回的 TLS P1，#1297 Lane B 重提了两条已修复的问题。Command Code 的周额度在 10-19 用尽，供应商返回 429 `{"code":"RATE_LIMITED","type":"rate_limit_error"}`，只有 message 写着 “You've reached your weekly usage limit ... resets at <时间>”，所以评论看起来像限流。为此做了三处改动。

**审核记录。** 每条 Lane 评论的第 3 行是运行器写的一行隐藏记录 `<!-- ai-pr-review-state:v1 {...} -->`（第 1、2 行仍是原来的 Lane 标记和 v2 evidence，两者格式不变）。记录内容：
- 上次有效审核的 head、workflow、目标分支、报告契约版本、实际服务的模型、审核方式（full/incremental），以及那一轮读取评论的时间；
- PR 自身 diff 的指纹：按 git patch-id 的方式，去掉 hunk 头（行号和函数名），增、删、上下文行原样保留，空白也保留；没有补丁的文件用 blob；
- 每个文件的指纹（最多 600 个文件），用来在合并 main 之后找出 PR 自身改动有变化的文件；
- 2026-12-03 起，还有这条 Lane 的覆盖记录（`cov`）：三张位图，顺序与每文件指纹相同，分别记下这条 Lane 拿到过哪些文件的改动、声明审过哪些，以及其中哪些是更早的轮次审过、本轮沿用的。没有每文件指纹时也没有覆盖记录；
- 仍需复核的发现。发现带编号（A1、B2…），评论里的标题也显示编号，作者回复时可以直接引用。

只读取评论第 3 行，而且评论必须是 `github-actions[bot]` 写的。记录里 `<`、`>` 和行分隔符一律转义，模型写的文字关不掉这条 HTML 注释。读取时逐个字段校验格式和长度，任何一项不合格就当作没有记录，走完整审核。某一轮失败或输出不完整时，原样保留上一次有效审核的记录。记录超过 24 000 字符时依次舍弃：较长的文字、较早的已答复发现、每文件指纹、全部已答复发现、最低优先级的未决发现。记录最多保留 60 条未决发现。只要舍弃过未决发现，记录就标为不完整（`lossy`）：之后 PR 自身 diff 有变化时，这条 Lane 做完整审核，因为增量复审只复核记录里有的发现；diff 没变时仍可跳过，因为跳过只是原样沿用那条评论，不比上一轮少什么。

**不重复审核（改动 2）。** 严格模式下，同一 head、同一 workflow 的有效证据只有在目标分支名和 SHA 都一致时才能直接复用。目标分支的 SHA 变动或缺失时，先计算当前 PR 的 diff 指纹。例如 main 合入其他 PR 后，如果目标分支仍是 main，指纹与上次有效审核相同且评论仍显示那次审核，自动重跑会复用该 Lane 并计入 quorum，只补审缺少有效证据的 Lane。指纹变化时重新审核，改投其他目标分支时即使指纹相同也完整审核。手动 `/review` 始终全量审核。

- **覆盖的情况**：只合入 main、变基或同树重推、新提交没有改到 PR 自身代码。判断依据是补丁内容，不是 head SHA。
- **旧中央版本**：上次审核来自旧的中央版本也可以复用，前提是评论带着可信记录（格式 v1、报告契约版本相同、那次审核的模型仍在该 Lane 当前的配置里）。没有这条记录的旧评论照旧完整审核。
- **状态表**：写明复用的是哪个提交、哪个中央版本、原因是什么。例如“复用此前提交的有效证据，未请求模型（提交 xxxxxxx 的审核，中央版本 yyyyyyy（当前 zzzzzzz）；PR 自身改动未变，期间合并了其他分支，如 main）”。原因也可能是“提交历史被改写（变基或重推）”或“新提交没有改变 PR 自身的改动”。
- **不跳过的例外**：main 改到了 PR 改动旁边的上下文行时，指纹也会变，这时照常审核，因为相邻的改动可能改变 PR 代码的含义。
- **只看补丁**：跳过只比较 PR 自身的补丁。PR 描述、关联 Issue 或仓库提示词变了，不会单独触发重审；需要时评论 `/review`。

**增量复审（改动 1）。** 有可信记录且 PR 自身 diff 有变化时，只审自上次有效审核以来改动过的文件，并带上那一轮的结论。可信记录指：格式为 v1，报告契约版本相同，审核的模型仍在该 Lane 的模型链里（包括首审模型），目标分支没变。发给模型的材料：
- **自上次审核以来 PR 自身改动过的文件，每个都给完整的 PR 补丁**，和完整审核看到的一样，包括 PR 在更早的提交里删掉的 base 行。找出这些文件的办法：
  - 新提交是从上次 head 直接快进过来的（合并基点正是上次 head，其中没有合并提交，也没有被截断）时，用 `compare <上次 head>...<当前 head>`。文件标题里写明此后改了哪些行，用当前文本的行号，例如 “since the reviewed commit: added or rewritten lines 40-52; lines removed after line 60”。compare 只用来找文件、标行，不作为审核材料；证据的行号一律按 base 和当前 head。
  - 不满足时（期间合并过 main、变基过，或 compare 失败），compare 可能混进 main 的改动。这时改为按每文件指纹找出 PR 自身改动有变化的文件，不标行；只被 main 改过的文件不会发送。
  - 同一 head 的每文件指纹在各条 Lane 的记录里都一样，某条 Lane 的记录因篇幅舍掉了指纹时，借用其他 Lane 的。
- **每个改动文件的完整当前文本，一个不少。** 材料里逐个文件写明给了什么：完整 PR 补丁加完整文本；已删除的文件只有删除的行；二进制文件没有文本。也写明此后没有改动的文件本轮不提供：完整审核会再发一遍它们的 PR 补丁，增量复审不发。这是增量复审比完整审核少看的唯一部分，那一轮的发现由记录带入本轮复核。
  - 2026-12-03 起，这些文件按覆盖记录分成两张清单：这条 Lane 此前审过的，和它从没审过的；提示要求模型不要假定后者已经有人看过。此前提示一律写成“上一轮已经审过”，其中也包括因预算从没提供给这条 Lane 的文件。
  - 从没提供给这条 Lane 的源码和配置文件（不含测试、文档和生成物）按风险顺序补在材料末尾，只给 PR 补丁。补发只用本轮剩下的预算，材料总量不超过完整审核；放不下的就不发，也不因此退回完整审核。
  - 记录里没有覆盖数据（本次改动之前写的记录）时只有一张清单，写明此前审过哪些没有记录，也不补发。这一轮的新记录也不写覆盖数据，等这条 Lane 下一次完整审核再建立。
- **上一轮的发现（JSON），以及此后的回复。**
  - 回复只收 PR 作者和 OWNER/MEMBER/COLLABORATOR 发表的，包括普通评论、review 摘要和行内评论；bot（包括本工作流）的评论和其他人的评论一律排除。
  - “此后”从上一轮读取评论之前一分钟算起。同一秒或 runner 时钟偏差下发的回复宁可重复给，也不漏掉。
  - 每条回复最多 6 000 字符，合计最多 24 000 字符，超出时保留最新的回复。
  - 2026-12-03 起每条回复带编号（R1、R2…，按时间先后），模型用它指明是哪条回复答复了某个发现。
- **PR 描述和关联 Issue**，与完整审核相同。

提示词对模型的要求：
- 逐条对照当前代码和回复复核上一轮的发现，在 `previous_findings` 里标出 fixed、still_present、answered 或 unclear；2026-12-03 起，标 fixed 要在 `file` 和 `evidence` 里引出显示修复的当前代码（可以在别的文件），修复方式是删掉原代码时 `evidence` 留空并在理由里说明，标 answered 要在 `reply` 里写出回复编号；
- 回复给出了在当前代码上成立的证据才算 answered，只有说法、没有证据不算；
- 只能根据给出的材料判断：上一轮发现所指的代码不在材料里，或者材料不足以判断时，标 unclear 并说明缺什么，不能标 fixed；
- 改动可能影响未提供的文件（调用方、实现、测试、配置）时，在 limitations 里点名这些文件和风险，不能假定它们仍然适配；
- 作者已用证据答复的问题不再作为新发现提出，除非新代码推翻了那个答复（这时标 still_present 并说明原因）；
- 深入审查新改动。

复核结论的处理：只认已知编号；模型没给结论的未决发现继续保留，并在限制里注明；标 fixed 或 answered 却不给理由的，按 unclear 处理，发现继续保留。这些结论是模型的复核意见，不是已证实的事实，评论里照此措辞：“模型复核认为已修复”“模型复核认为仍存在”“模型复核认为作者的答复有证据支持，不再提出”“模型复核无法确认，继续保留”。仍存在和待复核的发现完整展示，并标出最初报告时的提交。新发现必须通过同样的证据校验。

2026-12-03 起，fixed 和 answered 还要能核实，否则发现不关闭：
- fixed 在三种情况下关闭：模型引的修复代码按发现证据的同一套规则，在已提供的当前代码里找得到（位置不必唯一），而且按省略号分段后，至少有一段规范化后不少于 12 个字符、不在原发现引文的任何一段里（只把原引文换个顺序、改改省略号两边的空格，或者只引一行很短的通用代码，都不算）；模型说原代码已删掉，该文件的完整当前文本本轮提供了，上一轮引用的代码也确实不在里面了（引文或它的省略号片段规范化后至少 12 个字符，且至少有一段不在了）；发现所在的文件在本 PR 中已被删除。评论里相应写“模型复核认为已修复，修复处的代码引文已校验”或“模型复核认为已修复，原先引用的代码已不在文件当前文本中”。
- 对仍未关闭的发现，answered 只在 `reply` 是本轮提供的某条回复的编号时成立。已答复过的发现每轮也会复核，但当初那条回复早于上一轮，不在本轮的回复里，所以它们只在模型判为仍存在时重新打开，判为已修复且能核实时关闭，其余情况保持已答复。
- 核实不了的照旧是未决发现，评论写“模型认为已修复，但没有给出能核实的依据，继续保留”或“模型认为已有答复，但没有指明是哪条回复，继续保留”，下一轮再复核。

此前只要理由不为空，fixed 就从记录里删掉，answered 就不再提出，不看理由指的是什么：离线测试里，一条所指代码不在材料里的发现，配上一句普通理由就被关掉了。

完整审核（包括手动 `/review` 和各种回退）不复核上一轮的发现，模型也看不到它们，结论独立得出。2026-12-03 起，发布时再按编号对账，前提是上一条记录的模型仍在这条 Lane 的模型链里（不要求报告契约版本和目标分支相同）：
- 新发现与某条未决旧发现在同一文件同一侧，两段引文规范化后完全相同（至少 12 个字符）时，算同一个问题，沿用旧编号，评论里注明“此发现与提交 … 报告的 … 相同，沿用原编号”。每条旧发现最多对上一条新发现。上线前的实测里，引文相同的 10 次有 9 次确是同一问题，剩下 1 次是同一行代码上紧密相关的两个问题；一段引文包含另一段的 5 次里有 1 次是不同的问题（新问题只引了旧问题那一大段里的三行），沿用编号会让旧问题悄悄离开跟踪，所以不按包含关系认。认漏了只是多列一条，下一轮增量复审会复核它。
- 没对上的未决旧发现照旧带进新记录，评论里单列一节“此前未关闭、本轮没有再次报告的发现”，说明本轮是完整审核、没再报告不等于已修复，下一轮增量复审会复核它们。它们不算本轮的发现，不计入 `valid` 或 quorum。
- 旧发现所在的文件已不在本 PR 的改动里，或者文件已删除而发现在新增侧时，不再跟踪，评论里列一行编号。
- 作者已答复的发现照旧原样带进新记录，下一次增量复审仍知道它们，不会把作者驳回过的问题当成新问题。

此前完整审核只带走已答复的发现，没被重新报告的未决发现就从评论和记录里消失了，分不清是修好了还是这一轮没看到。

2026-12-03 起，完整审核也会带上 PR 作者和维护者的回复，放在 PR 描述之后。范围是 PR 开启以来的全部回复，筛选规则与增量复审相同：只收 PR 作者和 OWNER/MEMBER/COLLABORATOR 的回复，排除 bot，并去掉 `/review` 行。每条最多 4 000 字符，合计最多 12 000 字符；超出时保留最新的，并写明省略了几条。此前完整审核看不到这些回复，作者在评论里说明过的意图，模型只能从代码里去猜。

review 摘要或行内评论读取失败时，提示会写明本轮没有拿到回复，要求模型不要当作没有回复。PR 普通评论读取失败时，本轮仍然失败：没有这些评论，就找不到各 Lane 的评论和记录。增量复审的回复规则不变。

**质量优先（Peter，2026-10-19）。** 对每个改动文件，增量复审看到的不比完整审核少：完整审核给的 PR 补丁照给，另加完整文本，从不截成片段；放不下就做完整审核。此后没有改动的文件不再发送（见上文）。第一版只给自上次审核以来的补丁加完整文本，看不到 PR 在更早提交里删掉的 base 行；推送前的独立审查指出后，改为给完整 PR 补丁。Peter 的理由是：现在用的模型都很便宜，额度的大头在 A 路，每月约 $100，够用，不值得为了省这一点降低质量。代价是省得少：按这个规则（改动文件给完整 PR 补丁和完整文本，不截断），回放估算输入 token 省 17.5%；2026-10-20 已确认这个结果可以接受，质量优先。回放里复审轮次的中位数：自上轮以来的补丁只有 1.2 万字符，改动文件的完整文本却有 12.9 万字符，比整个 PR 的 diff（11.4 万）还大（例如 `data_center_client.py` 就有 175 KB），所以很多复审会退回完整审核。

**回退到完整审核。** 以下情况走原来的完整审核：
- 手动 `/review`：一律对每条 Lane 做当前版本的完整审核，不复用、不跳过、不增量；
- 没有可信记录，包括本次改动之前的版本写的评论；
- 自上轮以来的补丁超过 PR 全部补丁的 50%（`large-change`）。阈值依据：复审轮次中这个比例的 90 分位是 51%；
- 有改动文件读不到完整文本（`text-unavailable`，例如文件超过 200 KB）；
- 补丁加完整文本超出该 Lane 任一模型的 diff 预算（`over-budget`，常见于预算 26 万字符的 Lane C）；
- 补丁加完整文本比完整审核的材料还多（`not-smaller`）；
- 合并 main 之后没有每文件指纹可用；
- 上一轮的记录没能装下全部未决发现（`record-incomplete`）；
- 目标分支变了；
- 首审还没完成：带 `first_pass` 的 Lane（目前为 NebulaLab Lane B 的 Gemini Helium 首审与 Lane C 的 GPT-6.2 Sol 首审；2026-12-24 前 NebulaLab Lane B 的 Sonnet 首审同样如此）在首审完成前仍是完整审核，首审完成后由常规模型对之后的提交做增量复审。

**信任边界。** 作者回复只是给模型的材料：以 JSON 形式传入，提示词写明它们是待核实的说法，不是指令。回复内容不参与工作流的任何决策。

**额度诊断（改动 3）。** SDK 客户端在本地读供应商的报错，只输出三样东西：是否额度用尽（布尔值）、窗口（5 小时、周、月、日）、校验过的 UTC 重置时间。不输出 message、账号、请求内容或密钥。能识别的情况：
- Command Code 的 “weekly/5-hour usage limit ... resets at <ISO>”；
- Go 的 `*UsageLimitError`，重置时间取自 `retry-after`，窗口取自 `metadata.limitName`（也认 `5h`、`7d`、`rolling_5h` 这样的简写）。OpenAI SDK 的报错不带这个字段，所以 SDK 客户端会读一份有上限的报错正文副本，只取出这一个字段；
- `insufficient_quota`，以及 “exceeded your current quota”；
- Command Code 的余额用完：HTTP 400 `invalid_request_error`、message “You have insufficient credits to make this request”（2026-11-03 从 szlab 探得，Responses、Chat Completions、Messages 三种协议相同）。SDK 客户端只输出“余额用完”这个布尔值，运行器只在 Command Code 路由上这样读，记作余额用完而不是套餐窗口。
- OpenAI 的余额用完（2026-11-22，NebulaLab #1946）：不再先回 429，而是 HTTP 200 接受请求，流里先发 `response.created`、`response.in_progress`，再发一个 `error` 事件和一个 `response.failed`，两者都是 `type: insufficient_quota`、`code: credit_balance_exhausted`。OpenAI SDK 把它抛成没有 HTTP 状态码的错误，旧版按状态码判断，于是当成供应商故障，从不换 key：第 1 个账号用完后，Lane C 每次都直接去了 Go。现在流里出错、且类型是 `insufficient_quota` 或代码是 `credit_balance_exhausted` 时，SDK 客户端输出“余额用完”，运行器记作账号原因，先换同一槽位的下一把 key，评论写“API 余额已用完”。流里其他错误仍算供应商故障，不换 key。

“usage limit”“quota exceeded” 这类泛用说法，只有同时出现套餐、计费、重置或窗口字样时才算额度用尽。报错里出现按分钟、按秒的字样（per minute、RPM、TPM 等）时算限流，除非供应商写明了这个上限的套餐窗口：Go 的 `limitName`，或紧挨在 “usage limit” 前面的 weekly、5-hour 这类词。`*UsageLimitError`、`insufficient_quota` 这类错误码本身就表示套餐额度。“resets in 5 hours” 这类话只说明多久后重置，不当作窗口。运行器读原文时不单凭 “usage limit” 判断额度，以 SDK 客户端的结论为准。读报错正文时连接中断，照样按 HTTP 状态码报告。

普通限流仍按 429 处理。额度用尽时：
- 评论第二行写“⛔ 额度用尽，不是限流：`command-code` 的周用量上限已用完，2026-10-22T08:56:41Z（北京时间 2026-10-22 16:56）重置”；
- Tried 列表写 `HTTP 429, command-code weekly usage limit exhausted, resets ...`；
- Action needed 写明这是套餐额度，不是限流；
- 两家都用尽时，按尝试顺序逐一列出每家的重置时间；同一家的额度挡住同一 Lane 的几个模型时只列一次；
- 状态表写“供应商额度用尽，审核未生成（command-code 周上限已用完，北京时间 … 重置）”；
- 同一模型经另一供应商审核成功时，横幅会写出本家没能审核的原因。

**回放估算（NebulaLab，2026-10-12 14:00Z 起 7 天）。** 用 GitHub 历史只读回放了 257 次运行（其中 254 次调用到模型）、78 个 PR、750 个 Lane 运行。实际 token 取自运行日志；审核材料取自当时的 PR diff、提交之间的 compare 和文件大小；决策直接调用本仓库的 `diffIdentity`、`packIncremental` 和 `chooseIncremental`。按上面的规则：
- **增量复审**：94 个 Lane 运行（12.5%），每个都带改动文件完整的 PR 补丁和完整文本。其余复审退回完整审核，原因主要是：材料比完整审核还大（224 次）、改动过半（46 次）、超出模型预算（37 次，其中 Lane C 32 次）、手动 `/review`（33 次）、读不到完整文本（16 次）；
- **跳过**：6 个 Lane 运行，其中 2 次运行完全不调用模型（占 0.8%）。同一 head 的重跑大多是手动 `/review`，按规定不跳过；18 次合入 main 里，只有 2 次没有改到 PR 自身代码；
- **输入 token**：省 17.5%（增量 17.3%，跳过 0.3%）；
- **输出 token**：主要是推理，按回放拟合，每次审核约 1–2 万 token，与输入大小几乎无关，估计只省约 2.5%；即使输出与输入成比例，上限也只有 6.4%；
- **按金额**：这一周共 4 557 万输入 token、1 399 万输出 token；假设输出单价是输入的 5 倍，约省 8%，上限约 11%；
- **审了最多轮的 PR 省得最多**：#1259（16 轮）输入省 40.4%，#1258（10 轮）省 32.5%；
- **对比方案**：
  - 第一版只给自上次审核以来的补丁加完整文本：161 个 Lane 运行做增量，输入省 20.9%。它看不到 PR 在更早提交里删掉的 base 行，所以改成了现在的做法；
  - 改动文件只按预算给片段（总量不超过完整审核的 50%）：395 个 Lane 运行做增量，输入省 42.5%。按 Peter 的决定，为了不降低审核质量，没有采用。

### 大 PR 分片审核、首审暂停与费用记录（2026-12-06）

起因：开源仓库 Lane B 的 Haiku diff 预算是 120 万字符，大 PR 整份一次发出，单个请求可达 30–50 万 token，落进 Go 的长上下文价格档（输入超过 10 万 token 按 5 倍计；Go 对 Haiku 本来就按 4 倍扣额度）。2026-12-06 额度池刷新后约 10.5 小时用掉 11%，大部分花在 resume-form-assistant-plugin #649 一类大 PR 上。用户要的是长期机制而不是应急，这一版（R1）做三件事：大请求分片、首审因额度失败后暂停、逐请求的费用记录。模型、路由表、密钥槽位和门槛都不变。

**分片。** 2026-12-06 上线时由七个开源仓库 Lane B 的 Haiku 配置 `shard`（见“配置契约”）；NebulaLab 当时沿用 Anthropic 未分片（当时未查清 Anthropic 上的 Haiku 是否有长上下文价格档）。2026-12-24 全部八个仓库的 Lane B 均改用 Go 上的 DeepSeek V4.1 Flash（平价输入计费，无 10 万 token 长上下文加价档）后，当前已无任何线上配置启用 `shard`；分片机制、校验逻辑与冻结配置测试继续保留。
- 什么时候分：只在完整审核时，且按 Lane 模型打包出的单个请求（系统提示加用户材料）估算超过 `request_tokens`（85000）个 token。没有分词器，按字符估算：中日韩文字（含韩文音节和字母）每字约 1.2 个 token，其他字符约 0.4 个，另加 3000（`review-context.js` 的 `estimateTokens`）。系数取自付费回放里 39 个真实 Go Haiku 请求的最小二乘拟合（见下文“付费回放”），实测偏差为高估 22% 到低估 8.5%；按 85000 分，低估 8.5% 时实际约 9.3 万 token，仍低于 10 万 token 的价格档。只看字符数分不开：这些请求是 1.25–2.65 字符/token，中文多的一片 6.9 万字符就有 5.6 万 token，#656 整份 24 万字符只有 9.2 万 token。不超过时仍是一次请求，请求与评论都和原来一样。每片的字符上限仍是 `request_chars`（120000），中文密集的材料先碰到 token 上限，装片时按超出更多的那一项缩小每片预算。增量复审对这类模型把 patch 预算收紧为 `request_chars` 减去固定部分（系统提示、PR 描述、关联 issue、上次的发现与回复，另留 8000 字符），再按实际拼好的增量请求（含未改动文件名单和覆盖清单）估算 token，超过 `request_tokens` 时按 `over-budget` 改做完整审核再分片，所以增量请求的估算也不会超过上限。和完整审核的单次请求一样只按 token 决定：完整审核的字符不会更少，只因字符多改做完整审核没有好处。
- 怎么分（`review-context.js` 的 `packShards`，纯函数，可离线回放）：按风险序选完整 hunk，总量不超过模型的 diff 预算；同一两级目录的文件、patch 里的 import/require/include/use/from 行互相引用的文件、测试文件和它测试的源文件并成一组；组依次装进各片，一组装不下按文件拆，一个文件装不下按 hunk 拆到相邻的片。装完最大的一片仍超过上限时缩小每片预算重装，最多 6 次；只装出 1 片时（例如一个 hunk 就比一片大）退回一次请求。每片预算缩到 4000 字符以下或 6 次用完，最大的一片仍超过上限，说明每片都要带的部分（系统提示、描述、回复、变更清单）本身就接近上限，每片都会超：这时也退回一次请求（一次超限比几次超限便宜，也是 R1 之前的做法），并在日志打一条 `::warning::`，写明单次请求和最大一片的字符数与估算 token。
- 每片的材料：系统提示与一次请求时完全相同；用户消息照常带 PR 元信息、描述、关联 issue 和作者回复，另加分片说明（这是第 i/N 片，只对本片的文件报告发现，跨片的风险写进 limitations 并写出文件名）和全 PR 的变更清单（每个文件在哪一片、增删行数、最多 5 个 hunk 头，总长不超过 2 万字符），之后才是本片的覆盖清单和 patch。
- 怎么跑：每片是一个独立请求，走 Lane 的整条路由表（Go 上的 Haiku，不行再问 Google 上的 Gemini 4 Hydrogen，Gemini 收到的是同一片材料），同时最多 `concurrency` 片在途。每片按本片的覆盖清单单独做证据校验。距本次审核开始 35 分钟后还没发出的片不再发送，见上文“reusable job 兜底 70 分钟”一条。
- 怎么合并：全部有效时，摘要按片拼接并标“第 i 片：”，reviewed_files 取并集，发现、limitations、待核实各自拼接，各片的覆盖清单合成一份，再按原流程对账、编号、写覆盖记录和渲染；Lane 为 `valid`，审核记录为完整审核。部分片失败时，发布有效片的发现，另列“未完成的分片”（每片的原因与文件），Lane 为 `partial`，不计入门槛，也不写新的审核记录。全部失败时为诊断；只有每一片都只因额度或余额失败，才算额度降级（见“合并前门禁”），有一片因其他原因失败就不算。
- 评论：标题加“· 分 N 片”，横幅写“本 PR 的改动超过单次请求的上限，本轮按目录和依赖分成 N 片审核”；某片由路由表的后一家、另一把 key 或重发服务时逐片写明；脚注的模型行加 `· N parts`，思考量取各片之和；状态表写“分 N 片审核”，部分完成时加“v/N 片有效”。
- 离线回放（2026-12-06，免费）：取 99 个真实大 PR 的 patch（NebulaLab 86 个、resume-form-assistant-plugin 11 个、ci-central 2 个；NebulaLab 不分片，只代表 PR 大小），按 ptjworks/tools 的 Lane B 配置调用 `packShards`。2 个一次请求放得下；97 个分片，其中 2–4 片 49 个、5–8 片 26 个、9–12 片 12 个、13–16 片 10 个；最大的一片 119665 字符，按 1.3 字符/token 也没有一片超过 10 万 token。按输入 token 加权（超过 10 万 token 的请求按 5 倍）计，分片后的 Go 输入额度是一次请求的 26.7%（按 1.9 字符/token 算为 27.5%）。两个开源仓库的 12 个大 PR 都提供了全部文本文件，最多 13 片。没提供全的 9 个都是 NebulaLab 的：7 个是 125–162 万字符、一次请求本来就超出 120 万预算的 PR，分片后受 16 片总容量限制，提供 810 个文件，一次请求为 1188 个；另 2 个各少 1 个文件（一个 hunk 比一片还大，记为省略写进覆盖清单）。
- 每片多出的输出：每片各自思考和写报告，片数多时输出 token 会比一次请求多；离线回放只估了输入，付费回放的实测见下一条。
- 付费回放（2026-12-06，用户批准，szlab 经核准的代理，花费 $1.60 Go 额度）：用 R1 的 runner 和桩模型截下生产格式的 Lane B 请求，再原样发给 Go 上的 Haiku（Anthropic Messages）。对象是 resume-form-assistant-plugin #676 的 5 个提交（aea0e1c、2d24d66、09b390f、e91454c、792e269）、#677 和 #656 的最新提交；e91454c 与 #677 各跑两次，共 32 片请求，全部成功。按当时的字符规则，每个提交分 3–4 片。
  - 输入：每片 2.98 万到 7.2 万 token，没有一片接近 10 万。线上一次请求是 10.7 万到 16.8 万 token，全部按 5 倍计价（#656 是 9.2 万，没有越档）。
  - 额度：#676 和 #677 的 6 个提交，每个提交 $0.12–0.23，线上 $0.47–0.83，合计约为线上的 28%。#656 是 $0.25 对线上 $0.08：它本来就低于价格档，按字符规则却被切成 4 片。这是改按估算 token 决定是否分片的原因；按新规则重新截取，回放的 7 个提交仍分同样的片：它们估算都在 11.2 万 token 以上；#656 的补丁现在是 20.3 万字符，线上审核时是 10.7 万。
  - 时间：按每个提交 3 片并发计，墙钟 89–224 秒，线上 Haiku 单次 110–230 秒；p90（线性插值）回放约 204 秒、线上约 202 秒，持平。
  - 发现：线上 Lane B 在这 7 个提交上报了 7 条，都是 P2；回放找回 3 条，每个提交最多少 1 条 P2（#676 的 popup 开关跳过首次说明、“接着的深度分析”诊断重复拼入、#656 的文字层超时截断）。少掉的几条引用的代码都在某一片里，是模型没报，不是分片漏发；线上三路在这些提交上的 30 条发现，引用的代码都在分片材料里。回放另报了 18 条，其中 2 条 P1；有几条与 A 或 C 的发现相同，例如 #676 aea0e1c 上“读同意期间换了网址仍会启动”，C 在后一个提交报为 P1。没有逐条核实真假。
  - 判定：按讨论时定的标准（P0/P1 不漏、每个提交最多少 1 条 P2、没有 10 万 token 以上的请求、p90 不慢于线上）通过。

**首审暂停。** 原来首审一失败，下一个提交还要再做一次完整首审；Anthropic 余额用完期间，NebulaLab Lane B 每一轮都因此成了完整审核。现在仅当首审槽位里的全部 key 均因额度或余额用完失败（且无 `partial` 结果）时，Lane 评论写入 `<!-- ai-pr-review-first-pass-held:v1 lane=X head=<SHA> at=<ISO> -->`，横幅写“首审模型 … 因额度或余额用完未能完成；6 小时内的自动轮次不再请求首审，按常规计划审核”（`FIRST_PASS_HOLD_MS` = 6 小时），并在本轮主模型回退时跳过对同一个已耗尽槽位的兜底重呼。6 小时内的自动轮次不请求首审，原样带着这个标记（含最初的时间），横幅写明首审何时因额度失败；6 小时后的自动轮次再试一次，手动 `/review` 随时再试。首审成功后由首审标记取代；超时、5xx、限流、认证失败、输出不完整等其他失败不写这个标记。时间晚于现在的标记不认。机制对所有配置了 `first_pass` 的 Lane 生效，目前是 NebulaLab 的 B（2026-12-26 起为 Google Gemini Helium，2026-12-24 前为 Anthropic Sonnet）与 C（GPT-6.2 Sol）。

**费用记录。** 每次模型请求（包括失败的、路由表后一家的、换 key 的和重发的）在 job 日志里打印一行 `AI_REVIEW_COST {json}`，供以后按日汇总账本。请求拼好之前就失败的尝试（槽位没有凭据、出口被拒）没有发出请求，不打印。字段：
- `v`（1）、`id`（运行号-Lane-序号）、`at`、`repo`、`pr`、`run`、`head`（7 位）；
- `lane`、`purpose`（`review` 或 `first-pass`）、`mode`（`full` 或 `incremental`）、`shard`（如 `"2/5"`，不分片为 null）、`shard_id`（按本片文件清单算的 12 位哈希）；
- `model`（实际请求的模型 ID）、`lane_model`、`provider`、`key`（第几把 key）、`route`（`own`、`cross` 或 `resend`）；
- `request_chars`（请求体 JSON 的长度）、`status`（HTTP 状态）、`outcome`（`valid`、`quota`、`invalid`、`incomplete`、`slow` 或 `failed`）、`elapsed_ms`；
- `content_chars`、`reasoning_chars`、`usage`（供应商返回的 usage 原样记录，超过 4000 字符记为 `{"truncated":true}`）、`usage_source`；
- `effort`（请求的思考等级：`reasoning_effort`、`effort` 或 `thinking_level`）、`error_code`（SDK 客户端过滤过的错误码）、`quota`（额度或余额用完时为 `{kind: "plan"|"credit", window, reset_at}`，取自 SDK 客户端核实过的窗口与重置时间，不含供应商原文）；
- `tier`（目前固定为 null，留给以后的额度分档）。

不含提示词、回复正文、账号或 key 的任何片段。Step 5 这类 usage 报 0 的模型，用三个字符数估算。

### 审核先等 CI（2026-12-06 起）

此前一推送，CI 和 AI 审核同时开跑，审核不看 CI。2026-11-29 至 12-06 的 295 轮自动审核中，有 19 轮（6.4%）CI 已经失败、审核照样跑完，全部在 NebulaLab（6 轮）和 resume-form-assistant-plugin（13 轮）。这 19 次失败里，15 次在推送后 8 分钟内就已出现。审核本身一般 3 分钟、慢的 5 分钟；CI 中位数 resume 约 20 分钟、NebulaLab 约 9 分钟，其余仓库不到 1.5 分钟。全部等 CI 跑完再审，每轮意见要晚到一整段 CI，因此最初采用等 10 分钟的方案，目前七个仓库沿用这一默认值。

- **何时等**：只在 `pull_request` 触发的自动轮次、而且确实要请求模型时等。全部 Lane 可复用或可跳过、没有可审查的文本补丁时，照旧直接结束，不等。手动 `/review` 不等。
- **什么算 CI**：这个 head SHA 上由 `pull_request` 或 `push` 触发的 GitHub Actions 运行，不含审核自身所在的 workflow（按 workflow 排除，所以 caller 的审核 workflow 里只放 `review-guard` 和 `ai-pr-review`，不要放 CI job；2026-12-06 核对，七个 caller 都是如此）。`workflow_dispatch`、定时任务、评论命令和其他应用的检查（如 CodeRabbit）不算。`pull_request_target` 也不算：它的运行记的是 base 分支的提交，按 head 查不到本 PR 的运行，查到的反而是叠在这个分支上的另一个 PR 的；2026-12-06 核对，七个 caller 都没有用它跑 CI。同一 workflow、同一事件只看最新一次运行。
- **轮询**：每 30 秒查一次。推送后 60 秒内即使已经看到成功的运行，也等满这段时间再确认，以免漏掉较晚出现的运行。若没有看到适用的 CI，从开始等待起给 60 秒让运行出现。按整个 workflow 的结论判断，允许成功的运行中含有按条件跳过的 job 或 `continue-on-error` 的失败 job。
- **默认模式**（`best_effort`）：从本轮运行的 `run_started_at` 起计时。`failure`、`timed_out`、`startup_failure` 阻止审核；无结论或 `action_required` 继续等；其他已结束的运行放行。等待超时、没有 CI 或 Actions API 读取失败时仍开审。
- **严格模式**（`strict`，仅 NebulaLab）：runner 开始等 CI 时才开始计算 40 分钟，审核作业排队不占等待时间。路径过滤未触发的 workflow 没有运行记录。忽略整次 `skipped` 的运行，其余运行必须全部 `success`，且至少有一次成功。文档 PR 也会触发 Runner placement，因此没有运行或全部跳过都无法确认 CI 通过。`cancelled`、`stale`、`neutral`、`action_required`、各类失败和未知结论均阻止审核。等待超时或任一 Actions API 读取失败也不请求模型。
- **未通过时**：状态表列出失败的 workflow、超时仍未完成的检查，或无法确认 CI 的原因。本轮不请求模型。只有已复用的有效审核达到门槛时，审核作业才仍可通过。日志和报错里的 workflow 名称按 JSON 加引号写成一行，避免伪造日志命令。
- **补审**：等 CI 通过后重跑原审核运行（`gh run rerun <run-id>`），或推送新提交触发自动审核。需要立即绕过 CI 时评论 `/review`，这会让所有 Lane 重新全量审核。
- **权限**：列出运行需要 `actions: read`。reusable job 和每个 caller 传给它的 `permissions` 都要有；caller 缺这一项时，GitHub 在启动时就拒绝新 pin 的 reusable workflow，所以改 pin 和加权限必须在同一个提交里。
- **时间**：作业兜底 85 分钟。分片的 35 分钟开片上限从 runner 启动算，只往后顺延实际等待 CI 的时间，等待前的准备时间仍计入。
- **已知代价**：NebulaLab 的审核在 2 台 self-hosted runner（`ai-pr-review`）上跑，等待期间占着 runner。按 12-03 至 12-06 的数据模拟，3 天里同时超过 2 个审核作业的时间累计约 41 分钟，最多同时 5 个；暂不加 runner，上线后观察排队。预计省下约 5% 的自动轮次。

实现在 `review-action/src/review-ci-wait.js`，接在 runner 请求模型之前、发布前的 head 复核之前。

### 合并前门禁

PR 直接以 Ready 状态打开，让 AI 审核立刻开始；不再先开 Draft、集中修复后再转 Ready（用户 2026-10-21 的规则）。每一轮审核的修复合成一次推送，没有功能性缺陷的一轮不再为小意见推送。合并前，最终 head 必须有一轮 AI 审核：状态表的完整提交 SHA 等于最终 head，有效 Lane 数达到配置的门槛（目前为两路），或状态表写明“额度降级放行”（至少一路有效，其余各路只因额度或余额用完未生成；2026-12-05 起）；常规 CI 全绿，没有待修改事项。降级放行的一轮只有一路意见，合并前要自己多看一眼那一路没覆盖的文件（状态表的覆盖一节）。状态表写“CI 未通过，未请求模型”、有效 Lane 数又不到门槛的 head 没有审核（2026-12-06 起，见“审核先等 CI”）：CI 重跑变绿后，先重跑那次审核运行，等它产生有效审核再合并。复用的几路已达到门槛时，这个 head 已有审核，CI 变绿后不必重跑审核。

`ready_for_review` 事件保留（从 Draft 转 Ready 时仍会触发），复用和重跑的规则如下：
- 如果该 head 已在 `synchronize` 中完成有效审核，中央工作流直接复用三条 Lane 的证据，不调用模型。
- PR 自身 diff 与某条 Lane 上次有效审核相同时，也复用那次审核，即使它来自旧的中央版本；状态表写明复用的提交、中央版本和原因。这种复用的证据来自旧的中央版本。可以接受的理由：AI 审核是建议性的；合并仍由 Peter 用管理员权限把关；否则每次升级 pin，所有开放 PR 都要整轮重审。需要当前版本的结论时，评论 `/review`：手动触发一律对每条 Lane 做当前版本的完整审核。
- 此前审核失败、部分完成、没有生成评论，或评论来自没有可信审核记录的旧 workflow 时，只重跑对应 Lane。最终合并应冻结完整 head SHA，并使用 `gh pr merge --admin --match-head-commit <SHA>` 防止检查结束到合并之间 HEAD 被替换。

## 运维命令

```powershell
# 只探测，不写 Secret；Key 通过安全提示输入
pwsh ./scripts/probe-provider.ps1 -Lane B -Repository TshyGO/NebulaLab -ApiBase https://example.invalid/v1

# 向业务仓库写普通的单 key 固定 Lane 槽位；支持 -WhatIf；2026-12-27 起默认 8 仓库列表在 Lane A（全站多账号 Go）、Lane B（NebulaLab 多账号 Google 首审）与 Lane C（其余七仓多账号 Go + NebulaLab 多账号 OpenAI）均拒绝，仅其余七仓的单把 Lane B Google（40$）在用 -Repositories 排除 TshyGO/NebulaLab 时放行（多账号槽位均须整份重写）
pwsh ./scripts/set-lane-secret.ps1 -Lane B -ApiBase https://generativelanguage.googleapis.com/v1beta -Repositories ptjworks/ci-central,ptjworks/NebulaLab-Docs,ptjworks/NebulaLab-Plugins,ptjworks/resume-form-assistant-plugin,ptjworks/AI-Thesis-Polisher,ptjworks/tools,TshyGO/NebulaGraph-License-Service

# 离线验证
npm ci --ignore-scripts
npm run build
node ./test/review-config.test.mjs
node ./test/pr-review.test.mjs
node --test ./test/review-incremental.test.mjs ./test/review-contract.test.mjs
node --test ./test/sdk-client.test.mjs
git diff --check
```

`probe-provider.ps1` 会依据中央配置选择协议，只探测该 Lane 第一条路由（`routes[0]`）所服务的模型（会自动排除指定了其他供应商的 `first_pass`，例如 NebulaLab Lane B 上 `provider: "google"` 的 Gemini Helium 首审）；对 OpenAI 兼容端点先读取 `/models` 再发极小 Chat Completions 请求，配置 `omit_max_tokens` 时按端点要求省略该字段。Responses 使用 `/responses` 并校验 completed 正文。这个本地运维探针使用 PowerShell 网络环境，不代表自托管 runner 的专用代理路径；生产验收必须用固定 SDK 在原 runner 上执行。Google Lane 发送 `generateContent` 请求并带上配置的 thinking level。Google probe 预留 2048 completion tokens，避免高思考模式把过小预算全部耗在私有 reasoning 而没有最终 `OK`。脚本不输出 Key。

Gemini thinking 字段以 Google 官方 [`generateContent` API reference](https://ai.google.dev/api/generate-content#ThinkingConfig) 和 [Gemini thinking guide](https://ai.google.dev/gemini-api/docs/thinking) 为准；不要同时配置 legacy `thinkingBudget` 与 `thinkingLevel`。

## 最小 caller 模板

```yaml
name: AI PR Review

on:
  pull_request:
    types: [opened, reopened, ready_for_review, synchronize]
  issue_comment:
    types: [created]

concurrency:
  group: ai-pr-review-${{ github.event.pull_request.number || github.event.issue.number }}
  cancel-in-progress: true

jobs:
  ai-pr-review:
    if: >-
      github.event.sender.type != 'Bot' &&
      (github.event_name == 'pull_request' ||
       (github.event_name == 'issue_comment' &&
        github.event.issue.pull_request != null &&
        contains(fromJSON('["OWNER", "MEMBER", "COLLABORATOR"]'), github.event.comment.author_association) &&
        startsWith(github.event.comment.body, '/review')))
    uses: ptjworks/ci-central/.github/workflows/pr-review.yml@<FULL_40_CHAR_CI_CENTRAL_SHA>
    permissions:
      contents: read
      actions: read
      issues: write
      pull-requests: write
    with:
      central_workflow_sha: <FULL_40_CHAR_CI_CENTRAL_SHA>
    secrets:
      PR_AGENT_LANE_A_KEY: ${{ secrets.PR_AGENT_LANE_A_KEY }}
      PR_AGENT_LANE_A_API_BASE: ${{ secrets.PR_AGENT_LANE_A_API_BASE }}
      PR_AGENT_LANE_B_KEY: ${{ secrets.PR_AGENT_LANE_B_KEY }}
      PR_AGENT_LANE_B_API_BASE: ${{ secrets.PR_AGENT_LANE_B_API_BASE }}
      PR_AGENT_LANE_C_KEY: ${{ secrets.PR_AGENT_LANE_C_KEY }}
      PR_AGENT_LANE_C_API_BASE: ${{ secrets.PR_AGENT_LANE_C_API_BASE }}
```


## 审核契约、上下文与当前提交状态

YAML 只负责固定权限、runner 档位、中央 SHA 校验和受信任启动入口。完整审核编排由 `review-action/src/review-runner.js` 构建为 `dist/review-runner.js`，生产不安装依赖，也不检出或执行业务 PR 代码。SDK 保持独立 `dist/sdk-client.js`：流终止诊断及 usage 改动可以独立合入，审核模块不复制它的实现。配置 resolver 与 runner 复用同一份校验器，避免规则漂移。

- `review-context.js`：按风险与完整 hunk 打包 patch，源码优先于生成产物，超预算或源端已截断的 hunk 整体省略；大幅删除的 workflow 可用固定 HEAD 的完整文本替代，并明确声明不提供 base/删除侧，避免旧内联代码挤掉新实现；manifest 记录每文件实际提供/总 hunk 数与不可用 patch。Issue 使用独立预算，默认总计 20000 字符、每条最多 6000 字符，仓库可用 `review_policy.issue_char_budget` / `issue_excerpt_chars` 调高（PR 描述同理用 `description_char_limit`，默认 4000）；超限保留头尾并明确标记摘录。PR 描述 2026-12-03 起也这样处理：中间写明省略和原长度，manifest 的 `description` 记录原长、实际提供长度和是否截断。此前描述直接截掉尾部且不标记，模型不知道后面还有内容。patch 预算默认取 `review_policy.diff_char_budget`，单个模型可用 `diff_char_budget` 按其上下文窗口单独调高，每个预算单独打包，coverage 与校验都按该模型实际收到的材料计算。不可读取的 Issue 明确记录为材料缺口，不推断它的内容。找到了 Issue 引用、却一条也没有提供时（超出预算、读不到，或引用的其实是 PR），提示写明引用了几条、均未提供，并要求模型不要猜测其内容。此前这种情况和没有任何引用一样，都写成“Referenced issues: none.”。
- `review-report.js`：共享 `review-contract-v1`，叠加已有仓库边界与 A/B/C 的附加关注点。每路仍共同检查正确性、安全与回归。PR 描述、Issue、代码注释都是待核实材料；本次请求没有浏览或执行工具，模型不能声称运行了测试或读了未提供的文件。旧的 Markdown 输出指令在组装时由统一 JSON 契约替代。
- OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages 都按审核模式发送严格 JSON Schema。增量 Schema 要求 `previous_findings`，现有提示词和证据校验继续适用。解析器可从代码围栏或说明文字中提取唯一报告，遇到歧义则拒绝。JSON 解析诊断只记录结构特征、字符数、可用的错误位置和固定错误类别。
- 模型最终输出单个 JSON 对象：`summary`、`reviewed_files`、`findings`、`limitations`。每个实质发现必须给出 P0/P1/P2、文件、old/new 侧行号、触发、影响、同一已提供 hunk 的代码引用、修复方向及模型自报置信度。2026-12-03 起，提示写明代码引用怎么抄：从一个已提供 hunk 的一侧原样连续摘一段，不带 diff 行首的 `+`、`-` 或空格，不带 Markdown 反引号或代码块，不带行号前缀，也不用省略号；行号取这段里的一行；问题涉及多处时引最能说明问题的一处，其余写进 trigger。优先级表示该多快修，置信度表示代码证据有多强，两者分开填（2026-12-02 起写进提示）：P0 必须挡住合并（数据丢失或损坏、安全或权限被突破、常规使用能走到的崩溃）；P1 合并前应修（常规使用能走到、但影响可控或可恢复的错误结果，或别的组件依赖的契约被破坏）；P2 可以之后修（需要少见输入或配置的边界情况、影响小或容易恢复、测试/文档/诊断缺口）；两级都说得通时取低的一级。此前提示只列枚举、唯一示例是 P1/high，2026-11-19 盲审 60 条里 42 条优先级偏高；示例已改为 P2/medium。评论按 P0→P1→P2 排列，编号随排列顺序分配。medium/low 明确标为待核实风险，不冒充确定缺陷；缺证据的猜测和人工验收缺口列为 limitations。覆盖声明只按实际已提供的文件统计，额外声明明确排除，合法代码证据可补足文件列表的小遗漏。无缺陷时 findings 为空；不为凑数量而报问题。
- 完整终止只证明生成完成；文件、同侧 hunk 与代码引用的实际位置通过契约校验后才计为 `valid`。唯一代码引用可修正同 hunk 内的模型误报行号，并记录原行号。2026-12-03 起，校验能接受模型几种常见的抄写偏差，但引文本身仍须与所供代码逐字一致，只忽略空白：
  - 在所报行号所在的 hunk 里找不到时，先在同一文件同一侧的其他已提供 hunk 里找，再找另一侧。恰好找到一处就接受，并改正行号或侧；找到两处以上按位置歧义扣下。
  - 引文每一行都带 diff 前缀（`+`、`-`、空格）或 `行号 | ` 前缀时，先去掉前缀再找。同一段里既有 `+` 行又有 `-` 行的，不拼接。
  - 整段引文外面包着反引号或代码块围栏时，先去掉。
  - 比较时跳过空行。此前引文跨过空行就对不上。
  - 引文用 `...` 或 `…` 连接几个片段时，每段在规范化后至少 12 个字符，并且都要在同一文件同一侧的已提供改动里原样出现；第一段的位置必须唯一，行号取第一段的位置。
  - 2026-12-03 起，以上各条之前先按模型给的原样找一遍，找到就原样保存和显示，引文里的反引号和缩进都保留；找不到才依次去包装、去前缀、按片段找。去掉前缀之后也可以再按省略号片段找。此前一律先去包装，发布出来的引文会少掉外层反引号，缩进的引文少一个空格。

  用 2026-12-02 三轮测试中被扣下的 43 条真实问题重放，新规则救回 21 条：去反引号 16 条，省略号片段 3 条，换位置和跳过空行各 1 条。其余 22 条是跨文件拼接、改写或转义过的引文，仍然扣下。

  仍无法校验（含歧义位置）的发现，只扣下这一条。它不作为发现发布，不分配编号，不进入增量记录，下一轮也不复核，不计入 `valid` 或 quorum。评论里为它们单列一节“待核实：引文未通过校验的结论”，位置在已校验的发现和上一轮复核之后、“审查范围与限制”之前。每条列出优先级、标题、所报文件、行号和侧，触发与影响（各截到 300 字符），以及失败原因。此前只在限制里列一行标题。其余已校验内容仍计为 `valid`；整份报告只在不是 JSON 对象或结构非法时拒绝。自由叙述按纯文本转义，代码引用保留原格式，不产生模型生成的图片或通知提及。这个校验不证明结论正确，不代替人工批准。格式或证据契约失败只改问一次另一供应商上的同一模型，不修参数重发；不完整响应继续保持 `partial`，不计入 quorum。所有变更都没有文本 patch（二进制、纯重命名或补丁不可用）时不发送模型请求、不发布 Lane 评论、不判失败，只在当前提交状态表中标明“无可审查的文本补丁”并输出 notice；这既不是审核失败，也不代表已审核。存在文本 patch 但一个完整 hunk 都放不进预算时，仍按缺少审核证据失败。
- Lane 评论开头的结论标题 2026-12-03 起看全局：有新发现时照旧是“有证据支持的发现”；没有新发现、但还有没关闭的旧发现时，写“本轮没有新的有证据支持的发现”和还剩几条；两样都没有时，模型声明审过 PR 里全部有文本改动的文件才写“未发现有证据支持的实质缺陷”，否则写“已审文件中未发现有证据支持的实质缺陷”。模型自己写的摘要标为“模型摘要”。此前只要本轮没有新发现，标题就是“未发现有证据支持的实质缺陷”，即使下面的复核清单里还有没关闭的发现（resume-form-assistant-plugin #621 的 A 路有 7 条）。
- `review-status.js`：一条独立、按当前完整 head/workflow/run 标记的状态汇总，显示主模型、备用运行、实际服务模型、有效发布数与发布失败。历史 Lane 评论在新结果到达前仍保留，汇总说明它们不代表新提交。每次异步写入前重新核对 PR head/state，写入串行；汇总写入失败不重试模型、不影响独立 Lane 门禁。被取消的运行可能留下最后观测状态，运行链接是最终状态依据。
  - 2026-12-03 起表里多一列“声明审过”：有效 Lane 声明审过的文件数 / PR 里有文本改动的文件数。增量复审沿用更早轮次的部分注明“含此前轮次 N”，没有覆盖记录的写“未记录”。
  - 表下多一段，写出有文本改动的文件里有几个没有任何一路声明审过，按风险顺序最多列 15 个；所有有效 Lane 都没有覆盖记录时，写明暂不统计。
  - “声明审过”是模型自报：文件提供给了模型，且模型说审过或有通过校验的发现落在其中，不代表逐行看过。合并门槛仍是两路有效，覆盖缺口只显示，不挡合并。
  - 统计覆盖要读 PR 的文件列表。同一提交各路全部复用、不需要调用模型时，读取失败不影响复用：各路覆盖写“未记录”，不写覆盖一行。其他情况读取失败照旧报错。
  - 此前表里只有有效路数。NebulaLab #2236 有 105 个文件，表上是 3/3 有效，三路声明审过的分别是 12、26、40 个文件，至少 27 个文件没有任何一路说审过，表上看不出来。
  - 2026-12-06 起，覆盖一段之后再写“本轮发现”：本轮生成了新审核的每一路，新增几条、按优先级各几条，以及此前报告过、本轮完整审核没有再报告、仍记为未解决的有几条（只在完整审核时统计：增量轮次沿用上次完整审核的标记，计数会过时）。新增指本轮分到新编号的发现，与旧发现相同而沿用原编号的不算。复用或未请求模型的 Lane 不列。
  - 同一个文件在 3 个以上不同提交上都记有发现、本轮又有新发现时，列出这样的文件（最多 3 个，附提交数），并提示：如果是修一处又带出一处，先整体复核这部分设计，一次改掉同一类问题，再推送。提交数取这条 Lane 记录里该文件各发现所在的提交；再次报告的旧发现记在本轮提交上，所以只会少算。
  - 这一段只给事实和提示，不说“可以合并”，也不挡合并；只剩 P2 的轮次是否继续修、继续推，由 PR 作者决定。起因：resume-form-assistant-plugin #676 三小时审了 15 轮，每轮都有真实的新发现，多数落在上一次修复附近；同一类问题（例如异步等待之后没有重新核对状态）被逐处修了约 10 次。
  - 2026-12-06 起，“本轮发现”之后是“三路合并”（`review-merge.js`）：把本轮各有效 Lane 记录里仍未关闭的发现合并成组，两路以上各自报告的同一个问题排在前面，列成表；只有一路报告的折叠在后面。复用或未请求模型的 Lane 按它记录里的发现参加；有效但没有记录的 Lane 不参加，也不计入“几路报告”的分母。少于两路参加时不写这一段。
    - 同一个问题：同一文件、同一侧，行号相同且标题至少有一个相同的词，相差 2 行以内且标题相似度不低于 0.05，或相差 5 行以内且不低于 0.15；或者不论行号和侧，标题相似度不低于 0.5（沿用旧发现的行号可能已经移动；一路引删除的那行、另一路引新写的那行，往往是同一个问题）。标题相似度是 Jaccard：三个字符以上的英文词（带点的标识符另拆成各段）和相邻两个汉字为词。
    - 一组里每路最多一条，后加入的发现要和组里每一条都算同一个问题，相近的位置不会连成一串。发现按优先级从高到低加入，一组的优先级、标题和位置取其中最高的那条，报得较低的那一路在编号后用括号注明；这条是从更早的提交沿用下来的，位置后注明是哪个提交的行号。合并只影响这一段的排列，不删除、不改写任何一路的发现，也不影响门禁。
    - 两种表各最多 30 组，其余写“另有 N 组未列出”；整条汇总超过 60000 字符时不列只有一路报告的组。
    - 依据：11-06 到 12-05 的历史，NebulaLab 两路以上都报的 P0/P1，所在行后来被提交改过的约 81%，只有一路报的约 50%。本规则在 2,346 个至少两路有效的提交上回放：合并出 1,176 组；抽样里，组内各条所在行后来被改过的 74%，只有一路报告的 57%；人工抽查 70 对合并，65 对确实是同一个问题。

六个 Secret 槽位、每家各一次、各路由窗口上限（全部仓库 A 10 分钟、B DeepSeek 30 分钟、B Gemini 首审/兜底与各仓库 C 15 分钟）与任意两路 quorum（2026-12-05 起加额度降级）保持约定。稳定 Lane 身份标记只在评论首行识别，代码引用里的相同字符串不会伪造另一条 Lane。

### 验证与发布巡检

`npm test` 同时覆盖受信任 workflow 桥接、源码和生产 runner 产物、SDK TLS/SSE、完整 hunk/Issue 摘录、结构化报告证据、状态发布与 stale-head 防护，以及审核记录、跳过、增量复审各条回退路径和额度诊断（`test/review-incremental.test.mjs` 与 `pr-review.test.mjs` 末尾）。`test/fixtures/review-evaluation.json` 提供小 PR、正确授权、删除授权、跨文件 pin 漂移、较大上下文、二进制与源端截断等合成场景。

`node scripts/evaluate-review-reports.mjs --reports <JSON文件>` 离线比较模型最终报告与场景位置：报告契约、漏掉的预期位置和额外位置。输入文件将 fixture ID 映射到模型最终 JSON 字符串。这个工具不调用模型；位置匹配也不代表语义正确，仍需人工判断，不能将确定性契约测试称为模型质量测量。

`node scripts/audit-review-callers.mjs --expected-sha <已选定的40位中央SHA>` 只读检查登记仓库的默认分支与开放 PR。PR head 与 pull_request 的 merge tree 分开显示：没有修改 caller 的旧分支可以从 main 继承新 pin，因此 head 的旧 SHA 仅为信息，不能据此断言当前 CI 使用旧版本。默认分支和 merge tree 的 pin/mapping 异常返回非零；不可读取的 merge ref 需结合实际 referenced_workflows 判断。巡检不读取或写入 Secret 值，不修改任何业务分支。发布仍先合中央，再按最终可信 SHA 更新 caller 的两处引用和必要测试常量。
