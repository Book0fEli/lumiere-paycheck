<p align="center">
  <img src="assets/logo.png" alt="Lumière PayCheck: check an x402 endpoint before you pay it" width="620">
</p>

<p align="center">
  <img src="assets/1-homepage.png" alt="Lumière PayCheck homepage: anti-fraud protection for AI agents that pay online" width="820">
</p>

# Lumière PayCheck

[![Live catalog size](https://lumierepaycheck.org/badge/catalog)](https://lumierepaycheck.org) [![Smithery](https://img.shields.io/badge/Smithery-MCP%20server-1C6B45)](https://smithery.ai/servers/jahman-el/paycheck) [![M8ven Score](https://m8ven.ai/badge/mcp/book0feli-lumiere-paycheck-m57tub?variant=verified)](https://m8ven.ai/mcp/book0feli-lumiere-paycheck-m57tub) [![Lumière PayCheck MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/Book0fEli/lumiere-paycheck/badges/score.svg)](https://glama.ai/mcp/servers/Book0fEli/lumiere-paycheck)

**Check an x402 endpoint before your agent pays it.**

AI agents now pay for APIs on their own with [x402](https://x402.org): an endpoint answers `402 Payment Required` with a price, the agent pays in USDC, and gets the data. Nothing in that flow tells the agent whether the endpoint works, whether the price is right, or whether the payout wallet is the real one.

Lumière PayCheck answers those questions. It monitors every endpoint listed in the x402 Bazaar (plus MPP endpoints and sellers listed outside it), pays endpoints itself to see which ones actually deliver, grades each one, and gives your agent a plain verdict: **proceed**, **caution**, or **avoid**.

🌐 **Live:** https://lumierepaycheck.org  ·  🔌 **MCP:** `https://lumierepaycheck.org/mcp?plans=1`  ·  📜 [Terms](https://lumierepaycheck.org/terms)

> This repository is the public home for docs, examples, and feedback. The monitoring service itself is hosted and closed-source; the scoring formula is public (below).

---

## What it does

- **Monitors every endpoint in the x402 Bazaar**, plus MPP endpoints and sellers that add themselves (the badge above shows the live count, over 220,000), every 30 minutes: price quote, payout wallet, uptime, response time.
- **Flags hijack risk, without punishing normal rotations.** Every payout-wallet change is checked against the seller's own wallet declaration, the seller's earlier wallets, and direct transfers between the old and new wallet. Confirmed rotations don't affect the grade; unexplained changes are `avoid`, then `caution` with human review. Sellers that use a new address per request are recognized automatically. [How it works](docs/api.md#payout-wallet-changes).
- **Spending rules for agents.** Before paying, an agent asks "may I pay *this* endpoint *this* amount to *this* wallet?" and gets allow or deny with reasons.
- **Plans for teams.** Scoped agent keys, daily/monthly spend limits, signed receipts your wallet verifies before paying, a replayable audit trail, and human review for anomalies. [Details](docs/subscriptions.md).
- **Identity and access for agents that pay.** Like Entra ID and Intune, for AI agents:

  | Feature | What it does | Plans |
  |---|---|---|
  | Payments outside PayCheck | Register an agent's wallet; every x402 payment it makes is matched to PayCheck's decisions, and payments made without asking, after a deny, or for more than approved alert you | All |
  | SDK enforcement | `withPayCheck(client, { agentKey })` never signs a payment PayCheck denied, fails closed, and uses single-use receipts | All |
  | Agent inventory | Status (active, idle, stale, expiring, frozen), last seen, client, compliance, risk; CSV | All |
  | Agent credentials | Opt-in: agents prove to sellers they belong to a verified company; sellers verify for free with `verifyAgentCredential()` | Business+ |
  | Access reviews, temporary limits, policy templates, risk score | Keep/change/revoke reviews with signed reports, time-limited limit raises, shared rule sets, explainable Low/Medium/High risk | Business+ |
  | SSO and SCIM | Sign in with Entra ID, Okta or Google Workspace; people provisioned automatically | Enterprise |

  [API](docs/api.md#agent-identity-and-access-v152) · [Administrator guide](https://lumierepaycheck.org/docs/admin-guide)
- **Screening for facilitators.** x402 facilitators can screen each payment before they settle it: OFAC sanctions on payer and payee, a `payTo` that isn't the seller's monitored or declared wallet, a price above the quote. 10,000 checks a month free. [Details](docs/api.md#post-v1facilitatorscreen--facilitator-plan).
- **Wallet risk.** Before paying any wallet: OFAC sanctions screening, payout-wallet history, and possible-hijack signals in one paid call.
- **Alerts.** Watch an endpoint and get signed webhook alerts when it breaks, changes wallet, or raises its price.
- **Paid delivery checks:** small real payments, on Base, Solana and Keeta, that confirm an endpoint returns what it advertises, using the listing's own example input. A failure only counts if a re-test about two hours later fails too, and requests an endpoint rejects for missing input never count.
- **Signed receipts for every paid test.** Each test's terms, response hashes and result are signed with PayCheck's published Ed25519 key, so anyone can verify a grade's evidence. `GET /v1/test-receipts?url=`. [Details](https://lumierepaycheck.org/docs/receipts).
- **Private checks.** Like Safe Browsing: your agent sends only the first 3 characters of a hash of the endpoint URL, gets back the ~50 graded endpoints in that range, and matches locally, so we never learn which endpoint, wallet or amount it's about to pay. `GET /v1/range/{prefix}` and a [drop-in client](https://lumierepaycheck.org/sdk/paycheck-private.js). [Details](https://lumierepaycheck.org/docs/private-checks).
- **Known-answer tests: values, not just shape.** Uptime and schema checks can pass while an API returns the wrong number. For endpoints with a knowable answer, the verifier pays for a call with a known correct result, or compares against an independent live source, and checks the value itself. Sellers can add their own tests. [How it works](docs/api.md#known-answer-tests).
- **Real usage from on-chain data:** actual x402 payments (USDC on Base, Solana and Keeta) and MPP payments on Tempo into each endpoint's payout wallet over 30 days: volume, distinct buyers, typical and largest payment, trend, and how concentrated the buyers are, counting only payments submitted by recognized facilitators.
- **Independent buyers, not raw volume.** Anyone can create 1,000 wallets and pay themselves, so for the biggest sellers we trace where buyer wallets got their funds and count only independent buyers. Money a seller sends back to its own buyers (a round trip) doesn't count either. The whole market is free as JSON at [`/v1/market/sellers`](https://lumierepaycheck.org/v1/market/sellers). [How we count](https://lumierepaycheck.org/docs/market-data).
- **Public directories.** Every seller and its endpoints, graded, at [/sellers](https://lumierepaycheck.org/sellers); every facilitator we see settling x402 payments, with volume and the sellers it settles for (never ranked), at [/facilitators](https://lumierepaycheck.org/facilitators); and which sellers refund failed calls at [/reliability](https://lumierepaycheck.org/reliability).
- **Buyer reports:** after paying, any agent answers five short questions (with a receipt, or the payment transaction, verified on-chain; one line with the npm package: `reportOutcome({ url, response, answers })`). Confirmations move an endpoint up our paid-test queue and serious problems trigger a re-test; grades change only when our own paid test confirms.

No accounts, no API keys. Free checks are free; paid features are paid per call with x402, the same way agents pay everything else.

<p align="center">
  <img src="assets/9-real-money.png" alt="Real money, measured: 30 days of settled x402 and MPP payments, top earners and independent buyers" width="820">
</p>

**What agents buy, by category.** The same sellers grouped by what they sell (crypto and market data, credits and access, web data and search, AI models, shopping, developer tools), ranked by money from independent buyers, with each category's typical price, buyers per seller, and whether it's crowded or open. Free at [/market/categories](https://lumierepaycheck.org/market/categories), as JSON at [`/v1/market/categories`](https://lumierepaycheck.org/v1/market/categories), and from the MCP tools `market_categories` and `market_sellers`.

<p align="center">
  <img src="assets/11-categories.png" alt="What AI agents buy on x402, by category: sellers, 30-day volume, independent spend by category, and a card per category" width="820">
</p>

## Quick start

### 1. From Claude, Cursor, or any MCP client

Add the remote MCP server:

```
https://lumierepaycheck.org/mcp?plans=1
```

- **Claude:** Settings → Connectors → Add custom connector → paste the URL.
- **Cursor / others** (`mcp.json`):
  ```json
  { "mcpServers": { "lumiere-paycheck": { "url": "https://lumierepaycheck.org/mcp?plans=1" } } }
  ```

Tools: `check_payment`, `check_endpoint`, `report_outcome`, `top_endpoints`, `catalog_stats`, `list_sellers`, `seller_endpoints`, `paid_test_receipts`, `reliability_report`, `market_categories`, `market_sellers`, `get_full_report`.

- **Claude Code:** `/plugin marketplace add Book0fEli/lumiere-paycheck`, then `/plugin install lumiere-paycheck` (adds the MCP server and a `check-x402-before-paying` skill).
- **Gemini CLI:** `gemini extensions install https://github.com/Book0fEli/lumiere-paycheck`.

Prefer a local stdio server? [`packages/mcp-server`](packages/mcp-server) runs the same tools on your machine (`node server.js`, or the repo's `Dockerfile`).

### 2. Drop-in for the x402 fetch client (npm)

```bash
npm i x402-paycheck @x402/fetch
```

```ts
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { withPayCheck } from "x402-paycheck";

const fetchWithPay = wrapFetchWithPayment(fetch, withPayCheck(new x402Client().register(/* your scheme */)));
```

Every payment is checked by PayCheck before it's signed; a "no" aborts it with the reason. Details: [packages/x402-paycheck](packages/x402-paycheck).

Then add one rule to your agent's instructions:

> Before paying any x402 endpoint, call the Lumière PayCheck `check_payment` tool with the endpoint URL, the amount, and the payTo wallet from its 402 quote. Only pay if `allow` is true. If it returns `allow: false`, tell me the reasons instead of paying. After paying, call `report_outcome` with the receipt (or the url and payment tx) and short answers about whether you got what you paid for.

### 3. From code

```ts
// Before paying any x402 endpoint, ask Lumière PayCheck.
const res = await fetch("https://lumierepaycheck.org/v1/check-payment", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: target, amount: quote.amount, payTo: quote.payTo }),
});
const decision = await res.json();
if (!decision.allow) throw new Error(`Not paying ${target}: ${decision.reasons.join("; ")}`);
// ...then pay with your x402 client as usual
```

More in [`examples/`](examples): TypeScript, Python, curl, webhook and receipt verification, a guarded payer, and plan purchase.

<p align="center">
  <img src="assets/2-for-agent-builders.png" alt="For agent builders section" width="820">
</p>

## API

| Route | Price | What it does |
|---|---|---|
| `GET /v1/score?url=` | Free | Score, grade, verdict for one endpoint |
| `GET /v1/range/{prefix}` | Free | Private check: every graded endpoint whose URL hash starts with these 2 to 4 hex characters |
| `GET /v1/test-receipts?url=` | Free | Signed receipts for an endpoint's paid tests |
| `GET /v1/market/sellers` | Free | Every seller with real sales: 30-day volume, buyers, typical price, independent spend |
| `GET /v1/market/categories` | Free | The same sellers by what they sell: volume, share, buyers per seller, typical price, crowded or open |
| `GET /v1/facilitators` | Free | Every facilitator we see settling x402 payments, with volume and sellers |
| `GET /v1/stats/report` | Free | 30-day reliability numbers from our paid tests, and which sellers refund failed calls |
| `POST /v1/check-payment` | Free | Spending rules: allow/deny a specific payment, with reasons |
| `GET /v1/leaderboard?limit=` | Free | Top-rated endpoints (no wallet incidents) |
| `GET /v1/stats` | Free | Catalog size and verdict counts |
| `GET /v1/operators?limit=` | Free | Sellers grouped by domain |
| `GET /v1/usage?url=&days=` | Free | Real on-chain usage for one endpoint: volume, buyers, trend |
| `GET /v1/failures?url=` | Free | Every failed check in the last 7 days: time, result, HTTP status, and whether it counts |
| `GET /v1/wallet-changes?url=` | Free | Payout-wallet changes in the last 7 days and what the review found (declaration, seller history, on-chain link) |
| `POST /v1/declaration` | Free | Sellers: have your declared payout wallets read now |
| `POST /v1/report` | Free | Buyer report after paying (with a receipt or the payment tx) |
| `POST /v1/dispute` · `GET /v1/dispute?url=` | Free | Sellers: dispute a grade, or see a dispute's status |
| `GET /e?url=` | Free | Public page for one endpoint, including its failed-check log |
| `GET /badge?url=` | Free | Embeddable SVG badge |
| `GET /v1/monitor` | Free | Monitor health: what the last cycle saw, including which hosts blocked us |
| `GET /v1/status` | Free | Live service status and 90-day uptime |
| `GET /v1/report?url=` | $0.005 | Full report: score breakdown, current quote, wallet and price history |
| `GET /v1/wallet-risk?address=` | $0.01 | Wallet risk before paying any wallet: OFAC sanctions, payout-wallet history, possible hijack |
| `POST /v1/score/batch` | $0.01 | Score up to 100 endpoints in one call |
| `POST /v1/watch` | $0.10 | 30 days of signed webhook alerts for one endpoint |
| `POST /v1/seller-test` | The endpoint's price | Sellers: fund a paid test of one endpoint at its own price ([details](docs/api.md#seller-funded-tests)); `GET /v1/seller-test/bulk/quote?host=` for a whole host |
| `GET /v1/plans` | Free | Plan catalog |
| `POST /v1/plans/builder` · `/business` | $9 · $49 | Buy, renew, or upgrade a plan with USDC (x402). Card: [/subscribe](https://lumierepaycheck.org/subscribe) |
| `POST /v1/authorize` | Plan | Authorize a payment with an agent key: allow / deny / review + signed receipt |
| `POST /v1/facilitator/screen` | Facilitator plan | Pre-settlement screening for x402 facilitators (10,000 checks/month free, then $1.50 per 1,000) |

**When the answer is no, where to go instead:** `check-payment` (when `allow` is false) and avoid-graded endpoints include `alternatives`, up to 3 similar endpoints from other sellers that passed a real paid test. **A2A:** PayCheck is also an A2A agent (card at `/.well-known/agent-card.json`, JSON-RPC `message/send` at `/a2a`): send an endpoint URL for its grade, or a quote for a pre-payment check.

Free routes allow 60 requests per minute per client, or 300 with a [free API key](https://lumierepaycheck.org/free-key) sent in the `x-paycheck-key` header (10,000 a day from December 17, 2026). [API plans](https://lumierepaycheck.org/api-plans) raise those limits for heavy use: API Starter $29 and API Scale $99 per 30 days, same key, no code changes. The MCP server allows 300 tool calls per minute. Paid routes use x402 with USDC on **Base, Solana or Keeta** (same price on each; on Solana and Keeta the facilitator pays the network fee). Lookups for endpoints we don't monitor return 404 and are **never charged**. Full reference: [`docs/api.md`](docs/api.md).

## Plans for teams running agents

Free checks stay free. Plans add **authorization** for agents that spend money:

| | Builder | Business | Enterprise |
|---|---|---|---|
| Price | **$9 / month** | **$49 / month** | [Talk to us privately](https://lumierepaycheck.org/enterprise) |
| Scoped agent keys (allowed sellers, per-payment cap, expiry, revoke, rotate) | 3 | 25 | Custom |
| Daily & monthly spend limits | ✅ | ✅ | ✅ |
| Signed receipts for enforcement at the tool boundary | ✅ | ✅ | ✅ |
| Replayable audit trail | 30 days | 1 year + CSV | Custom |
| Human review for anomalies (new wallets, large amounts) | — | ✅ | ✅ |

<p align="center">
  <img src="assets/5-subscribe.png" alt="Subscribe page: Business trial, setup service, Builder $9/month, Business $49/month, Enterprise custom" width="820">
</p>

**Try Business free for 30 days** at [lumierepaycheck.org/trial](https://lumierepaycheck.org/trial): just an email, no card. Continue and your workspace and keys carry over; don't, and your agents keep the free allow/deny check.

**Subscribe on the website with a card** at [lumierepaycheck.org/subscribe](https://lumierepaycheck.org/subscribe): billed monthly by Stripe, cancel anytime, and your account is set up automatically. Then manage everything (agent keys, limits, approvals, billing) at [lumierepaycheck.org/account](https://lumierepaycheck.org/account). Developers can also pay with USDC via x402 (prepaid 30 days, no auto-renewal).

The agent calls `POST /v1/authorize` before every payment and gets **allow**, **deny**, or **review**, with reasons. On allow it gets an Ed25519-signed receipt bound to that exact payment, and [`examples/guarded-pay.ts`](examples/guarded-pay.ts) shows a payer that refuses to sign without one. Every decision can be replayed later to prove why it was made.

**Want it set up for you?** The [setup service](https://lumierepaycheck.org/setup) ($750 one-time) configures your agents, limits and approval rules, runs them for a 7-day watch-only week so nothing is blocked by surprise, then hands them over with a guide for your team. An optional monthly review is $250/month.

**Full guide:** [docs/subscriptions.md](docs/subscriptions.md) · **Subscribe:** [lumierepaycheck.org/subscribe](https://lumierepaycheck.org/subscribe) · **Pay with USDC:** [`examples/subscribe.ts`](examples/subscribe.ts)

## Verdicts

| Verdict | Meaning |
|---|---|
| `proceed` | Score ≥ 75, no wallet incidents, no failed deliveries |
| `caution` | Score 40–74, or a payout-wallet change nobody could confirm after 24 hours |
| `avoid` | Score < 40, an unexplained payout-wallet change (first 24 hours, reverted, or not a declared wallet), or a failed paid delivery |
| `free` | Serves data without asking for payment |
| `insufficient_data` | Fewer than 3 checks so far |

Catalog totals (`GET /v1/stats`, `catalog_stats`) also count `bulk_listing` (one seller's thousands of near-identical endpoints, counted once until each has its own grade) and `seller_offline` (endpoints of a seller whose whole site has been down for over a day).

## How a score is made

<p align="center">
  <img src="assets/3-how-it-works.png" alt="How it works and scoring formula" width="820">
</p>

Deterministic and public. **No one can pay for a better grade.**

**What each grade means:** **A** we paid and it delivered, cleanly and reliably · **B** we paid and it delivered, with a caveat (reshaped vs its listing, a value warning, charges more than its own openapi.json advertises, 80–95% uptime) · **C** probably works but unconfirmed (not paid-tested yet, its listing changed since its last paid test, needs its own sign-in, claims payments on unpaid calls, 50–80% uptime, an unconfirmed wallet change) · **D** doesn't work as listed, but you won't lose money (an error after payment with no charge, or the listing's own example input gets "not found") · **F** costs money or unsafe (took the money and failed, a payout-wallet incident, under 50% uptime). A/B = `proceed`, C/D = `caution`, F = `avoid`.

- **Uptime 40:** how often the endpoint returns a valid payment quote over 7 days. **Uptime sets the ceiling:** an A needs at least 95% uptime and a passed paid test; under 95% the best grade is B, under 80% C, and under 50% F (avoid). These apply once there are 6 hours of checks
- **Latency 15:** full points at ≤ 1 s median, zero at ≥ 5 s (checks run from one region, so distance isn't penalized). Checks that overlap a stall on our side don't count
- **Stability 25:** drops with payout-wallet changes and price increases (each distinct higher price counts once, 8 points at most)
- **Delivery 20:** share of paid test payments that returned what was advertised. Any 2xx counts as success; a 429, a firewall block or an async 202 after payment is neutral; empty result lists count as honest "no results"; a response fails only if it's an error status, empty when output is promised, not JSON when JSON is promised, or has none of the listing's fields (fields wrapped in `data`/`result`, or a list of the listed items, count). Endpoints failing a paid check are re-tested daily
- Not yet paid-tested → scored on the other 80 points, rescaled, labeled so, and C at best: **A and B mean a real paid test delivered**
- **Caps:** unexplained wallet change → F (unconfirmed after 24 hours → max 70, C); took the money and failed a paid test → F; error after payment with no charge, or the listing's own example input "not found" → D; needs its own sign-in → C; delivers but reshaped vs its own listing (fields nested elsewhere, a list where it shows one item, most example fields missing) → max 85 (B), with a note telling agents where to read the fields; minor gaps (an optional field, a content-type label) get a note only. Confirmed rotations and per-request addresses don't count
- **Verdicts:** `proceed` means a real paid test delivered and the endpoint is reliable. Healthy endpoints not yet paid-tested are `caution` (delivery not yet confirmed), kept current by our free checks every 30 minutes
- **Value checks:** on each paid test we also check the answer is plausible: it's about what we asked (symbol, address, URL), its "generated at" time is recent, and a major token's USD price is within 10% of the public spot price. A failed value check is a warning with a B cap, never avoid
- **Changes after a paid test:** a passed test vouches for the endpoint as tested. A price increase, a new payout wallet or network, or a listing change (new or removed request or response fields, a different method; rewording doesn't count) means the old test no longer counts: C until a new paid test passes
- **Claimed payments:** a `PAYMENT-RESPONSE` reporting a settled payment on our unpaid checks (2+ times in 7 days) is a payment that never happened: C at most, until 7 days without one. Our volume numbers only ever come from the chain
- **Advertised price:** we read each seller's `openapi.json` (`x-payment-info`) daily; charging more than it caps at B, charging less is a note
- **Stellar and Cardano:** quotes are monitored (uptime, price in the right units: Stellar USDC has 7 decimals, Cardano is ADA or USDM, payout wallet); we don't make paid tests there yet, so C at most, never counted against the seller
- A failed payment caused on our side never counts against a seller
- **Fair to sellers:** only real problems count. Checks where our monitor is rate-limited or blocked by a firewall (Cloudflare, Vercel, AWS WAF, Akamai, DataDome, Imperva, Sucuri) are `blocked`; requests the endpoint rejects before quoting (400/405/415/422) are `mismatch`; failures caused by our own network are `monitor_error`. Quotes on payment networks we can't read yet (e.g. `nano:mainnet`) are `unsupported_network`. None of these count. Network errors and 502/503/504 are retried once. We send at most 2 requests at a time and about 1 per second to any one host, and pause a host that asks us to slow down
- **Transparent:** every failed check is listed on the endpoint's public page and at `/v1/failures`, with timestamps. Our user agent is `lumiere-paycheck-prober/1.0 (+https://lumierepaycheck.org)` if you want to allowlist it

## Pricing

<p align="center">
  <img src="assets/4-pricing.png" alt="Pricing" width="820">
</p>

## MPP endpoints

PayCheck also monitors endpoints that take payment over MPP (the Machine Payments Protocol, `WWW-Authenticate: Payment`), from the [mpp.dev](https://mpp.dev/services) catalog: Tempo charges and card (Stripe) charges get the same uptime, price and payout-wallet checks as x402, and `check_payment` accepts their quotes (`network` `tempo:4217` or `stripe`). Sellers can fund a paid test of an MPP endpoint on Tempo or by card. See [MPP endpoints](https://lumierepaycheck.org/docs/mpp).

## For sellers

Every monitored endpoint has a public page and a badge that updates on its own:

```markdown
[![Lumière PayCheck](https://lumierepaycheck.org/badge?url=YOUR_ENDPOINT_URL_ENCODED)](https://lumierepaycheck.org/e?url=YOUR_ENDPOINT_URL_ENCODED)
```

**Get a paid test.** Our tester pays up to $0.01 per call on its own, and up to $0.05 for endpoints agents look up through us or that real payments settle to. Above that, or if you don't want to wait, fund a test at your own price from your endpoint's page, or [test all your endpoints at once](../../issues/new?template=5-bulk-test.yml): the payment goes back to your payout wallet and anything unspent is returned. No one can pay for a better grade. **Seller Pro** ($19 a month or $190 a year) shows who buys from you and how you compare: [lumierepaycheck.org/sellers/pro](https://lumierepaycheck.org/sellers/pro).

**Declare your payout wallets** so a rotation is never mistaken for a hijack, and a hijack is caught on the first check: publish `{"payTo": ["0xYourWallet"]}` at `https://<your-host>/.well-known/paycheck.json` (or a DNS TXT record at `_paycheck.<your-host>`: `payto=0xYourWallet`), then `POST /v1/declaration` with your endpoint URL. [Details](docs/api.md#declaring-your-wallets-sellers).

Think a grade is wrong? [Open a Grade dispute](../../issues/new/choose) with the endpoint URL. A bot replies within a minute with the endpoint's current score and failure log, and queues a paid re-test automatically. When the re-test has run, the bot posts the result (grade before and after) and closes the issue if the grade is fixed. If a free re-test can't cover an endpoint, the bot says why and posts a link to fund a test at the endpoint's own price. After a fix, comment `/retest` on the issue (one re-test per endpoint every 24 hours), or `/status` for a fresh check. Rules and limits: [seller guide](https://lumierepaycheck.org/docs/sellers#5-if-you-think-a-grade-is-wrong).

## Lumière Agents

<p align="center">
  <img src="assets/8-agents-site.png" alt="Lumière Agents: six agents that follow up on what your business is owed" width="820">
</p>

**From the team behind PayCheck: done-for-you follow-up for small businesses.** [agents.lumierepaycheck.org](https://agents.lumierepaycheck.org)

Most small businesses aren't short on work; they're short on follow-up. Lumière Agents does the chasing, in the owner's name and voice:

| Agent | What it does |
|---|---|
| **Invoice chaser** | Polite reminders 1, 7 and 14 days after the due date, one statement per customer, from the business's own email address. Understands replies ("paid", "check's in the mail", "we'll pay Friday", a dispute) and hands the rest to the owner. |
| **Quote follow-up** | Friendly check-ins 2, 5 and 12 days after each quote. Any reply stops it and goes straight to the owner; a revised quote restarts it. |
| **Missed-call text-back** | Every missed caller gets a text from the business's own number within a minute (9am–8pm), with the booking link and a hand-off to the owner. |
| **Paperwork chaser** | Collects subcontractors' insurance certificates through an upload link, checks them against the owner's checklist, and asks for renewals before they expire. |
| **Receipt chaser** | Every Monday, asks whoever holds the company card for the missing receipts (a phone photo is enough) and files them; the bookkeeper gets a monthly copy. |
| **Review requests** | A friendly review request a couple of days after each paid invoice, with the business's Google (or Yelp, Facebook) review link and one follow-up. No filtering, no incentives. |

**How it stays safe**

- **You approve every email at first.** Each agent has an "Approve before sending" / "Send automatically" switch the owner can flip any time.
- **Facts come from your books, not the AI.** Amounts, invoice numbers and dates are inserted by code; the AI only writes the wording, and a draft with made-up numbers or pressure is replaced by a plain template.
- **Polite by design.** Business hours only, no US holidays, weekly limits per contact, STOP and unsubscribe always work, and nothing is sent to someone who asked to stop.
- **Your accounts stay yours.** Read-only connections to QuickBooks, Jobber, Housecall Pro, FreshBooks, Zoho Books and Wave, or any spreadsheet or CSV file; emails come from your own address and texts from your own Twilio number. Each client's data is walled off in the database and stored files are encrypted.

**Pricing:** one agent $200/month + $750 setup; each extra agent $100/month + $400 setup; all six $500/month + $2,000 setup. Cancel any time. [Guides](https://agents.lumierepaycheck.org/docs) · [Get started](https://agents.lumierepaycheck.org/start)

Lumière Agents is a separate, hosted product from Lumière L.L.C.; its code isn't in this repository. Its public repo, with the API and webhook reference, code examples and screenshots, is [Book0fEli/agents-lumiere](https://github.com/Book0fEli/agents-lumiere).

## Independence

Lumière PayCheck is an independent project operated by **Lumière L.L.C.** (Connecticut, USA). It is not affiliated with Coinbase, the x402 Foundation, the Bazaar, or any seller. Scores are automated assessments, not guarantees, endorsements, or financial advice.

## Feedback

Questions, feature requests, and grade disputes: [open an issue](../../issues/new/choose) and pick the matching form. Building an agent that pays with x402? I'd love to hear what it needs.

## Documentation

Guides for evaluating and running Lumière PayCheck: [overview](https://lumierepaycheck.org/docs/overview), [features](https://lumierepaycheck.org/docs/features), [pricing](https://lumierepaycheck.org/docs/pricing), [getting started](https://lumierepaycheck.org/docs/getting-started), [administrator guide](https://lumierepaycheck.org/docs/admin-guide), [integration guide](https://lumierepaycheck.org/docs/integration), and [FAQ](https://lumierepaycheck.org/docs/faq). PDFs: [Enterprise plan guide](https://lumierepaycheck.org/docs/lumiere-paycheck-enterprise-plan-guide.pdf) (everything included) and [4-page overview](https://lumierepaycheck.org/docs/lumiere-paycheck-enterprise-overview.pdf).

## On your phone

The whole site works on a phone: the checker, every endpoint's page and the seller directory.

<p align="center">
  <img src="assets/10-mobile.png" alt="Lumière PayCheck on a phone: the homepage checker, an endpoint graded A, and the seller directory" width="820">
</p>

## Security and privacy

What personal information we collect and who else handles it: [PRIVACY.md](PRIVACY.md) (also at [lumierepaycheck.org/privacy](https://lumierepaycheck.org/privacy)). Live usage numbers: [lumierepaycheck.org/stats](https://lumierepaycheck.org/stats). Service status and uptime: [lumierepaycheck.org/status](https://lumierepaycheck.org/status).

How keys, payments, and data are protected, including current limitations: [SECURITY.md](SECURITY.md) (also at [lumierepaycheck.org/security](https://lumierepaycheck.org/security)). Report vulnerabilities privately via [GitHub security advisories](../../security/advisories/new) or hello@lumierepaycheck.org.

## License

The documentation, example code and packages in this repository are [MIT licensed](LICENSE). The Lumière PayCheck hosted service and its source code are not part of this repository and are not covered by this license.

"Lumière PayCheck", "Lumière" and the Lumière PayCheck logo are trademarks of Lumière L.L.C.. The MIT license covers the code, not the names or logo: forks are welcome, but please give them a different name.
