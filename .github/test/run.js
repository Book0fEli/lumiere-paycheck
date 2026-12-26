// Bot tests: every real issue so far, replayed through all the issue bots (test/fixtures/issues.json), plus scenarios
// for each flow. Run: node .github/test/run.js   (--update rewrites the expected routes after you've reviewed them)
const fs = require("fs");
const path = require("path");
const { fakeGitHub, fakeApi, repo, ctx, user, OWNER } = require("./harness.js");
const C = require("../scripts/common.js");
const dispute = require("../scripts/grade-dispute.js");
const seller = require("../scripts/seller-test.js");
const bulk = require("../scripts/bulk-test.js");
const triage = require("../scripts/triage.js");
const health = require("../scripts/health.js");

let pass = 0, fail = 0;
const ok = (c, m, extra = "") => { if (c) { pass++; if (process.env.VERBOSE) console.log(`  ✅ ${m}`); } else { fail++; console.log(`  ❌ ${m} ${extra}`); } };
const section = (t) => console.log(`\n${t}`);
const BAD_TEXT = /\bundefined\b|\bNaN\b|\[object Object\]|null%|\$NaN/;

// What GitHub runs when an issue is opened (every workflow with an "opened" trigger, with its own `if`).
async function opened(gh, issue, api) {
  const out = {};
  const before = gh.log.length;
  const c = ctx({ action: "opened", issue });
  out.dispute = await dispute({ github: gh, context: c, fetchImpl: api });
  out.seller = await seller.onOpened({ github: gh, context: c, fetchImpl: api });
  if (/^Bulk test/.test(issue.title || "") || (issue.labels || []).some(l => (l.name || l) === "bulk-test")) out.bulk = await bulk.onOpened({ github: gh, context: c, fetchImpl: api });
  out.triage = await triage.onOpened({ github: gh, context: c, fetchImpl: api });
  out.posts = gh.log.slice(before).filter(x => x.op === "comment");
  return out;
}
// A comment: the workflows whose `if` matches (title or label), never for the bot's own.
async function commented(gh, n, comment, api) {
  const issue = { ...gh.store.get(n) }; delete issue.comments;
  gh.store.get(n).comments.push(comment);
  const c = { ...ctx({ action: "created", issue, comment }, "issue_comment") };
  const out = {};
  if (C.isBotUser(comment.user)) return out;
  if (/^Grade dispute/.test(issue.title)) out.dispute = await dispute.onUpdate({ github: gh, context: c, fetchImpl: api });
  if (/^Seller test/.test(issue.title)) out.seller = await seller.onUpdate({ github: gh, context: c, fetchImpl: api });
  if (/^Bulk test/.test(issue.title) || C.hasLabel(issue, "bulk-test")) out.bulk = await bulk.onUpdate({ github: gh, context: c, fetchImpl: api });
  return out;
}
async function sweepAll(gh, api, now) {
  const c = ctx({}, "schedule");
  return { dispute: await dispute.sweep({ github: gh, context: c, fetchImpl: api, now }), seller: await seller.sweep({ github: gh, context: c, fetchImpl: api }),
           bulk: await bulk.sweep({ github: gh, context: c, fetchImpl: api, now }) };
}
const newIssue = (n, title, body, extra = {}) => ({ number: n, title, body, state: "open", user: user("seller1"), labels: [], created_at: new Date(Date.now() - 10 * 60_000).toISOString(), comments: [], ...extra });

(async () => {
  // ------------------------------------------------------------------ replay
  section("Replay: every real issue, as it was opened, then its human comments");
  const fx = path.join(__dirname, "fixtures", "issues.json");
  const expPath = path.join(__dirname, "fixtures", "expected.json");
  const fixtures = fs.existsSync(fx) ? JSON.parse(fs.readFileSync(fx, "utf8")) : [];
  const expected = fs.existsSync(expPath) ? JSON.parse(fs.readFileSync(expPath, "utf8")) : {};
  const got = {};
  const BOT_LABELS = /^(grade-dispute|seller-test:|bulk-test|triaged|duplicate)/;
  for (const f of fixtures.sort((a, b) => a.number - b.number)) {
    const issue = { number: f.number, title: f.title, body: f.body, state: "open", user: f.user, created_at: new Date(Date.now() - 3600_000).toISOString(),
      labels: f.labels.map(l => l.name || l).filter(l => !BOT_LABELS.test(l) || l === "seller-test").map(name => ({ name })), comments: [] };
    // Sellers we monitor: any host a dispute or seller test was ever filed for (a directory writing to us, like #74, isn't one).
    const sellers = Object.fromEntries(fixtures.filter(x => ["dispute", "seller-test"].includes(C.kindOf(x))).flatMap(x => triage.endpointsIn(x.title + "\n" + x.body).hosts).concat(["api.marketintelligenceapi.com", "saylorinnovations.com"]).map(h => [h, { total: 3, counts: { caution: 3 } }]));
    const gh = fakeGitHub({ issues: [issue] }), api = fakeApi({}, { sellers });
    let o;
    try { o = await opened(gh, { ...issue }, api); } catch (e) { ok(false, `#${f.number} opened without an error`, e.stack); continue; }
    const repliers = ["dispute", "seller", "bulk", "triage"].filter(k => typeof o[k] === "string" && !/^(not a|has its own|maintainer or bot|not about|seller test$|bulk$|seller-test$|skipped)/.test(o[k]));
    got[f.number] = { kind: C.kindOf(f), handled: repliers.join("+") || "none", result: repliers.map(k => `${k}: ${o[k]}`).join(" | ") };
    ok(repliers.length <= 1, `#${f.number} is answered by at most one bot`, JSON.stringify(o));
    ok(o.posts.every(p => !BAD_TEXT.test(p.body)), `#${f.number} replies have no undefined/NaN`, o.posts.map(p => p.body).join("\n---\n").slice(0, 600));
    if (["dispute", "seller-test"].includes(C.kindOf(f))) ok(o.posts.length >= 1, `#${f.number} (${C.kindOf(f)}) gets a reply`);
    // Two sweeps in a row: the second posts nothing new.
    try {
      await sweepAll(gh, api, Date.now());
      const n1 = gh.log.filter(x => x.op === "comment" || x.op === "create").length;
      await sweepAll(gh, api, Date.now());
      ok(gh.log.filter(x => x.op === "comment" || x.op === "create").length === n1, `#${f.number}: a second sweep posts nothing new`);
    } catch (e) { ok(false, `#${f.number} sweeps without an error`, e.stack); }
    // The real comments people wrote, in order.
    for (const cm of f.comments.filter(c => !C.isBotUser(c.user))) {
      try {
        const before = gh.log.length;
        await commented(gh, f.number, { ...cm, id: cm.id || Math.floor(Math.random() * 1e9) }, api);
        const posts = gh.log.slice(before).filter(x => x.op === "comment");
        ok(posts.every(p => !BAD_TEXT.test(p.body)), `#${f.number} reply to a comment has no undefined/NaN`);
        const cmds = C.commands(cm.body);
        if (!cmds.size) ok(!posts.some(p => /requeue-for|Here's where things stand right now/.test(p.body)), `#${f.number}: a comment without a command doesn't trigger one`);
      } catch (e) { ok(false, `#${f.number} comment handled without an error`, e.stack); }
    }
  }
  if (process.argv.includes("--update")) { fs.writeFileSync(expPath, JSON.stringify(got, null, 1)); console.log(`  wrote ${Object.keys(got).length} expected routes`); }
  else for (const [n, g] of Object.entries(got)) if (expected[n]) ok(expected[n].handled === g.handled && expected[n].result === g.result, `#${n} routed as before (${g.handled})`, `expected ${JSON.stringify(expected[n])}, got ${JSON.stringify(g)}`);
  console.log(`  ${fixtures.length} issues replayed`);

  // ------------------------------------------------------------------ scenarios
  section("Commands: only from the author or maintainer, never from quotes or code");
  ok(C.commands("/retest").has("retest") && C.commands("  /status please").has("status"), "plain commands");
  ok(!C.commands("> /retest\n").size && !C.commands("```\n/retest\n```").size && !C.commands("use `/retest` to ask").size, "quoted, fenced and inline code are ignored");
  ok(!C.commands("I'll /retest later").size, "mid-sentence isn't a command");
  ok(C.commands("Fixed!\n\n/re-test").has("retest"), "/re-test works too");
  const iss = { user: user("seller1") };
  ok(C.mayCommand(repo, iss, user("seller1")) && C.mayCommand(repo, iss, user(OWNER)) && !C.mayCommand(repo, iss, user("someone")) && !C.mayCommand(repo, iss, { login: "x[bot]", type: "Bot" }), "author and maintainer only");

  section("#71: a payment the seller's server turned down, then the seller fixes it");
  {
    let T = Date.now();
    const U = "https://bitcoinstratigraphy.com/api/v1/x";
    const api = fakeApi({ [U]: { grade: "C", score: 74 } }, { clock: () => T });
    const gh = fakeGitHub({ issues: [newIssue(71, "Grade dispute: bitcoinstratigraphy.com", `### Endpoint URL\n\n${U}\n\n### What looks wrong?\n\nC grade`)] });
    gh.clock = () => T;
    await opened(gh, { ...gh.store.get(71), comments: undefined }, api);
    ok(api.state[U].pending, "first reply queued a re-test");
    // The maintainer replies, then the re-test runs and the seller's server turns the payment down.
    await commented(gh, 71, { id: 1, user: user(OWNER), body: "Looking into it", created_at: new Date(T).toISOString() }, api);
    T += 2 * 3600_000;
    Object.assign(api.state[U], { pending: false, request: { ...api.state[U].request, doneAt: new Date(T).toISOString() }, lastPaidTest: { at: new Date(T - 60_000).toISOString(), outcome: "payment_failed", sellerRejected: true, sellerSaid: "facilitator_verification_unavailable" } });
    await sweepAll(gh, api, T);
    const res = gh.log.filter(x => x.op === "comment" && /turned down|answered 402 again/.test(x.body));
    ok(res.length === 1, "the turned-down result is posted even though the maintainer replied");
    ok(C.hasLabel(gh.store.get(71), "grade-dispute:answered"), "marked answered");
    // The seller says it's fixed 1 hour later: too soon for a new re-test.
    T += 3600_000;
    await commented(gh, 71, { id: 2, user: user("seller1"), body: "Fixed the facilitator config, please re-test", created_at: new Date(T).toISOString() }, api);
    await sweepAll(gh, api, T);
    ok(!gh.log.some(x => x.op === "comment" && /New paid re-test queued/.test(x.body)), "not re-queued before 24 hours");
    ok(gh.log.some(x => (x.op === "comment" || x.op === "edit") && /will be queued automatically after/.test(x.body)), "the status says when it will be");
    // A day later, the sweep queues it by itself, once.
    T += 22 * 3600_000;
    await sweepAll(gh, api, T); await sweepAll(gh, api, T + 60_000);
    ok(gh.log.filter(x => x.op === "comment" && /New paid re-test queued/.test(x.body)).length === 1, "queued automatically after the 24 hours, exactly once");
    ok(!C.hasLabel(gh.store.get(71), "grade-dispute:answered"), "back to waiting for the result");
    // It delivers: result posted, issue closed.
    T += 2 * 3600_000;
    Object.assign(api.state[U], { pending: false, grade: "A", score: 98, request: { ...api.state[U].request, doneAt: new Date(T).toISOString() }, lastPaidTest: { at: new Date(T - 60_000).toISOString(), outcome: "delivered" } });
    await sweepAll(gh, api, T);
    ok(gh.store.get(71).state === "closed" && gh.log.some(x => x.op === "comment" && /grade has been updated/.test(x.body)), "the fixed result closes the issue");
    ok(gh.log.filter(x => x.op === "comment").every(p => !BAD_TEXT.test(p.body)), "no undefined/NaN anywhere");
  }

  section("/retest and /status");
  {
    let T = Date.now();
    const U = "https://api.example.com/v1/data";
    const api = fakeApi({ [U]: { grade: "C", score: 74 } }, { clock: () => T });
    const gh = fakeGitHub({ issues: [newIssue(90, "Grade dispute: api.example.com", `### Endpoint URL\n\n${U}`)] }); gh.clock = () => T;
    await opened(gh, { ...gh.store.get(90), comments: undefined }, api);
    let o = await commented(gh, 90, { id: 11, user: user("someone"), body: "/retest", created_at: new Date(T).toISOString() }, api);
    ok(!/command/.test(o.dispute || ""), "someone else's /retest is ignored", o.dispute);
    o = await commented(gh, 90, { id: 12, user: user("seller1"), body: "> /retest\nquoting the bot", created_at: new Date(T).toISOString() }, api);
    ok(!/command/.test(o.dispute || ""), "a quoted /retest is ignored");
    o = await commented(gh, 90, { id: 13, user: user("seller1"), body: "/retest", created_at: new Date(T).toISOString() }, api);
    ok(/command retest: 0 queued/.test(o.dispute) && /already queued/.test(gh.log[gh.log.length - 1].body), "while one is queued, /retest says so", o.dispute);
    o = await commented(gh, 90, { id: 14, user: user(OWNER), body: "/status", created_at: new Date(T).toISOString() }, api);
    ok(o.dispute === "command status" && /\| Endpoint \| Grade \| Score \| Last paid test \| Re-test \| Evidence \|/.test(gh.log[gh.log.length - 1].body), "/status posts a fresh table");
    // Done and failed; /retest before 24h says when; the sweep queues it when allowed.
    T += 3 * 3600_000;
    Object.assign(api.state[U], { pending: false, request: { ...api.state[U].request, doneAt: new Date(T).toISOString() }, lastPaidTest: { at: new Date(T).toISOString(), outcome: "bad_response" } });
    await sweepAll(gh, api, T);
    o = await commented(gh, 90, { id: 15, user: user("seller1"), body: "fixed\n\n/retest", created_at: new Date(T + 60_000).toISOString() }, api);
    ok(/1 later/.test(o.dispute) && /next one can run after/.test(gh.log[gh.log.length - 1].body), "too soon: says when", o.dispute);
    T += 22 * 3600_000;
    await sweepAll(gh, api, T);
    ok(gh.log.filter(x => x.op === "comment" && /New paid re-test queued/.test(x.body)).length === 1, "queued by the sweep when allowed");
    o = await commented(gh, 90, { id: 16, user: user("seller1"), body: "/status", created_at: new Date(T).toISOString() }, api);
    ok(/\| queued \|/.test(gh.log[gh.log.length - 1].body), "status shows it queued");
  }

  section("#71 (Dec 26): a /retest sent too early is queued once the 24 hours pass");
  {
    let T = Date.parse("2026-12-21T23:28:49Z");
    const U = "https://bitcoinstratigraphy.com/api/v1/guard/context/verify";
    const api = fakeApi({ [U]: { grade: "C", score: 74, pending: false, request: { requestedAt: "2026-12-21T20:48:41.655Z", doneAt: "2026-12-21T20:49:37.941Z" }, lastPaidTest: { at: "2026-12-21T20:49:37.945Z", outcome: "payment_failed", sellerRejected: true } } }, { clock: () => T });
    const bot = { login: "github-actions[bot]", type: "Bot" };
    const gh = fakeGitHub({ issues: [newIssue(71, "Grade dispute: bitcoinstratigraphy.com", `### Endpoint URL\n\n${U}`, { user: user("CharlesStrogish"), created_at: "2026-12-11T16:00:00Z", labels: [{ name: "grade-dispute" }, { name: "grade-dispute:answered" }], comments: [
      { id: 1, user: bot, created_at: "2026-12-11T16:01:00Z", body: "Thanks for flagging this. Here's where" },
      { id: 2, user: bot, created_at: "2026-12-21T23:28:49Z", body: "The re-test is done. Here's what it found:\n<!-- result:tested -->" },
      { id: 3, user: user(OWNER), created_at: "2026-12-21T23:29:44Z", body: "@CharlesStrogish the re-test got further this time..." } ] })] });
    gh.clock = () => T;
    T = Date.parse("2026-12-22T00:11:46Z");
    await commented(gh, 71, { id: 4, user: user("CharlesStrogish"), created_at: new Date(T).toISOString(), body: "Fixed and deployed.\n\n/retest" }, api);
    ok(/next one can run after/.test(gh.log[gh.log.length - 1].body), "too early: says when");
    T = Date.parse("2026-12-22T21:00:00Z");
    await sweepAll(gh, api, T); await sweepAll(gh, api, T + 60_000);
    ok(gh.log.filter(x => x.op === "comment" && /New paid re-test queued/.test(x.body)).length === 1, "the sweep queues it after the 24 hours, exactly once", gh.log.slice(-3).map(x => x.body && x.body.slice(0, 80)).join(" | "));
  }

  section("Dec 26: a queued re-test held by a daily limit says why, right away");
  {
    const T = Date.parse("2026-12-26T02:00:00Z");
    const U = "https://bitcoinstratigraphy.com/api/v1/guard/context/verify";
    const st = { [U]: { grade: "C", score: 74, pending: true, request: { requestedAt: "2026-12-26T01:04:06.981Z", doneAt: null }, lastPaidTest: { at: "2026-12-21T20:49:37.945Z", outcome: "payment_failed", sellerRejected: true },
      held: { at: "2026-12-26T01:43:00Z", code: "dispute_budget", text: "Today's budget for dispute re-tests is used up, so it runs after 00:00 UTC." } } };
    const api = fakeApi(st, { clock: () => T });
    const bot = { login: "github-actions[bot]", type: "Bot" };
    const gh = fakeGitHub({ issues: [newIssue(71, "Grade dispute: bitcoinstratigraphy.com", `### Endpoint URL\n\n${U}`, { user: user("CharlesStrogish"), created_at: "2026-12-11T16:00:00Z", labels: [{ name: "grade-dispute" }], comments: [
      { id: 1, user: bot, created_at: "2026-12-11T16:01:00Z", body: "Thanks for flagging this. Here's where" },
      { id: 5, user: user(OWNER), created_at: "2026-12-26T01:03:54Z", body: "/retest" },
      { id: 6, user: bot, created_at: "2026-12-26T01:04:07Z", body: "🔁 **New paid re-test queued** for `x` (asked for with /retest).\n<!-- requeue-for:5 -->" } ] })] });
    gh.clock = () => T;
    await sweepAll(gh, api, T);
    const status = gh.log.filter(x => /hasn't run yet because/.test(x.body || ""));
    ok(status.length === 1 && /today's budget for dispute re-tests is used up, so it runs after 00:00 UTC\. Waiting never affects the grade/.test(status[0].body), "status names the limit (under 3 hours old)", gh.log.map(x => (x.body || "").slice(0, 120)).join(" | "));
    await sweepAll(gh, api, T + 60_000);
    ok(gh.log.filter(x => x.op === "comment").length <= 1, "no new comment on the next sweep (edited in place)");
  }

  section("Duplicates");
  {
    const U = "https://api.vextorium.com/v1/abi-decode";
    const api = fakeApi({ [U]: { grade: "C", score: 70 } });
    const gh = fakeGitHub({ issues: [newIssue(56, "Grade dispute: " + U, `### Endpoint URL\n\n${U}`, { labels: [{ name: "grade-dispute" }] }), newIssue(80, "Grade dispute: " + U, `### Endpoint URL\n\n${U}`)] });
    const o = await opened(gh, { ...gh.store.get(80), comments: undefined }, api);
    ok(/duplicate of #56/.test(o.dispute) && gh.store.get(80).state === "closed", "a second dispute of the same endpoint points to the first and closes");
    ok(!api.calls.some(c => c.method === "POST"), "and doesn't queue another re-test");
    const S = "https://www.x402pulse.dev/api/x";
    const gh2 = fakeGitHub({ issues: [newIssue(16, "Seller test: " + S, `### Endpoint URL\n\n${S}`, { labels: [{ name: "seller-test" }] }), newIssue(17, "Seller test: " + S, `### Endpoint URL\n\n${S}`, { labels: [{ name: "seller-test" }] })] });
    const o2 = await opened(gh2, { ...gh2.store.get(17), comments: undefined }, fakeApi({ [S]: { grade: "C", score: 74 } }));
    ok(/duplicate of #16/.test(o2.seller), "same for seller tests", o2.seller);
  }

  section("Listing price, paused networks, evidence");
  {
    const U = "https://api.marketintelligenceapi.com/api/v1/cot";
    const lp = { listed: "$0.10", quoted: "$0.05", differs: true, higher: true, text: "Your x402 Bazaar listing shows $0.10, but the endpoint now quotes $0.05. Please update the listing." };
    const gh = fakeGitHub({ issues: [newIssue(91, "Grade dispute: " + U, `### Endpoint URL\n\n${U}`)] });
    await opened(gh, { ...gh.store.get(91), comments: undefined }, fakeApi({ [U]: { grade: "C", score: 74, listingPrice: lp } }));
    const body = gh.log.find(x => x.op === "comment").body;
    ok(/Check your listing/.test(body) && /listing shows \$0\.10/.test(body), "a dispute warns about the listing");
    ok(/signed test receipts\]\(https:\/\/lumierepaycheck\.org\/v1\/test-receipts\?url=/.test(body), "evidence links in the first reply");
    const S = "https://sol.example/api/x";
    const gh2 = fakeGitHub({ issues: [newIssue(92, "Grade dispute: " + S, `### Endpoint URL\n\n${S}`)] });
    const api2 = fakeApi({ [S]: { grade: "C", score: 74, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", networkPaused: true } });
    await opened(gh2, { ...gh2.store.get(92), comments: undefined }, api2);
    ok(/Free paid re-tests on Solana are paused/.test(gh2.log.find(x => x.op === "comment").body), "a paused network is named");
    const gh3 = fakeGitHub({ issues: [newIssue(93, "Seller test: " + U, `### Endpoint URL\n\n${U}`, { labels: [{ name: "seller-test" }] })] });
    await opened(gh3, { ...gh3.store.get(93), comments: undefined }, fakeApi({ [U]: { grade: "C", score: 74, listingPrice: lp } }));
    ok(/Update your x402 Bazaar listing first/.test(gh3.log.find(x => x.op === "comment").body), "a seller test warns before payment");
  }

  section("Whole-host tests");
  {
    let T = Date.now();
    const H = "api.marketintelligenceapi.com", base = `https://${H}/api/v1`;
    const items = [...Array(5)].map((_, i) => ({ url: `${base}/r${i}`, price: "$0.05" })).concat([{ url: `${base}/credits/buy/5`, price: "$5.00" }]);
    const tests = {};
    const api = fakeApi({}, { clock: () => T, sellerTests: tests, sellers: { [H]: { total: 96, counts: { caution: 92, proceed: 4 } } },
      bulk: { [H]: { items, excluded: [{ url: `${base}/snap`, reason: "not_needed: within what our tester pays" }, { url: `${base}/x`, reason: "tester_pricing: differs" }],
                     listingPrices: [{ url: `${base}/r0`, listed: "$0.10", quoted: "$0.05", higher: true }] } } });
    const gh = fakeGitHub({ issues: [newIssue(95, `Bulk test: ${H}`, `### Host\n\n${H}\n\n### Only these paths (optional)\n\n_No response_\n\n### Skip these paths (optional)\n\n_No response_`, { labels: [{ name: "bulk-test" }] })] }); gh.clock = () => T;
    const o = await opened(gh, { ...gh.store.get(95), comments: undefined }, api);
    const q = gh.log.find(x => x.op === "comment").body;
    ok(o.bulk === "quote posted" && !o.triage.startsWith("answered") && !/^queued|no url/.test(o.dispute), "only the whole-host bot answers", JSON.stringify(o));
    ok(/5 endpoints for \*\*\$0\.25\*\*/.test(q), "the credit pack is left out by default", q.slice(0, 200));
    ok(/Left out by default\*\* \(1: they buy credits or subscriptions/.test(q) && /credits\/buy\/5/.test(q), "and named");
    ok(/Update your x402 Bazaar listing first/.test(q), "listing warning");
    ok(/POST https:\/\/lumierepaycheck\.org\/v1\/seller-test\/bulk\?quote=sbq_test&issue=95/.test(q), "payment link carries the issue number");
    ok(/1 tested automatically/.test(q) && /1 quotes our tester a different price/.test(q), "what's not in the quote, grouped");
    tests[95] = items.slice(0, 5).map(i => ({ url: i.url, status: "queued", amount: "$0.05", page: `https://lumierepaycheck.org/e?url=${i.url}`, gradeBefore: "C" }));
    await sweepAll(gh, api, T);
    ok(gh.log.some(x => x.op === "comment" && /Funding received\*\* \(\$0\.25 for 5 endpoints/.test(x.body)), "funding received");
    tests[95][0] = { ...tests[95][0], status: "done", outcome: "delivered" };
    await sweepAll(gh, api, T); await sweepAll(gh, api, T);
    ok(gh.log.filter(x => x.op === "comment" && x.body.includes(C.STATUS_MARK)).length === 1 && /1 of 5 funded tests finished/.test(gh.log.filter(x => x.body && x.body.includes(C.STATUS_MARK)).pop().body), "one status comment, not repeated");
    tests[95] = tests[95].map(t => ({ ...t, status: "done", outcome: "delivered" }));
    await sweepAll(gh, api, T);
    ok(gh.store.get(95).state === "closed" && gh.log.some(x => x.op === "comment" && /All 5 funded tests are finished/.test(x.body)), "results posted and closed");
    // Blockchain IQ (Dec 21): pricey reports are included (only purchase routes are left out by default), and what doesn't
    // fit under the per-quote limit gets its own quote once the first is paid.
    {
      let T2 = Date.now();
      const BH = "www.blockchainiq.co", bb = `https://${BH}/api/x402/v1`;
      const bItems = [{ url: `${bb}/analyst-pack`, price: "$2.00" }, { url: `${bb}/brief-pro`, price: "$0.50" }, { url: `${bb}/cardano/files/certificates`, price: "$19.00" }];
      const btests = {};
      const bulkMap = { [BH]: { items: bItems, excluded: [{ url: `${bb}/cardano/bundle`, reason: "over the $25 limit for one bulk test: fund the rest in another one" }] } };
      const bapi = fakeApi({}, { clock: () => T2, sellerTests: btests, sellers: { [BH]: { total: 39, counts: { proceed: 23, caution: 16 } } }, bulk: bulkMap });
      const bgh = fakeGitHub({ issues: [newIssue(96, `Bulk test: ${BH}`, `### Host\n\n${BH}`, { labels: [{ name: "bulk-test" }] })] }); bgh.clock = () => T2;
      await opened(bgh, { ...bgh.store.get(96), comments: undefined }, bapi);
      const bq = bgh.log.find(x => x.op === "comment").body;
      ok(/3 endpoints for \*\*\$21\.50\*\*/.test(bq) && !/Left out by default/.test(bq), "a $2 pack and a $19 file are included", bq.slice(0, 160));
      ok(/1 more endpoint didn't fit in one payment/.test(bq), "says one more didn't fit, and that its quote follows");
      btests[96] = bItems.map(i => ({ url: i.url, status: "queued", amount: i.price, page: "p", gradeBefore: "C" }));
      bulkMap[BH] = { items: [{ url: `${bb}/cardano/bundle`, price: "$129.00" }], excluded: bItems.map(i => ({ url: i.url, reason: "already_funded: queued" })) };
      await sweepAll(bgh, bapi, T2);
      const posts = bgh.log.filter(x => x.op === "comment").map(x => x.body);
      ok(posts.some(b => /Funding received\*\* \(\$21\.50 for 3 endpoints/.test(b)) && posts.some(b => /Here's the quote for the rest/.test(b) && /1 endpoint for \*\*\$129\.00\*\*/.test(b)), "after the first payment, the rest gets its own quote", posts.slice(-2).join("\n---\n").slice(0, 400));
      btests[96] = btests[96].concat([{ url: `${bb}/cardano/bundle`, status: "queued", amount: "$129.00", page: "p", gradeBefore: "C" }]);
      await sweepAll(bgh, bapi, T2); await sweepAll(bgh, bapi, T2);
      ok(bgh.log.filter(x => x.op === "comment" && /Funding received\*\* \(\$129\.00 for 1 more endpoint/.test(x.body)).length === 1, "the second payment is noticed once");
      btests[96] = btests[96].map(t => ({ ...t, status: "done", outcome: "delivered" }));
      await sweepAll(bgh, bapi, T2);
      ok(bgh.log.some(x => x.op === "comment" && /All 4 funded tests are finished/.test(x.body)) && bgh.store.get(96).state === "closed", "results for both payments, then closed");
    }
    // A seller test naming only a host becomes a whole-host test.
    const gh2 = fakeGitHub({ issues: [newIssue(37, `Seller test: ${H}`, `### Endpoint URL\n\nhttps://${H}`, { labels: [{ name: "seller-test" }] })] });
    const api2 = fakeApi({ [`https://${H}`]: { monitored: false } }, { sellers: { [H]: { total: 96, counts: { caution: 92 } } }, bulk: { [H]: { items } } });
    const o2 = await opened(gh2, { ...gh2.store.get(37), comments: undefined }, api2);
    ok(/^whole host: quote posted/.test(o2.seller) && C.kindOf(gh2.store.get(37)) === "bulk", "a host-only seller test becomes a whole-host test", o2.seller);
  }

  section("Triage: issues without a form");
  {
    const H = "api.marketintelligenceapi.com";
    const api = fakeApi({}, { sellers: { [H]: { total: 96, counts: { caution: 92, proceed: 4 } } } });
    const gh = fakeGitHub({ issues: [newIssue(54, `Seller request: include all ${H} endpoints in paid-test rotation`, `Hi, could you include all endpoints on ${H} in your paid tests?`)] });
    const o = await opened(gh, { ...gh.store.get(54), comments: undefined }, api);
    const b = gh.log.find(x => x.op === "comment").body;
    ok(/^answered \(bulk/.test(o.triage) && /template=5-bulk-test\.yml/.test(b) && /96 endpoints monitored \(92 caution, 4 proceed\)/.test(b), "#54 gets the whole-host form, prefilled", o.triage);
    ok(/up to \$0\.01 per call on its own/.test(b), "and the real cap");
    const gh2 = fakeGitHub({ issues: [newIssue(7, "Re-test request: api.craigmbrown.com trust.receipt-verify", "Please re-test https://api.craigmbrown.com/v1/services/trust.receipt-verify, the grade looks wrong")] });
    const o2 = await opened(gh2, { ...gh2.store.get(7), comments: undefined }, fakeApi({}, { sellers: { "api.craigmbrown.com": { total: 6, counts: { caution: 6 } } } }));
    ok(/^answered \(dispute/.test(o2.triage) && /template=1-grade-dispute\.yml/.test(gh2.log.find(x => x.op === "comment").body), "#7 gets the dispute form", o2.triage);
    const gh3 = fakeGitHub({ issues: [newIssue(60, "Idea — a post-payment reconciliation layer next to PayCheck", "What if we reconciled payments after the fact?")] });
    ok((await opened(gh3, { ...gh3.store.get(60), comments: undefined }, fakeApi())).triage === "not about an endpoint", "ideas and discussions are left alone");
    // #83 (Dec 21): a monitored seller pitching a paid data product to us mentions uptime, but it isn't a dispute.
    const pitch = "Hi, AgentIndex here (x402.agentindex.world, ~150 paid x402 routes on Base). Your bot checks our catalog about 1,600 times a day. We now offer a **Ping Pass**: for **$0.0002 per route** (or $0.01 for the whole catalog), you get a status receipt with 30-day probe uptime, real paid-delivery success rate. Docs: https://x402.agentindex.world/ping-pass";
    const gh5 = fakeGitHub({ issues: [newIssue(83, "Ping Pass: signed uptime + paid-delivery receipts for the routes you probe", pitch)] });
    ok((await opened(gh5, { ...gh5.store.get(83), comments: undefined }, fakeApi({}, { sellers: { "x402.agentindex.world": { total: 137, counts: { proceed: 107, caution: 30 } } } }))).triage === "not about an endpoint", "#83: a seller's sales pitch is left for the maintainer");
    const gh4 = fakeGitHub({ issues: [newIssue(99, "re-test api.example.com please", "grade is wrong", { user: user(OWNER) })] });
    ok((await opened(gh4, { ...gh4.store.get(99), comments: undefined }, fakeApi())).triage === "maintainer or bot", "the maintainer's own issues are left alone");
  }

  section("#75: a re-test skipped for a price mismatch, then delivered while the grade is on hold");
  {
    let T = Date.now();
    const L = "https://solpulsedata.duckdns.org/v1/levels";
    const api = fakeApi({ [L]: { grade: "D", score: 59 } }, { clock: () => T });
    const gh = fakeGitHub({ issues: [newIssue(75, "Grade dispute: solpulsedata.duckdns.org", `### Endpoint URL\n\n${L}`)] }); gh.clock = () => T;
    await opened(gh, { ...gh.store.get(75), comments: undefined }, api);
    api.state[L].lastSkip = { at: new Date(T).toISOString(), reason: { code: "tester_price", text: "It quoted our tester $0.002 while its x402 Bazaar listing shows $0.01, so we didn't pay. We only pay the price every buyer pays: make the listing and the 402 quote match and the next try runs." } };
    T += 30 * 60_000;
    await sweepAll(gh, api, T);
    const st = gh.log.filter(x => (x.op === "comment" || x.op === "edit") && x.body.includes(C.STATUS_MARK)).pop();
    ok(st && /the last try was skipped/.test(st.body) && /listing shows \$0\.01/.test(st.body) && /tried again daily/.test(st.body), "a skipped try is explained in the status right away", st && st.body);
    T += 24 * 3600_000;
    const until = new Date(T + 6 * 86400_000).toISOString();
    Object.assign(api.state[L], { pending: false, lastSkip: undefined, request: { ...api.state[L].request, doneAt: new Date(T).toISOString() }, lastPaidTest: { at: new Date(T).toISOString(), outcome: "delivered" },
      hold: { until, reason: "tester_price", text: `It quoted our tester a different price than its x402 Bazaar listing on repeated checks. The quotes match now, and the grade stays at D until ${until.slice(0, 10)}.` } });
    await sweepAll(gh, api, T);
    const res = gh.log.filter(x => x.op === "comment").pop().body;
    ok(/The re-test delivered\.\*\* The grade is on hold until/.test(res) && /stays at D until/.test(res) && !/maintainer/.test(res), "the result explains the hold, without 'the maintainer will look'", res.slice(0, 300));
    ok(gh.store.get(75).state === "closed", "and closes the issue (nothing left for the seller to do)");
  }
  section("Result wording: re-tests are automatic now");
  {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../scripts/grade-dispute.js"), "utf8");
    ok(!/maintainer will queue/.test(src), "no reply says the maintainer will queue a re-test");
  }

  section("Bot health");
  {
    const T = Date.now();
    const old = new Date(T - 5 * 3600_000).toISOString(), older = new Date(T - 30 * 3600_000).toISOString();
    const gh = fakeGitHub({ issues: [
      newIssue(1, "Grade dispute: a.example", "### Endpoint URL\n\nhttps://a.example/x", { created_at: old }),
      newIssue(2, "Pairing ideas", "hello", { created_at: older }),
      newIssue(3, "Grade dispute: b.example", "### Endpoint URL\n\nhttps://b.example/x", { created_at: old, comments: [{ id: 5, user: { login: "github-actions[bot]", type: "Bot" }, body: "Here's where", created_at: old }] }),
    ], runs: [{ name: "Grade dispute auto-reply", html_url: "https://github.com/x/runs/1" }] });
    const api = fakeApi({}, { paused: { solana: true } });
    let r = await health.sweep({ github: gh, context: ctx({}, "schedule"), fetchImpl: api, now: T });
    const h = [...gh.store.values()].find(i => i.title === "Bot health");
    ok(/^opened \(4\)/.test(r) && h, "opens one Bot health issue", r);
    ok(/@Book0fEli/.test(h.body) && /#1 \(dispute\) has had no bot reply/.test(h.body) && /#2 "Pairing ideas" has had no reply from you/.test(h.body) && /failed 1 time/.test(h.body) && /Paid tests on Solana are paused/.test(h.body), "lists each problem and mentions the maintainer", h.body);
    ok(!/#3/.test(h.body), "an answered dispute isn't listed");
    r = await health.sweep({ github: gh, context: ctx({}, "schedule"), fetchImpl: api, now: T });
    ok(/updated \(4, 0 new\)/.test(r) && !gh.log.some(x => x.op === "comment" && x.n === h.number), "nothing new: no new notification", r);
    gh.store.get(1).comments.push({ id: 9, user: { login: "github-actions[bot]", type: "Bot" }, body: "Here's where", created_at: old });
    gh.store.get(2).state = "closed";
    const gh2 = gh; gh2.rest.actions.listWorkflowRunsForRepo = async () => ({ data: { workflow_runs: [] } });
    r = await health.sweep({ github: gh2, context: ctx({}, "schedule"), fetchImpl: fakeApi(), now: T });
    ok(r === "all clear (closed)" && h.state === "closed", "closes itself when everything is clear", r);
    ok(C.kindOf(h) === "health" && (await triage.onOpened({ github: gh, context: ctx({ action: "opened", issue: h }), fetchImpl: fakeApi() })) === "has its own bot", "other bots leave it alone");
  }

  section("API unreachable");
  {
    C.config.reset();
    const gh = fakeGitHub({ issues: [newIssue(97, "Grade dispute: a.example", "### Endpoint URL\n\nhttps://a.example/x")] });
    const o = await opened(gh, { ...gh.store.get(97), comments: undefined }, fakeApi({}, { down: true }));
    ok(o.dispute === "api unreachable" && /couldn't reach/.test(gh.log.find(x => x.op === "comment").body), "says so plainly instead of failing");
    C.config.reset();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
