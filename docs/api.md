# API reference

Base URL: `https://lumierepaycheck.org` · All responses are JSON · CORS is open.

Paid routes use [x402](https://x402.org) on Base mainnet (USDC). Request the route without payment to get the `402` quote, pay it with any x402 client, and retry. Validation errors (4xx) cancel settlement, so **you're never charged for a failed request**.

---

## `GET /v1/score?url=<endpoint>` · free

```json
{ "url": "https://api.example.com/x", "score": 100, "grade": "A", "verdict": "proceed",
  "delivery": "verified", "probes": 96, "uptimePct": 100,
  "payToMode": "fixed", "walletChanges": 0, "walletUnconfirmed": 0, "walletConfirmed": 0, "valuesChecked": true }
```

- `verdict`: `proceed` means a real paid test delivered and the endpoint is reliable. Healthy endpoints not yet paid-tested are `caution` ("delivery not yet confirmed"). `avoid`: a confirmed failed paid test, an unexplained payout-wallet change, or down more than half the time.
- `grade`: **A**: a passed paid test, clean, 95%+ uptime. **B**: delivered with a caveat (reshaped vs its listing, a value warning, or 80–95% uptime). **C**: not confirmed (not paid-tested yet, needs its own sign-in, refused our test wallet, customers only, or 50–80% uptime). **D**: doesn't work as listed, no money lost (an error after payment with no charge, the listing's example input gets "not found", or it wants a header or input the listing doesn't document). **F**: costs money or unsafe (took payment and failed, an unexplained wallet change, or under 50% uptime). Uptime limits apply once there are 6 hours of checks.
- `delivery`: `verified` (a paid test delivered; it stays valid until the price goes up or the payout wallet or network changes), `failing`, or `unverified`.
- `valuesChecked`: the latest paid response also passed value checks: [known-answer tests](#known-answer-tests), or the automatic checks (it's about what we asked, its timestamp is recent, a token's USD price is near the public spot price).
- `listing` (only when relevant): the paid response differs from the seller's own listing example or schema. `capped: true` when the data is reshaped (e.g. fields nested under `data`, grade capped at B); `warning` says where to read the fields; `sellerFix` says what the seller changes.
- `withdrawn` (only when relevant): `{at, reason: "seller" | "gone", note}`. Withdrawn by the seller (`"withdrawn"` list in paycheck.json) or gone from the Bazaar and answering 404 for 3 days. No longer for sale; check-payment denies it.
- Refunded failures: a failed paid test the seller refunds on-chain (exact amount back to our tester within an hour, Base) counts as no money lost: grade D, not F.
- Async sellers: a paid call answered with HTTP 202 and a status link (`Location` header or a `status_url`-style field) is graded on the finished result, polled for up to 45 seconds on the same host.
- `auth` (only when relevant): the latest paid test was refused with 401/403 and no money taken. `note` says why: its own sign-in, our test wallet refused, or customers only (all C). Agents with access send `hasAccess: true` to check-payment.
- `exampleInput` / `requiredInput` (only when relevant): the listing's example input got "not found", or the endpoint wants a header or input its listing doesn't document (both D, no money taken).
- `values` (only when relevant): `{ "checked": true }`, or a `warning` when an automatic value check failed (grade capped at B, never avoid).

**Why it has that grade.** Every answer from `/v1/score`, the paid report and MCP `check_endpoint` explains itself:

```json
{ "grade": "F", "verdict": "avoid",
  "advice": "Do not pay. Our latest paid test failed (HTTP 200): none of the example's fields (data) in the response. The seller kept the payment.",
  "headline": "Avoid: our latest paid test failed (HTTP 200): none of the example's fields (data) in the response. The seller kept the payment.",
  "reasons": [
    { "factor": "delivery", "effect": "negative", "at": "2026-10-08", "limit": "F (max 39)", "text": "Our latest paid test failed (HTTP 200): ... The seller kept the payment." },
    { "factor": "uptime", "effect": "positive", "text": "96% of 300 checks in the last 7 days returned a valid payment quote." },
    { "factor": "speed", "effect": "positive", "text": "Median response time 640 ms (full points up to 1 second)." },
    { "factor": "wallet", "effect": "positive", "text": "Payout wallet stable." } ],
  "points": { "uptime": "38 of 40", "speed": "15 of 15", "stability": "25 of 25", "delivery": "0 of 20", "total": "39" },
  "decidedBy": "Score 39 (F) is a ceiling set because the latest paid test failed and the seller kept the payment; the points alone would give 78." }
```

- `advice`: what to do, naming the actual cause. `headline`: the verdict and its main reason in one sentence.
- `reasons`: every factor behind the grade, problems first. `factor` is `data`, `delivery`, `uptime`, `speed`, `wallet`, `price`, `listing`, `values`, `access`, `withdrawn` or `settlement` (claimed payments on unpaid checks); `effect` is `positive`, `neutral` or `negative`; `limit` is the ceiling that factor puts on the grade; `at` is the date it's based on. Paid-test results say what came back and whether money was taken, kept or refunded.
- `points`: the published formula: uptime /40, speed /15, stability /25, delivery /20 (rescaled when not paid-tested yet). `decidedBy`: whether a rule capped the score, and which.
- `check-payment` (REST and MCP) adds the same as `gradeHeadline` and `gradeReasons`. The leaderboard stays compact and doesn't include them.
- `alternatives` (when the verdict is avoid; on `check-payment`, when `allow` is false): up to 3 endpoints from other sellers that passed a real paid test and do something similar (same category, closest listing first, one per seller): `{url, grade, score, priceUsd, page, category}`. Check the one you pick with `check-payment` before paying it.
- Newer grade rules (v1.97.17), each explained in `reasons`: a listing change after the last passed paid test (`listing`, C until a new test passes), claimed payments on unpaid checks (`settlement`, C), and a price above the seller's own `openapi.json` `x-payment-info` (`price`, B).

- `payToMode`: `fixed`, or `per_request` for sellers that issue a new payout address on every request (their address changes are normal and never count).
- `walletChanges`: payout-wallet incidents in 7 days (avoid). `walletUnconfirmed`: changes nobody could confirm after 24 hours (caution). `walletConfirmed`: changes confirmed as the seller's own rotation (no effect). See [Payout-wallet changes](#payout-wallet-changes).

Unknown endpoint → `404 {"error":"not_monitored"}`.

## `POST /v1/check-payment` · free

Spending rules for agents. Send what you're about to pay; get allow/deny with reasons.

**Body**

```json
{
  "url": "https://api.example.com/x",
  "amount": "10000",
  "payTo": "0xSellerWalletFromThe402Quote",
  "network": "eip155:8453",
  "rules": {
    "maxAmount": "50000",
    "allowCaution": true,
    "requireVerified": false,
    "requireMonitored": true,
    "pinPayTo": true,
    "allowUnconfirmedWallet": false,
    "minOrganicShare": 0.5,
    "priceTolerance": 0.02
  }
}
```

Amounts are atomic units (USDC has 6 decimals: `10000` = $0.01). Only `url` is required; rules have the defaults shown, except `minOrganicShare`, which is off unless you send it (0-1: the least share of the seller's 30-day volume that must come from independent buyers; see `buyerIntegrity` below). For a seller whose buyers haven't been reviewed yet, `minOrganicShare` isn't applied and a note says so.

**Denies when:** the verdict is `avoid`; the verdict is `caution` and `allowCaution` is false; there isn't enough data and `requireMonitored` is true; `requireVerified` is true and no paid test has passed; the payout wallet changed unexpectedly in the last 7 days; the payout wallet changed and couldn't be confirmed as the seller's (a *reviewable* reason: `reviewable: true`, unless `allowUnconfirmedWallet` is true); `payTo` isn't one of the wallets the seller declares; `amount` exceeds `maxAmount`; `amount` is higher than the monitored price (beyond the allowed drift: the highest price the endpoint quoted in the last 7 days on that network, plus `priceTolerance`, default 2%, with a floor of 10 atomic units so sub-cent prices aren't flagged for rounding; amounts within the drift pass with a note); `payTo` differs from the monitored wallet (possible hijack; skipped for `per_request` sellers, with a note); the network differs; less of the seller's volume comes from independent buyers than `minOrganicShare` (when sent).

**Sellers that need their own sign-in:** when our paid test was refused for want of the seller's own account, API key or wallet signature (HTTP 401/403, no money taken), the answer includes `"authRequired": true` and a note. If you have access, send `"hasAccess": true` (top level, next to `url`): `allowCaution: false` and `requireVerified` then don't block that endpoint. `POST /v1/authorize` accepts `hasAccess` too, and an agent whose allowed sellers include the endpoint's host counts as having access. `GET /v1/score` and `check_endpoint` show it as `auth: { required: true, note }`.

**Sanctions screening:** `payTo` (and the seller's monitored payout wallet) is screened against the U.S. Treasury OFAC SDN list, refreshed daily. A match is always denied, even for unmonitored endpoints, and is never sent to human review: `"payTo is on the U.S. Treasury OFAC sanctions list (SDN list dated 2026-10-02); paying it is prohibited"`. The response includes `"sanctions": { "screened": true, "sanctioned": false, "listDate": "2026-10-02" }` whenever `payTo` is sent. `/v1/authorize` applies the same screening.

**Response**

```json
{
  "allow": false,
  "reasons": ["payTo differs from the monitored payout wallet (possible hijack)"],
  "monitored": true,
  "url": "https://api.example.com/x",
  "verdict": "proceed", "grade": "A", "score": 100, "delivery": "verified",
  "payToMode": "fixed", "walletUnconfirmed": 0, "reviewable": false,
  "observed": { "payTo": "0x…", "amount": "10000", "network": "eip155:8453", "seenAt": "…" }
}
```


### The re-test window

A first failed paid test doesn't change a grade: we re-test about 2 hours later, and only a second failure counts (over 30 days, 94% of first failures were confirmed and 6% delivered on the re-test). While that re-test is pending, `GET /v1/score` and `POST /v1/check-payment` (and the `check_endpoint` / `check_payment` MCP tools) return `retest: { pending, firstFailureAt, retestDueBy, moneyTaken, reason, note }`, and `check-payment` adds a note. To hold payments until it settles, send `"rules": { "pauseDuringRetest": true }`.

## Payout-wallet changes

A changed payout wallet is either the seller's own rotation or a possible hijack, and monitoring alone can't tell them apart. So every unexplained change is reviewed (every 15 minutes) against independent evidence:

1. **Seller declaration.** The seller lists its payout wallets on its own domain (see [Declaring your wallets](#declaring-your-wallets-sellers)). A declared new wallet confirms the change; a declaration that leaves it out makes it critical.
2. **Seller history.** The new wallet was already this seller's payout wallet (on another endpoint of the same host) before the switch.
3. **On-chain link (Base).** Funds moved directly between the old and the new wallet.
4. **Switch back.** The endpoint went back to its old wallet (A → B → A): an unplanned change, kept critical.

| Review result | Grade | Payments (`/v1/check-payment`, `/v1/authorize`) |
|---|---|---|
| `confirmed` | no effect | allowed as usual |
| `unconfirmed`, first 24 hours | avoid | denied |
| `unconfirmed`, after 24 hours | caution (score max 70) | check-payment: denied with a reviewable reason (`allowUnconfirmedWallet` to allow); authorize: human review on Business, denied otherwise |
| `reverted`, `undeclared` | avoid | denied |
| `per_request` | no effect | allowed; payTo isn't pinned |

### `GET /v1/wallet-changes?url=<endpoint>` · free

```json
{ "url": "…", "payToMode": "fixed",
  "declaration": { "payTo": ["0x…"], "source": "https://example.com/.well-known/paycheck.json" },
  "changes": [ { "at": "…", "from": "0x…", "to": "0x…", "status": "confirmed",
                 "evidence": { "declared": "listed by the seller at …", "summary": "confirmed: the seller declares this wallet (…)" },
                 "checkedAt": "…" } ] }
```

### Declaring your wallets (sellers)

Publish your payout wallets on the domain that serves your endpoints. Either:

- **File:** `https://<your-host>/.well-known/paycheck.json`
  ```json
  { "payTo": ["0xYourBaseWallet", "YourSolanaWallet"] }
  ```
- **DNS TXT record** at `_paycheck.<your-host>`: `payto=0xYourBaseWallet,YourSolanaWallet`

The parent domain is checked too (`api.example.com` → `example.com`), except on shared hosting (vercel.app, workers.dev, onrender.com, …). Declarations are cached for 6 hours. To have yours read right away:

```bash
curl -X POST https://lumierepaycheck.org/v1/declaration -H "content-type: application/json" \
  -d '{"url":"https://api.example.com/your-endpoint"}'
```

Once declared: switching between declared wallets is a normal rotation (never flagged), and any wallet you haven't declared is critical immediately, so a hijacked endpoint is caught on the first check. Only someone who controls your domain can publish either record. Sellers that use a new address per request don't need to declare anything.

## Known-answer tests

A schema check confirms a paid response has the right *shape*. It can't tell that a price, a rate, or an entitlement is *wrong*. Known-answer tests close that gap: our verifier pays for a call whose correct result is known, or can be looked up independently, and checks the values.

Each test can set its own request (`query`, `body`, `method`) and lists checks at JSON paths (`$.data.price`, `items[0].name`):

| Check | Passes when the value… |
|---|---|
| `equals` | equals the given value exactly |
| `oneOf` | is one of the given values |
| `min` / `max` | is a number within the range |
| `approx: { value, tolerancePct }` | is within ± tolerancePct % of value |
| `matches` | matches the regular expression |
| `nonEmpty` | isn't null, empty, or an empty list/object |
| `reference: { url, path, tolerancePct }` | matches a value fetched live from an independent public source (https), within ± tolerancePct % |

Rules that keep it fair: a wrong value counts like a wrong shape (the first failure is "suspect"; it only counts if the paid re-test ~2 hours later, running the same test, fails too). If a reference source is down, that check is skipped and never counts. Tests rotate across paid checks. When every value check passes, the endpoint page shows "values checked against known answers" and `/v1/score` returns `valuesChecked: true`.

### Adding tests for your endpoints (sellers)

Add `tests` to the same `/.well-known/paycheck.json` used for [declaring your wallets](#declaring-your-wallets-sellers), keyed by endpoint URL or path:

```json
{
  "payTo": ["0xYourBaseWallet"],
  "tests": {
    "/v1/convert": [
      { "name": "100 USD in cents",
        "query": { "amount": "100", "unit": "cents" },
        "expect": [ { "path": "$.result", "equals": 10000 }, { "path": "$.currency", "equals": "USD" } ] }
    ],
    "/v1/rate": [
      { "name": "EUR rate vs ECB",
        "query": { "base": "EUR", "quote": "USD" },
        "expect": [ { "path": "$.rate", "reference": { "url": "https://api.frankfurter.app/latest?from=EUR&to=USD", "path": "$.rates.USD", "tolerancePct": 1 } } ] }
    ]
  }
}
```

Seller-provided tests are labeled as such. Then `POST /v1/declaration` with an endpoint URL to have them read right away (the response says how many were found).

### Declaring a test request (sellers)

If an endpoint needs a header or input its listing doesn't show, add `requests` to the same file, keyed by endpoint URL, path, or `"*"` (every endpoint on the host):

```json
{
  "requests": {
    "/v1/jobs": { "headers": { "X-Agent-Id": "lumiere-paycheck-test" } },
    "*": { "query": { "region": "us" } }
  }
}
```

Each entry can set `method`, `headers` (up to 10), `query` and a JSON `body`. Paid tests send it, and deliveries using it are labeled "with the seller's declared test request". Credential-like headers (`Authorization`, `Cookie`, or names containing key, token, secret, session, auth or signature) are ignored: use a [sign-in test](#sign-in-tests-sellers) instead. `POST /v1/declaration` reads it right away (`testRequests` in the response); so does the [Check my setup](https://lumierepaycheck.org/sellers/check) page, which also queues a re-test. Every re-test request (`POST /v1/dispute`, and seller-funded tests) re-reads the file first.

### Sign-in tests (sellers)

For endpoints that need their own sign-in on top of x402. Results show how the test got in as `testedWith` in `/v1/score` (`wallet_sign_in`, `seller_account`, or `declared_request`); it never changes the grade on its own.

- **SIWX (x402 `sign-in-with-x` extension):** detected automatically; the paid request carries a `SIGN-IN-WITH-X` proof from the paying wallet.
- **Custom EIP-191 headers:** `"signIn"` in `paycheck.json`, keyed by URL, path or `"*"`: `{ "type": "eip191", "message": "{method} {path} {timestamp}", "headers": { "X-Signature": "{signature}", "X-Address": "{address}" } }`. The message must contain `{timestamp}`, `{timestampMs}`, `{isoTime}` or `{nonce}`; personal_sign only.
- **Private test account:** easiest with the form at https://lumierepaycheck.org/sellers/test-account. From code: `POST /v1/test-account` `{"url", "headers", "scope"?: "host"}` → `201 {id, claimCode, next}`. Publish `"testAccount": "<claimCode>"` in `paycheck.json` and `POST /v1/declaration` to activate. `GET /v1/test-account/<id>` shows status (never the headers). Removing the code revokes it and deletes the stored headers.

## `GET /v1/failures?url=<endpoint>` · free

Every check in the last 7 days that didn't return a valid payment quote.

```json
{ "url": "…", "windowDays": 7, "userAgent": "lumiere-paycheck-prober/1.0 (+https://lumierepaycheck.org)",
  "checkedFrom": "Render, US East (Virginia)",
  "failures": [ { "at": "2026-09-26T15:46:40Z", "status": "blocked", "httpStatus": 429, "detail": "rate limited (HTTP 429)", "counts": false } ] }
```

`status` values:

| Status | Meaning | Counts against uptime? |
|---|---|---|
| `unreachable` | Timeout or connection error, after one retry | Yes |
| `not_x402` | Answered, but not with a payment quote (e.g. 404) | Yes |
| `invalid_402` | Asked for payment, but the quote couldn't be read | Yes |
| `blocked` | Our monitor was rate-limited (429) or blocked by a firewall/bot challenge | No |
| `mismatch` | The endpoint rejected our request shape (400/405/406/411/415/422) before quoting | No |
| `monitor_error` | Our own network had a problem during that cycle | No |
| `unsupported_network` | The quote is for a payment network we can't read yet (e.g. `nano:mainnet`) | No |

## `GET /v1/monitor` · free

Monitor health: politeness settings, which statuses never count, status counts from the last cycle (including which hosts blocked the monitor), and catalog capacity.

## `GET /badge/catalog` · free

A live SVG badge with the current number of monitored endpoints, for READMEs:

```markdown
[![Live catalog size](https://lumierepaycheck.org/badge/catalog)](https://lumierepaycheck.org)
```

## `GET /v1/leaderboard?limit=25` · free

Top endpoints graded `proceed` or `caution` with no payout-wallet incidents (max 100).

### `usage` (in `/v1/score` and leaderboard items)

Real x402 settlements into the endpoint's payout wallet over the last 30 days, from our own index of public USDC payments on **Base, Solana and Keeta** (plus MPP payments on Tempo), attributed to x402 facilitators (on Solana, the facilitator is the transaction's fee payer: the buyer signs, the facilitator pays the fee and submits):

```json
"usage": { "scope": "payout wallet", "volumeUsd30d": 842.15, "settlements30d": 210, "buyers30d": 34, "topBuyerShare": 0.22,
           "medianUsd30d": 3.5, "maxUsd30d": 42, "trend7d": 0.95, "firstSeen": "2026-09-01",
           "facilitators": [{ "settler": "0x…", "share": 0.8 }], "attribution": "facilitator", "endpointsSharingWallet": 3 }
```

#### `usage.buyerIntegrity`: independent buyers

We count customers, not wallets. Anyone can create 1,000 wallets and pay themselves, so the biggest sellers' buyers are reviewed daily:

```json
"buyerIntegrity": { "reviewedAt": "2026-10-04T22:10:00Z", "walletsSampled": 40, "buyerWallets30d": 1450, "independentBuyers30d": 338, "estimated": true,
                    "organicShare": 0.22, "coordinatedShare": 0.78, "selfFundedShare": 0, "largestClusterShare": 0.6,
                    "signals": { "singleSellerShare": 0.9, "regularTimingShare": 0.7 },
                    "flags": ["coordinated_wallets", "concentrated_buyers", "estimated"], "sharedOperatorSellers": 0, "method": "…" }
```

How it's measured: buyer wallets are grouped by the wallets that funded them with USDC (each buyer's first funder plus anyone else among its first 25 USDC transfers; dust under $0.01 is ignored). Wallets linked through the same source count as one buyer, so a seed wallet and a top-up wallet from one operator end up in one group. Payments from groups of 3+ wallets funded by one source, or by the seller's own wallet, aren't counted as organic (`organicShare`). Exchanges never group strangers: a wallet at exchange scale sending varied amounts, or a busy wallet sending varied amounts to buyers who also pay other sellers, never links buyers. A distribution wallet (the same amount to many fresh wallets, or wallets that then pay only this seller) does. `signals` are supporting evidence only (buyers that pay only this seller; machine-regular payment timing). `estimated: true` means the counts come from a sample of buyers. Flags: `coordinated_wallets` (coordinated groups carry 25%+ of volume), `self_funded` (10%+ from wallets the seller funded), `concentrated_buyers` (one group carries half the volume), `shared_operator` (the same funder's wallet groups pay several sellers), `estimated`, `partial_lookup`. Unreviewed sellers show `{ "reviewed": false }`.

This never changes an endpoint's trust grade: the grade says whether the endpoint works and is safe to pay. The homepage leaderboard ranks sellers by volume from independent buyers.

`attribution: "facilitator"` means only payments submitted by recognized x402 facilitators are counted (facilitators are recognized by behavior: settling for many sellers from many buyers). `"authorization-only"` is a less precise fallback used when submitter data isn't available yet.

### `GET /v1/usage?url=&days=` · free

The daily series behind `usage`: `{ url, payTo, usage, daily: [{ date, volumeUsd, settlements }], days, index }`. `days` up to 365 (older days come from daily summaries). `index` shows coverage, lag, and attribution mode.

`null` when no settlements are indexed yet. Volume is per payout wallet: if several endpoints share it, `endpointsSharingWallet` says how many and the total covers all of them. It's a floor: other networks and history before the index started aren't counted.

## `GET /v1/stats` · free

Example response (numbers change as the catalog grows):

```json
{ "scoredAt": "…", "endpoints": 36750, "byVerdict": { "proceed": 9516, "caution": 25226, "avoid": 490, "free": 33, "insufficient_data": 1510 } }
```

## `GET /v1/operators?limit=100` · free

Sellers grouped by domain, biggest first: endpoints listed, how many pass, best endpoint.

## `GET /v1/sellers` · free

Every seller (domain) behind the monitored endpoints: `totals` (endpoints, sellers, paid-tested, counts per verdict) and `sellers`, each with `host`, `endpoints`, `byVerdict`, `paidTested`, `best` (`url`, `grade`, `score`) and `bulk` (lists thousands of near-identical endpoints). Also `verdicts` (labels) and `history` (daily counts per verdict). The page version is [lumierepaycheck.org/sellers](https://lumierepaycheck.org/sellers).

### `GET /v1/sellers/<domain>?verdict=&q=&sort=&offset=` · free

One seller's endpoints, 50 per page: `url`, `grade`, `score`, `verdict`, `uptimePct`, `medianLatencyMs`, `paidTested`, `checks`, plus `counts` per verdict. `sort` is `grade` (best first) or `worst`; default by URL. `404` if we monitor nothing for that domain.

## `POST /v1/endpoints/submit` · free

Add x402 endpoints that aren't in the x402 Bazaar: `{ "url": "https://..." }`, `{ "domain": "example.com" }` (we read its `/.well-known/x402.json` and queue every paid endpoint it lists) or `{ "urls": [...] }` (up to 25). Each URL is checked within about 10 minutes and joins the catalog only if it answers a valid x402 payment quote; then it's graded like every other endpoint. Checking an endpoint we don't monitor (`GET /v1/score`, `POST /v1/check-payment`, the MCP tools, its page) queues it the same way, and the answer's `intake` field says so. We also read every known seller's `/.well-known/x402.json` daily. Guardrails: https and public addresses only, at most 100 endpoints added per domain this way, 10 submissions a minute. The form is at [lumierepaycheck.org/sellers/add](https://lumierepaycheck.org/sellers/add).

## `GET /v1/test-receipts?url=<endpoint>[&limit=&id=]` · free

Signed receipts for our paid tests of one endpoint, newest first (since Nov 7, 2026). Each has `receipt` (`<body>.<signature>`, Ed25519, key `paycheck-receipts-1` at `/.well-known/jwks.json`) and the decoded `payload`: `url`, `network`, `asset`, `amountQuoted`, `amountPaid`, `payTo`, `termsHash`, `responseHash`, `responseBytes`, `httpStatus`, `outcome`, `testedAt` and `commitment`. The tester wallet and settlement transaction stay private while that wallet is in use (sellers could otherwise recognize our tester); once it's retired, `revealed` gives `payer`, `tx` and `salt`, which recompute the signed `commitment`. Full details and verification code: [lumierepaycheck.org/docs/receipts](https://lumierepaycheck.org/docs/receipts).

### `POST /v1/test-receipts/verify` · free

`{ "receipt": "...", "payer"?, "tx"?, "salt"? }` → `{ valid, payload, commitmentMatches? }`.

## `GET /v1/report?url=<endpoint>` · $0.005

Everything in `/v1/score` plus score breakdown, median latency, wallet and price event counts, delivery rate, the current quote (payTo, amount, network), the last 20 events, and the last 10 paid delivery checks. Each paid check (`recentDeliveries`) has its time, outcome, HTTP status, latency, amount, `moneyTaken` and `refunded` (yes/no), and what came back. Our tester's wallet and transactions aren't included.

## `GET /v1/wallet-risk?address=<wallet>[&compare=<wallet>]` · $0.01

Everything we know about one wallet before an agent sends it money. Works for any wallet, not only sellers: EVM addresses (`0x…`, any EVM network including Base) and Solana addresses.

- **sanctions**: OFAC SDN screening with the list date (`screened`, `sanctioned`, `listDate`)
- **knownSeller**: whether it's the payout wallet of a monitored x402 seller, on which hosts, first/last seen, and how many days it's been stable
- **recentChanges**: payout-wallet switches to or from it in the last 14 days, and whether each was confirmed as the seller's own rotation
- **declaredBy**: hosts that declare it in `/.well-known/paycheck.json`
- **volume**: real x402 USDC volume into it over 30 days (payments and buyers), from the settlement index
- **x402History**: whether the wallet receives x402 payments, and when we first saw one
- **onchain**: first on-chain activity and age in days, transactions seen, **funder** (who sent the wallet its first funds) and **funderOfFunder** (one step back). Base via a block explorer, Solana via RPC; `available: false` when a source can't be reached
- **flags**: `new_wallet` (under 2 days old), `no_history`, `not_a_known_seller_wallet`
- **verdict**: `clear`, `caution` (a seller switched payouts to it recently without confirmation: possible hijack), or `block` (sanctioned), with plain-language `reasons`

```json
{ "address": "0x…", "network": "evm", "verdict": "clear",
  "reasons": ["payout wallet of 1 monitored seller (api.example.com), stable for 21 days"],
  "sanctions": { "screened": true, "sanctioned": false, "listDate": "2026-10-02" },
  "knownSeller": { "known": true, "hosts": [{ "host": "api.example.com", "firstSeen": "…", "lastSeen": "…", "current": true, "stableDays": 21 }] },
  "recentChanges": [], "declaredBy": [], "volume": { "usd30d": 130.4, "payments30d": 4546, "buyers30d": 83 }, "windowDays": 14 }
```

**Compare two wallets:** add `&compare=<other wallet>` (for example the previous payout wallet) to get `comparison`: a `verdict` (`likely_same_owner`, `uncertain`, `no_link_found`), a same-owner `confidence` from 0 to 1, the `evidence` (direct transfers between the two, one funding the other directly or through an intermediate wallet, a shared first funder, the same seller using or declaring both), and `flags`. A shared first funder that's a busy wallet (an exchange or service) isn't counted as evidence.

A brand-new wallet with no seller history comes back as `caution`, so an agent double-checks the address before paying.

An invalid address answers `400` and is never charged. Addresses you check aren't stored.

## `POST /v1/score/batch` · $0.01

**Body:** `{ "urls": ["https://…", "https://…"] }` (1–100 URLs) → `{ "count": 2, "results": [ …score objects… ] }`. Unknown URLs come back with `"monitored": false`.

## `POST /v1/watch` · $0.10

30 days of webhook alerts for one monitored endpoint.

**Body:** `{ "url": "https://api.example.com/x", "webhook": "https://your-server.example.com/alerts" }`

The webhook must be `https` and publicly reachable. **Response** (`201`):

```json
{ "id": "w_…", "token": "SECRET — shown only once", "url": "…", "webhook": "…",
  "createdAt": "…", "expiresAt": "…" }
```

- Status: `GET /v1/watch/<id>?token=<token>`
- Cancel: `DELETE /v1/watch/<id>?token=<token>`

**Alerts** are POSTed as JSON:

```json
{ "type": "endpoint.alert", "watchId": "w_…", "url": "…", "page": "https://lumierepaycheck.org/e?url=…",
  "events": [ { "at": "…", "kind": "wallet_changed", "severity": "critical", "detail": "payTo 0xA… -> 0xB…" } ] }
```

Event kinds: `went_down`, `recovered`, `challenge_broke`, `wallet_changed`, `unauthorized_wallet`, `price_changed` (increases), `network_changed`, `delivery_failed`, `delivery_recovered`. A `watch.created` test alert is sent when the watch is created.

**Verify every alert.** Header `x-paycheck-signature: sha256=<hex>`, where `<hex>` = HMAC-SHA256 of the raw request body, keyed with `sha256(token)` as a lowercase hex string. See [`examples/verify-webhook.ts`](../examples/verify-webhook.ts) and [`examples/verify_webhook.py`](../examples/verify_webhook.py).

## `POST /v1/facilitator/screen` · Facilitator plan

Pre-settlement screening for x402 facilitators. Needs a facilitator key (`pc_fac_…`) in the `x-paycheck-key` header; [get one](https://lumierepaycheck.org/facilitators). 10,000 checks a month free, then $1.50 per 1,000 checks, invoiced monthly. Testnet checks are free.

Body: the same `{ paymentPayload, paymentRequirements }` a facilitator receives at `/verify` (x402 v1 or v2), or `{ payer, payTo, amount, network, resource, ref }`. Batch: `{ payments: [ … ] }`, up to 100.

Returns `decision`:

- `block`: the payer or payee (or the endpoint's monitored payout wallet) is on the U.S. Treasury OFAC SDN list.
- `review`: `payTo` isn't the monitored or seller-declared wallet (possible hijack), the amount is above the quoted price, the payout wallet changed unexpectedly, or the endpoint was withdrawn.
- `allow`: nothing found.

Each result also has `block`, `review` and `info` reasons, `payer` and `payTo` screening, `endpoint` (grade and verdict, as context only: a grade never decides a payment), `sanctionsListDate`, and your `ref`. Payments aren't stored; only the count is. `GET /v1/facilitator/usage` returns this month's checks, free checks left and the estimated bill. Full guide: [/docs/facilitators](https://lumierepaycheck.org/docs/facilitators).

## Subscriptions

Plan purchase, agent keys, authorization, receipts, reviews, and audit are documented in **[subscriptions.md](subscriptions.md)**.

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/plans` | none | Plan catalog |
| `POST /v1/plans/builder`, `/business` | x402 payment (+ owner key to renew/upgrade) | Buy, renew, or upgrade with USDC. Card subscriptions: [/subscribe](https://lumierepaycheck.org/subscribe) |
| `POST /billing/portal` | owner key (card plans) | Stripe billing-portal link: card, plan changes, invoices, cancel |
| `GET`, `PATCH /v1/workspace` | owner key | Plan status; set `reviewWebhook` |
| `POST`, `GET /v1/agents` · `GET`, `PATCH`, `DELETE /v1/agents/:id` · `POST /v1/agents/:id/rotate` | owner key | Manage scoped agent keys |
| `POST /v1/authorize` | agent key | Allow / deny / review a payment; receipt on allow |
| `GET /v1/decisions` · `GET /v1/decisions/:id` | owner key (agents can read their own decision) | Audit log, full decision context |
| `POST /v1/decisions/:id/replay` | owner key | Re-run a stored decision; confirms `matches: true` |
| `GET /v1/audit.csv` | owner key (Business+) | CSV export |
| `GET /v1/reviews` · `POST /v1/reviews/:id/approve`, `/deny` | owner key (Business+) | Human review queue |
| `GET /.well-known/paycheck-receipt-key.json` | none | Ed25519 public key (JWK) for offline receipt verification |
| `POST /v1/receipts/verify` | none | Verify a receipt online |

Keys go in `Authorization: Bearer <key>`. Owner keys start with `pc_owner_`, agent keys with `pc_agent_`.

## Paying over x402: Base or Solana

Paid routes (`GET /v1/report`, `GET /v1/wallet-risk`, `POST /v1/score/batch`, `POST /v1/watch`, `POST /v1/plans/builder`, `POST /v1/plans/business`) answer `402 Payment Required` with two options at the same price: USDC on Base and USDC on Solana. Your x402 client pays with whichever network its wallet supports. On Solana, the facilitator pays the transaction fee, so the wallet only needs USDC.

## `GET /v1/status` · free

Live service status: `{ overall, components: [{ name, state, detail }], uptime90d, uptimeDays: [{ date, pct }], incidents: { open, recent } }`. `state` is `operational`, `degraded`, `down`, or `not_configured`. Human-readable version: [/status](https://lumierepaycheck.org/status).

## `GET /v1/traffic` · free

Daily usage totals for the last 30 days: `{ days: [{ date, visitors, pageviews, api, mcp, bots }], totals, since, endpointChecks30d, paidChecks30d, topChecked }`. Visitors are counted with a daily-rotating code; no IP addresses are stored. Human-readable version: [/stats](https://lumierepaycheck.org/stats).

## `POST /v1/dispute` · free

Request a paid re-test of an endpoint's grade: `{ "url": "https://api.example.com/x" }`. Once per endpoint per 24 hours. Returns the current score and links to the endpoint page and failure log. Opening a **Grade dispute** issue in this repo calls this for you and posts the result automatically.

## `GET /v1/dispute?url=` · free

Whether the latest re-test request for an endpoint has run: `request` (`requestedAt`, `doneAt`), `pending` (any paid re-test still waiting, including the confirm re-test after a first failure), `done`, `lastPaidTest` (`at`, `outcome`), and the current `grade`, `score`, `verdict` and `listingCapped`. When the free re-test is held by the weekly per-wallet limit on re-tests anyone can request, `blocked` says so and, if the endpoint can be funded, includes `fund` (`price`, `payUrl`). The dispute bot uses it to post the re-test result on the issue (grade before and after), to offer a funded test when the free one is held, and to close the issue when the grade is fixed.

## Seller-funded tests

Our tester pays up to $0.01 per call on its own, and up to $0.05 for endpoints agents look up through us or that real payments settle to (`GET /v1/bot-config` has the current numbers). A pricier endpoint stays C (unconfirmed) until someone funds one paid test of it, normally its seller. The money goes in a circle: you pay us the endpoint's own price, our tester pays the endpoint that same price (back to its payout wallet), and the grade comes only from what the test finds. The endpoint page notes the test was seller-funded.

- `GET /v1/seller-test/quote?url=<endpoint>` · free: `{ eligible, price, payUrl }`, or `{ eligible: false, reason }` (not monitored, within the automatic budget, or already queued).
- `POST /v1/seller-test?url=<endpoint>&issue=<n>` · x402, priced at the endpoint's current quote (USDC on Base): funds one test. Returns `201` with the test's `id` and `statusUrl`. Ineligible requests are refused before settlement and never charged.
- `GET /v1/seller-test/<id>` and `GET /v1/seller-tests?issue=<n>|url=<endpoint>` · free: status (`queued`, `done`, `refund_due`, `refunded`), outcome and details.

The test runs at a random time 20 minutes to 3 hours after funding, capped at the funded amount and outside our daily test budget. The payment goes to our tester wallet (the wallet that runs the test) and is held for that test: free tests can't spend it, and anything the test doesn't spend (a lower price, or an answer without a charge) is returned to the wallet that paid. No cooldown: fund as many as you like, one waiting per endpoint at a time. Every funded test in the last 7 days and its result is listed on the endpoint page and in `GET /v1/seller-tests?url=` (`last7Days`, and per test `spent` and `unspentReturned`), so a grade can't be bought by paying for re-tests. A funded test that runs also answers an open grade dispute for the endpoint. If it can't run within 3 days, the funding is refunded to the wallet that paid. Opening a **Seller test** issue in this repo walks you through it and posts the result automatically.

## `POST /v1/report` · free (anyone who paid)

After paying an endpoint, report whether you got what you paid for. Two ways:

```json
{ "receipt": "eyJ2Ijox…", "answers": { "gotResponse": true, "matchedListing": "yes", "charged": "as_quoted", "dataUsable": "yes", "wouldPayAgain": true } }
```

```json
{ "url": "https://api.example.com/x", "tx": "0x…", "answers": { "gotResponse": false } }
```

- **With a receipt** (paid and trial plans): the receipt from an allow decision, within 24 hours.
- **With the payment `tx`** (anyone, no account): a Base transaction hash or Solana signature plus the endpoint `url`. We find the USDC payment to that endpoint's payout wallet on-chain, within 24 hours, before counting it. The paying wallet is the reporter.
- **answers** (any subset): `gotResponse` (true/false), `matchedListing` (`yes`/`partly`/`no`), `charged` (`as_quoted`/`more`/`twice`), `dataUsable` (`yes`/`unsure`/`no`), `wouldPayAgain` (true/false). `outcome: "delivered" | "problem"` still works as a shortcut; `problems`, `httpStatus` optional.

→ `{ "accepted": true, "outcome": "delivered", "retestQueued": false, "ourTestQueued": true, "verifiedOnChain": true, "paid": "10000", "thanks": "…" }`

- **Reports are tips, not verdicts.** Only our own paid test changes a grade.
  - Clean confirmations from independent buyers move the endpoint to the front of our paid-test queue (unless it already passed our test).
  - Problem reports from several independent buyers trigger a re-test. So does one serious report (nothing came back, charged more, charged twice) from an established buyer, or an overcharge we can see on-chain (`flagged`, `overcharge`).
- **Abuse limits:** one report per payment, and one per wallet per endpoint per day. The seller's own wallet (or a wallet it funded) can't report on itself. Accounts under a day old and wallets without payment history count half and can't trigger a test alone; wallets funded from the same source count as one voice; coordinated reports are ignored.
- Endpoint pages and `check_endpoint` / `check_payment` (`buyerReports`) show totals and whether our test is queued, never who reported.
- Workspaces can opt out of receipt reporting with `PATCH /v1/workspace { "reporting": false }` or the toggle on the account page.

## Discovery

- `GET /.well-known/x402`: x402 discovery manifest (`version`, `resources`, plus `x402Version`, `kind`, `description`, and a detailed `endpoints` list with prices and networks). Also at `/.well-known/x402.json`.
- `GET /openapi.json`: OpenAPI 3.1 with `x-payment-info` on paid operations.

## MCP

Remote server (Streamable HTTP): `https://lumierepaycheck.org/mcp`

Same tools at `https://lumierepaycheck.org/mcp?plans=1`, whose instructions also explain the team plans and how an agent can buy one with USDC over x402 (`GET /v1/plans`, then `POST /v1/plans/builder` or `/v1/plans/business`).

| Tool | Purpose |
|---|---|
| `check_payment` | Spending rules for a specific payment (same as `/v1/check-payment`) |
| `check_endpoint` | Score, grade, verdict, advice, and every reason behind the grade |
| `top_endpoints` | Most trustworthy endpoints |
| `catalog_stats` | Catalog size and verdict counts |
| `list_sellers` | Sellers by domain with their verdict mix, passing and paid-tested counts and best grade (same as `/v1/sellers`) |
| `seller_endpoints` | One seller's endpoints with grade, uptime and whether a paid test delivered (same as `/v1/sellers/<domain>`) |
| `paid_test_receipts` | Signed receipts for our paid tests of one endpoint (same as `/v1/test-receipts`) |
| `reliability_report` | Live x402 reliability from our paid tests and the sellers that refund failed calls (same as `/v1/stats/report`) |
| `market_categories` | What agents buy, by category: volume, share, buyers per seller, typical price, crowded or open (same as `/v1/market/categories`) |
| `market_sellers` | Sellers real buyers paid in 30 days, biggest first; filter by category, domain or volume (same as `/v1/market/sellers`) |
| `get_full_report` | How to buy the full report |
| `report_outcome` | After paying, report how it went (receipt, or url + payment tx; short answers) |

Connected with an agent key, three more tools appear for that agent: `my_payment_compliance`, `get_agent_credential`, `request_limit_increase` (see [Agent identity and access](#agent-identity-and-access-v152)).

Errors: an unknown tool, a missing or non-object `arguments`, or a malformed request gets a JSON-RPC error (`-32602` invalid params / unknown tool, with `data.availableTools`; `-32600` invalid request; `-32700` parse error), never an HTML page.

## Rate limits

Free routes: 60 requests/minute per client, with `ratelimit-limit`, `ratelimit-remaining`, and `retry-after` headers. Over the limit → `429`. For volume, use `/v1/score/batch`.

**MCP:** `/mcp` has its own budget, separate from the REST routes: 300 tool calls per minute per IP (per key when you connect with an agent or free key). Only `tools/call` counts; listing tools, prompts and resources is free. Over the limit, the tool call returns a JSON-RPC error saying when to retry.

**Free API key:** 300 requests/minute instead of 60. Request one with your email and it's emailed to you (optionally with the weekly x402 trust digest), then send it in the `x-paycheck-key` header. Requesting a new key replaces the old one.

```bash
curl -X POST https://lumierepaycheck.org/v1/free-key -H 'content-type: application/json' -d '{"email":"you@company.com","digest":true}'
curl -H "x-paycheck-key: pc_free_..." "https://lumierepaycheck.org/v1/score?url=<endpoint>"
```

Free responses include a short `forTeams` note about the paid plans (per-agent keys, spend limits, signed receipts, audit trail). Paid routes and `/v1/authorize` never include it.


## Workspace governance (owner and administrator keys)

Roles: `viewer` (read-only) < `approver` (+ approve/deny reviews) < `admin` (+ agents and settings) < `owner` (+ people and billing). Calls above your role return `403`.

| Call | Role | What it does |
|---|---|---|
| `GET /v1/workspace` | viewer | Plan, limits, your role, freeze state, blocklist, alert settings (admins also see `webhookSecret`) |
| `PATCH /v1/workspace` | admin | `frozen`, `policy: { blockedHosts, blockedWallets }`, `alertEmail`, `alertWebhook`, `siemWebhook`, `alertSettings: { thresholds, spikeMultiplier, spikeMinUsd }` |
| `POST /v1/agents` | admin | Also accepts `team`, `owner`, `allowedIps` (addresses or CIDR ranges), `test` |
| `GET /v1/reports/spend?days=30` | viewer | Spending by team and agent; `&format=csv` for a file |
| `GET /v1/activity` | viewer | Who changed what, including Lumière PayCheck |
| `GET /v1/audit/verify` | viewer | Recomputes the tamper-evident decision chain: `{ ok, checked }` or the first altered or missing record |
| `GET /v1/administrators` | viewer | People and their roles |
| `POST /v1/administrators` | owner | `{ name, email, role, send }`: invites by one-time link |
| `PATCH /v1/administrators/:id` | owner | `{ role }` |
| `DELETE /v1/administrators/:id` | owner | Removes a person; their key stops working |

**Webhooks** (alerts and decision streaming) are signed: verify `x-paycheck-signature: sha256=<HMAC-SHA256(webhookSecret, raw body)>`. Alert payloads have `type: "budget_alert"` (`scope`, `threshold`, `percent`, `spent`, `cap`, `period`) or `"spike_alert"` (`agent`, `spentToday`, `dailyAverage7d`, `multiple`); streamed decisions have `type: "decision"` with the decision's chain `hash`.

**Test keys** (`test: true`) behave like normal keys, but their decisions never count toward spending, caps, alerts, or reports, and their receipts include `"test": true`: have production wallets refuse test receipts.


## Key-less agent sign-in (workload identity)

Instead of storing an agent key, an agent can send a short-lived token from the platform it runs on. Link the workload to an agent once (account page → open the agent → **Sign-in**, or `POST /v1/agents/:id/identities`), then send the platform token as the bearer token to `POST /v1/authorize`. The token's **audience** must be `https://lumierepaycheck.org`.

```json
POST /v1/agents/ag_123/identities
{ "provider": "github", "subject": "repo:acme/buyer-bot:ref:refs/heads/main" }
```

`provider` is `github`, `google`, `azure` (with `"tenant": "<tenant ID>"`), or `custom` (with `"issuer": "https://..."`, for Kubernetes, EKS, and other OIDC issuers). Add `"match": "prefix"` to accept any subject starting with the given text (at least 8 characters), and `"claims": { "repository_owner_id": "12345" }` to require extra exact claims.

**GitHub Actions** (the job needs `permissions: id-token: write`):

```yaml
- name: Pay with Lumière PayCheck (no stored key)
  run: |
    TOKEN=$(curl -sS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
      "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=https://lumierepaycheck.org" | jq -r .value)
    curl -sS https://lumierepaycheck.org/v1/authorize -H "Authorization: Bearer $TOKEN" \
      -H "content-type: application/json" -d '{"url":"...","amount":"10000","payTo":"0x..."}'
```

The subject looks like `repo:ORG/REPO:ref:refs/heads/main` (or `repo:ORG/REPO:environment:production` for environments).

**Google Cloud** (Cloud Run, GKE, Compute Engine):

```bash
TOKEN=$(curl -sS -H "Metadata-Flavor: Google" \
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=https://lumierepaycheck.org")
```

The subject is the service account's unique ID (a long number).

Tokens must be signed with RS/PS/ES algorithms, unexpired, and valid for at most 24 hours. Decisions record which workload made the request (issuer and subject), never the token itself.


## Agent identity and access (v1.52)

Everything below needs an owner or administrator key (or an SSO session), except the agent's own calls (agent key or key-less token) and the seller calls (no key). Plan-gated calls answer `403 { "error": "plan_feature", "availableOn": "Business" }` on lower plans. Every change is recorded in `GET /v1/activity`.

### Settings

| Call | Role | What it does |
|---|---|---|
| `GET /v1/iam` | viewer | Settings plus which features your plan includes |
| `PATCH /v1/iam` | admin | `shadow: { scope: "x402" \| "all_usdc", autoFreeze }`, `failOpenUnder` (atomic, up to `10000000`, or `null`), `riskRule: "off" \| "review_high" \| "deny_high"`, `accessReviews: { enabled, intervalDays: 30\|60\|90\|180, revokeUnreviewed }`, `credentials: { level: "off" \| "anonymous" \| "named", displayName }` (owner only) |

### Payments outside PayCheck

| Call | Role | What it does |
|---|---|---|
| `POST /v1/agents/:id/wallets` | admin | `{ network: "base" \| "solana", address }` → `{ challenge, expiresAt, howToSign }` (30 minutes) |
| `POST /v1/agents/:id/wallets/verify` | admin | `{ address, signature }`: EIP-191 (`personal_sign`, smart wallets via EIP-1271) on Base, ed25519 (base58, base64 or hex) on Solana |
| `GET /v1/agents/:id/wallets` | viewer | Registered wallets and your plan's limit |
| `DELETE /v1/agents/:id/wallets/:address` | admin | Stop watching (history stays) |
| `GET /v1/payments?agent=&status=&from=&to=` | viewer | `status`: `approved`, `paid_more`, `paid_after_deny`, `not_checked`, or `outside` (all but approved) |
| `GET /v1/agents/:id/payments` | viewer | One agent's payments |
| `GET /v1/compliance?days=30` | viewer | Share of payments that went through PayCheck, per agent, and payment-index freshness |
| `POST /v1/agents/:id/freeze` · `/unfreeze` | admin | Pause one agent (`{ reason }`); a frozen agent's payments are denied |

A payment is **approved** when an `allow` decision exists for the same agent (or agents sharing the wallet), seller wallet and network, for at least the amount paid, made within 30 minutes before it, not used by another payment. Webhook and security-stream event:

```json
{ "type": "payment.outside_paycheck", "agent": { "id": "ag_…", "name": "research-bot" }, "wallet": "0x…", "tx": "0x…", "network": "base",
  "seller": "0x…", "amount": "10000", "at": "2026-10-08T12:00:00Z", "status": "paid_after_deny", "decision": "dec_…", "frozen": false }
```

### SDK enforcement and receipts

- Every `/v1/authorize` answer includes `enforcement: { failClosed: true, failOpenUnder, receiptSingleUse: true }`.
- `POST /v1/receipts/verify` `{ receipt, consume: true }` marks the receipt used; a second consume returns `{ valid: false, reason: "already used: a receipt approves one payment" }`. Without `consume` it only checks.
- Agents sending `User-Agent: x402-paycheck/<version>` (our npm package) show as enforced by the SDK.

### Agent inventory

`GET /v1/inventory` (viewer; `?status=stale`, `&format=csv`): per agent `status` (`active`, `idle`, `stale`, `never_used`, `expiring`, `frozen`, `expired`, `revoked`), `lastSeenAt`, `lastDecision`, `signIn` (`key` / `key-less`), `client` (as reported by the agent), `sdkEnforced`, `wallets`, `compliance`, `risk`, `riskReasons`, `keyAgeDays`, `expiresAt`, `sharedKey`, `template`, `limits`.

### Agent credentials

| Call | Who | What it does |
|---|---|---|
| `GET /v1/credentials` | viewer | Your setting, verification level, domains, and exactly what sellers would see |
| `POST /v1/domains` | owner | `{ domain }` → the TXT record to add: `_lumiere-paycheck.<domain>` = `paycheck-workspace=<token>` |
| `POST /v1/domains/:domain/check` | admin | Looks up the record now (also rechecked weekly) |
| `DELETE /v1/domains/:domain` | owner | |
| `PATCH /v1/agents/:id/credential-mode` | admin | `{ mode: "inherit" \| "anonymous" \| "exclude" }` |
| `POST /v1/agents/credential` | the agent | `{ audience: "api.seller.example" }` → `{ credential, expiresAt, agentId, level, named }` (15 minutes; needs a verified wallet) |
| `POST /v1/credentials/verify` | sellers, free | `{ credential, audience, payer }` → `{ valid, agent, level, org, wallets }` or `{ valid: false, reason }` |
| `GET /v1/credentials/status/:jti` | sellers, free | `{ active }`: fails at once (`reason: "revoked"`, never why) when the company opts out, or the agent is excluded, frozen or revoked |
| `GET /.well-known/jwks.json` | anyone | Ed25519 public keys: `paycheck-agents-1` (credentials) and `paycheck-receipts-1` (receipts, review reports) |

Agents send the credential as the `X-PayCheck-Agent` header. It's a JWT (`alg: EdDSA`, `kid: paycheck-agents-1`) with `iss`, `sub` (an agent ID that's different for every seller), `aud` (the seller host), `iat`, `exp`, `jti`, and `pc: { v, level, wallets, org? }`. `org` (`{ name, domains }`) is present only with the "named" setting, which needs a verified domain. Our npm package's `verifyAgentCredential()` does all the checks.

### Single sign-on and SCIM (Enterprise)

| Call | Role | What it does |
|---|---|---|
| `GET /v1/sso` | admin | Settings, `redirectUri`, `signInUrl`, `scimBaseUrl` |
| `PUT /v1/sso` | owner | `{ issuer, clientId, clientSecret, domains, groupClaim, roleMap: { "<group>": "viewer" \| "approver" \| "admin" }, defaultRole: "none" \| "viewer" \| "approver" \| "admin", enabled }` |
| `DELETE /v1/sso` | owner | Turns SSO off and ends sessions |
| `POST /v1/scim/token` · `DELETE /v1/scim/token` | owner | Create (shown once) or revoke the SCIM token |
| `GET /sso/start?email=` · `?ws=` | anyone | Starts sign-in (OpenID Connect authorization code with PKCE), bound to this browser by a cookie |
| `POST /v1/sso/exchange` | the same browser | `{ code }` from the `#sso_code=` fragment → `{ session }` (one-time, 2 minutes) |

SCIM 2.0 at `/scim/v2` with `Authorization: Bearer pc_scim_…`: `ServiceProviderConfig`, `ResourceTypes`, `Schemas`, `Users` (list with `filter=userName eq "…"` or `externalId eq "…"`, create, get, replace, patch, delete). `Groups` lists nothing: groups map to roles at sign-in, and a user's role can be set with the SCIM `roles` attribute. Deactivating a user removes their access and ends their sessions.

### Access reviews (Business+)

| Call | Role | What it does |
|---|---|---|
| `GET /v1/access-reviews` | viewer | Settings and recent reviews with progress |
| `POST /v1/access-reviews` | admin | Start one now |
| `POST /v1/access-reviews/:id/items/:agentId` | approver (keep), admin (change, revoke) | `{ decision: "keep" \| "change" \| "revoke", note, changes: { dailyLimit, … } }` |
| `POST /v1/access-reviews/:id/keep-all` | admin | `{ justification }` (required) |
| `GET /v1/access-reviews/:id/report` | viewer | `{ report, sha256, signature, kid }`: Ed25519 over the exact JSON of `report` |

### Temporary limit increases (Business+)

| Call | Who | What it does |
|---|---|---|
| `POST /v1/agents/me/limit-increase` | the agent | `{ dailyLimit (at most 10× its daily limit), hours (1-72), reason }` → `202` pending (5 a day; one at a time; expires in 24 hours if unanswered) |
| `GET /v1/agents/me` | the agent | Its limits (with any active increase), compliance, wallets |
| `POST /v1/agents/:id/limit-increase` | admin | Grant one directly (at most 10× the agent's daily limit, 72 hours) |
| `GET /v1/limit-increases?status=&agent=` | viewer | |
| `POST /v1/limit-increases/:id/approve` · `/deny` · `/cancel` | approver | |

Decisions made during an increase record it in their context (`agent.tempIncrease`), so replays match.

### Policy templates (Business+)

`GET /v1/templates` (viewer; three starter templates the first time), `POST /v1/templates` and `PATCH /v1/templates/:id` (admin; `{ name, description, settings: { maxPerPayment, dailyLimit, monthlyLimit, reviewAbove, reviewNewWallets, requireVerified, allowedHosts, minOrganicShare } }`; updating applies to every agent using it except their overrides), `DELETE /v1/templates/:id` (refused while agents use it), `POST /v1/agents/:id/template` `{ templateId }` (or `null`), `POST /v1/agents/:id/template/reset`. `PATCH /v1/agents/:id` on a template field records it in the agent's `templateOverrides`.

### Agent risk (Business+)

`GET /v1/agents/:id/risk` (viewer) → `{ level: "low" \| "medium" \| "high", score, reasons, rule }`. Decisions store the level used (`agent.risk`), so replays match. Alert payload: `{ "type": "agent.high_risk", "agent": { "id", "name" }, "score", "reasons" }`.

### MCP tools for an agent's own key

Connecting to `https://lumierepaycheck.org/mcp` with `Authorization: Bearer <agent key>` adds three tools for that agent: `my_payment_compliance`, `get_agent_credential` (`audience`), and `request_limit_increase` (`dailyLimitUsd`, `hours`, `reason`). The public tool list doesn't change.

## A2A (agent-to-agent) · free

PayCheck is an A2A agent (protocol 0.3). Card: `GET /.well-known/agent-card.json` (also `/.well-known/agent.json`). Endpoint: `POST /a2a`, JSON-RPC 2.0, method `message/send`:

```bash
curl -X POST https://lumierepaycheck.org/a2a -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"role":"user","messageId":"m1","parts":[{"kind":"data","data":{"url":"https://api.seller.example/data","amount":"10000","payTo":"0xSELLER_WALLET","network":"eip155:8453"}}]}}}'
```

- A text part with an endpoint URL → its grade (same fields as `GET /v1/score`, plus `alternatives` when avoid).
- A data part `{url, amount, payTo, network, asset?}` → a pre-payment check (same as `POST /v1/check-payment`).
- The result is a message with a one-sentence text part and a data part. Every answer is immediate: `tasks/*` return -32001 and `message/stream` -32004. Nothing to check → -32602. Same free daily limits as the API.
