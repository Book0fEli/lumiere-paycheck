// Checks for the grade-dispute bot changes (Dec 2026): partial results when the rest is blocked by the seller's own
// price mismatch, seller-rejected payments, 10 endpoints per dispute, and the left-out note.
const bot = require(require("path").resolve(process.argv[2] || require("path").join(__dirname, "../scripts/grade-dispute.js")));
let pass = 0, fail = 0;
const ok = (c, m, x = "") => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m + " " + x); } };
const repo = { owner: "Book0fEli", repo: "lumiere-paycheck" };
const mkGithub = (issues, comments) => {
  const posted = [], labels = [], updates = [];
  return { posted, labels, updates,
    paginate: async (fn, args) => fn === "listForRepo" ? issues.filter(i => !args.labels || (i.labels || []).some(l => l.name === args.labels)) : (comments[args.issue_number] || []),
    rest: { issues: { listForRepo: "listForRepo", listComments: "listComments",
      createComment: async a => { posted.push(a); }, addLabels: async a => { labels.push(a); }, update: async a => { updates.push(a); }, removeLabel: async () => {} } } };
};
const P = "https://lumierepaycheck.org/e?url=x";
const fetchFor = (map) => async (u, init) => {
  const url = decodeURIComponent(String(u).split("url=")[1] || "");
  const j = init && init.method === "POST" ? map.post(JSON.parse(init.body).url) : map[url];
  return { status: j ? 200 : 404, ok: !!j, json: async () => j || {} };
};
(async () => {
  console.log("\nDispute bot (Dec 2026)");
  // 1. #75: three delivered, two blocked by the tester-price mismatch -> one partial post now.
  const base = "https://solpulsedata.duckdns.org/v1/";
  const opened = "2026-12-16T03:59:00Z";
  const issue = { number: 75, title: "Grade dispute: solpulsedata.duckdns.org (8 endpoints)", created_at: opened, labels: [{ name: "grade-dispute" }],
    body: "### Endpoint URL\n\n" + ["check", "delta", "levels", "liquidity", "solana-movers", "onchain-fx", "dipscan", "cycle"].map(p => base + p).join(" ") + "\n\n### What looks wrong?\n\nx" };
  const first = { user: { type: "Bot", login: "github-actions[bot]" }, body: "Here's where each endpoint stands right now:\n\n| [solpulsedata.duckdns.org/v1/check](x) | **C** | 74 |\n| [solpulsedata.duckdns.org/v1/delta](x) | **C** | 74 |", created_at: opened };
  const done = (g) => ({ request: { requestedAt: "2026-12-16T04:00:00Z", doneAt: "2026-12-19T22:50:00Z" }, pending: false, done: true, lastPaidTest: { at: "2026-12-19T22:50:49Z", outcome: "delivered" }, grade: g, score: 100, verdict: "proceed", page: P });
  const stuck = { request: { requestedAt: "2026-12-19T22:51:07Z", doneAt: null }, pending: true, done: false, lastPaidTest: null, grade: "C", score: 74, verdict: "caution", page: P,
    blocked: { reason: "tester_price", message: "Quoted our tester $0.0020 while its x402 Bazaar listing shows $0.01 for the same payment.", fix: "Make the price in your x402 Bazaar listing match what your endpoint charges.", fund: null } };
  const notAsked = { request: null, pending: false, done: false, lastPaidTest: null, grade: "C", score: 74, verdict: "caution", page: P };
  const map = { [base + "check"]: done("A"), [base + "delta"]: done("A"), [base + "solana-movers"]: done("A"), [base + "levels"]: stuck, [base + "liquidity"]: stuck,
    [base + "onchain-fx"]: notAsked, [base + "dipscan"]: notAsked, [base + "cycle"]: notAsked };
  const gh = mkGithub([issue], { 75: [first] });
  const r = await bot.sweep({ github: gh, context: { repo }, fetchImpl: fetchFor(map), now: Date.parse("2026-12-20T00:00:00Z") });
  const body = gh.posted[0] && gh.posted[0].body || "";
  ok(gh.posted.length === 1 && /Done so far/.test(body) && /solpulsedata\.duckdns\.org\/v1\/check.*\| C \| \*\*A\*\*/.test(body), "the finished re-tests are posted now, with grades before and after", r + "\n" + body);
  ok(/levels`, `solpulsedata\.duckdns\.org\/v1\/liquidity` can't run yet/.test(body) && /To fix it:\*\* Make the price/.test(body), "the blocked ones say why and what the seller can do", body);
  ok(!/fund one paid test/i.test(body) && /stays open until then/.test(body), "no funded-test offer for a price mismatch (paying wouldn't help)");
  ok(gh.labels.some(l => l.labels.includes("grade-dispute:blocked")) && !gh.updates.length, "labelled blocked, left open");
  const gh2 = mkGithub([{ ...issue, labels: [{ name: "grade-dispute" }, { name: "grade-dispute:blocked" }] }], { 75: [first] });
  await bot.sweep({ github: gh2, context: { repo }, fetchImpl: fetchFor(map), now: Date.parse("2026-12-20T03:00:00Z") });
  ok(gh2.posted.length === 0, "posted once, not on every run");

  // 2. #71: the seller's server turned the payment down -> not "on our side".
  const u71 = "https://bitcoinstratigraphy.com/api/v1/guard/context/verify";
  const i71 = { number: 71, title: "Grade dispute: bitcoinstratigraphy.com", created_at: "2026-12-11T16:00:00Z", labels: [{ name: "grade-dispute" }], body: `### Endpoint URL\n\n${u71}\n\n### x` };
  const m71 = { [u71]: { request: { requestedAt: "2026-12-11T16:18:00Z", doneAt: "2026-12-19T22:37:00Z" }, pending: false, done: true, grade: "C", score: 74, verdict: "caution", page: P,
    lastPaidTest: { at: "2026-12-19T22:36:58.017Z", outcome: "payment_failed", sellerRejected: true, sellerSaid: "PAYMENT-SIGNATURE header is required" } } };
  const gh3 = mkGithub([i71], { 71: [{ user: { type: "Bot" }, body: "Here's where `x` stands\n\n| [bitcoinstratigraphy.com/api/v1/guard/context/verify](x) | **C** | 74 |" }] });
  await bot.sweep({ github: gh3, context: { repo }, fetchImpl: fetchFor(m71), now: Date.parse("2026-12-20T00:00:00Z") });
  const b3 = gh3.posted[0] && gh3.posted[0].body || "";
  ok(/your server answered 402 again without taking it \(it said: "PAYMENT-SIGNATURE header is required"\)/.test(b3) && /2026-12-19 22:36:58 UTC/.test(b3), "a turned-down payment is described as the seller's server's answer, with the time", b3);
  ok(!/That's on our side/.test(b3) && /payment turned down by your server/.test(b3) && !/nothing for you to fix/.test(b3), "and not called our problem", b3);
  // An ordinary payment failure on our side keeps the old wording.
  const m71b = { [u71]: { ...m71[u71], lastPaidTest: { at: "2026-12-19T22:36:58Z", outcome: "payment_failed" } } };
  const gh4 = mkGithub([i71], { 71: [{ user: { type: "Bot" }, body: "Here's where" }] });
  await bot.sweep({ github: gh4, context: { repo }, fetchImpl: fetchFor(m71b), now: Date.parse("2026-12-20T00:00:00Z") });
  ok(/That's on our side/.test(gh4.posted[0] && gh4.posted[0].body), "a payment we couldn't make is still ours");

  // 3. First reply: up to 10 endpoints; any beyond that are named.
  const many = Array.from({ length: 12 }, (_, i) => `https://api.example.com/r${i}`);
  const i80 = { number: 80, title: "Grade dispute: api.example.com", created_at: "2026-12-20T00:00:00Z", labels: [], body: "### Endpoint URL\n\n" + many.join("\n") + "\n\n### x" };
  const asked = [];
  const gh5 = mkGithub([], {});
  await bot({ github: gh5, context: { repo, payload: { issue: i80 } }, fetchImpl: async (u, init) => { asked.push(JSON.parse(init.body).url); return { status: 200, ok: true, json: async () => ({ queued: true, grade: "C", score: 74, verdict: "caution", uptimePct: 100, delivery: "unverified", page: P }) }; } });
  const b5 = gh5.posted[0] && gh5.posted[0].body || "";
  ok(asked.length === 10, "10 endpoints are queued", String(asked.length));
  ok(/covers up to 10 endpoints, so these weren't included: `api\.example\.com\/r10`, `api\.example\.com\/r11`/.test(b5), "the two left out are named", b5.slice(-400));

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
