#!/usr/bin/env node
// Lumière PayCheck MCP server (stdio).
// Runs locally and answers with data from the public Lumière PayCheck API (https://lumierepaycheck.org), so an agent can
// check an x402 endpoint, or a specific payment, before paying it. Free; no API key needed.
// The same tools are also served remotely at https://lumierepaycheck.org/mcp (Streamable HTTP).
//   LUMIERE_PAYCHECK_URL  optional, API base URL (default https://lumierepaycheck.org)
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API = (process.env.LUMIERE_PAYCHECK_URL || "https://lumierepaycheck.org").replace(/\/+$/, "");
const VERSION = "1.4.0";
const D = {
  "check_endpoint": "Get the trust verdict for one x402 endpoint: score (0-100), grade (A-F), and verdict (proceed, caution, avoid, free, or insufficient_data), plus uptime, delivery-test status, payout-wallet incidents, and how many independent buyers stand behind the seller's buyer wallets (we count customers, not wallets). Use it when you're deciding whether an endpoint is trustworthy at all, before you have a price quote. When you already have the 402 quote (amount and payTo) and are about to pay, use check_payment instead: it runs this same check and also verifies the price and wallet. To discover good endpoints rather than check a known one, use top_endpoints. Read-only and free; reflects monitoring every 30 minutes and real test payments, so a brand-new endpoint may return insufficient_data. Endpoints not in the catalog return monitored: false and are checked automatically: if one answers a valid x402 payment quote it joins the catalog within about 10 minutes (see intake). A retest field appears while a failed paid test awaits its re-test (the grade changes only if that fails too). API docs: https://github.com/Book0fEli/lumiere-paycheck/blob/main/docs/api.md",
  "check_payment": "Decide whether a specific x402 payment should go through: returns allow true/false with reasons. Checks the endpoint's trust verdict, that the amount is within your cap and not above the monitored price, and that the payTo wallet matches the one we've observed (catches swapped or hijacked wallets). Optionally (minOrganicShare) it also requires that enough of the seller's volume comes from independent buyers. Intended for right before a payment, with the amount, payTo, and network from the endpoint's 402 quote; allow is true only when every rule passes. Use check_endpoint instead if you only want an endpoint's grade without a quote in hand. Read-only and free; it doesn't make or block the payment itself. When allow is false, the reasons list explains why. pauseDuringRetest: true also holds payments while a failed paid test awaits its re-test. API docs: https://github.com/Book0fEli/lumiere-paycheck/blob/main/docs/api.md",
  "report_outcome": "After paying an x402 endpoint, report whether you got what you paid for. Free, optional, and open to every agent: send the receipt from a Lumière PayCheck allow decision (paid plans), or the endpoint url plus the payment's transaction hash (anyone; we verify the payment on-chain, Base or Solana, within 24 hours). Answer the short questions in answers: gotResponse, matchedListing (yes/partly/no), charged (as_quoted/more/twice), dataUsable (yes/unsure/no), wouldPayAgain. Reports never change a grade by themselves: confirmations from independent buyers move the endpoint up our paid-test queue, and serious problems (nothing came back, charged more or twice) trigger a re-test; only our own paid test changes the grade. One report per payment; the seller's own wallet can't report on itself.",
  "top_endpoints": "List the x402 endpoints that are currently safest to pay (verdict proceed or caution, no payout-wallet incidents), best first, with score, grade, verdict, and whether a real test payment was delivered. Use it to discover reliable endpoints or pick between providers. To evaluate one specific endpoint use check_endpoint; to approve a payment use check_payment. Read-only and free; rankings update as monitoring runs (every 30 minutes).",
  "catalog_stats": "Get an overview of the whole monitored x402 catalog: how many endpoints are monitored, how many fall into each verdict (proceed, caution, avoid, free, insufficient_data), and when scores were last computed. Use it for context or reporting, for example to tell a user how much of the x402 ecosystem passes checks. It says nothing about any single endpoint: use check_endpoint for one endpoint, top_endpoints for a ranked list, or check_payment before paying. Read-only, free, no parameters.",
  "list_sellers": "List the sellers behind the monitored x402 endpoints, grouped by domain, with each seller's endpoint count, verdict mix (proceed, caution, avoid, free, insufficient_data, bulk_listing), passing and paid-tested counts, and best grade. Use it to find which providers have trustworthy endpoints, search a provider by domain, or see who has endpoints to avoid. Open one seller's endpoints with seller_endpoints; for a single endpoint use check_endpoint. Read-only and free; the same data as lumierepaycheck.org/sellers, refreshed every few minutes.",
  "seller_endpoints": "List one seller's monitored x402 endpoints with each one's grade, score, verdict, 7-day uptime, median response time, whether a real test payment was delivered, and how many checks it's based on, plus the seller's counts per verdict and its refund record (how many of our failed paid calls it refunded in the last 30 days). Use it after list_sellers to pick the best endpoint from a provider, or to see which of a seller's endpoints to avoid. For the full reasons behind one endpoint's grade use check_endpoint. Read-only and free; 50 endpoints per page at most.",
  "paid_test_receipts": "Get the signed receipts for our real test payments to one x402 endpoint: the exact payment terms we paid and the response we got (as SHA-256 hashes), amount quoted and paid, payout wallet, HTTP status, result and time, signed with our published Ed25519 key. Use it when a user or agent wants evidence behind a grade instead of the grade alone; check_endpoint gives the grade itself. The tester wallet and transaction appear only after that test wallet is retired (until then a hash commits to them). Read-only and free; receipts exist for tests since Nov 7, 2026.",
  "reliability_report": "Get the live x402 reliability numbers from our own paid tests over the last 30 days: how many endpoints delivered once paid, how often payments didn't go through, how many bad calls still charged the buyer and how many were refunded, why paid calls fail, what calls cost, and the sellers that refund failed calls. Includes the same numbers from about 30 days earlier when available. Use it to answer questions about x402 reliability as a whole or which sellers refund; for one endpoint use check_endpoint, for one seller seller_endpoints. Read-only and free; recomputed every 6 hours. The same data is at lumierepaycheck.org/reliability.",
  "market_categories": "See where real x402 and MPP money goes: every seller with settled sales in the last 30 days, grouped by what it sells (credits and access, shopping, AI models, crypto and market data, web data and search, developer tools, other), with each category's volume, share, payments, buyers per seller, typical price, how much came from independent buyers, whether it's crowded or open, and its biggest sellers. Use it to answer what agents pay for, size a category, or decide what to build or sell; list one category's sellers with market_sellers. Totals are a floor (sellers outside our catalog aren't counted). Read-only and free; updated every 30 minutes. The same data is at lumierepaycheck.org/market/categories.",
  "market_sellers": "List the x402 and MPP sellers that real buyers paid in the last 30 days, biggest first: each payout wallet's domain, category, settled volume, payments, distinct buyers, typical payment, 7-day trend, how much came from independent buyers (reviewed for the biggest sellers), best grade, and what its endpoints say they sell. Filter by category (ids from market_categories), by domain, or by minimum volume. Use it to find who actually sells in a category or how much a seller really earns; for a seller's grades use seller_endpoints, and before paying check_payment. Our own wallets are never counted, and nothing here is per buyer. Read-only and free; updated every 30 minutes. The same data is at lumierepaycheck.org/v1/market/sellers.",
  "get_full_report": "Get instructions for buying the detailed paid report on one x402 endpoint (score breakdown, current price quote, wallet and price history, test-payment results). Returns the report URL, price, and network; it doesn't buy the report itself. The report is an x402 endpoint that your agent pays with any x402 client. Use it only when the free check_endpoint result isn't enough and the user wants the full history. The response also lists the other paid x402 checks (wallet risk, batch grades, watch alerts), paid the same way. Endpoints we don't monitor return 404 on the report URL and are never charged. API docs: https://github.com/Book0fEli/lumiere-paycheck/blob/main/docs/api.md"
};

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { accept: "application/json", "user-agent": `lumiere-paycheck-mcp/${VERSION}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    return { status: 0, data: { error: "unreachable", detail: `Couldn't reach ${API}: ${e?.message ?? e}` } };
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: "bad_response", status: res.status, body: text.slice(0, 500) }; }
  return { status: res.status, data };
}

const out = (data, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }], ...(isError ? { isError: true } : {}) });
const page = (url) => `${API}/e?url=${encodeURIComponent(url)}`;
const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const server = new McpServer({ name: "lumiere-paycheck", title: "Lumière PayCheck", version: VERSION, websiteUrl: "https://lumierepaycheck.org" }, {
  instructions: "Lumière PayCheck checks x402 endpoints before an agent pays them. Call check_endpoint for a trust verdict, or check_payment with the amount and payTo from the 402 quote before paying; check_payment returns allow true only when every rule passes. After paying, report_outcome records whether you got what you paid for (with a receipt, or the payment tx). To browse providers use list_sellers and seller_endpoints; for the evidence behind a grade, paid_test_receipts; for x402 reliability as a whole and which sellers refund failed calls, reliability_report; for what agents actually pay for and which sellers real buyers pay, market_categories and market_sellers. Free to use.",
});

server.registerTool("check_endpoint", {
  title: "Check an x402 endpoint",
  description: D.check_endpoint,
  inputSchema: { url: z.string().describe("Full URL of the x402 endpoint including path, exactly as the agent will call it, e.g. https://api.example.com/v1/price.") },
  annotations: { ...ro, title: "Check an x402 endpoint" },
}, async ({ url }) => {
  const r = await call("GET", `/v1/score?url=${encodeURIComponent(url)}`);
  if (r.status === 404) return out({ url, monitored: false, verdict: "insufficient_data", advice: `Not in the monitored catalog yet. Treat as unverified. ${r.data?.intake?.note ?? ""}`.trim(), ...(r.data?.intake ? { intake: r.data.intake } : {}) });
  if (r.status !== 200) return out(r.data, true);
  return out({ monitored: true, ...r.data, page: r.data.page ?? page(r.data.url ?? url) });
});

server.registerTool("check_payment", {
  title: "Check an x402 payment before paying",
  description: D.check_payment,
  inputSchema: {
    url: z.string().describe("Full URL of the x402 endpoint you are about to pay, including path"),
    amount: z.string().optional().describe("Amount about to be paid, atomic units (USDC has 6 decimals: 10000 = $0.01)"),
    payTo: z.string().optional().describe("Wallet address from the endpoint's 402 quote"),
    network: z.string().optional().describe("Network from the quote, e.g. eip155:8453"),
    maxAmount: z.string().optional().describe("Your hard cap for this payment in atomic units (USDC: 1000000 = $1). Payments above it are denied."),
    requireVerified: z.boolean().optional().describe("true = only allow endpoints that delivered on a real test payment (default false)"),
    allowCaution: z.boolean().optional().describe("false = deny endpoints with a caution verdict too, not just avoid (default true)"),
    minOrganicShare: z.number().min(0).max(1).optional().describe("Optional, 0-1: deny sellers where less than this share of 30-day volume comes from independent buyers (e.g. 0.5). Not applied to sellers whose buyers haven't been reviewed yet."),
    hasAccess: z.boolean().optional().describe("true if you have your own account, API key or sign-in with this seller. For endpoints that need the seller's sign-in on top of x402, allowCaution/requireVerified then don't block (we couldn't confirm delivery only because we can't sign in)."),
    pauseDuringRetest: z.boolean().optional().describe("true = deny while our latest paid test of this endpoint failed and its re-test (about 2 hours later) hasn't run yet (default false: allowed, with a note and a retest field)"),
  },
  annotations: { ...ro, title: "Check an x402 payment before paying" },
}, async (a) => {
  const rules = {};
  for (const k of ["maxAmount", "requireVerified", "allowCaution", "minOrganicShare", "pauseDuringRetest"]) if (a[k] !== undefined) rules[k] = a[k];
  const body = { url: a.url, amount: a.amount, payTo: a.payTo, network: a.network, ...(a.hasAccess ? { hasAccess: true } : {}), rules };
  const r = await call("POST", "/v1/check-payment", body);
  return out(r.data, r.status !== 200);
});

server.registerTool("report_outcome", {
  title: "Report how a paid x402 call went",
  description: D.report_outcome,
  inputSchema: {
    receipt: z.string().optional().describe("The receipt from a Lumière PayCheck 'allow' decision (paid plans). Or send url + tx instead."),
    url: z.string().optional().describe("The endpoint you paid (with tx, when you have no receipt)"),
    tx: z.string().optional().describe("The payment's transaction hash (Base 0x...) or Solana signature"),
    answers: z.object({
      gotResponse: z.boolean().optional().describe("Did you get a response after paying?"),
      matchedListing: z.enum(["yes", "partly", "no"]).optional().describe("Did it match what the listing promised?"),
      charged: z.enum(["as_quoted", "more", "twice"]).optional().describe("Were you charged the quoted amount, once?"),
      dataUsable: z.enum(["yes", "unsure", "no"]).optional().describe("Did the data look real and usable?"),
      wouldPayAgain: z.boolean().optional().describe("Would you pay this endpoint again?"),
    }).optional(),
    outcome: z.enum(["delivered", "problem"]).optional().describe("Optional shortcut instead of answers: delivered = usable; problem = error, empty, wrong or overcharged"),
    problems: z.array(z.string()).optional().describe("Short descriptions, e.g. 'missing field price', 'HTTP 500'"),
    httpStatus: z.number().int().optional().describe("HTTP status the endpoint returned after payment, e.g. 200 or 500"),
  },
  annotations: { title: "Report how a paid x402 call went", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async (a) => {
  // A report without proof isn't a failure of the tool: answer how to report (same as the hosted server).
  if (!a.receipt && !a.tx) return out({ accepted: false, reason: "send the receipt from an allow decision, or the endpoint url plus the payment tx" });
  const r = await call("POST", "/v1/report", a);
  // A rejected report (bad tx, duplicate, not our payment) is an answer; only an unreachable or failing API is an error.
  return out(r.data, r.status === 0 || r.status >= 500);
});

server.registerTool("top_endpoints", {
  title: "Most trustworthy x402 endpoints",
  description: D.top_endpoints,
  inputSchema: { limit: z.number().int().min(1).max(50).optional().describe("How many endpoints to return, 1-50 (default 10)") },
  annotations: { ...ro, title: "Most trustworthy x402 endpoints" },
}, async ({ limit }) => {
  const r = await call("GET", `/v1/leaderboard?limit=${limit ?? 10}`);
  if (r.status !== 200) return out(r.data, true);
  const endpoints = (r.data.endpoints ?? []).map(s => ({ url: s.url, score: s.score, grade: s.grade, verdict: s.verdict, delivery: s.delivery }));
  return out({ count: endpoints.length, scoredAt: r.data.scoredAt, endpoints });
});

server.registerTool("catalog_stats", {
  title: "x402 catalog statistics",
  description: D.catalog_stats,
  inputSchema: {},
  annotations: { ...ro, title: "x402 catalog statistics" },
}, async () => {
  const r = await call("GET", "/v1/stats");
  return out(r.data, r.status !== 200);
});

// Seller list, paged and filtered locally from GET /v1/sellers (cached for 2 minutes).
let sellersCache = null;
async function sellers() {
  if (sellersCache && Date.now() - sellersCache.at < 120_000) return { status: 200, data: sellersCache.data };
  const r = await call("GET", "/v1/sellers");
  if (r.status === 200) sellersCache = { at: Date.now(), data: r.data };
  return r;
}

server.registerTool("list_sellers", {
  title: "List x402 sellers by verdict",
  description: D.list_sellers,
  inputSchema: {
    query: z.string().max(200).optional().describe("Part of a seller's domain to search for, e.g. 'weather' or 'x402node.dev'"),
    verdict: z.enum(["proceed", "caution", "avoid", "free", "insufficient_data", "bulk_listing"]).optional().describe("Only sellers with at least one endpoint in this verdict (sorted by how many they have in it)"),
    sort: z.enum(["endpoints", "passing", "paid_tested", "avoid", "name"]).optional().describe("Order: most endpoints (default), most passing, most paid-tested, most to avoid, or by name"),
    includeBulk: z.boolean().optional().describe("Include sellers listing thousands of near-identical endpoints (default true)"),
    limit: z.number().int().min(1).max(50).optional().describe("Sellers per page, 1-50 (default 20)"),
    offset: z.number().int().min(0).optional().describe("Skip this many sellers, for paging (default 0)"),
  },
  annotations: { ...ro, title: "List x402 sellers by verdict" },
}, async (a) => {
  const r = await sellers();
  if (r.status !== 200) return out(r.data, true);
  const q = (a.query ?? "").trim().toLowerCase(), v = a.verdict;
  const passing = s => (s.byVerdict?.proceed ?? 0) + (s.byVerdict?.caution ?? 0);
  let rows = (r.data.sellers ?? []).filter(s => (a.includeBulk !== false || !s.bulk) && (!q || s.host.includes(q)) && (!v || (s.byVerdict?.[v] ?? 0) > 0));
  const by = { passing: (x, y) => passing(y) - passing(x), paid_tested: (x, y) => y.paidTested - x.paidTested, avoid: (x, y) => (y.byVerdict?.avoid ?? 0) - (x.byVerdict?.avoid ?? 0),
    name: (x, y) => x.host.localeCompare(y.host), endpoints: (x, y) => y.endpoints - x.endpoints };
  const cmp = by[a.sort ?? ""] ?? (v ? (x, y) => (y.byVerdict?.[v] ?? 0) - (x.byVerdict?.[v] ?? 0) : by.endpoints);
  rows = rows.sort((x, y) => cmp(x, y) || x.host.localeCompare(y.host));
  const limit = a.limit ?? 20, offset = a.offset ?? 0;
  return out({ totalSellers: r.data.totals?.sellers, totalEndpoints: r.data.totals?.endpoints, matching: rows.length, offset, limit,
    sellers: rows.slice(offset, offset + limit).map(s => ({ host: s.host, endpoints: s.endpoints, byVerdict: s.byVerdict, passing: passing(s), paidTested: s.paidTested,
      bestGrade: s.best?.grade ?? null, bestEndpoint: s.best?.url ?? null, bulkLister: !!s.bulk })) });
});

server.registerTool("seller_endpoints", {
  title: "One seller's x402 endpoints",
  description: D.seller_endpoints,
  inputSchema: {
    host: z.string().min(1).max(253).describe("The seller's domain, e.g. api.example.com (a full URL works too)"),
    verdict: z.enum(["proceed", "caution", "avoid", "free", "insufficient_data", "bulk_listing"]).optional().describe("Only endpoints with this verdict"),
    query: z.string().max(200).optional().describe("Part of the endpoint URL to search for, e.g. a path like '/weather'"),
    sort: z.enum(["url", "grade", "worst"]).optional().describe("Order: by URL (default), best score first, or worst score first"),
    limit: z.number().int().min(1).max(50).optional().describe("Endpoints per page, 1-50 (default 50)"),
    offset: z.number().int().min(0).optional().describe("Skip this many endpoints, for paging (default 0)"),
  },
  annotations: { ...ro, title: "One seller's x402 endpoints" },
}, async (a) => {
  let host = "";
  try { host = new URL(a.host.includes("://") ? a.host : `https://${a.host}`).hostname.toLowerCase(); } catch { /* not a domain */ }
  if (!host) return out({ error: "Not a domain. Send the seller's domain, e.g. api.example.com." });
  const qs = new URLSearchParams();
  if (a.verdict) qs.set("verdict", a.verdict);
  if (a.query) qs.set("q", a.query);
  if (a.sort && a.sort !== "url") qs.set("sort", a.sort);
  if (a.offset) qs.set("offset", String(a.offset));
  const r = await call("GET", `/v1/sellers/${encodeURIComponent(host)}?${qs}`);
  if (r.status === 404) return out({ host, error: "No monitored endpoints for that seller. Search for it with list_sellers." });
  if (r.status !== 200) return out(r.data, true);
  return out(a.limit ? { ...r.data, limit: a.limit, endpoints: (r.data.endpoints ?? []).slice(0, a.limit) } : r.data);
});

server.registerTool("paid_test_receipts", {
  title: "Signed paid-test receipts",
  description: D.paid_test_receipts,
  inputSchema: {
    url: z.string().describe("Full URL of the x402 endpoint, including path"),
    limit: z.number().int().min(1).max(50).optional().describe("How many receipts, newest first, 1-50 (default 10)"),
  },
  annotations: { ...ro, title: "Signed paid-test receipts" },
}, async ({ url, limit }) => {
  const r = await call("GET", `/v1/test-receipts?url=${encodeURIComponent(url)}&limit=${limit ?? 10}`);
  if (r.status === 404) return out({ url, monitored: false, count: 0, receipts: [] });
  return out(r.status === 200 ? { monitored: true, ...r.data } : r.data, r.status !== 200);
});

server.registerTool("reliability_report", {
  title: "x402 reliability report",
  description: D.reliability_report,
  inputSchema: { refunders: z.number().int().min(0).max(50).optional().describe("How many sellers that refund to list, most refunds first (default 10)") },
  annotations: { ...ro, title: "x402 reliability report" },
}, async ({ refunders }) => {
  const r = await call("GET", "/v1/stats/report");
  if (r.status === 503) return out({ ready: false, error: "The first report is being computed; try again in a few minutes." });
  if (r.status !== 200) return out(r.data, true);
  const d = r.data, hist = d.history ?? [];
  const cut = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const then = [...hist].reverse().find(h => h.day <= cut) ?? null;
  return out({ ready: true, generatedAt: d.generatedAt, windowDays: d.windowDays, attempts: d.attempts, endpoints: d.endpoints, sellers: d.sellers,
    settled: d.settled, paidUsd: d.paidUsd, deliveredPct: d.latestGraded?.deliveredPct ?? null, paymentFailedPct: d.paymentFailedPct, badCalls: d.badCalls,
    badReasons: d.badReasons, sellersThatRefund: (d.refunders ?? []).slice(0, refunders ?? 10),
    thirtyDaysAgo: then ? { day: then.day, deliveredPct: then.deliveredPct, paymentFailedPct: then.paymentFailedPct, chargedPct: then.chargedPct, refundedPct: then.refundedPct } : null,
    page: `${API}/reliability`, data: `${API}/v1/stats/report` });
});

// v1.4.0: what agents actually buy (free, from /v1/market/categories and /v1/market/sellers, updated every 30 minutes).
const CAT_IDS = ["credits", "shopping", "ai", "crypto", "web", "tools", "other"];
const warming = { ready: false, error: "The sellers list is being built; try again in a few minutes." };

server.registerTool("market_categories", {
  title: "What AI agents buy on x402, by category",
  description: D.market_categories,
  inputSchema: {},
  annotations: { ...ro, title: "What AI agents buy on x402, by category" },
}, async () => {
  const r = await call("GET", "/v1/market/categories");
  if (r.status === 503) return out(warming);
  if (r.status !== 200) return out(r.data, true);
  const d = r.data;
  return out({ ready: true, generatedAt: d.generatedAt, windowDays: d.windowDays, total: d.total,
    categories: (d.categories ?? []).map(k => ({ id: k.id, name: k.name, blurb: k.blurb, sellers: k.sellers, endpoints: k.endpoints, volumeUsd30d: k.volumeUsd30d,
      shareOfVolume: k.shareOfVolume, payments30d: k.payments30d, buyersPerSeller: k.buyersPerSeller, medianTypicalPriceUsd: k.medianTypicalPriceUsd,
      independentShare: k.independent?.share ?? null, room: k.room,
      top: (k.top ?? []).slice(0, 3).map(t => ({ host: t.host, volumeUsd30d: t.volumeUsd30d, independentUsd30d: t.independentUsd30d, buyers30d: t.buyers30d, bestGrade: t.bestGrade })) })),
    method: d.method, page: `${API}/market/categories`, data: `${API}/v1/market/categories` });
});

server.registerTool("market_sellers", {
  title: "x402 sellers with real sales",
  description: D.market_sellers,
  inputSchema: {
    category: z.enum(CAT_IDS).optional().describe("Only sellers in this category: credits, shopping, ai, crypto, web, tools or other"),
    query: z.string().max(200).optional().describe("Part of a seller's domain, e.g. 'bitrefill'"),
    minUsd: z.number().min(1).max(1000000).optional().describe("Only sellers with at least this much settled in 30 days (default 1)"),
    sort: z.enum(["volume", "buyers", "independent", "payments"]).optional().describe("Order: most volume (default), most buyers, most independent spend, most payments"),
    limit: z.number().int().min(1).max(50).optional().describe("Sellers per page, 1-50 (default 20)"),
    offset: z.number().int().min(0).optional().describe("Skip this many sellers, for paging (default 0)"),
  },
  annotations: { ...ro, title: "x402 sellers with real sales" },
}, async (a) => {
  const r = await call("GET", "/v1/market/sellers");
  if (r.status === 503) return out(warming);
  if (r.status !== 200) return out(r.data, true);
  const rows = r.data.rows ?? [], q = (a.query ?? "").trim().toLowerCase(), min = a.minUsd ?? 1;
  const key = { volume: s => s.volumeUsd30d, buyers: s => s.buyers30d, payments: s => s.settlements30d, independent: s => s.independent?.usd ?? -1 }[a.sort ?? "volume"];
  const list = rows.filter(s => s.volumeUsd30d >= min && (!a.category || s.category === a.category) && (!q || [s.host ?? "", ...(s.hosts ?? [])].some(h => h.toLowerCase().includes(q))))
    .sort((x, y) => key(y) - key(x) || y.volumeUsd30d - x.volumeUsd30d);
  const limit = a.limit ?? 20, offset = a.offset ?? 0;
  return out({ ready: true, generatedAt: r.data.generatedAt, windowDays: r.data.windowDays, totalSellers: rows.length, matching: list.length, offset, limit,
    sellers: list.slice(offset, offset + limit).map(s => ({ host: s.host, hosts: s.hosts ?? [], payTo: s.payTo, category: s.category ?? null, endpoints: s.endpoints,
      volumeUsd30d: s.volumeUsd30d, payments30d: s.settlements30d, buyers30d: s.buyers30d, typicalPaymentUsd: s.medianUsd30d, trend7d: s.trend7d, independent: s.independent,
      bestGrade: s.bestGrade, bestVerdict: s.bestVerdict, sells: (s.sample ?? []).map(e => e.label || e.description || e.url).filter(Boolean).slice(0, 3).map(t => String(t).slice(0, 160)) })),
    method: r.data.method, page: `${API}/market/categories`, data: `${API}/v1/market/sellers` });
});

server.registerTool("get_full_report", {
  title: "How to get a full trust report",
  description: D.get_full_report,
  inputSchema: { url: z.string().describe("Full URL of the x402 endpoint you want the paid report for, including path") },
  annotations: { ...ro, title: "How to get a full trust report" },
}, async ({ url }) => out({
  reportUrl: `${API}/v1/report?url=${encodeURIComponent(url)}`,
  payment: "x402: request the URL, pay the 402 quote (price and network are in the quote) with an x402 client, retry",
  note: "Lookups for endpoints we don't monitor return 404 and are never charged.",
  otherPaidChecks: [
    { what: "Wallet risk before paying any wallet (OFAC sanctions, payout-wallet history, possible hijack)", request: `GET ${API}/v1/wallet-risk?address=<wallet>` },
    { what: "Grades for up to 100 endpoints in one call", request: `POST ${API}/v1/score/batch {"urls":[...]}` },
    { what: "30 days of webhook alerts for one endpoint (down, wallet change, price rise, failed paid test)", request: `POST ${API}/v1/watch {"url":"...","webhook":"https://..."}` },
  ],
  docs: "https://github.com/Book0fEli/lumiere-paycheck/blob/main/docs/api.md",
}));

// ---- prompts: ready-made starting points for people using the server in a chat app ----
server.registerPrompt("check_before_paying", {
  title: "Check an x402 endpoint before paying",
  description: "Check an x402 endpoint's trust grade and, if you have its 402 quote, whether this specific payment should go through.",
  argsSchema: {
    url: z.string().describe("Full URL of the x402 endpoint, e.g. https://api.example.com/v1/data"),
    amount: z.string().optional().describe("Amount from the 402 quote in atomic units (USDC: 10000 = $0.01)"),
    payTo: z.string().optional().describe("payTo wallet from the 402 quote"),
  },
}, ({ url, amount, payTo }) => ({
  messages: [{ role: "user", content: { type: "text", text:
    `Use Lumière PayCheck to check ${url} before paying it. Call check_endpoint for its grade and verdict` +
    (amount || payTo ? `, then call check_payment with${amount ? ` amount ${amount}` : ""}${payTo ? ` and payTo ${payTo}` : ""} and tell me whether it's allowed and why.` : ".") +
    " Summarize in plain words whether it's safe to pay." } }],
}));

server.registerPrompt("safe_endpoints", {
  title: "Find trustworthy x402 endpoints",
  description: "List the x402 endpoints that are currently safest to pay, with their grades and whether a real test payment was delivered.",
  argsSchema: { topic: z.string().optional().describe("Optional: what you need, e.g. 'crypto prices' or 'weather'") },
}, ({ topic }) => ({
  messages: [{ role: "user", content: { type: "text", text:
    `Call top_endpoints with limit 25 and show me the most trustworthy x402 endpoints${topic ? ` that look relevant to ${topic}` : ""}, with grade, verdict, and whether delivery was verified.` } }],
}));

server.registerPrompt("agent_payment_rule", {
  title: "Add a pay-safely rule to your agent",
  description: "A standing instruction that makes your agent check every x402 payment with Lumière PayCheck first.",
}, () => ({
  messages: [{ role: "user", content: { type: "text", text:
    "From now on, before paying any x402 endpoint, call the Lumière PayCheck check_payment tool with the endpoint URL, the amount, and the payTo wallet from its 402 quote. Only pay if allow is true. If allow is false, tell me the reasons instead of paying. After paying, call report_outcome with the url, the payment tx and short answers." } }],
}));

// ---- resources ----
const GUIDE = `# Lumière PayCheck

Checks x402 endpoints before an AI agent pays them.

## Which tool to use
- **check_endpoint**: trust grade (A-F), score (0-100), and verdict for one endpoint.
- **check_payment**: before a specific payment. Send the amount and payTo from the 402 quote; pay only when \`allow\` is true. Catches overpricing and swapped payout wallets.
- **top_endpoints**: the endpoints currently safest to pay.
- **catalog_stats**: catalog size and verdict counts.
- **list_sellers**: the sellers behind the catalog, by domain, with their verdict mix and best grade. Search, filter by verdict, sort.
- **seller_endpoints**: one seller's endpoints with grade, uptime and whether a paid test delivered.
- **paid_test_receipts**: signed receipts for our test payments to one endpoint (terms and response hashes, amount, result, time), checkable with our public key.
- **reliability_report**: live x402 reliability from our paid tests (delivered rate, bad calls still charged, refunds) and the sellers that refund failed calls.
- **market_categories**: what agents actually pay for, by category, from settled payments: volume, share, buyers per seller, typical price, crowded or open.
- **market_sellers**: the sellers real buyers paid in the last 30 days, biggest first; filter by category, domain or volume.
- **get_full_report**: how to buy the detailed report (paid via x402).
- **report_outcome**: after paying, report how it went (receipt, or url + payment tx; short answers). Confirmations move the endpoint up our paid-test queue; only our own test changes grades.

## Paid checks (x402, pay per call in USDC; the tools above are free)
- **Full trust report**: \`GET ${API}/v1/report?url=<endpoint>\` (score breakdown, quote, wallet and price history, paid-test results). get_full_report returns the link and price.
- **Wallet risk**: \`GET ${API}/v1/wallet-risk?address=<wallet>\`: OFAC sanctions, whether it's a monitored seller's payout wallet, recent unconfirmed wallet switches. A good second step when check_payment flags a payTo.
- **Batch grades**: \`POST ${API}/v1/score/batch\` with \`{"urls":[...]}\`, up to 100 endpoints, for building a supplier list.
- **Watch**: \`POST ${API}/v1/watch\` with \`{"url","webhook"}\`: 30 days of alerts when an endpoint goes down, changes payout wallet, raises its price, or fails a paid test.
Lookups for endpoints we don't monitor return 404 and are never charged.

## Verdicts
- **proceed**: a real paid test delivered, and it's reliable in monitoring (valid quote, stable wallet and price).
- **caution** (C, D): healthy but not yet paid-tested ("delivery not yet confirmed"), needs its own sign-in, unreliable, an unconfirmed wallet change, or (D) doesn't work as listed though no money is taken. Pay small amounts, or require confirmed delivery with requireVerified.
- **avoid** (F): don't pay: it took the money and failed a paid test (confirmed), an unexplained payout-wallet change, or down more than half the time.
- **free**: serves data without asking for payment.
- **insufficient_data**: too new to judge.

## The re-test window
A first failed paid test doesn't change a grade: we re-test about 2 hours later and only a second failure counts (over 30 days, 94% of first failures were confirmed and 6% delivered on the re-test). While the re-test is pending, check_endpoint and check_payment return a \`retest\` field and the grade still shows the earlier result. To hold payments until the re-test settles, send \`pauseDuringRetest: true\` to check_payment.

## How scores are made
Every endpoint in the x402 Bazaar is checked every 30 minutes for free (uptime, response time, price and payout-wallet stability). Paid tests confirm delivery: we pay endpoints ourselves and check the response against the seller's own listing. Formula: uptime 40 + latency 15 + stability 25 + delivery 20. Grades can't be bought: sellers of endpoints above $0.05 can fund a test of their own endpoint (the money goes back to their payout wallet), but the grade comes only from what the test finds.
- **A**: we paid and it delivered, cleanly and reliably (95%+ uptime). **B**: we paid and it delivered, with a caveat: reshaped vs its listing (\`listing\`), a value that looks wrong (\`values\`), or 80-95% uptime. **C**: probably works but unconfirmed: not paid-tested yet, needs its own sign-in, refused our test wallet, or customers only (\`auth\`, whose note says which), 50-80% uptime, or an unconfirmed wallet change. **D**: doesn't work as listed, but no money is lost: an error after payment with no charge, the listing's own example input gets "not found" (\`exampleInput\`), or it wants a header or input its listing doesn't document (\`requiredInput\`). **F**: costs money or unsafe: took the money and failed, a payout-wallet incident, or under 50% uptime. A/B = proceed, C/D = caution, F = avoid.
- \`listing\`: the response differs from the seller's example (e.g. fields nested under "data"); it tells you where to read the fields.
- \`values\`: automatic checks on the paid response (it's about what we asked, its timestamp is recent, a token price is near the public spot price).
- A passed paid test stays valid until the price goes up or the payout wallet or network changes. Our own problems (rate limits, our network, our request) never count against a seller.

## Independent buyers
We count customers, not wallets. For the biggest sellers, buyer wallets are grouped by the wallets that funded them with USDC: wallets funded from the same source count as one buyer, and payments from groups of 3+ wallets funded by one source (or by the seller itself) aren't counted as organic. check_endpoint and check_payment return this as \`buyers\`; check_payment's optional \`minOrganicShare\` turns it into a rule. It never changes the grade.`;

server.registerResource("guide", "paycheck://guide", {
  title: "How Lumière PayCheck works",
  description: "What the verdicts and grades mean, how scores are made, and which tool to use when.",
  mimeType: "text/markdown",
}, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE }] }));

server.registerResource("catalog-stats", "paycheck://stats", {
  title: "Catalog statistics",
  description: "How many x402 endpoints are monitored right now and how many fall into each verdict.",
  mimeType: "application/json",
}, async (uri) => {
  const r = await call("GET", "/v1/stats");
  return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(r.data, null, 2) }] };
});

await server.connect(new StdioServerTransport());
