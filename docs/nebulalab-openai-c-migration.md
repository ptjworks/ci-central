# NebulaLab Lane C migration

NebulaLab's C runs on OpenAI first, with Go behind it. Since 2026-12-02 no repository
uses Command Code or a paid last resort; since 2026-12-05 every repository's Lane B
falls back to Google (Gemini 4 Hydrogen until 2026-12-26, then upgraded to Gemini Helium);
since 2026-12-24 all eight repositories use DeepSeek V4.1 Flash on OpenCode Go for Lane B
(NebulaLab retired Anthropic API and simplified `key_slots.B` back to plain `["google"]`;
the other seven repositories retired `claude-haiku-5-5` and sharding); since 2026-12-26
(Scheme A rollout) NebulaLab's Lane B uses Gemini Helium on Google as its `first_pass` while
all eight repositories upgrade their Lane B Google fallback from Gemini 4 Hydrogen to Gemini
Helium; and since 2026-12-27 all eight repositories' OpenCode Go slots (15 slots total:
`PR_AGENT_LANE_A_KEY` in all eight repositories plus `PR_AGENT_LANE_C_KEY` in the seven
non-NebulaLab repositories) hold two OpenCode Go keys, one per line, used strictly in order
(primary -> backup on account failure only). No live slot holds a two-provider bundle: each
fixed slot holds one provider (see the end of this page for what was retired or superseded).

| Lane | First pass | Regular review | Later routes |
| --- | --- | --- | --- |
| A | None | Muse Ember 1.1 (xhigh) on Go (A slot, two keys in order; approved proxy on szlab) | None |
| B | Gemini Helium (`gemini-helium`, high, 900 s, 260k diff budget) on Google (B slot, two keys in order, via szlab Mihomo; Sonnet 5.5 on Anthropic retired 2026-12-24) | DeepSeek V4.1 Flash (high, 1800 s window, 1.2M diff budget) on Go (direct on szlab, A slot, two keys in order) | Gemini Helium (`gemini-helium`, high, 900 s, 260k diff budget) on Google (B slot, two keys in order, via szlab Mihomo; skipped in the same round if first pass exhausted all keys' quota) |
| C | GPT-6.2 Sol on OpenAI, high reasoning | GPT-6.1 Terra on OpenAI, high reasoning | GPT-6 Luna high on Go (A slot, two keys in order) |

First-pass models stay on a single configured provider (defaulting to `routes[0]`, or an
explicit `first_pass.provider` present in `lane.routes`, such as `"google"` on NebulaLab
Lane B) and never cross providers. If the first-pass slot holds multiple keys, account
failures fail over sequentially through that slot's keys before falling through to the
regular model chain in the same round. Only a valid first pass records completion; otherwise
the next push tries again, except that when every key in the first-pass slot fails for quota
or balance (and no partial result is kept), the lane writes the 6-hour hold mark
(`FIRST_PASS_HOLD_MS`) and skips redundant re-calls to that same exhausted slot on
`routes[1]` in the same round. Success ends the lane's round, and Round 2 reconciles the
first-pass findings (preserving the folded first-pass report at the bottom of later
comments). Multi-key sequential failover on account failures also applies to cross-provider
fallback routes (`laterRoute`). Existing PRs without a C first-pass marker receive Sol at
their next review (and without a B first-pass marker receive Gemini Helium). A Sol marker or
a historical Terra first-pass marker from the October rollout still records completion, and
its report remains folded on later reviews.

NebulaLab uses GPT-6.2 Sol high for the Lane C first pass and Terra high for subsequent
reviews. The first-pass upgrade from GPT-6.1 Sol honors completed first passes
from the previous model. When Sol cannot produce a usable first pass, the same
round tries Terra on OpenAI before it can cross to Luna. NebulaLab C tries OpenAI first
and only reaches Go if OpenAI cannot produce a usable review. On Lane B, since 2026-12-24
all eight repositories moved their regular model to OpenCode Go (`deepseek-v4.1-flash`,
`openai-chat-completions`, `reasoning_effort: "high"`, `max_output_tokens: 196608`,
`diff_char_budget: 1200000`, `reporting_calibration: true`, strict JSON schema, no `shard`,
1800 s / 30 min window to absorb 1214 slow streams, borrowing Lane A's Go slot), retiring
Anthropic API from NebulaLab Lane B and `claude-haiku-5-5` (with `anthropic-messages`,
`effort`, and `shard`) from the other seven repositories. Since 2026-12-26 (Scheme A,
based on `model-bench-20261226-helium`), NebulaLab Lane B adds Google `gemini-helium`
(`Gemini Helium`, `provider: "google"`, `protocol: "google-generate-content"`,
`thinking_level: "high"`, `max_output_tokens: 65536`, `diff_char_budget: 260000`,
`reporting_calibration: true`, 900 s window) as its `first_pass`, and all eight repositories
upgrade their Lane B Google fallback (`routes[1]`) from `gemini-4-hydrogen` to
`gemini-helium` (`high`, 900 s window, 260,000-char diff budget — same $1.50/$7.50 pricing,
40%+ fewer thinking tokens and faster). In `model-bench-20261226-helium` across 6 real
NebulaLab PRs (410 hunks, 0 omitted) with blinded dual-vendor judging (GPT-6.3 Astra xhigh +
Gemini 4 Neon xhigh), `gemini-helium` at `high` outperformed `deepseek-v4.1-flash` (13 real /
2 false, 86.7% precision, 5 judge-P0/P1, median 124.6 s vs 9 real / 2 false, 81.8% precision,
3 judge-P0/P1, median 393.2 s — 3.2x faster), while `medium` (1 real) and `low` (0 real)
were far weaker; at NebulaLab's December volume (~377–417 first passes/month), first-pass-only
`gemini-helium (high)` costs ~$64–$71/month (~$0.17/call), fitting comfortably inside the
dedicated Google `100$` key without touching the shared `40$` fallback key. All eight
repositories share the exact same Lane A (`muse-ember-1.1` on Go) and Lane B regular/fallback
models (`deepseek-v4.1-flash` on Go -> `gemini-helium` on Google), while NebulaLab adds the
Google `gemini-helium` first pass on Lane B and uses OpenAI on Lane C (the other seven
repositories have no Lane B first pass, require zero Secret changes for the 2026-12-26
Helium upgrade, and review through Go `step-5` on Lane C). `thinking_level` validation now
also accepts `xhigh` alongside `minimal`, `low`, `medium`, and `high`. Historical Terra/medium
acceptance records under `docs/validation/nebulalab-openai-c/` remain unchanged and do not
validate the upgraded model settings.

The 2-of-3 quorum (with quota-degraded pass since 2026-12-05) stays unchanged; every
repository's Lane B uses an 1800 s window for DeepSeek V4.1 Flash on Go and a 900 s
window for Gemini Helium on Google (both NebulaLab's first pass and every repository's
fallback). Self-hosted OpenAI calls use the
approved review proxy; self-hosted Google calls use only the szlab Mihomo egress
(`http://192.168.122.1:17890`); self-hosted Go calls for `deepseek-v4.1-flash` (Lane B,
both `TshyGO/NebulaLab` and `TshyGO/NebulaGraph-License-Service`) go direct because it is
in `DIRECT_GO_MODELS`, while self-hosted Go calls for `muse-ember-1.1` (Lane A) use the
approved review proxy (it is not in `DIRECT_GO_MODELS`; GitHub-hosted runners connect
directly). The runner still keeps the dedicated Taiwan egress rule for Anthropic, though
no live config uses Anthropic. A later route borrows only another slot's key, never another lane's model
(the only model-changing fallback routes are NebulaLab C's `gpt-6-luna` on Go and every
repository's Lane B `gemini-helium` on Google).

## Fixed secret interface

The six GitHub secret names stay fixed. NebulaLab's Lane C
slot (`PR_AGENT_LANE_C_KEY`) holds its two OpenAI keys, one per line, used in order, and
`PR_AGENT_LANE_C_API_BASE` holds the OpenAI base (`https://api.openai.com/v1`). Since
2026-12-24 its Lane B slot (`key_slots.B: ["google"]`) is plain again, and since 2026-12-26
`PR_AGENT_LANE_B_KEY` in `TshyGO/NebulaLab` is a multi-key plain Google slot (one key per
line, used in order): Line 1 holds the dedicated 1Password Dev key
`Google Gemini API - AI Review-100$` (absorbing NebulaLab's normal monthly first-pass volume)
and Line 2 holds the shared key `Google Gemini API - AI Review-40$` (account failover only,
keeping the shared `40$` key untouched for the other seven repositories' fallback).
`PR_AGENT_LANE_B_API_BASE` holds `https://generativelanguage.googleapis.com/v1beta`
(replacing the 2026-12-05 Anthropic+Google version-1 JSON bundle). Since 2026-12-27 Lane A
holds two plain OpenCode Go keys, one per line, used strictly in order (base
`https://opencode.ai/zen/go/v1`): Line 1 holds the primary 1Password Dev key
`OpenCode Go for AI review` (`credential`) and Line 2 holds the backup key
`opencodego for group` (`credential`, `username`: `opencode go-Mao`). NebulaLab's Lane B
(`deepseek-v4.1-flash`) and Lane C fallback (`gpt-6-luna`) both reach Go through the Lane A
slot, just like Lane B in the other seven repositories.
Every parsed key is masked before requests or diagnostics, and logs and PR comments redact
any echoed key values (longest-first, before comment truncation). The slot's providers come
from `key_slots`: one provider means a plain value (single- or multi-line), two mean a bundle
whose providers match exactly.
No live repository currently uses a two-provider JSON bundle, though the bundle parser
and validation remain implemented in the runner and tested on frozen fixtures.
A slot whose format does not match the config disables the lanes that use it without
echoing input. Multiline keys mean separate accounts of one provider,
used in order — for own routes (`ownStage`), first passes, and cross-provider fallback routes
(`laterRoute`), independently per lane.
The other seven repositories (`ptjworks/ci-central`, `ptjworks/NebulaLab-Docs`,
`ptjworks/NebulaLab-Plugins`, `ptjworks/resume-form-assistant-plugin`,
`ptjworks/AI-Thesis-Polisher`, `ptjworks/tools`, `TshyGO/NebulaGraph-License-Service`) hold
the same two OpenCode Go keys in the same Line 1 -> Line 2 order in both Lanes A and C
(15 OpenCode Go slots total across all eight repositories) and keep a single-key Google slot
(`Google Gemini API - AI Review-40$`, base `https://generativelanguage.googleapis.com/v1beta`)
in Lane B, all plain; their Lane B reaches Go through the Lane A slot.

Since 2026-11-10 NebulaLab's OpenAI slot holds two accounts' keys, one per line, used in order like every multi-key slot. Every PR
starts on the first key, so one account's prompt cache serves all of them. The second key
only takes a request the first could not serve for an account reason (quota spent, key
refused, account rate limit), before the lane crosses to Luna. The runner keeps no state
between runs: while the first key is spent, each review gets its immediate refusal first.
OpenAI reports a spent balance inside an accepted stream (HTTP 200, then an `error` event and
`response.failed` with `insufficient_quota` / `credit_balance_exhausted`); the runner reads that
as an account reason too. Before 2026-11-22 it did not, so when the first account ran out that
day, every review went straight to Luna on Go without trying the second key.

Since 2026-12-27 all 15 OpenCode Go slots across all eight repositories follow the exact same
stateless sequential failover semantics: every PR and every commit starts on Key 1
(`OpenCode Go for AI review`), and Key 2 (`opencodego for group`) is never called when Key 1
succeeds (`· key 1/2`). Key 2 is attempted once only when Key 1 explicitly fails for an
account reason: plan quota exhausted (`429 GoUsageLimitError` / `insufficient_quota`),
billing/credit failure (`402`, `billing_error`, `"credit":"exhausted"` — added on 2026-12-27
for both `opencode-go` and `openai`), authentication refused (`401`, `403` auth errors), or
`429` rate limit. Provider-side and non-account failures (`5xx`, `403 RegionError` /
`unsupported_country_region_territory`, timeouts/deadlines, incomplete streams, invalid
report contract) do not switch to Key 2 (Lane B moves directly to Google `gemini-helium`).
Both `ownStage` (Lane A, Lane B Go route, non-NebulaLab Lane C) and `laterRoute`
cross-provider routes (NebulaLab Lane C `gpt-6-luna` via slot A) apply this sequential order
independently per lane.

## Production cutover

Never replace live secrets while a caller can still run a parser that expects the old
slot format. This `ci-central` change does not write production secrets or re-pin the
NebulaLab caller.

1. Merge the central change after remote Test and AI review cover its exact final head.
2. Prepare the NebulaLab caller PR with `uses`, `central_workflow_sha`, and the applicable
   `PR_REVIEW_CENTRAL_SHA` constant on that same merged 40-character SHA. Preserve the
   independent Claude workflow, permissions, and six secret mappings.
3. For a secret-format migration, drain or migrate active/queued runs and coordinate
   the caller/secret cutover so no review starts between the two secret writes. A model
   update that keeps the slot format only requires re-pinning the caller.
   - **2026-12-24 / 2026-12-26 NebulaLab Lane B cutover**: simplifying
     `key_slots.B` from `["anthropic", "google"]` to plain `["google"]` is a
     secret-format migration. A runner pinned before this change rejects a plain value in
     a bundle slot, and the new pin rejects a bundle in a plain slot (a leftover bundle
     base starting with `{` disables Lane B). Switch `PR_AGENT_LANE_B_KEY` in
     `TshyGO/NebulaLab` from the old two-provider bundle to the two-line plain Google key
     (Line 1: 1Password Dev `Google Gemini API - AI Review-100$`, Line 2:
     `Google Gemini API - AI Review-40$`) and `PR_AGENT_LANE_B_API_BASE` to
     `https://generativelanguage.googleapis.com/v1beta` together with the NebulaLab caller
     re-pin. The other seven repositories keep their single-key `40$` Google Lane B slot
     and require zero Secret changes to pick up the 2026-12-26 `gemini-helium` upgrade.
4. Trigger a fresh event. Rerunning an old run keeps its old pin. Verify actual
   `gemini-helium` first pass via szlab Mihomo on Round 1, Round 2 `deepseek-v4.1-flash`
   direct Go execution reconciling Round 1's `gemini-helium` findings with the folded
   first-pass review preserved (and `gemini-helium` via szlab Mihomo when Go is
   unavailable), plus Sol high first-pass / Terra high / Go Luna fallback on Lane C as
   applicable.

For a slot-format migration, retain the original slot values (including the old bundles'
Command Code or Anthropic+Google values) in 1Password and roll back to a compatible caller
and secret format together. A model-only rollback can keep the current slot format. Never
put values in files or logs.

## Key rotation

`scripts/set-lane-secret.ps1` writes one plain key. Before it asks for the key, it refuses
every target whose `key_slots` entry names two providers (a bundle), a multi-account plain
provider (`opencode-go`, `anthropic`, or `openai` — `opencode-go` added on 2026-12-27), or
(since 2026-12-26) a `google` slot used by a lane's `first_pass.provider` (`TshyGO/NebulaLab`
Lane B), reporting `(a multi-account slot)`. On the default 8-repository list it therefore
refuses Lane A, Lane B, and Lane C alike. Only the seven non-NebulaLab repositories'
single-key Lane B Google slot (`Google Gemini API - AI Review-40$`) passes when invoked with
`-Repositories` excluding `TshyGO/NebulaLab`; all 15 OpenCode Go slots (all eight Lane A
slots plus the seven non-NebulaLab Lane C slots), NebulaLab's Lane B Google slot, and
NebulaLab's Lane C OpenAI slot must be rewritten whole (both keys, one per line). (The bundle
guard remains in the script and is tested on frozen fixtures.) `scripts/probe-provider.ps1`
probes only models served by a lane's first route (`routes[0]`), excluding any `first_pass`
configured on another provider (such as NebulaLab Lane B's Google `gemini-helium` first pass).
A key can sit in more than one slot, and each of them has to change:

| Key | Slots |
| --- | --- |
| OpenCode Go primary (1Password Dev `OpenCode Go for AI review`, `credential`) | Line 1 of `PR_AGENT_LANE_A_KEY` across all eight repositories (`ptjworks/ci-central`, `TshyGO/NebulaLab`, `ptjworks/NebulaLab-Docs`, `ptjworks/NebulaLab-Plugins`, `ptjworks/resume-form-assistant-plugin`, `ptjworks/AI-Thesis-Polisher`, `ptjworks/tools`, `TshyGO/NebulaGraph-License-Service`) and Line 1 of `PR_AGENT_LANE_C_KEY` across the seven non-NebulaLab repositories (15 slots total; refused by `scripts/set-lane-secret.ps1`; rewrite whole together with Line 2) |
| OpenCode Go backup (1Password Dev `opencodego for group`, `credential`, `username`: `opencode go-Mao`) | Line 2 of the same 15 OpenCode Go slots (`PR_AGENT_LANE_A_KEY` in all eight repositories and `PR_AGENT_LANE_C_KEY` in the seven non-NebulaLab repositories; refused by `scripts/set-lane-secret.ps1`; rewrite whole together with Line 1) |
| Google Gemini dedicated 100$ (1Password Dev `Google Gemini API - AI Review-100$`) | Line 1 of `TshyGO/NebulaLab` Lane B (refused by the script; rewrite whole together with Line 2) |
| Google Gemini shared 40$ (1Password Dev `Google Gemini API - AI Review-40$`) | Lane B of the other seven repositories (written by the script with `-Repositories` excluding NebulaLab), plus Line 2 of `TshyGO/NebulaLab` Lane B (rewrite NebulaLab's Lane B whole) |
| Anthropic | Retired (no live repository active since 2026-12-24; previously the `anthropic` entry of NebulaLab's Lane B bundle) |
| OpenAI | NebulaLab's Lane C, both accounts one per line, in order (refused by the script; rewrite whole) |

Rewrite a bundle or multi-account slot whole, key and base together, from the current
1Password values, piping them through stdin. A slot left on an old key is refused by that
provider: in a multi-key slot (including OpenCode Go, OpenAI, and NebulaLab's Google slot),
the next key in that slot is tried first; only when every key in the slot is refused does an
open-source Lane A or C (or NebulaLab's Lane A) publish a diagnostic (it has no next route),
Lane B of any repository move from Go on to Gemini (or publish a diagnostic if Gemini's keys
are also refused), or NebulaLab's C move from OpenAI on to Go with no sign in the comment
status. A refused key is never a spent quota, so it never opens the quota-degraded pass.

## Validation boundary

Contract tests cover legacy slots, provider pairing, fail-closed parsing, masking,
first-pass persistence, the Luna routes, and A/B routes; `test/route-table.test.mjs`
pins every configured lane's route order. Actual-runner
acceptance must use the production SDK and proxy and obtain real final output from
both OpenAI models and Go. Injected failures prove routing, not a real provider outage.

## Retired on 2026-12-02

Command Code routes (since 2026-10) and the paid last resort for the other repositories
(`"when": "plans_spent"`, since 2026-11-03) are no longer used. The runner still implements
both, and the two-provider bundle slot format that carried them, but no live config uses
them; their tests run on frozen configs under `test/fixtures/command-code-*.json`. The old
bundle values in the Lane B and C slots of the open-source repositories and in NebulaLab's
Lane C must be rewritten as plain values before a caller is pinned to the config that drops
them: Go's key in all three slots of an open-source repository, with
`PR_AGENT_LANE_{B,C}_API_BASE` set to the Go base `https://opencode.ai/zen/go/v1` (a leftover
bundle base starting with `{` disables the lane), and NebulaLab's two OpenAI keys one per line
in Lane C. A runner pinned before this change rejects a plain value in a slot its config says
holds a bundle, and the new pin rejects a bundle in a plain slot, so each repository changes
its slots and its pin together, in the order of the cutover above: write the slots, then merge
the re-pin whose own review verifies them.
GitHub-hosted callers reach Go directly; NebulaLab and License-Service run self-hosted.

## Retired on 2026-12-24

Anthropic API routes (`claude-sonnet-5-5` `first_pass` and `claude-haiku-5-5` regular
review) and the two-provider `["anthropic", "google"]` JSON bundle on `TshyGO/NebulaLab`
Lane B are retired, and `claude-haiku-5-5` (with `shard`) on OpenCode Go is likewise
retired across the other seven repositories. All eight repositories' Lane B moved to
`deepseek-v4.1-flash` (`high`, 1800 s window, no `shard`) on OpenCode Go via the Lane A
slot (direct on self-hosted runners), falling back to `gemini-4-hydrogen` on Google
(through the szlab Mihomo egress on self-hosted runners) using a plain `["google"]` Lane B
slot (superseded on 2026-12-26 by `gemini-helium`, plus a `gemini-helium` first pass on
NebulaLab; see below). The runner still keeps the Anthropic Messages protocol, `effort`,
`shard`, Taiwan egress rule, and two-provider bundle format (verified by frozen-fixture
tests), while no live repository uses them. Rewrite NebulaLab's `PR_AGENT_LANE_B_KEY` and
`PR_AGENT_LANE_B_API_BASE` from the old bundle to plain Google values together with the
NebulaLab caller re-pin, following the cutover steps above; the other seven repositories
already use plain `["google"]` slots and require no secret changes.

## Superseded on 2026-12-26 (Gemini 4 Hydrogen -> Gemini Helium, Scheme A)

The 2026-12-05..2026-12-26 `gemini-4-hydrogen` fallback on Lane B was superseded on
2026-12-26 by `gemini-helium` (`Gemini Helium`, `thinking_level: "high"`, same $1.50/$7.50
pricing, 40%+ fewer thinking tokens and faster) across all eight repositories. On
`TshyGO/NebulaLab`, Lane B also gained `gemini-helium` on Google as its `first_pass`
(`first_pass.provider: "google"`, 900 s window, 260,000-char diff budget), backed by a
two-key plain Google `PR_AGENT_LANE_B_KEY` slot (Line 1: `Google Gemini API - AI Review-100$`,
Line 2: `Google Gemini API - AI Review-40$`), while follow-up rounds continue on Go
`deepseek-v4.1-flash` and reconcile Round 1's findings with the folded first-pass report
preserved. The other seven repositories require zero Secret changes.

## Rolled out on 2026-12-27 (OpenCode Go two-key sequential failover)

All 15 OpenCode Go secret slots across all eight repositories (`PR_AGENT_LANE_A_KEY` in all
eight repositories and `PR_AGENT_LANE_C_KEY` in the seven non-NebulaLab repositories) were
upgraded to two-key sequential slots (Line 1 primary: 1Password Dev
`OpenCode Go for AI review`, `credential`; Line 2 backup: 1Password Dev
`opencodego for group`, `credential`, `username`: `opencode go-Mao`). In
`review-action/src/review-runner.js`, billing/credit failures (`402`, `billing_error`,
`"credit":"exhausted"`) are now classified as spent credit for both `opencode-go` and
`openai` (preserving plan window/reset metadata when present); provider-side and regional
failures (`5xx`, `403 RegionError` / `unsupported_country_region_territory`,
timeouts/deadlines, incomplete streams, invalid report contract) stay on Key 1 without
calling Key 2 (Lane B moves directly to Google `gemini-helium`); sequential failover runs
independently per lane on both `ownStage` and `laterRoute` (including NebulaLab Lane C's
borrowed-slot `gpt-6-luna`); and logs and PR comments redact echoed credentials
(longest-first, before comment truncation). `scripts/set-lane-secret.ps1` now guards plain
`opencode-go` slots as multi-account slots (`(a multi-account slot)`) alongside `anthropic`,
`openai`, and first-pass `google`, so default 8-repository invocations refuse Lanes A, B, and
C alike and only the seven non-NebulaLab single-key Lane B Google slots pass when invoked
with `-Repositories` excluding `TshyGO/NebulaLab`.
