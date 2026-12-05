# NebulaLab Lane C migration

NebulaLab's C runs on OpenAI first, with Go behind it. Since 2026-12-02 no repository
uses Command Code or a paid last resort, and no slot holds a two-provider bundle: each
fixed slot holds one provider (see the end of this page for what was retired).

| Lane | First pass | Regular review | Later routes |
| --- | --- | --- | --- |
| A | Muse Spark 1.3 Contributor (xhigh) on Go | Same | None |
| B | Sonnet 5.5 on Anthropic | Haiku 5.5 on Anthropic | Haiku on Go (A slot) |
| C | GPT-6.2 Sol on OpenAI, high reasoning | GPT-6.1 Terra on OpenAI, high reasoning | GPT-6 Luna high on Go (A slot) |

First-pass models never cross providers. Failure enters the regular model chain in
the same round. Only a valid first pass records completion; otherwise the next push
tries again. Success ends the lane's round, and its report stays folded in later comments.
Existing PRs without a C first-pass marker receive Sol at their next review. A Sol
marker or a historical Terra first-pass marker from the October rollout still
records completion. Its report remains folded on later reviews.

NebulaLab uses GPT-6.2 Sol high for the first pass and Terra high for subsequent
reviews. The first-pass upgrade from GPT-6.1 Sol honors completed first passes
from the previous model. When Sol cannot produce a usable first pass, the same
round tries Terra on OpenAI before it can cross to Luna. NebulaLab B and C try Anthropic
and OpenAI first and only reach Go if those cannot produce a usable review. The other
repositories review through Go alone. Historical
Terra/medium acceptance records under `docs/validation/nebulalab-openai-c/` remain
unchanged and do not validate the upgraded model settings.

The 2-of-3 quorum, deadlines and diff budgets stay unchanged; Anthropic keeps one
account since 2026-11-05. Self-hosted OpenAI calls use the approved review proxy. Anthropic retains
the dedicated Taiwan path. A later route borrows only another slot's key, never another lane's model.

## Fixed secret interface

The six GitHub secret names stay fixed. NebulaLab's Lane C
slot (`PR_AGENT_LANE_C_KEY`) holds its two OpenAI keys, one per line, used in order, and
`PR_AGENT_LANE_C_API_BASE` holds the OpenAI base (`https://api.openai.com/v1`). Since
2026-12-05 its Lane B slot is a version-1 bundle of two providers, Anthropic and Google:
`PR_AGENT_LANE_B_KEY` is `{"schema_version":1,"providers":{"anthropic":"<key>","google":"<key>"}}`
and `PR_AGENT_LANE_B_API_BASE` has the same shape with `https://api.anthropic.com/v1` and
`https://generativelanguage.googleapis.com/v1beta`. Lane A holds the Go key.
Every parsed key is masked before requests or diagnostics. The slot's providers come from
`key_slots`: one provider means a plain value, two mean a bundle whose providers match exactly.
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

Never replace live C secrets while a caller can still run the old parser. This PR does
not write production secrets or pin callers to an unmerged central commit.

1. Merge the central change after remote Test and AI review cover its exact final head.
2. Prepare the NebulaLab caller PR with `uses`, `central_workflow_sha`, and the applicable
   `PR_REVIEW_CENTRAL_SHA` constant on that same merged 40-character SHA. Preserve the
   independent Claude workflow, permissions, and six secret mappings.
3. For a secret-format migration, drain or migrate active/queued runs and coordinate
   the caller/secret cutover so no review starts between the two secret writes. A model
   update that keeps the slot format only requires re-pinning the caller.
4. Trigger a fresh event. Rerunning an old run keeps its old pin. Verify actual Sol high
   first-pass evidence, Terra high on the next round, and the OpenAI-first, Go-second fallback order.

For a slot-format migration, retain the original slot values (including the old bundles'
Command Code keys) in 1Password and roll back to a compatible caller and secret format
together. A model-only rollback can keep the current slot format. Never put values in files or logs.

## Key rotation

`scripts/set-lane-secret.ps1` writes one plain key. Before it asks for the key, it refuses
every target whose `key_slots` entry names two providers (a bundle) or a paid API alone (one key
per account). Since 2026-12-05 that leaves the open-source repositories' three slots (Go in A
and C, Google in B) and NebulaLab's Lane A. A key can sit in more than one slot, and each of
them has to change:

| Key | Slots |
| --- | --- |
| OpenCode Go | Lane A and C of every open-source repository, and Lane A of NebulaLab (all written by the script) |
| Google Gemini (1Password Dev `Google Gemini API - AI Review`) | Lane B of every open-source repository (written by the script), and the `google` entry of NebulaLab's Lane B bundle |
| Anthropic | the `anthropic` entry of NebulaLab's Lane B bundle, one key per line per account |
| OpenAI | NebulaLab's Lane C, both accounts one per line, in order |

Rewrite a bundle or multi-account slot whole, key and base together, from the current
1Password values, piping them through stdin. A slot left on an old key is refused by that
provider: an open-source Lane A or C publishes a diagnostic (it has no next route), Lane B
moves from Go on to Gemini, NebulaLab's B and C move on to Go with no sign in the comment
status, and a refused key is not a spent quota, so it never opens the quota-degraded pass.

## Validation boundary

Contract tests cover legacy slots, provider pairing, fail-closed parsing, masking,
first-pass persistence, the Luna routes, and unchanged A/B routes; `test/route-table.test.mjs`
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
