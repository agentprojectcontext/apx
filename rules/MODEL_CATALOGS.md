# Model catalogs

Where every model list and default model in APX comes from, what keeps itself current and what a person keeps by
hand. The daily model check (an owner routine, see [Daily check](#daily-check)) reads this page.

## What updates itself

Every list an owner picks an agent or router model from is asked to the engine that runs it
(`apps/core/src/models/catalog.ts`). No agent or router model id is written in code.

| Engine | How the list is read | Kept |
|---|---|---|
| Model APIs (Gemini, Groq, OpenRouter, OpenAI, Cerebras, DeepSeek, Mistral, OpenCode Zen, any OpenAI-compatible) | `GET <base>/models` | 24 h in settings (`catalog.v2:<id>`); a failed refresh keeps the last list, marked stale |
| Anthropic | `GET <base>/v1/models` | same |
| ChatGPT plan (`chatgpt`) | the plan's own `/models`, with the installed Codex version | same |
| Claude Code (`claude`) | the Agent SDK's `supportedModels()` | same |
| Codex (`codex`) | `codex debug models` | same |
| ACP agents (OpenCode, Qwen Code, Cursor…) | the models a fresh session offers | same |
| Ollama, LM Studio on this computer | their local list | asked every time |
| A provider with its own `models` list (a gateway) | taken as the owner wrote it | never asked |

A model that appears in a list may still not run an agent's turn. For discovered provider and local lists, the catalog
marks a model `chat: false` (listed, not offered for agents) when its id names a non-chat kind (speech, embeddings, images, music, live audio, guards, the
provider's own agents: `NOT_CHAT`), when the provider says it takes no tools (OpenRouter's `supported_parameters`) or
gives no text (`architecture.output_modalities`). Groq models with `active: false` are left out. A model being listed
does not mean the owner's key may use it for free.

Discovered `bge-m3`, `voyage-4` and `voyage-code-4` IDs (including namespaces and local tags) are embeddings,
not agent chat models: see the [BGE M3 model card](https://huggingface.co/BAAI/bge-m3) and
[Voyage text embeddings](https://docs.voyageai.com/docs/embeddings). Similar chat names are not excluded.
These discovery rules do not reinterpret configured or harness lists, or old cached classifications;
a successful refresh applies them to a discovered provider list without changing saved selections.

Discovered lists also exclude known non-chat `type` values (`decision`, `embedding`, `image`, `audio`,
`video`, `speech`, `rerank`), honor `modalities.output` (text required), and
`capabilities.tools.supported: false`. Other type values do not establish modality: Anthropic's `type: "model"`
is a resource discriminator and keeps chat eligibility and starter selection. OpenCode's [model list API](https://opencode.ai/docs/console/api/models)
exposes these fields on the existing inference `/models` route. Its documented System One IDs
`gpt-6-luna-decision`, `jev-1.13`, `jev-1.13-free` and `jev-1.14` stay non-chat even when this metadata is absent
(including namespaces and local tags). [Jev and GPT 6 Luna Decision](https://opencode.ai/docs/console/models/)
return structured decisions, not chat completions. GPT-6 Luna and similar chat names remain eligible.
As with other discovery heuristics, configured/harness lists and existing cached eligibility are not reinterpreted;
refresh successfully to update a discovered list. Saved selections are never rewritten.

The starter model a new router chain gets (`models/starter.ts`) is picked from the provider's list by name, never named.
A provider's own router over its free models (an id ending in `/free`, such as OpenRouter's) is the starter and heads
that provider's list: a new account may have no credit, and a paid model would fail its first turn.

## ChatGPT and Codex client versions

The ChatGPT plan endpoint filters its response by `client_version`. APX sends the greater of the installed
Codex version and its verified compatibility floor (`models/codex-version.ts`, currently `0.172.0`). This is a
client version, not a model allowlist: only models returned by the authenticated source are offered. The installed
version is checked on each uncached plan fetch, so a CLI upgrade is visible on the next explicit refresh without
a core restart. An absent, broken or older CLI uses the compatibility floor.

The external Codex catalog still comes from the installed `codex debug models`, not from the plan provider's list.
An old CLI can therefore offer fewer models than the ChatGPT app or the current CLI. Update that CLI separately,
then run `apx models --refresh`; never add guessed model IDs or rewrite saved selections to compensate.
A successful catalog response proves listing only, not inference access. A model available in the ChatGPT app is
not by itself proof that the Codex transport offers it to the same account.

## What a refresh never changes

A refresh never rewrites a model an agent, the router or a chat already has. When a provider retires that model, the
call answers 404, or 400 with words such as `model_decommissioned`, `not a valid model` or `does not exist`
(`providers/types.ts`, `MODEL_GONE`). That is a `model_gone` failure: the turn moves to the next model of the same
provider and the rest of the chain, and the notice says the model is no longer offered and where to pick another.
Gemini routes some deprecated ids to their replacement for a while, so those keep answering until their shutdown date.

## Gemini shutdowns

For discovered Gemini API lists at the exact official OpenAI-compatible address
`https://generativelanguage.googleapis.com/v1beta/openai` (with or without its trailing slash),
`gemini-3.1-flash-lite-preview` stays listed for diagnostics but is not offered for new agent selections.
Google's [model card](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite-preview.md) and
[shutdown table](https://aistudio.google.com/docs/deprecations.md#gemini-3-deprecated-models) confirm its
May 25, 2026 shutdown even when the discovery endpoint still returns it. This eligibility override applies
on every catalog read, including fresh caches and failed-refresh fallback; it does not rewrite the cached
provider response or any saved selection. A successful refresh still stores the provider's reported listing.
The exact `gemini-4-argon` ID is also excluded from new selections and starter models on these reads.
Google's [December 15, 2026 release notes](https://aistudio.google.com/docs/changelog.md#12-15-2026) and
[Gemini 4 deprecation table](https://aistudio.google.com/docs/deprecations.md#gemini-4-deprecated-models)
confirm that AI Studio no longer offers it and new API projects cannot call it; existing projects redirect
to `gemini-4-carbon` at Carbon rates. APX preserves saved agent and router choices and does not replace the
ID or infer context windows or vision support from that redirect.
The same eligibility override excludes the exact `gemini-2.5-pro` and `gemini-2.5-flash` IDs from new choices
and starters. Google removed them from AI Studio on December 1, 2026, but did not turn off the API endpoints:
[2.5 Pro](https://aistudio.google.com/docs/deprecations.md#gemini-2-5-pro-models) redirects to `gemini-3.8-flash`,
and [2.5 Flash](https://aistudio.google.com/docs/deprecations.md#gemini-2-5-flash-models) redirects to
`gemini-3.5-flash-lite`, at the respective replacement rates and with API differences. The exact
`gemini-3.5-flash` and `gemini-3.7-flash` IDs are excluded for the same reason: Google's
[Gemini 3 deprecation table](https://aistudio.google.com/docs/deprecations.md#gemini-3-models) confirms that
AI Studio no longer offers them and their endpoints redirect to `gemini-3.6-flash` and `gemini-3.8-flash`,
respectively, without an endpoint shutdown. APX does not substitute those IDs, alter pricing or change the
saved selections.
The GA `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`, Carbon, other preview IDs and other redirected models
keep their existing eligibility. Custom gateways, local apps, explicit configured lists and external harnesses
are not reinterpreted.
No inference or account entitlement is established by a list or a fixture test.

## Gemini Helium

Google's [Gemini Helium model card](https://aistudio.google.com/docs/models/gemini-helium.md) documents a unified
1,048,576-token input and output window for `gemini-helium`. APX uses it as the context fallback for the exact
`gemini/gemini-helium` model ref (including an effort suffix) on Google's Gemini API. A custom endpoint under the same
provider ID does not inherit the fallback. Provider-reported windows still take precedence where available.
The override does not extend to other provider refs or model variants; `gemini-4-helium` still
matches the existing numbered Gemini family rule, which does not establish that the IDs are equivalent.
Image input is already recognized by the existing Gemini vision rule. Discovery, eligibility and saved choices are unchanged.

## Astra 6.3

The exact `openai/gpt-6.3-astra` and `openrouter/openai/gpt-6.3-astra` refs (including an effort suffix)
use a 1,050,000-token context fallback. OpenAI documents 922,000 maximum input and 128,000 maximum output
tokens; the context fallback is the combined window, not an input or output allowance. OpenRouter independently
reports the same window for the base entry and `:batch`. Separately, GPT-6.2 Astra and GPT-6.3 Astra default to
272,000 tokens in [Codex](https://learn.chatgpt.com/docs/models?surface=cli), confirmed by `codex debug models`.
The configurable Codex maximum is not the default. Neither the Codex value nor the API values establish a
ChatGPT plan window or a window on Zen, ACP or other gateways. Native usage and turn accounting still prefer a
reported `usage.window`.
No new image/audio/video functionality, transport, catalog ID, entitlement or saved selection follows from this metadata.
Sources: [OpenAI model card](https://developers.openai.com/api/docs/models/gpt-6.3-astra),
[OpenRouter endpoints](https://openrouter.ai/api/v1/models/openai/gpt-6.3-astra/endpoints),
[batch endpoints](https://openrouter.ai/api/v1/models/openai/gpt-6.3-astra:batch/endpoints).

## OpenRouter batch variants

For discovered lists at the exact official `https://openrouter.ai/api/v1` address (optional trailing slash),
all `:batch` catalog variants stay listed but are not offered for interactive agent turns or as a starter.
This includes combined suffixes such as `acme/model:batch:nitro` and `acme/model:floor:batch`.
The [variant contract](https://openrouter.ai/docs/guides/routing/model-variants/overview) identifies `:batch` as
a catalog entry served by the [asynchronous Batch API](https://openrouter.ai/docs/guides/features/batch-api).
A batch may contain Chat Completions request bodies and advertise tools, but it is submitted through `/batches`
and polled later; that does not make the batch catalog entry an interactive Chat Completions route.
This provider-scoped exclusion applies on every read, including fresh and failed-refresh caches, without rewriting the cache
or saved selections. Base models, `:free`, interactive routing variants (`:nitro`, `:floor`, `:exacto`), custom gateways,
local/configured lists and external harnesses retain their source's classification. Only the exact `batch` suffix segment
is excluded, not names such as `acme/batch-chat` or `acme/model:batching`. Account access and actual
inference remain unverified without a separate authorized request.

## What is kept by hand

| What | Where | Official source |
|---|---|---|
| Voice, transcription and embedding defaults | `apps/core/src/models/pinned.ts` (`PINNED`), used by `services/speech.ts`, `services/transcription.ts`, `services/embeddings.ts` | [Gemini deprecations](https://ai.google.dev/gemini-api/docs/deprecations), [OpenAI deprecations](https://platform.openai.com/docs/deprecations) |
| The same defaults as the panel's service presets | `apps/web/src/config/ServiceDialog.tsx` (`model:` fields) | same |
| v1 import's embedding defaults | `apps/core/src/import/v1-data.ts` | same |
| Context window by family | `apps/core/src/providers/windows.ts` | each provider's models page |
| Reads images, by family | `apps/core/src/providers/vision.ts` | each provider's models page |
| Example ids in docs | `apps/docs/src/content/docs/concepts/models.mdx`, `agents.mdx`, `conversations.mdx` (English and `es/`) | the live catalog (`apx models`) |
| Provider presets (address only, no models) | `apps/web/src/config/models/providerPresets.ts` | provider docs |

OpenAI speech is not a new-service preset. Its saved legacy models (`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts` and the
March/December 2025 snapshots) are tracked in `services/openai-speech-support.ts`, not as available pinned defaults.
They keep their old request contract until January 6, 2027 (00:00 UTC); after that, the official `api.openai.com`
speech service refuses synthesis without a request. Compatible servers are unaffected. The core reports the lifecycle
through `services.list` and `services.test`; saved settings, keys and explicit call selections are not rewritten.
Before shutdown, an official speech service's connection test offers only supported legacy models actually returned
by its API catalog. Realtime and unrelated models are not eligible just because `/models` lists them; compatible
servers retain their own model lists.
Realtime is not integrated or offered as a replacement: its transport, account access and selector eligibility need
separate verification. See the [call service migration guide](../apps/docs/src/content/docs/office/calls.mdx#retiring-openai-speech-services).

The OpenAI image service preset uses `gpt-image-2.5-sunburst` for new services. Existing image services keep their
saved model, including compatible servers with their own ids; no silent migration changes the model or its cost.
For an OpenAI service still using the retired `gpt-image-1`, edit its model in Settings → Images and save it before
generating or editing again. Both operations use the saved model.

Context windows distinguish API models from subscription defaults: GPT-5.6 Sol, GPT-6 Astra, Luna, Sol and GPT-6.1
Sol/Terra and GPT-6.2 Astra/Sol have a 1,050,000-token API window. For these models, APX uses a 500,000-token
fallback for `chatgpt/` and `codex/` refs, except GPT-6.2 Astra in Codex, which defaults to 272,000 tokens.
A window reported by the running provider takes precedence.

The exact `openai/gpt-5.6-luna` and `openai/gpt-5.6-terra` refs (including an effort suffix) also use
1,050,000 tokens, per the official [Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna) and
[Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra) API cards. These two overrides do not extend to
ChatGPT, external Codex, gateways using another provider ID, nested namespaces or unverified variants: their
existing 400,000-token GPT-5 fallback remains. Window lookup uses the provider/model ref, not the endpoint URL;
a custom endpoint configured under the `openai` provider ID therefore shares these API fallbacks. Both models already inherit image-input support; these fallback corrections neither
change catalog eligibility or saved selections nor establish account access or successful inference.

For GPT-5.5 and GPT-5.6 Terra, the exact `openrouter/openai/…` and `zen/…` refs (optionally with an effort suffix)
use a 1,050,000-token total window and a separate 922,000-token input ceiling. The remaining 128,000 tokens are the
published maximum output, not a new APX output setting. Sources: OpenRouter’s [GPT-5.5](https://openrouter.ai/api/v1/models/openai/gpt-5.5/endpoints)
and [Terra](https://openrouter.ai/api/v1/models/openai/gpt-5.6-terra/endpoints) endpoints, and the [Zen catalog](https://opencode.ai/inference/v1/models).
Unlike the direct OpenAI Luna/Terra fallback, this override requires the OpenAI-compatible transport and the exact
`https://openrouter.ai/api/v1` or Zen `https://opencode.ai/{zen/v1,inference/openai/v1}` base URL
(optional trailing slash). Other addresses, Go, routing aliases and subscriptions keep their prior behavior.
The LLM uses the prompt ceiling for its estimated input check; history budgeting and usage accounting use the total
window as the fallback, with a provider-reported window still taking precedence. No catalog eligibility, vision
classification, saved selection or account access is changed or inferred.

The exact `openrouter/mistralai/voxtral-small-24b-2507` ref (including an effort suffix) uses a 32,768-token
context fallback on the global OpenRouter Chat Completions base `https://openrouter.ai/api/v1` (optional trailing
slash). The [global endpoints API](https://openrouter.ai/api/v1/models/mistralai/voxtral-small-24b-2507/endpoints)
reports this total window, not a separate prompt ceiling. The [EU endpoints API](https://eu.openrouter.ai/api/v1/models/mistralai/voxtral-small-24b-2507/endpoints)
reports a different window; regional endpoints, gateways, other providers and other model IDs do not inherit the
fallback. Provider-reported usage windows still take precedence in accounting. This does not add audio or file
input, change image handling, eligibility or saved choices, or establish inference access.

Amazon Ergo 1.0 is text-only on the exact native Chat Completions refs `zen/amazon-ergo-1.0` and
`openrouter/amazon/ergo-1.0` (including an effort suffix), with the same official base URLs as above. The
[Zen model list](https://opencode.ai/zen/v1/models) reports a 1,048,576-token total window and a separate
131,072-token output limit. The [OpenRouter model list](https://openrouter.ai/api/v1/models) advertises
1,048,576 globally, but its `top_provider` and the Bedrock routes in the
[global endpoints list](https://openrouter.ai/api/v1/models/amazon/ergo-1.0/endpoints) report 1,048,568.
APX uses that lower published window as a conservative fallback, not a guarantee for every route. Output limits
are separate and vary by route; APX does not set a new output limit or infer a separate prompt ceiling here.
Regional or custom endpoints, other model IDs and external harnesses do not inherit either rule. These metadata
neither offer a model nor change saved selections, and they do not establish account access.

The exact `groq/allam-2-7b` ref (including an effort suffix) has a 4,096-token context fallback and is text-only,
per the [Groq model card](https://console.groq.com/docs/model/allam-2-7b). Neighboring IDs and other providers do
not inherit these fallbacks. JSON Object Mode is not evidence of tool calling: these metadata do not change
catalog classification, saved selections or prove inference access.

GPT-6.2 Astra/Sol use the existing Responses adapter at the exact official `https://api.openai.com/v1` address,
not Chat Completions (tool calling requires Responses). Stable guidance is the first developer input item;
`none`/`minimal` efforts are floored to `low` per call, including auxiliary lighter requests, without persisting a
selection change. The ChatGPT Responses adapter uses the same instruction/effort rules if its catalog offers
these exact IDs. Other gateways and external Codex sessions keep their existing transport contract. Local
simulators verify wire behavior only, not account access, paid inference, cache hits or retention of reasoning
after prefix edits/context compaction. Sources: [changelog](https://developers.openai.com/api/docs/changelog),
[Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra),
[Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol),
[migration guide](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.2-astra).

Gemma 4's 12B, 26B A4B and 31B variants use 256K, E2B/E4B use 128K, and GPT-OSS
20B/120B use 131,072. Gemma 4 reads images; GPT-OSS does not. Decision-only Gemini and FLUX.2 Klein image models
stay listed but are not offered for agent turns, including locally discovered lists.

The exact `genie-4` world simulation id (also when namespaced) stays listed but is not offered for agent turns.
Google documents [Genie 4](https://deepmind.google/models/genie/) as interactive world generation,
not a text-and-tools chat model. Similar names and undocumented variants are not inferred to be world models;
this classification does not assign a chat context window or image-reading capability.
Only the exact world model exclusion is rechecked for every source, including configured, harness and ACP lists,
and when reading a cached list, even if a refresh fails. The broader discovery heuristics (`NOT_CHAT`, including
fragments such as `omni`, `image` and `guard`) do not override those sources or cached eligibility: their own
classification is preserved. A source's existing `chat: false` is never promoted to true. Configured lists keep
their order, but their starter is the first eligible chat model. Reading classification does not rewrite cached
state or saved model selections. If a previous classification cached an unrelated model as false, a successful
refresh from its source is needed to recover its eligibility; a failed refresh does not invent support.

Qwen 3.8 27B reads images and uses a 131,072-token context fallback, as documented in the
[Groq model card](https://console.groq.com/docs/model/qwen/qwen3.8-27b). This exact-model fallback does not infer
vision or a larger window for other Qwen variants; provider-reported windows still take precedence.
Cerebras's `qwen-3.8-27b` spelling also reads images. Its exact `cerebras/qwen-3.8-27b` ref (including an
 effort suffix) uses a conservative 65,536-token fallback: the
[model card](https://inference-docs.cerebras.ai/models/qwen-3.8-27b) distinguishes Free Trial (65,536) from
paid tiers and trial customers (131,072). The catalog currently carries neither an authorized account-tier signal
nor an effective account context window; listing a chat model or having a key proves neither. The LLM preflight
therefore uses this floor, not the paid capacity. Native usage, turn accounting, upkeep and the composer's persisted
usage still prefer an engine-reported `usage.window` over a name fallback; that measurement is not a new account
entitlement cache for later preflight calls. Neighboring IDs and other providers keep their existing fallbacks.
Cerebras does not inherit Groq's image cap: its documented limits vary by tier and endpoint, so this context
correction preserves existing vision support without inventing an account classification or a universal image cap.
Groq accepts at most three images per request for this model. If the prepared call carries more,
APX tries the next model in the chain without silently removing an image; with no suitable fallback it
asks for fewer images or another model. The Groq-specific cap is not inferred for other providers.

Cerebras's exact `cerebras/inkling-2-small` ref (including an effort suffix) reads images and uses a
65,536-token Free Trial context fallback. Its [model card](https://inference-docs.cerebras.ai/models/inkling-2-small.md)
documents a limited preview with 64K Free Trial and 256K Developer windows, text/image input and text output
through Chat Completions with tools. Listing does not establish account tier or preview entitlement; reported
`usage.window` still takes precedence in native usage/accounting, not as an entitlement for later preflight calls.
Neighboring IDs, aliases and other providers are not inferred to have this metadata. Image limits vary by tier
and dedicated endpoint; this fallback adds no universal image cap and leaves existing image preparation unchanged.
The existing OpenAI-compatible adapter carries user images and replays assistant reasoning/tool calls, but does
not send configurable reasoning effort. An effort suffix is recognized for metadata, not proof that its effort
was applied. Tool-result images and account-specific output budgets are not added by this metadata correction.
Neither fixture verification nor catalog listing establishes live inference compatibility or account access.
No launch notice, model selection, credentials or funds change. Public model guides are unchanged: this is
maintenance of the internal capability fallback, not a new setup or selection workflow.

The documented Claude Opus 4.6/4.7/4.8 and Sonnet 4.6 windows are 1,000,000 tokens; older Claude 4 variants keep
200,000. These fallbacks describe capabilities, not which models an account can access. Sources:
[OpenAI GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol) and
[Claude models overview](https://platform.claude.com/docs/en/models/overview).

A Gemini voice saved with a model Google retired falls back to `PINNED.geminiSpeech` on 404. Embedding defaults are
not swapped silently: vectors from another model do not mix, so a retired embedding model needs a release that
re-indexes.

Claude Code's reported startup or message model is not confirmed when it is only a selection alias
(`default`, `best`, `fable`, `opus`, `sonnet`, `haiku`, `opusplan`, including bracketed modifiers).
Only a concrete model reported for the main session confirms which model answered; an alias never
replaces an already reported concrete model. See [Claude Code model configuration](https://code.claude.com/docs/en/model-config).

## Daily check

The owner's APX runs a daily routine on the APX project that:

1. Runs `node scripts/model-catalog-check.ts` (pre-command): it refreshes every list through `apx models --refresh
   --json` and prints what appeared or left since the last run (kept in `.apx/model-catalog-last.json`), agent and
   router choices their provider no longer lists, and pinned ids missing from their provider's list.
2. Reads the official model and deprecation pages: [Gemini models](https://ai.google.dev/gemini-api/docs/models),
   [Gemini deprecations](https://ai.google.dev/gemini-api/docs/deprecations),
   [Groq models](https://console.groq.com/docs/models), [Groq deprecations](https://console.groq.com/docs/deprecations),
   [OpenAI models](https://platform.openai.com/docs/models), [OpenAI deprecations](https://platform.openai.com/docs/deprecations),
   [Anthropic models](https://docs.anthropic.com/en/docs/about-claude/models/overview),
   [Anthropic deprecations](https://docs.anthropic.com/en/docs/about-claude/model-deprecations),
   [OpenRouter models API](https://openrouter.ai/api/v1/models).
3. Compares them with every row of [What is kept by hand](#what-is-kept-by-hand): a pinned id with a shutdown date in
   the next 30 days or missing from its provider's list, a docs example id no provider lists, a new model family the
   window and image tables do not match, a new non-chat kind the catalog offers for agents.
4. When something changed, opens an APX task on a `fix/*` branch from `staging`. Catalog maintenance and launch
   notices are separate work: a new flagship family is considered for the secondary notice cards, not the welcome
   slideshow or `news/entries.ts`.

## Secondary launch notices

`models/announcements.ts` curates official launch facts (exact ID, date, source, capabilities, access restrictions,
and explicit compatibility verification). `models.list` returns one announcement per stable launch ID only when an
available engine's non-stale list contains that exact chat model. When only external-session harnesses list it,
the notice links to external-session settings and uses subscription-specific access wording, never API retention
or entitlement claims. Signed-in providers carry `access: plan` and open model settings with plan-specific wording;
API-key providers carry `access: api`. The catalog reapplies the current credential type even to cached lists.
When a model API also lists it, the action opens model settings and includes API conditions. Several engines do not
create several notices.
The panel renders these through `CornerCards` in both sidebar modes and at phone width, never through `NoticeStrip`
or the welcome slideshow. In the compact deck, operational warnings precede launch cards and community cards follow.
Dismissals share the existing device-local notice storage; refreshing the catalog or updating APX does not reset them.
Clearing browser storage does; dismissals do not sync across devices.

A provider announcement, APX integration and actual account availability are separate evidence. All initial notices
are explicitly pending compatibility verification; listing never promotes that state, proves entitlement or starts
inference. Only a separately verified integration may change `integration` to `verified`. Even then the notice asks
the owner to check account access before switching; its action opens model settings and never changes a model or
runs a paid request. Restricted launches without an eligibility signal and unsupported image-only launches are
excluded. Add a new launch only after reading an official source; daily list churn is not itself news. Keep English
and Spanish copy together and preserve its ID across copy changes so a dismissed announcement stays dismissed.
