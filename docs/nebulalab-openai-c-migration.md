# NebulaLab Lane C migration

NebulaLab's C runs on OpenAI first, with Go behind it. Since 2026-12-02 no repository
uses Command Code or a paid last resort; since 2026-12-05 every repository's Lane B
falls back to Gemini 4 Hydrogen on Google; and since 2026-12-24 all eight repositories
use DeepSeek V4.1 Flash on OpenCode Go with Gemini 4 Hydrogen fallback on Google for
Lane B (NebulaLab retired Anthropic API and simplified `key_slots.B` back to plain
`["google"]`; the other seven repositories retired `claude-haiku-5-5` and sharding). No
live slot holds a two-provider bundle: each fixed slot holds one provider (see the end of
this page for what was retired).

| Lane | First pass | Regular review | Later routes |
| --- | --- | --- | --- |
| A | None | Muse Ember 1.1 (xhigh) on Go (approved proxy on szlab) | None |
| B | None (Sonnet 5.5 on Anthropic retired 2026-12-24) | DeepSeek V4.1 Flash (high, 1800 s window) on Go (direct on szlab, A slot) | Gemini 4 Hydrogen (high, 900 s, 260k diff budget) on Google (B slot, via szlab Mihomo) |
| C | GPT-6.2 Sol on OpenAI, high reasoning | GPT-6.1 Terra on OpenAI, high reasoning | GPT-6 Luna high on Go (A slot) |

First-pass models never cross providers. Failure enters the regular model chain in
the same round. Only a valid first pass records completion; otherwise the next push
tries again. Success ends the lane's round, and its report stays folded in later comments.
Existing PRs without a C first-pass marker receive Sol at their next review. A Sol
marker or a historical Terra first-pass marker from the October rollout still
records completion. Its report remains folded on later reviews.

NebulaLab uses GPT-6.2 Sol high for the Lane C first pass and Terra high for subsequent
reviews. The first-pass upgrade from GPT-6.1 Sol honors completed first passes
from the previous model. When Sol cannot produce a usable first pass, the same
round tries Terra on OpenAI before it can cross to Luna. NebulaLab C tries OpenAI first
and only reaches Go if OpenAI cannot produce a usable review. Since 2026-12-24 NebulaLab B
starts on OpenCode Go (`deepseek-v4.1-flash`, `openai-chat-completions`,
`reasoning_effort: "high"`, `max_output_tokens: 196608`, `diff_char_budget: 1200000`,
`reporting_calibration: true`, strict JSON schema, no `shard`, 1800 s / 30 min window to
absorb 1214 slow streams, borrowing Lane A's Go slot) and falls back to Google
(`gemini-4-hydrogen`, `thinking_level: "high"`, 900 s window, 260,000-char diff budget);
Anthropic API is retired from NebulaLab Lane B, and `claude-haiku-5-5` (along with
`anthropic-messages`, `effort`, and `shard`) is retired from the other seven repositories'
Lane B as well; no live repository currently uses any of them. All eight repositories now
share the exact same Lane A (`muse-ember-1.1` on Go) and Lane B (`deepseek-v4.1-flash`
on Go, 1800 s window, no `shard` -> `gemini-4-hydrogen` on Google, 900 s window)
configuration, while the other seven repositories review through Go (`step-5`) on Lane C.
Historical Terra/medium acceptance records under `docs/validation/nebulalab-openai-c/` remain
unchanged and do not validate the upgraded model settings.

The 2-of-3 quorum (with quota-degraded pass since 2026-12-05) stays unchanged; every
repository's Lane B uses an 1800 s window for DeepSeek V4.1 Flash on Go and a 900 s
window for its Gemini 4 Hydrogen fallback on Google. Self-hosted OpenAI calls use the
approved review proxy; self-hosted Google calls use only the szlab Mihomo egress
(`http://192.168.122.1:17890`); self-hosted Go calls for `deepseek-v4.1-flash` (Lane B,
both `TshyGO/NebulaLab` and `TshyGO/NebulaGraph-License-Service`) go direct because it is
in `DIRECT_GO_MODELS`, while self-hosted Go calls for `muse-ember-1.1` (Lane A) use the
approved review proxy (it is not in `DIRECT_GO_MODELS`; GitHub-hosted runners connect
directly). The runner still keeps the dedicated Taiwan egress rule for Anthropic, though
no live config uses Anthropic. A later route borrows only another slot's key, never another lane's model
(the only model-changing fallback routes are NebulaLab C's `gpt-6-luna` on Go and every
repository's Lane B `gemini-4-hydrogen` on Google).

## Fixed secret interface

The six GitHub secret names stay fixed. NebulaLab's Lane C
slot (`PR_AGENT_LANE_C_KEY`) holds its two OpenAI keys, one per line, used in order, and
`PR_AGENT_LANE_C_API_BASE` holds the OpenAI base (`https://api.openai.com/v1`). Since
2026-12-24 its Lane B slot (`key_slots.B: ["google"]`) is plain again, aligned with all
seven open-source repositories: `PR_AGENT_LANE_B_KEY` holds the plain Google Gemini key
and `PR_AGENT_LANE_B_API_BASE` holds `https://generativelanguage.googleapis.com/v1beta`
(replacing the 2026-12-05 Anthropic+Google version-1 JSON bundle). Lane A holds the plain
Go key (`https://opencode.ai/zen/go/v1`), and NebulaLab's Lane B reaches Go through the
Lane A slot just like the open-source repositories.
Every parsed key is masked before requests or diagnostics. The slot's providers come from
`key_slots`: one provider means a plain value, two mean a bundle whose providers match exactly.
No live repository currently uses a two-provider JSON bundle, though the bundle parser
and validation remain implemented in the runner and tested on frozen fixtures.
A slot whose format does not match the config disables the lanes that use it without
echoing input. Multiline keys mean separate accounts of one provider,
used in order. Since 2026-12-05 the open-source repositories hold Go's key in Lanes A and C
and Google's key in Lane B (base `https://generativelanguage.googleapis.com/v1beta`), all plain;
their Lane B reaches Go through the Lane A slot.

Since 2026-11-10 NebulaLab's OpenAI slot holds two accounts' keys, one per line, used in order like every multi-key slot. Every PR
starts on the first key, so one account's prompt cache serves all of them. The second key
only takes a request the first could not serve for an account reason (quota spent, key
refused, account rate limit), before the lane crosses to Luna. The runner keeps no state
between runs: while the first key is spent, each review gets its immediate refusal first.
OpenAI reports a spent balance inside an accepted stream (HTTP 200, then an `error` event and
`response.failed` with `insufficient_quota` / `credit_balance_exhausted`); the runner reads that
as an account reason too. Before 2026-11-22 it did not, so when the first account ran out that
day, every review went straight to Luna on Go without trying the second key.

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
   - **2026-12-24 NebulaLab Lane B cutover (pending caller re-pin)**: simplifying
     `key_slots.B` from `["anthropic", "google"]` to plain `["google"]` is a
     secret-format migration. A runner pinned before this change rejects a plain value in
     a bundle slot, and the new pin rejects a bundle in a plain slot (a leftover bundle
     base starting with `{` disables Lane B). Switch `PR_AGENT_LANE_B_KEY` and
     `PR_AGENT_LANE_B_API_BASE` in `TshyGO/NebulaLab` from the old two-provider bundle to
     the plain Google Gemini key and `https://generativelanguage.googleapis.com/v1beta`
     together with the NebulaLab caller re-pin.
4. Trigger a fresh event. Rerunning an old run keeps its old pin. Verify actual
   `deepseek-v4.1-flash` direct Go execution on Lane B (and `gemini-4-hydrogen` via szlab
   Mihomo when Go is unavailable), plus Sol high first-pass / Terra high / Go Luna
   fallback on Lane C as applicable.

For a slot-format migration, retain the original slot values (including the old bundles'
Command Code or Anthropic+Google values) in 1Password and roll back to a compatible caller
and secret format together. A model-only rollback can keep the current slot format. Never
put values in files or logs.

## Key rotation

`scripts/set-lane-secret.ps1` writes one plain key. Before it asks for the key, it refuses
every target whose `key_slots` entry names two providers (a bundle) or a paid API alone (one key
per account). Since 2026-12-24 it accepts Lane A and Lane B for all 8 repositories
(including `TshyGO/NebulaLab`), and Lane C for all 7 open-source repositories; on the
default 8-repository list it refuses only Lane C because of NebulaLab's multi-account
OpenAI slot. (The bundle guard remains in the script and is tested on frozen fixtures.)
A key can sit in more than one slot, and each of them has to change:

| Key | Slots |
| --- | --- |
| OpenCode Go | Lane A and C of every open-source repository, and Lane A of NebulaLab (all written by the script) |
| Google Gemini (1Password Dev `Google Gemini API - AI Review`) | Lane B of all 8 repositories, including NebulaLab (all plain slots, written by the script once NebulaLab cuts over from its old bundle) |
| Anthropic | Retired (no live repository active since 2026-12-24; previously the `anthropic` entry of NebulaLab's Lane B bundle) |
| OpenAI | NebulaLab's Lane C, both accounts one per line, in order (refused by the script; rewrite whole) |

Rewrite a bundle or multi-account slot whole, key and base together, from the current
1Password values, piping them through stdin. A slot left on an old key is refused by that
provider: an open-source Lane A or C (or NebulaLab's Lane A) publishes a diagnostic (it
has no next route), Lane B of any repository moves from Go on to Gemini (if the Google key
itself is refused, Gemini is the last route and publishes a diagnostic), NebulaLab's C
moves from OpenAI on to Go with no sign in the comment status, and a refused key is not a
spent quota, so it never opens the quota-degraded pass.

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
retired across the other seven repositories. All eight repositories' Lane B now run
`deepseek-v4.1-flash` (`high`, 1800 s window, no `shard`) on OpenCode Go via the Lane A
slot (direct on self-hosted runners), falling back to `gemini-4-hydrogen` on Google
(through the szlab Mihomo egress on self-hosted runners) using a plain `["google"]` Lane B
slot. The runner still keeps the Anthropic Messages protocol, `effort`, `shard`, Taiwan
egress rule, and two-provider bundle format (verified by frozen-fixture tests), while no
live repository uses them. Rewrite NebulaLab's `PR_AGENT_LANE_B_KEY` and
`PR_AGENT_LANE_B_API_BASE` from the old bundle to plain Google values together with the
NebulaLab caller re-pin, following the cutover steps above; the other seven repositories
already use plain `["google"]` slots and require no secret changes.
