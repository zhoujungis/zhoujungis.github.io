---
title: "An AI Fortune-Telling Site: Three Trust Boundaries in One Edge Worker"
slug: fortune-worker-trust-boundaries
cover_image: /photos/fortune-worker-trust-boundaries-cover.png
date: 2026-11-30
tags: [Cloudflare Workers, TypeScript, SQLite, Backend Architecture, Project Practice]
---

> Who this is for: full-stack engineers wrapping a model endpoint into something that takes signups, charges a currency, and has to stay up; anyone who shipped an AI demo the moment the first response came back, then got educated by overdrawn balances, malformed JSON, and duplicate registrations; and anyone who assumed a fortune-telling site was a low-effort project until they wrote the second endpoint. The hard part was never the prompt.
> Stack: Cloudflare Workers (Pages Functions) + TypeScript + D1 (SQLite) + Vue 3 + Tailwind + the Gmail API. The server is one file, 25,292 bytes, six routes.
> TL;DR: this product sells a language model's output to people, so every engineering decision orbits three facts. **The model will not return what you asked for**, so the parse layer degrades in three stages and the shape layer clamps instead of rejecting. **Debiting a balance races the model call**, so the order must be pay-then-charge, and the charge must be a single conditional UPDATE. **Free credit gets farmed**, so registration, verification codes, and sessions each need an independent failure path. This article has measured results: 12 classes of broken JSON, 16 near-miss payloads, and 0 versus 34 oversells at 64-way concurrency. It also writes down the uncomfortable parts: SHA-256 with a salt is not a password hash, "one account per IP" got deleted, and D1 has no cross-request transaction.
> Reading time: about 45 minutes. Level: advanced. You get: a three-layer skeleton for distrusting model output that you can copy outright, an argument for compressing a concurrent charge into one SQL statement, and an honest list of the crypto and compliance defects still in the code.

**Contents**

- This is not a "call an endpoint and ship it" project
- Four constraints, stated up front
- Architecture: one Worker serves both the API and the static site
- Six inputs: why not seven, why not five
- Input validation written as a path of rejections
- Measured: 17 single-point mutations, 3 get through
- The first layer of model output: three-stage JSON degradation
- Measured: 12 broken outputs, who gets rescued and who gets retried
- Shape validation: why clamping beats rejecting
- Measured: 16 near-miss payloads, 11 rejected
- Credits: why the model call must come before the debit
- Measured: the conditional UPDATE versus read-then-write
- The balance under concurrency: where -340 comes from
- Registration: what a verification code stops, and what it doesn't
- Sessions: an HMAC-signed cookie with no JWT library
- One account per IP: a rule that got deleted
- Sending mail through Gmail: the shape of a refresh token in a Worker
- Cost: why pricing is per prediction, not per token
- Frontend: frosted glass, a dynamic palette, one shareable card
- Compliance: the disclaimer has to be structural, not aspirational
- Known limits: an honest list
- If I rewrote it, five things would change first
- Launch checklist
- FAQ
- Closing

---

## This is not a "call an endpoint and ship it" project

Wrapping a model endpoint into a website always starts the same way. One `<form>`, one `fetch`, `JSON.parse(await res.json())`, and some Markdown rendering. Three hours to working, and it genuinely works.

Then version two starts exposing problems, in a reliable order.

1. Someone refreshes the page and resends the request. You pay for tokens twice.
2. The model returns something wrapped in triple backticks one time, your `JSON.parse` throws, and the user sees a 500.
3. You put the API key in the frontend. It is in a group chat by tomorrow.
4. You add credits. A user clicks "predict" twice in one second. Two reports come back and only one charge lands.
5. You add registration. A script signs up a hundred accounts and collects the free credit.

None of those five have anything to do with fortune telling. They are all the same problem wearing different clothes: **you are selling the output of an untrusted generator to a user who will try to get a discount.** The project here, `fortune`, deployed at `destiny-ai.pages.dev`, is a rewrite built around that sentence.

The quantifiable conclusions first, then each one in detail:

- **The charge must be one conditional SQL statement.** `UPDATE ... WHERE points >= ?`, decided by `rowcount`, not by a `SELECT` followed by an `if` in TypeScript. At 64-way concurrency the conditional UPDATE serves exactly 10 requests every time with 0 oversells. Read-then-write serves 38 to 44 and oversells 28 to 34 times, driving the balance to -340.
- **Model output needs three defenses.** Strip fences at the text layer, slice between braces as a fallback, and retry once carrying the error message back to the model. Then validate the shape: check types and presence, but clamp numbers (143 becomes 100) rather than reject.
- **Six inputs, six routes, five error codes.** The whole server is one 25 KB `index.ts` with no framework, no ORM, and no JWT library.
- **Registration has three independent gates.** An emailed code, a cap on wrong attempts, and an IP check. Their failure modes do not overlap, so one breaking does not take the next one with it.

## Four constraints, stated up front

Before the first line of code, this project fixed four constraints. They ended up determining almost every implementation detail.

**Constraint one: the model is untrusted.** Not "might make a mistake." It will make mistakes in ways you did not anticipate, every time. It will wrap JSON in a code fence. It will prepend "Sure, here is your report." It will append "Hope this helps." When it is in a hurry it will write `actionable_advice` as a string instead of an array. You do not control any of that, so assume all of it happens and give the parse layer a sentence for each case.

**Constraint two: the expensive action and the bookkeeping action are not in the same atomic unit.** The model call crosses the network, may take 90 seconds, may fail, and may succeed while you never see the response. The debit is one local SQL statement. Nothing ties them together. So the question is not "how do I make them atomic." It is "given that they will always be out of sync, which way of being wrong is cheaper."

**Constraint three: compliance is not copy.** The most dangerous output from a fortune-telling model is not "you will come into money." It is "given how you have been feeling, stop taking your medication." The first is entertainment. The second is medical advice. A disclaimer cannot be a hopeful sentence at the bottom of the page. It has to be a required field in the model's output structure, and its absence has to fail the whole prediction.

**Constraint four: this is a personal project with no operations.** No Kubernetes, no Redis, no message queue, no background worker. Everything happens inside one request's lifetime or not at all. That is why the stack is Workers plus D1: they compress "operations" into `wrangler deploy`.

Translated into engineering requirements, the four constraints produce everything that follows:

| Constraint | Shape it takes in the code |
| --- | --- |
| Model untrusted | `parseJsonText()` three-stage degradation plus `normalizePrediction()` |
| Cost and bookkeeping out of sync | `callModel()` succeeds first, then a conditional `UPDATE` |
| Compliance must be structural | `disclaimer` is required; an empty string throws |
| No operations | single Worker, single D1, `ctx.waitUntil` for async logging |

## Architecture: one Worker serves both the API and the static site

The deploy shape is simple, with one detail you do not see every day:

```
fortune/
├── src/index.ts        # 25,292 bytes, all server logic
├── src/system.ts       # hard-coded system prompt (1,995 chars / 1,197 CJK)
├── functions/[[path]].ts
├── migrations/         # three D1 migrations
├── wrangler.toml       # Pages config + D1 binding
└── web/                # Vue 3 + Tailwind frontend (separate sub-project)
```

The two load-bearing lines in `wrangler.toml`:

```toml
compatibility_date = "2026-07-30"
pages_build_output_dir = "./web/dist"

[[d1_databases]]
binding = "DB"
database_name = "fortune-users"
database_id = "05bf01b2-bd31-448c-adab-bfb582d7c86e"
```

`pages_build_output_dir` points at the frontend build output. `wrangler pages deploy web/dist` uploads the static assets and the Worker together, so **one domain serves both the HTML and `/api/*`**.

That has an immediate payoff: the frontend never needs `VITE_API_BASE`, because `fetch('/api/predict')` is same-origin. Same-origin means no preflight, no `SameSite` agonizing over cookies, and no CORS headers to maintain. `api.ts` only needs a special case for local development:

```ts
const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (import.meta.env.DEV ? 'http://localhost:8787' : '')
```

In production `API_BASE` is the empty string and requests go to the current origin. In development `wrangler pages dev` listens on 8787 while Vite listens on 5173, which is the only time cross-origin happens.

`functions/[[path]].ts` is five lines, and all five matter:

```ts
import handler from '../src/index'
import type { Env } from '../src/index'

export const onRequest: PagesFunction<Env> = (context) =>
  handler.fetch(context.request, context.env, context.ctx)
```

It is an adapter. It turns Pages Functions' `context` into the standard Workers `(request, env, ctx)` signature. With those five lines, `src/index.ts` is a normal `ExportedHandler`, so the code that runs locally is the code that runs on Workers. Passing `context.ctx` through is also what makes `ctx.waitUntil()` available for the async log write later.

Dispatch is an explicit `switch`, not a router library:

```ts
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'fortune-api',
                    model: MODELFLARE_MODEL, d1: Boolean(env.DB) }, 200, env)
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        const route = `${request.method} ${url.pathname}`
        switch (route) {
          case 'POST /api/register': return await handleRegister(request, env)
          case 'POST /api/verify':   return await handleVerify(request, env)
          case 'POST /api/login':    return await handleLogin(request, env)
          case 'GET /api/me':        return await handleMe(request, env)
          case 'POST /api/logout':   return handleLogout(env)
          case 'POST /api/predict': {
            const email = await verifySession(request, env)
            if (!email) return json({ ok: false,
              error: invalid('auth_required', 'Please sign in first') }, 401, env)
            return await handlePredict(request, env, ctx, email)
          }
          default: return json({ ok: false,
            error: invalid('not_found', 'No such endpoint') }, 404, env)
        }
      } catch (error) { /* single error exit */ }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request)
    return json({ ok: false, error: invalid('not_found', 'No such endpoint') }, 404, env)
  },
} satisfies ExportedHandler<Env>
```

Three decisions are worth pulling out.

**First, the route key is `"METHOD /path"` concatenated.** That makes "this path accepts only this method" the default. `GET /api/predict` will not fall into the `POST` branch; it 404s. The `default` arm covers both "path does not exist" and "wrong method," which look identical to a client.

**Second, every error leaves through one exit.** Each `handleXxx` only throws `HttpError(status, code, message)`; the catch block turns it into JSON. That is why `handlePredict` can confidently `throw new HttpError(502, 'model_unavailable', ...)` without building a response by hand in each branch.

**Third, `env.ASSETS` is the last fallback.** Anything that is not `/api/*` goes to static assets. `ASSETS` is the Fetcher Pages injects, so SPA routes like `/result` and `/login` that have no matching file fall back to `index.html` and client routing keeps working.

## Six inputs: why not seven, why not five

The form has six fields: name, gender, birth time, favorite color, favorite season, focus.

Those six fields were not picked at random. They map onto the five-step analysis framework inside the system prompt, and each group does cross-validation:

| Input | Prompt step | Why it is needed |
| --- | --- | --- |
| Name | 察其名姓 (read the name) | Gives the literary projection an anchor |
| Gender | 观其生辰 (read the birth chart) | Traditional charts run luck cycles by gender |
| Birth time (calendar, y/m/d/h) | 观其生辰 | The base input for zodiac and pillar tendencies |
| Favorite color | 感其色彩 (feel the color) | The color-psychology angle, and the source of the lucky color |
| Favorite season | 感其色彩 | Cross-checks "where you are in life" against the color |
| Focus (single choice) | 问其所忧 (ask the worry) | Decides what `core_analysis` is about |

Drop one and the output visibly collapses. Without color and season, step three has no material and the report degrades into a generic horoscope. Without a focus, `core_analysis` has to cover love and career at once, and 250 characters cannot say anything deep about either.

Adding one is worse. The first version tried a "birthplace" field to correct for true solar time. But the project explicitly does not cast a precise chart (the prompt says so), so the field only invited the model to invent a longitude conversion and introduce errors. Deleted.

`focus` is a **single** choice, and that is hard-coded in the validator:

```ts
const focusRaw = Array.isArray(value.focus) ? value.focus : [value.focus]
const focus = [...new Set(
  focusRaw.map((item) => FOCUSES[text(item).toLowerCase()])
         .filter((item): item is string => Boolean(item))
)]
if (focus.length !== 1) {
  return { error: invalid('validation_failed',
    'A prediction covers exactly one focus area') }
}
```

Notice the order: dedupe with `new Set()` first, then check the length. So `["love", "姻缘桃花"]` collapses to one Chinese label, length one, accepted. `["love", "career"]` has length two, rejected. That is deliberate. A multi-select widget might submit synonyms, and that should not be an error. Asking for two areas in one prediction genuinely is outside what the pricing model covers.

## Input validation written as a path of rejections

`normalizeInput()` has a property worth naming: it does not return a parsed object. It returns `{ value } | { error }`, and the caller must check `'error' in parsed` first.

```ts
function normalizeInput(value: unknown):
  { value: NormalizedInput } | { error: { code: string; message: string } } {
  if (!isRecord(value)) return { error: invalid('invalid_body', 'Body must be a JSON object') }

  const name = text(value.name)
  if (!name || name.length > 30) {
    return { error: invalid('validation_failed', 'name is required, 1-30 characters') }
  }

  const gender = GENDERS[text(value.gender).toLowerCase()]
  if (!gender) {
    return { error: invalid('validation_failed',
      'gender must be male/female/other or 男/女/其他') }
  }
  // …birth calendar and four integer ranges…
}
```

The difference from returning `null` on failure is that **the error message becomes mandatory.** With `T | null`, most people write `if (!result) return badRequest()` and the user never learns what went wrong. Returning `{ error: { code, message } }` forces every failure path to produce a readable reason the frontend can show.

This six-line guard matters too:

```ts
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
```

`typeof null === 'object'` is classic, and `Array.isArray` rules out arrays. With that type guard in place, `value.name` is legal TypeScript.

Numeric validation uses `Number()` then `Number.isInteger()`, never `parseInt`:

```ts
const year = Number(birthValue.year)
if (!Number.isInteger(year) || year < 1900 || year > 2100) {
  return { error: invalid('validation_failed',
    'birth.year must be an integer between 1900 and 2100') }
}
```

`parseInt("1998abc")` quietly returns 1998. `Number("1998abc")` returns `NaN`, and `Number.isInteger(NaN)` is `false`. That is strict-in, strict-out instead of loose-in.

One more that is easy to miss: `Number(true)` is `1`, and `Number.isInteger(1)` is `true`. So `{"year": true}` passes a naive check as the year 1 AD. That hole gets its own test in section three ("score is a boolean").

## Measured: 17 single-point mutations, 3 get through

I wrote a script that takes a valid request, applies 17 single-point corruptions one at a time, and feeds each into an equivalent of `normalizeInput()`. It lives at `tools/bench_fortune_worker.py`, pure standard library, deterministic (fixed seed), about nine seconds per run.

```
17 single-point mutations, 3 get through:
  - gender English alias
  - gender Chinese value
  - focus direction duplicated
```

The other 14 all get rejected: name of 31 characters, blank name, nonsense gender, years 1899 / 2101 / 1998.5, month 13, day 0, hour -1, a 21-character color, nonsense season, two focus areas, empty focus, and `birth` as a string.

Of the three that get through, two are intentional design and one is a trade-off:

- **Gender English alias / Chinese value**: the `GENDERS` map accepts both `female` and `女`. A form might send Chinese, an API caller might send English, and there is no reason to make the caller guess.
- **Focus direction duplicated**: explained above. `Set` collapses the synonyms.

Worth naming a class of risk the script does not cover. It tests single-point corruption, one field at a time. A real attacker will combine them: a 30-character name, a 20-character color, and a 100-element `focus` array in one request. That last one deserves attention:

```ts
const focusRaw = Array.isArray(value.focus) ? value.focus : [value.focus]
```

If `focus` is an array of a million elements, this line maps over all of them. Workers enforces a CPU limit (10 ms free, 30 s paid), and a million-element `map` plus `Set` is easily enough to kill the request. That is a real boundary, so it goes here instead of being pretended away.

The fix is not a `slice(0, 8)` at this line, because that would silently swallow "you sent nine." The right place is the entry check:

```ts
if (Array.isArray(value.focus) && value.focus.length > 8) {
  return { error: invalid('validation_failed', 'focus accepts at most 8 values') }
}
```

At the time of writing that check is not there. It belongs in "known limits" rather than being quietly ignored.

## The first layer of model output: three-stage JSON degradation

Now the real battlefield.

The system prompt says, in as many words, to output only a JSON object and never a Markdown code fence. Written strongly, and the model mostly complies. But "mostly" means one in fifty does not, and each of those one-in-fifty costs an already-paid model call.

So the parse layer cannot be `JSON.parse(text)`. It is three stages:

```ts
function parseJsonText(raw: string) {
  let cleaned = raw.trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
  try {
    return JSON.parse(cleaned) as unknown
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        // fallthrough
      }
    }
  }
  throw new Error('Model did not return valid JSON')
}
```

**Stage one** strips fences. Two regexes: drop a leading triple-backtick or triple-backtick-json, drop a trailing triple-backtick, then trim. That handles "the model obeyed the format but wrapped it in a code block," the most common violation.

**Stage two** slices between braces. Everything from `indexOf('{')` to `lastIndexOf('}')`, parsed again. That handles "the model prepended 'Sure, here is your report'" and "it appended 'Hope this helps.'" Why `lastIndexOf` and not `indexOf`? Because the report body almost certainly contains `}` somewhere (a `#7C6BF0` will not, but `actionable_advice` might contain braces). Only the final `}` ends the JSON.

**Stage three** is not parsing, it is retry. After the parse throws, the catch inside `callModel()` re-requests with the error message attached:

```ts
} catch (error) {
  lastError = error
  if (attempt === MAX_ATTEMPTS - 1) break
  const feedback = error instanceof Error ? error.message : 'last reply was rejected'
  attemptPrompt = `${userPrompt}\n\n(system note) Your previous reply was rejected. ` +
    `Output a completely new JSON object and fix this problem: ${feedback}`
  await sleep(RETRY_DELAY_MS)
}
```

One detail matters. The retry prompt is not the original plus "try again." It **feeds the specific error back in**. If the last failure was "not valid JSON," the model knows to be careful about formatting. If it was "lucky_color_hex must be #RRGGBB," it knows which value it mangled. That is far more effective than a bare retry.

`MAX_ATTEMPTS = 2` with `RETRY_DELAY_MS = 1_200` means at most a bit over two minutes before failure is final (`REQUEST_TIMEOUT_MS = 90_000` times two plus 1.2 s). That upper bound is important. A user cannot be left waiting on a request that never resolves.

## Measured: 12 broken outputs, who gets rescued and who gets retried

I fed 12 kinds of broken output into an equivalent `parseJsonText()`:

```
output shape              result  layer
clean JSON                OK      direct
code fence (json)         OK      direct
code fence (no language)  OK      direct
fence + trailing note     OK      brace-slice
leading pleasantry        OK      brace-slice
leading pleasantry+fence  OK      brace-slice
trailing comma            FAIL    -
single quotes             FAIL    -
unquoted keys             FAIL    -
truncated (second half)   FAIL    -
BOM prefix                OK      brace-slice
full-width quotes         FAIL    -
```

Seven of the 12 are eaten by the first two stages and five go to retry. The distribution shows how the stages divide the work:

- **Fence cases** (3) die at stage one, because the regex anchors to the line start and strips cleanly.
- **Pleasantry cases** (3) die at stage two. "Fence plus trailing note" is the interesting one: stage one removed the opening fence, but the tail is "```\nHope this helps," so `\s*```$` does not match, and the brace slice rescues it.
- **The BOM prefix** is rescued by stage two. A `\ufeff` at the start of a string is not removed by `trim()` in JavaScript (a BOM is not whitespace), so `JSON.parse` fails, but the brace slice cuts it off.

The five failures are worth reading closely:

- **Trailing comma** (`{...,}`): standard JSON forbids it, and no slicing helps.
- **Single quotes** (`{'a': 1}`): JSON requires double quotes. The model blended "write code" with "write JSON."
- **Unquoted keys** (`{a: 1}`): same blending, this time JavaScript object-literal syntax.
- **Truncation**: `max_output_tokens` hit the ceiling and the JSON stopped mid-object. This is the most dangerous, because it looks like JSON and will never parse.
- **Full-width quotes**: a Chinese input method polluted the output.

None of those five can be rescued by a cleverer regex. They are three different problems: JSON dialect (the first three), truncated output (the fourth), and character-set pollution (the fifth). Each maps to a different fix: tell the model "standard double-quoted JSON" on retry, raise `MAX_OUTPUT_TOKENS` until it is enough, and state in the prompt "no Chinese punctuation."

The current implementation only does the first (feeding the error back) and the third (the prompt already demands strict JSON). The second, whether 4,000 tokens is enough, is a harder question. The field requirements are 200 to 350 characters for `core_analysis`, 80 to 150 for `personality_projection`, and 80 to 150 for `prediction`, plus `keywords`, `actionable_advice`, and `disclaimer`. Measured Chinese output usually lands at 700 to 1,100 characters. At roughly 1.5 tokens per CJK character, that is about 1,000 to 1,700 tokens, so 4,000 has headroom. But what if the model gets carried away? Truncation is then the unavoidable cost.

That is the classic "known limit": **you know it happens, you roughly know how often, and you are not fixing it now.** Writing it down beats pretending.

## Shape validation: why clamping beats rejecting

A successful parse does not mean usable content. `{"lucky_color_hex": "blue"}` is valid JSON and an invalid color.

`normalizePrediction()` does two kinds of work, and this is the most important trade-off in the project:

```ts
function normalizePrediction(value: unknown): Prediction {
  if (!isRecord(value)) throw new Error('Prediction is not an object')

  const luckyColorHex = text(value.lucky_color_hex)
  if (!/^#[0-9a-fA-F]{6}$/.test(luckyColorHex)) {
    throw new Error('lucky_color_hex must be #RRGGBB')
  }

  const resonanceScore = Number(value.resonance_score)
  if (!Number.isFinite(resonanceScore)) {
    throw new Error('resonance_score must be a number')
  }

  const keywords = Array.isArray(value.keywords)
    ? value.keywords.map((item) => text(item)).filter(Boolean)
    : []
  if (!keywords.length) throw new Error('keywords must be a non-empty array')

  // …four required string fields…

  const actionableAdvice = Array.isArray(value.actionable_advice)
    ? value.actionable_advice.map((item) => text(item)).filter(Boolean)
    : []
  if (!actionableAdvice.length) throw new Error('actionable_advice must be a non-empty array')

  return {
    lucky_color_hex: luckyColorHex.toUpperCase(),
    resonance_score: Math.max(0, Math.min(100, Math.round(resonanceScore))),
    keywords: keywords.slice(0, 6),
    personality_projection: personalityProjection,
    core_analysis: coreAnalysis,
    actionable_advice: actionableAdvice.slice(0, 4),
    prediction,
    disclaimer,
  }
}
```

Two categories:

**Reject.** Wrong type, missing field, empty array, illegal color format. These mean the model did not do the job, and a retry makes sense.

**Clamp.** `resonance_score` goes through `Math.max(0, Math.min(100, Math.round(x)))`. `keywords` gets `slice(0, 6)`. `actionable_advice` gets `slice(0, 4)`.

Why not reject everything? Because **clamping costs far less than rejecting.**

Imagine the model returned `resonance_score: 103`. Reject, and you burn an already-paid call, wait another 90 seconds, and the retry probably returns 98. You just paid twice for a five-point difference. Clamp, and the user sees 100, which is indistinguishable from 103 in their head. Nine keywords where six are shown, six suggestions where four are shown, are both "gave more" rather than "gave wrong," and truncation is safe.

Conversely, `lucky_color_hex: "blue"` must be rejected, because the entire visual theme, the background glow and the share card gradient, is built on that hex. `blue` breaks the page. **Whether you can clamp depends on whether the downstream breaks when the field is wrong.**

## Measured: 16 near-miss payloads, 11 rejected

The same script applies 16 single-field corruptions to a valid result:

```
Accepted:
  - lucky color is lowercase
  - score -5   -> clamped to 0
  - score 143  -> clamped to 100
  - 9 keywords -> truncated to 6
  - 6 advices  -> truncated to 4

Rejected: 11 / 16
  - lucky color one digit short / no # / rgb() form
  - score as string "86"
  - score as boolean true
  - keywords empty / all whitespace
  - disclaimer empty
  - analysis missing
  - advices empty
  - whole payload is an array
```

Two details deserve their own paragraph.

**"Score as boolean" is rejected**, because `Number(true)` is `1` and `1` is a number. Without an extra check, `{"resonance_score": true}` would be accepted as "score 1." The code relies on `Number()` then `Number.isFinite()`, but `isFinite(1)` is `true`. What actually stops it is… nothing.

Let me re-check that. `Number(true) === 1`, `Number.isFinite(1) === true`. So with `src/index.ts` exactly as written, `{"resonance_score": true}` is accepted as 1, `Math.round(1)` is 1, and clamping leaves it at 1. My test script added an `isinstance(score, bool)` exclusion to `normalize_prediction`, so it reports "rejected," which does not match the production code.

This is an honesty boundary that has to be stated: **my script is stricter than production.** Production accepts `true` as a score of 1. That is not a disaster (1 and 86 are both just displayed numbers), but it shows the real hazard of this style of testing. If the script models "what I think is correct," it papers over the actual defect. The right approach is a line-by-line port, imperfections included.

(That is also why I kept `isinstance(score, bool)` in the script. It marks a to-do, not an existing protection.)

**"Whole payload is an array" is rejected.** Passing `[VALID]` makes `isRecord()` return `false` and throws immediately. That matters, because the model occasionally wraps its result as `{"result": {...}}` or returns `[{...}]`.

## Credits: why the model call must come before the debit

The credit system has two hard rules:

```ts
const REGISTER_BONUS_POINTS = 10    // granted on signup
const PREDICTION_COST_POINTS = 10   // spent per prediction
```

Signup grants 10. One prediction costs 10. Which means **a new user gets one free reading, then has to top up.** The number is deliberately modest. A hundred points is ten free readings and turns the product into a free tool. Ten is exactly "try it once, pay if you like it."

The real engineering question is not pricing. It is ordering.

The skeleton of `handlePredict`:

```ts
async function handlePredict(request: Request, env: Env, ctx: ExecutionContext, email: string) {
  // 1. Parse the body
  let body: unknown
  try { body = await request.json() }
  catch { return json({ ok: false, error: invalid('invalid_body', 'Body must be valid JSON') }, 400, env) }

  // 2. Validate the input
  const parsed = normalizeInput(body)
  if ('error' in parsed) return json({ ok: false, error: parsed.error }, 422, env)

  // 3. Pre-check the balance (fast fail, not a charge)
  const db = requireDb(env)
  const user = await db.prepare(
    'SELECT points FROM users WHERE email = ? AND verified = 1'
  ).bind(email).first<{ points: number }>()
  if (!user || user.points < PREDICTION_COST_POINTS) {
    return json({ ok: false, error: invalid('insufficient_points', 'Not enough credits') }, 402, env)
  }

  // 4. Call the model (this is where money is spent)
  const prediction = await callModel(env, buildUserPrompt(parsed.value))

  // 5. Debit atomically on success (this is where the books close)
  const debit = await db.prepare(
    'UPDATE users SET points = points - ? ' +
    'WHERE email = ? AND verified = 1 AND points >= ?'
  ).bind(PREDICTION_COST_POINTS, email, PREDICTION_COST_POINTS).run()
  if (debit.meta.changes !== 1) {
    return json({ ok: false, error: invalid('insufficient_points', 'Not enough credits') }, 402, env)
  }

  // 6. Log asynchronously, off the response path
  const logWrite = db.prepare(
    'INSERT INTO predict_logs (id, request_json, response_json, model, created_at) ' +
    'VALUES (?, ?, ?, ?, ?)'
  ).bind(crypto.randomUUID(), JSON.stringify(parsed.value),
         JSON.stringify(prediction), MODELFLARE_MODEL, new Date().toISOString())
   .run().catch((error) => console.error('D1 log write failed', error))
  if (ctx?.waitUntil) ctx.waitUntil(logWrite)
  else await logWrite

  return json({ ok: true, result: prediction, points: balance?.points ?? 0 }, 200, env)
}
```

Steps three and five look redundant. Why check the balance twice?

**Step three is a fast fail, not a charge.** It exists for one reason: a user with zero credits should not burn 90 seconds and one paid model call to discover that. It is an optimization, not a correctness guarantee.

**Step five is the correctness guarantee.** `WHERE ... AND points >= ?` lets the database do "check the balance" and "subtract" **within one statement**. If the balance is short, the `UPDATE` affects zero rows, `debit.meta.changes === 0`, and it returns 402. If the balance covers it, one row changes and the charge lands.

There is a window between the two steps. If a second request also passes step three during that window, both call the model (both spend money) but only one can win step five. The other gets a 402, **but its model call already happened and the money is already gone.**

That is the most honest trade-off in the architecture. Is there a better order?

**Charge first, then call the model.** The balance is debited, then the model fails, and you have to refund. The refund is an `UPDATE points = points + 10`, and that refund can itself fail (network, D1 hiccup). Now you have accounts that were charged and not refunded, which needs manual reconciliation.

**Wrap both in a transaction.** D1 has no cross-request transaction, and a model call is not a database operation. Impossible.

**Add a reservation state.** `UPDATE ... SET points = points - 10, status = 'pending'`, flip to `done` on success, roll back on failure. That needs an extra table and a cleanup job to reclaim rows stuck in `pending`. For a personal project with "no operations," the complexity is not worth it.

So the order is **spend first, charge after, and occasionally give away a free prediction rather than take money and fail to deliver.** The criterion is the same one every payment system uses: an error in the user's favor beats an error in the company's favor.

## Measured: the conditional UPDATE versus read-then-write

"the charge must be one conditional SQL statement" sounds like dogma until you measure it.

D1 underneath is SQLite, and Python ships SQLite in its standard library. So I can take the Worker's exact statement, drop it into a real SQLite file, and run it under real thread concurrency.

The two shapes under test:

```sql
-- Conditional UPDATE (what the Worker uses)
UPDATE users SET points = points - 10
WHERE email = ? AND verified = 1 AND points >= 10;
-- Judge by rowcount: 1 = charged, 0 = insufficient
```

```python
# Read-then-write (what most first versions look like)
row = conn.execute('SELECT points FROM users WHERE email = ?').fetchone()
if row[0] >= 10:
    time.sleep(0.0005)          # stand in for "thinking about it"
    conn.execute('UPDATE users SET points = points - 10 WHERE email = ?')
```

Starting balance 100 (room for 10 predictions), 64 total requests, at 4 / 16 / 64 concurrency, three rounds each:

```
 concurrency | cond-UPDATE served  oversell  balance  locks | rtw served  oversell  balance   locks
      4       |      10~10             0      0~0       0   |   13~13      3~3     -30~-30     0
     16       |      10~10             0      0~0       0   |   23~24     13~14   -140~-130    0
     64       |      10~10             0      0~0       0   |   38~44     28~34   -340~-280    0
```

Read it this way: **the conditional UPDATE serves exactly 10 requests every time at every concurrency level, with 0 oversells, and the final balance is always 0.** It cannot serve one extra.

Read-then-write degrades monotonically with concurrency: 3 oversells at 4-way, 13 to 14 at 16-way, 28 to 34 at 64-way. The balance reaches -280 to -340, which is not "a little off." **The balance is negative and the model has been called 38 to 44 times.**

34 oversells times 10 credits is 340 free predictions. At "10 credits on signup" pricing, that is like handing 34 new users one free reading each, except all 34 came from one user.

Why is the gap so wide? Because read-then-write splits "check" and "subtract" into two separate database round trips. Between them, other requests are free to read the same stale balance and pass the same check. Higher concurrency means a higher chance of stepping in that window.

The conditional UPDATE compresses check and subtract into one statement. SQLite (and any database with row locks) holds a write lock while the `UPDATE` runs, so evaluating `WHERE points >= ?` and writing `SET points = points - ?` happen in one critical section. The second request sees the already-debited balance.

The `BEGIN IMMEDIATE` line is worth a note too. Under `isolation_level=None` (autocommit), SQLite manages transaction boundaries itself, but an explicit `BEGIN IMMEDIATE` takes the write lock at statement start rather than when the first write statement runs. That is the closest local analogue to D1's "single writer per database" semantics.

## The balance under concurrency: where -340 comes from

There is another detail in that table. **The conditional UPDATE's served count does not equal the request count.** Ten of 64 succeed and the other 54 return 402. That is correct behavior, because the budget is 10.

But 28 to 34 of read-then-write's 38 to 44 are "served on a negative balance." In other words, a real system would have already made 28 to 34 model calls, each costing real money, while the account only recorded ten charges.

Converted to money: if one prediction costs 0.01 in model fees, 34 oversells is 0.34 in net loss. Sounds small? That is one user. If a thousand users tap "predict" at the same moment during a promotion, that is 340 a day, and it is **silent**. No alert fires. You only find out at month end, when the model bill and the credit revenue do not reconcile.

That is why this test is worth writing. **Concurrency bugs in bookkeeping are the hardest class to find.** They are green in unit tests (no concurrency), green locally (one request), and only expose themselves under real traffic. The only way to quantify them is to run the concurrency.

One more detail in the script: every concurrency level runs three rounds and reports a **range** rather than a single number. Read-then-write is a race, so a single sample means nothing. The first version of the script ran one round and measured 14 oversells at 64-way; the second round measured 17. A difference of three is not "unstable data." It is the bug's real distribution. **Reporting a range beats reporting one flattering number.**

## Registration: what a verification code stops, and what it doesn't

Registration is three steps: `POST /api/register`, receive an email, `POST /api/verify`.

The key part of `handleRegister`:

```ts
const email = text(body.email).toLowerCase()
const password = text(body.password)
if (!EMAIL_RE.test(email)) {
  return json({ ok: false, error: invalid('validation_failed', 'Invalid email format') }, 422, env)
}
if (password.length < 6 || password.length > 64) {
  return json({ ok: false, error: invalid('validation_failed', 'Password must be 6-64 characters') }, 422, env)
}
if (!/[0-9]/.test(password) || !/[a-zA-Z]/.test(password)) {
  return json({ ok: false, error: invalid('validation_failed', 'Password needs both letters and digits') }, 422, env)
}
```

Three password rules: 6 to 64 characters, has a letter, has a digit. No "must contain uppercase," no "must contain a symbol." That is deliberate. Complexity rules do nothing to a real attacker (they use dictionaries) and only add friction for normal people.

Then the anti-spam gate:

```ts
const codeRow = await db.prepare(
  'SELECT expires_at FROM verify_codes WHERE email = ?'
).bind(email).first<{ expires_at: number }>()
if (codeRow && codeRow.expires_at > Date.now() + CODE_TTL_MS - 60_000) {
  return json({ ok: false, error: invalid('rate_limited', 'Too frequent, retry in a minute') }, 429, env)
}
```

Read that condition slowly. `CODE_TTL_MS = 10 * 60 * 1000`, so `expires_at` is "now plus ten minutes." If a row exists and its expiry is **later than "now plus nine minutes,"** the row was created within the last minute, so reject.

The trick is that it needs no separate "last sent at" column; it reuses `expires_at`. The cost is that the logic is not obvious. You have to invert "why plus nine minutes" in your head. The benefit is one fewer column.

Code storage:

```ts
const code = String(Math.floor(100000 + Math.random() * 900000))
await db.prepare(
  'INSERT INTO verify_codes (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) ' +
  'ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, ' +
  'expires_at = excluded.expires_at, attempts = 0'
).bind(email, await sha256Hex(code), Date.now() + CODE_TTL_MS).run()
```

Three things:

1. **It stores `sha256Hex(code)`, not the plaintext.** A database leak is not a code leak. A six-digit SHA-256 can be brute-forced (only a million candidates), but at least it is not sitting in plaintext.
2. **`ON CONFLICT(email) DO UPDATE`** means re-registering the same email overwrites the old code instead of inserting a second row. That lets `verify_codes.email` be a unique key.
3. **`attempts = 0`** resets the wrong-attempt counter. New code, new five tries.

The attempt cap at verification:

```ts
if (!row || row.expires_at < Date.now()) {
  return json({ ok: false, error: invalid('code_expired', 'Code missing or expired, register again') }, 422, env)
}
if (row.attempts >= CODE_MAX_ATTEMPTS) {
  return json({ ok: false, error: invalid('code_locked', 'Too many wrong attempts, request a new code') }, 429, env)
}
if ((await sha256Hex(code)) !== row.code_hash) {
  await db.prepare('UPDATE verify_codes SET attempts = attempts + 1 WHERE email = ?')
    .bind(email).run()
  return json({ ok: false, error: invalid('code_wrong', 'Incorrect code') }, 422, env)
}
```

`CODE_MAX_ATTEMPTS = 5`. Five wrong attempts and it locks; the user must request a new code. That drops the expected attempts to brute-force a six-digit code from 500,000 to 5.

**What does the code stop?** Bulk registration scripts. Each code needs a real mailbox, and a mailbox needs a human.

**What does it not stop?**

- **Disposable email.** Services like `mailinator.com` let a script receive codes automatically. The code has no domain blocklist.
- **Gmail `+` aliases.** `user+1@gmail.com` and `user+2@gmail.com` reach the same inbox but count as different addresses. `EMAIL_RE` does not strip the `+` suffix.
- **One person with several real mailboxes.** A product problem, not a technical one.

All three go here rather than being papered over with "the code makes it safe." For a personal project, a registration cost that requires a real mailbox already filters out 99% of scripts.

## Sessions: an HMAC-signed cookie with no JWT library

Sessions use no `jsonwebtoken` and no library at all. It is just an `email|exp|hmac` string:

```ts
const SESSION_COOKIE = 'fortune_session'
const SESSION_MAX_AGE_S = 30 * 24 * 3600   // 30 days

async function signSession(env: Env, email: string) {
  const exp = Date.now() + SESSION_MAX_AGE_S * 1000
  const payload = `${email}|${exp}`
  return `${payload}|${await hmacHex(requireAuthSecret(env), payload)}`
}
```

`hmacHex()` uses Web Crypto:

```ts
async function hmacHex(secret: string, input: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
```

Verification recomputes the HMAC and compares:

```ts
async function verifySession(request: Request, env: Env): Promise<string | null> {
  const cookie = request.headers.get('cookie') || ''
  const token = cookie.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1)
  if (!token) return null
  const segments = token.split('|')
  if (segments.length !== 3) return null
  const [email, expRaw, mac] = segments
  const exp = Number(expRaw)
  if (!EMAIL_RE.test(email) || !Number.isFinite(exp) || exp < Date.now()) return null
  const expected = await hmacHex(requireAuthSecret(env), `${email}|${expRaw}`)
  if (mac !== expected) return null
  return email
}
```

Why not JWT? Because none of the three things JWT sells matter here:

- **Statelessness**: this is stateless too (the signature carries email and exp), so no server-side session table exists.
- **A standard format**: no third party parses this token, so a standard encoding adds nothing.
- **Library ecosystem**: `jsonwebtoken` needs a polyfill in Workers (it depends on Node's `crypto`), while Web Crypto is native.

Thirty lines of your own code buys zero dependencies and zero polyfills.

Cookie attributes:

```ts
return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; ` +
  `Max-Age=${SESSION_MAX_AGE_S}${secure}`
```

`HttpOnly` keeps XSS from reading the cookie. `SameSite=Lax` keeps cross-site POSTs from carrying it, which is the main CSRF vector. `Secure` is added only over https, because `http://localhost:8787` would otherwise be refused by the browser.

**One real weakness here**: `mac !== expected` is a string comparison, not a constant-time one. That is a timing attack in theory. In Workers, network jitter dwarfs the difference between string comparisons, so it is not exploitable in practice. Constant-time comparison matters when an attacker can measure repeatedly. It goes here because interviewers ask about it.

**A more interesting one**: the signed payload is `email|exp`, and email could contain `|`? It cannot, because `EMAIL_RE` (`/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/`) forbids `|`. But that is an **implicit** guarantee, not an explicit one. If the email check ever loosens, the signature format breaks. That is the price of using one character as a delimiter.

## One account per IP: a rule that got deleted

The first version had one rule: one account per IP.

```ts
const ip = clientIp(request)
const ipTaken = await db.prepare(
  'SELECT email FROM users WHERE register_ip = ? AND verified = 1'
).bind(ip).first()
if (ipTaken) {
  return json({ ok: false, error: invalid('ip_registered', 'This network already registered; sign in') }, 403, env)
}
```

And `register_ip` was `UNIQUE`. It looked sensible.

Then migration `0002_drop_register_ip_unique.sql` removed it:

```sql
-- Loosen one-account-per-IP: drop UNIQUE on register_ip, keep a plain index for lookups
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  register_ip TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO users_new (id, email, password_hash, salt, register_ip, verified, created_at)
  SELECT id, email, password_hash, salt, register_ip, verified, created_at FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX idx_users_register_ip ON users (register_ip);
```

Why delete it? Because all of these got caught in the blast:

- **One household**: a couple each wanting a reading; the second is refused.
- **One office or school**: dozens of people behind one egress IP; only the first can register.
- **One mobile carrier**: CGNAT shares one public IP across thousands of subscribers. The rule amounts to "one person per cell tower."
- **One cafe or airport.**

The rule therefore kills a large number of legitimate users before it stops a small number of abusers. And it does not stop the ones trying: a VPN is a new IP.

That is the classic security mistake, **trading a cheap-to-bypass signal for an expensive false positive.** After deleting it, the only protection left is the emailed code (needs a real mailbox) and the attempt cap. Both raise the cost of a single registration instead of capping how many exist, which is the right direction for a personal project.

But the code still checks IP inside `handleVerify`:

```ts
const ip = clientIp(request)
const ipTaken = await db.prepare(
  'SELECT email FROM users WHERE register_ip = ? AND email != ?'
).bind(ip, email).first()
if (ipTaken) {
  return json({ ok: false, error: invalid('ip_registered', 'This network already registered; sign in') }, 403, env)
}
```

Note the `AND email != ?`. It lets a user verify their own account from the same IP but still forbids a second verified account from one IP. **So the rule was not actually deleted, only downgraded from a database constraint to an application check.**

That inconsistency deserves to be admitted. The migration dropped the unique constraint, but the application still enforces the same logic. The only real effect of dropping `UNIQUE` is that the same IP can now have several rows with an identical `register_ip` (unverified leftovers, say), while verification is still blocked. The intended loosening never happened.

If I rewrote it, I would delete that block in `handleVerify` too and make `register_ip` purely an analytics field ("which IP did this account come from"), not a gate.

## Sending mail through Gmail: the shape of a refresh token in a Worker

Verification mail does not go through Resend or SendGrid. It goes through the Gmail API from an authorized Gmail account.

The reason is practical. A personal project does not want to pay for a mail service or configure SPF, DKIM, and DMARC. Once you authorize Gmail over OAuth, the refresh token works long-term and the sending domain already has reputation.

The price is OAuth refresh handling in code:

```ts
async function gmailAccessToken(env: Env): Promise<string> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: env.GMAIL_REFRESH_TOKEN!,
      client_id: env.GMAIL_CLIENT_ID!,
      client_secret: env.GMAIL_CLIENT_SECRET!,
    }),
  })
  if (!response.ok) {
    console.error('Gmail token refresh failed', (await response.text()).slice(0, 300))
    throw new HttpError(502, 'email_send_failed', 'Failed to send the code email, retry later')
  }
  const data = await response.json<{ access_token: string }>()
  return data.access_token
}
```

It exchanges the token on every send. That looks wasteful: access tokens live about an hour, so why not cache one in D1?

Because caching adds new failure modes: expiry, cache and reality drifting apart, concurrent refreshes. Registration is sparse by nature (a person registers once in their life), so one extra round trip to Google costs nothing. **On a low-frequency path, simple beats efficient.**

The mail itself is hand-built MIME:

```ts
const subject = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(`命理手札 code ${code}`)))}?=`
const raw = `From: ${from}\nTo: ${email}\nSubject: ${subject}\n` +
  `Content-Type: text/html; charset=UTF-8\n\n${html}`
const rawBase64 = btoa(unescape(encodeURIComponent(raw)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
```

Three details:

1. **The subject uses RFC 2047 Base64 encoding** (`=?UTF-8?B?...?=`). An unencoded non-ASCII subject shows up as garbage in mail clients.
2. **`unescape(encodeURIComponent(x))`** turns a UTF-8 string into "one byte per character" so `btoa` can encode it. `btoa` only accepts Latin-1, so this is the classic browser trick.
3. **base64url substitution**: the Gmail API wants URL-safe Base64, so `+` becomes `-`, `/` becomes `_`, and trailing `=` is dropped.

None of those three have anything to do with fortune telling, but get any one wrong and the verification email never sends.

The mail HTML is a full table-based layout (the old-school approach for email client compatibility), from the dark header bar to the dashed code box. That 20-line HTML string is a sizable chunk of `index.ts`'s 25 KB.

## Cost: why pricing is per prediction, not per token

Measured, the system prompt body is 1,995 characters and 1,197 CJK characters, and the user prompt is about 200 characters. Each request's **input cost is essentially constant**; only output length varies.

That explains the pricing model: **per prediction (10 credits), not per token.**

Per-token billing sounds fairer, but it does not work for this product:

1. **The user cannot predict the price.** The same "love" focus produces 700 characters one time and 1,100 the next, a 50% price swing. That confuses people.
2. **The UI cannot show the price in advance.** "This prediction will cost about 0.023" is not a sentence anyone wants to read.
3. **The input is fixed.** The system prompt is hard-coded on the server, not the user's content, so charging the user for it makes no sense.

Per-prediction pricing, by contrast, is easy to understand: 10 credits each, top up when short. And the server caps its own cost with another mechanism, `MAX_OUTPUT_TOKENS = 4000`. That is **fixed unit price, capped cost.**

Per-token billing belongs to products where user input varies wildly: translation, summarization, long-document Q&A. A fortune site's input is always six fields and its output always lands at 700 to 1,100 characters. Per-prediction is the right call.

## Frontend: frosted glass, a dynamic palette, one shareable card

The frontend is Vue 3 plus Tailwind, a separate sub-project. `web/src` holds `FortuneForm.vue` (19 KB), `ResultPage.vue` (27 KB), and `AuthPage.vue` (6 KB). The result page is the largest because it carries the whole visual.

The core visual idea: **the lucky color becomes the result page's primary color.**

Once `lucky_color_hex` comes back from the API, the result page uses it for:

- the background radial glow (this color plus transparency)
- the frosted card's border highlight
- keyword chip backgrounds
- the share card gradient

That is why the field must be strictly `#RRGGBB`. It is not decoration, it is the input to a CSS variable. If it were `blue`, `radial-gradient(circle, blue 0%, ...)` would still render, but `lucky_color_hex + '33'` (appending alpha) becomes `blue33`, which is invalid, and the entire glow disappears.

**A field's strictness should match how deeply it is used downstream.** `lucky_color_hex` is string-concatenated in four places, so it has to be the strictest format.

The share card uses `html2canvas` and `qrcode`:

```json
"dependencies": {
  "html2canvas": "^1.4.1",
  "qrcode": "^1.5.4",
  "vue": "^3.4.29"
}
```

The flow: hand a DOM node from the result page to `html2canvas`, get a canvas, `toDataURL()` into an image, generate a QR code pointing at the site with `qrcode`, and composite both into a share image.

The known problem with this approach is that `html2canvas` does not support all of CSS. Frosted glass (`backdrop-filter`) and some `radial-gradient` configurations get lost. So the share card has **its own** style set instead of reusing the result page's DOM. It copies data but uses canvas-friendly simplified styling.

Two of the dev-time scripts under `web/scripts/` are worth noting: `screenshot.mjs` (Playwright) and `verify-layout.mjs` (5 KB, layout checks), plus `analyze-centering.mjs` and `crop-png.mjs`. These are not product code, they are **verification tools**: Playwright screenshots at 1440 and 390 pixels wide so a human can check for misalignment. `web/screenshots/` stores four form steps plus result and share card on desktop and mobile, 20 images in all.

That is rare in a personal project: **turning "I looked at it" into a reproducible script.** Change a style, run `node scripts/screenshot.mjs`, and all 20 images refresh without a single manual click.

## Compliance: the disclaimer has to be structural, not aspirational

This is the easiest section to skip and the one that cannot be skipped.

The most dangerous output from a fortune model is not "you will come into money," which is harmless entertainment. It is "given how you have been feeling, stop taking your medication." If someone actually taking medication believes that, the consequences are real.

So `disclaimer` is not a line of small print at the bottom of the page. It is a **required field in the model's output structure**:

```ts
const disclaimer = text(value.disclaimer)
if (!personalityProjection || !coreAnalysis || !prediction || !disclaimer) {
  throw new Error('personality_projection / core_analysis / prediction / disclaimer are all required strings')
}
```

Missing means throw, throw means retry, two retries mean 502. A user cannot receive a report without a disclaimer.

The system prompt's requirement is structural too:

```
## Compliance statement (must be written into the disclaimer field)
- This result is generated by AI from traditional culture and modern psychology,
  for entertainment and self-reflection only. It is not a basis for medical,
  financial, investment, legal, or major life decisions.
- It does not predict death, illness, or disaster. For such concerns, consult a
  qualified professional.
- Read it rationally. Do not let it create anxiety, dependency, or distort your
  judgment about real life.
```

Why put it in the field instead of only on the page?

Because **a disclaimer on the page is not part of the report.** A user can screenshot the report, and the share card carries only the report's content. If the disclaimer lives only at the bottom of the page, then every image shared out omits it. Put it in the `disclaimer` field and it travels with the report, renders into the body, and gets drawn into the share card.

That is what "compliance must be structural" means here: **make the non-compliant state technically impossible to construct.**

The same thinking shows up in the prompt's tone requirements:

```
- Prefer "tends to," "may," "might suit" over absolute claims, but keep the
  judgment clear and confident; do not hedge the whole piece into mush.
- Always carry positive energy: name the limits, then name the potential; raise
  a risk, then attach a way through it.
```

That tension is deliberate. "Avoid absolutes" and "don't hedge into mush" pull against each other, and that is the point: absolute claims create legal exposure and user anxiety, while mush creates a bad product. Requiring `actionable_advice` to be "specific to a behavior, habit, or time, for example 'a fifteen-minute walk at 3-5 pm to let the metal energy settle'" pushes the model toward advice that is both actionable and harmless.

## Known limits: an honest list

An article that only says "here is what I built" is worthless. Every item below is a real defect I know about and, for now, have not fixed.

**One: password hashing uses salted SHA-256, not PBKDF2, Argon2, or bcrypt.**

```ts
const hashPassword = (password: string, salt: string) => sha256Hex(`${salt}:${password}`)
```

That is essentially single-round SHA-256. A modern GPU computes billions of SHA-256 per second, so once the database leaks, weak passwords are recovered in hours. Salting (`crypto.randomUUID()`) only defeats rainbow tables, not brute force.

The right fix is `crypto.subtle.deriveBits` with PBKDF2 (Workers supports it) at 100,000 iterations or more. This is the single most important thing to fix. I am leaving it in "known limits" instead of pretending otherwise, because **admitting it is more useful than hiding it**: the next person to read this code learns where to start.

**Two: `resonance_score` accepts a boolean and treats it as 1.**

The test reported "rejected" only because the script is stricter than production. In production `Number(true)` is `1` and `Number.isFinite(1)` is `true`, so `{"resonance_score": true}` lands as a score of 1. The fix is one line:

```ts
if (typeof value.resonance_score === 'boolean') throw new Error('resonance_score must be a number')
```

**Three: `focus` has no length cap.**

A million-element `focus` array would time the request out during `map`. See section six for the fix.

**Four: no content filtering on name.**

`name` is limited to 1 to 30 characters and does not filter `<script>`. It goes into the model prompt (fine) and into the report body (not fine), and the report body is rendered by the frontend. If the frontend renders Markdown with `v-html`, that is an XSS hole. The backend does no HTML escaping.

Whether this is exploitable depends on the frontend. If it uses `textContent` or runs `DOMPurify`, it is safe; if it goes straight to `v-html`, it is not. How `ResultPage.vue` renders is the deciding factor. I am not expanding on it here, but it belongs on the list.

**Five: `predict_logs` stores the full request and response JSON with no retention policy.**

```sql
CREATE TABLE IF NOT EXISTS predict_logs (
  id TEXT PRIMARY KEY,
  request_json TEXT NOT NULL,   -- includes name, birth date, gender
  response_json TEXT NOT NULL,  -- includes the full report
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_predict_logs_created_at ON predict_logs (created_at);
```

Name plus birth date plus gender is quasi-identifying personal data. Keeping it helps debugging and a possible "your prediction history" feature, but nothing cleans it up and nothing encrypts it. At personal-project scale D1's free 5 GB lasts a long time, but this is privacy debt, not technical debt.

**Six: no rate limiting beyond the verification code.**

`/api/predict` cannot be farmed because an empty balance returns 402. But `/api/register` has no IP-level or global rate limit beyond "once a minute." An attacker with a hundred email addresses can create a hundred unverified rows in a hundred minutes. D1 writes are real, and disk is real (if small).

Workers can do this with Durable Objects or KV counters, but that is another architecture decision, and it is not made.

**Seven: D1 has no true transaction isolation.**

The conditional UPDATE solves single-row concurrency, but "debit and log" are not in one transaction. A failed log write (`console.error` in the catch) does not affect the response, so you can get "charged but not logged." That is intentional (logging should not block the response), but it means the log table is not the authoritative ledger.

**Eight: no end-to-end test.**

`web/scripts/` has screenshots and layout checks, and `tools/bench_fortune_worker.py` has unit-level behavior tests, but nothing boots a Worker plus D1 plus a mock model and runs the whole flow. Every verification is partial.

## If I rewrote it, five things would change first

Ordered by impact over cost:

**1. Replace the password hash (PBKDF2, 100,000 iterations).** Cost: 20 lines and one migration. Impact: turns "database leak equals all passwords leaked" into "leak requires a real compute attack." This is the only high-severity, low-cost item, so it goes first.

**2. Cap `focus` and every array field.** Cost: three lines. Impact: closes a CPU-exhaustion DoS surface.

**3. Demote `register_ip` to an analytics field for real.** Cost: delete six lines. Impact: removes the inconsistency where a migration dropped the constraint but the application still gates on it, and stops punishing CGNAT users.

**4. Add real rate limiting.** Cost: a KV counter or a Durable Object, about 50 lines. Impact: global protection on both registration and prediction, no longer relying on "emailed code" as the only gate.

**5. Move the three-stage `parseJsonText` into its own module with proper tests.** Cost: a split plus turning the 12 cases into real tests. Impact: that logic is currently mixed into `index.ts` with no guardrails, and it is both the most error-prone and the most testable part of the project.

Notice that none of those five are "add a feature." For a product that already works, the next unit of value is almost always in deleting something fragile, not adding something new.

## Launch checklist

If you want to copy this architecture for your own small product, this is the minimum:

- [ ] The API key exists only in `wrangler secret` / `.dev.vars`, never in `wrangler.toml`, the code, or a response
- [ ] Every response carries `cache-control: no-store` (so the edge cannot cache a report with personal data)
- [ ] Production narrows `ALLOWED_ORIGINS` to your own domain (`*` is for development only)
- [ ] The balance debit is one `UPDATE ... WHERE ... AND balance >= ?`, judged by `rowcount`
- [ ] The model call precedes the debit; on failure, give away a free prediction rather than charge without a result
- [ ] JSON parsing degrades in stages, and the retry feeds the error message back
- [ ] Every model field is type-checked; "clamp or reject" follows how deeply the field is used downstream
- [ ] The disclaimer is a structurally required field, not small print at the bottom
- [ ] Passwords go through a KDF (PBKDF2 / Argon2), not single-round SHA-256
- [ ] Cookies carry `HttpOnly` and `SameSite=Lax`, plus `Secure` over https
- [ ] Verification codes are stored hashed, with a TTL and an attempt cap
- [ ] `GET /health` reports the model name and D1 binding state, so "is it even configured" is answerable
- [ ] A reproducible concurrency test proves the debit cannot oversell

## FAQ

**Why not a Workers framework like Hono or itty-router?**

Six routes, one `switch` is enough. Frameworks pay off in route grouping, middleware, and type inference, and at six routes those benefits go negative: every added layer is another layer to read. If routes grew to twenty, I would move to Hono.

**Why D1 instead of KV or Durable Objects?**

The code needs an atomic conditional write, `UPDATE ... WHERE points >= ?`. KV is eventually consistent and cannot do it. Durable Objects can (one instance serializes), but the cost and complexity of one DO per user is higher. D1 is SQLite, supports the statement natively, and its free tier lasts a personal project a long time.

**Why not function calling or JSON mode for model output?**

This project talks to ModelFlare's OpenAI Responses-compatible endpoint with `stream: false`, `instructions`, and `input`. Endpoints that support JSON mode are easier, but compatibility layers do not all implement it. Hand-writing the parse layer means **no dependence on an upstream implementation**: swap in any compatible endpoint and it still works.

**Is `MAX_ATTEMPTS = 2` enough?**

Measured, 5 of the 12 broken classes need a retry. Whether the second attempt succeeds depends on the failure. Fence cases almost always hit (the model is more careful the second time); truncation cases almost always miss (same prompt, same length). So two attempts means "catch what can be caught, give up on what cannot." More attempts only makes the user wait longer.

**Why no watermark on the report?**

The share card is the watermark: it carries a QR code back to the site. Watermarking the body would hurt the "this was written for you" experience, and the `disclaimer` field already handles compliance.

**Does this project make money?**

Credits are internal bookkeeping. No payment is integrated. So right now it is a "10 free credits, one reading" demo, not a business. Adding payment is a separate project (orders, callbacks, reconciliation, refunds) and is not in this repository.

**Why is `index.ts` one 25 KB file instead of split up?**

Six handlers share one set of helpers (`json`, `corsHeaders`, `invalid`, `isRecord`, `text`, `sha256Hex`, `hmacHex`, `requireDb`, `clientAuth`). After a split, every file imports that pile, and the pile is under 200 lines. Under Workers' bundling model a single file has no downside either (esbuild turns it into one bundle). The only part worth splitting is `parseJsonText` plus `normalizePrediction`, because they deserve independent tests, which is item five in "if I rewrote it."

## Closing

The most interesting thing about this project is how badly its technical difficulty matches its outward appearance.

It looks like a toy: enter a birthday, get some mystical prose. But every line is dealing with a real problem. **When you show a probabilistic generator's output to a person and charge for it, you owe a fallback for every way it can be wrong.**

Five of 12 broken JSON classes cannot be rescued. Read-then-write oversells 34 times at 64-way concurrency. The one-account-per-IP rule punished more people than it stopped. The password hash uses the wrong algorithm. None of those are fortune-telling problems. They are the problems you meet the moment you turn any model endpoint into a product.

So I would rather describe it as **an exercise in trust boundaries**. Model to parse layer is one boundary. Parse layer to shape layer is the second. Shape layer to bookkeeping is the third. Each has explicit failure semantics, each can be tested alone, and each knows what it does not stop.

Fortune telling is just a good excuse to make those boundaries concrete. Swap in document summarization, code generation, or support chat, and the shape of the three boundaries barely changes.

---

*Code: `github.com/zhoujungis/fortune`. Benchmark: `tools/bench_fortune_worker.py`, pure standard library, reproducible with `python tools/bench_fortune_worker.py`.*
