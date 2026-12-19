// Replies to "Grade dispute" issues automatically: queues a paid re-test on
// Lumière PayCheck and posts each endpoint's current score.
// Runs via .github/workflows/grade-dispute.yml (no secrets needed).
const API = process.env.PAYCHECK_URL || "https://lumierepaycheck.org";
// Dec 2026 (#75): 10 (was 5). A seller listed 8 routes and 3 were silently left out; the first reply now also says which
// ones it didn't take.
const MAX_URLS = 10;

// Endpoint URLs from the issue (up to 10): the form's "### Endpoint URL" field, other ways of writing it, or the
// title. See issue-url.js.
const { urlsFrom, pendingNoUrl, noUrlMessage, neverAnswered } = require("./issue-url.js");
const endpointsFrom = (body, title) => urlsFrom(body, title, MAX_URLS);
const leftOutFrom = (body, title) => urlsFrom(body, title, 100).slice(MAX_URLS);

// The "Re-test" column: queued, not needed (and why, in the text below), or already asked for today.
function retestCell(j) {
  if (j.paused) return j.queued ? "⏸ queued (paid tests paused)" : "⏸ waiting (paid tests paused)";
  if (j.queued) return "✅ queued";
  if (j.retestNeeded === false) return ({ uptime: "not needed: uptime, clears on its own", passing: "not needed: already passing", wallet: "not needed: wallet change", withdrawn: "not needed: withdrawn", strikes: "automatic, less often while failing (or fund one)" })[j.why] || "not needed (see below)";
  return "already requested in the last 24h";
}

module.exports = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue;
  // Seller-funded test requests share the "Endpoint URL" field; seller-test.js handles those.
  if (/^seller test/i.test(issue.title || "") || (issue.labels || []).some(l => (l.name || l) === "seller-test")) return "seller test";
  const isDispute = /^grade dispute/i.test(issue.title || "") || /###\s*Endpoint URL/i.test(issue.body || "");
  if (!isDispute) return "not a dispute";
  const say = (body) => github.rest.issues.createComment({ ...context.repo, issue_number: issue.number, body });
  const urls = endpointsFrom(issue.body, issue.title);
  if (!urls.length) {
    await say(noUrlMessage("dispute"));
    return "no url";
  }

  const results = [];
  for (const url of urls) {
    try {
      const r = await fetchImpl(`${API}/v1/dispute`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
      results.push({ url, status: r.status, j: await r.json().catch(() => ({})) });
    } catch {
      results.push({ url, status: 0, j: {} });
    }
  }
  if (results.every(x => x.status === 0)) {
    await say("Thanks! The automatic check couldn't reach Lumière PayCheck just now; the maintainer has been notified by this issue and will follow up.");
    return "api unreachable";
  }
  const monitored = results.filter(x => x.status !== 404 && x.status !== 0);
  const missing = results.filter(x => x.status === 404);
  if (!monitored.length) {
    await say(`Thanks! ${missing.map(x => `\`${x.url}\``).join(", ")} ${missing.length === 1 ? "isn't" : "aren't"} in the monitored catalog, so there's no grade to dispute yet. Endpoints listed in the x402 Bazaar are picked up automatically within a day. Double-check the exact URL, including the path.`);
    return "not monitored";
  }

  const one = monitored.length === 1;
  const lines = [
    one ? `Thanks for flagging this. Here's where \`${monitored[0].url}\` stands right now:` : `Thanks for flagging these. Here's where each endpoint stands right now:`,
    "",
    `| Endpoint | Grade | Score | Verdict | 7-day uptime | Paid delivery | Re-test |`,
    `|---|---|---|---|---|---|---|`,
    ...monitored.map(({ url, j }) => `| [${url.replace(/^https?:\/\//, "")}](${j.page || `${API}/e?url=${encodeURIComponent(url)}`}) | **${j.grade ?? "?"}** | ${j.score ?? "—"} | ${j.verdict ?? "—"} | ${j.uptimePct ?? "—"}% | ${j.delivery ?? "—"} | ${retestCell(j)} |`),
    "",
  ];
  const paused = monitored.filter(x => x.j.paused);
  const anyQueued = monitored.some(x => x.j.queued && !x.j.paused);
  const notNeeded = monitored.filter(x => x.j.retestNeeded === false);
  // v1.79.3: free paid re-tests paused (PayCheck says so): don't promise a result in hours; offer the funded test.
  if (paused.length) {
    lines.push("**Free paid re-tests are paused right now.** Your request stays queued and runs when they resume; waiting never affects the grade.", "");
    const fundable = paused.filter(x => x.j.fundUrl);
    if (fundable.length) {
      lines.push("**Want a result sooner?** Fund a test of your own endpoint at its own price, with any x402 client (USDC on Base). Our tester pays your endpoint with it, so the money goes back to your payout wallet, and the result is posted here:", "");
      for (const { url, j } of fundable) lines.push(`- ${one ? "" : `\`${short(url)}\`: `}${j.fundPrice ? `**${j.fundPrice}**: ` : ""}\`POST ${j.fundUrl}&issue=${issue.number}\``);
      lines.push("", `Or use **Verify your endpoint** on the endpoint's page. Details: [Seller-funded tests](${API}/docs/sellers#6-seller-funded-tests).`, "");
    }
  }
  if (anyQueued) lines.push("Results usually appear within a few hours. Each endpoint's page shows its **Recent paid tests** (what came back, whether money was taken, and whether it counted) and its free checks with UTC timestamps.");
  // No paid re-test when it can't change the grade (old downtime, a wallet change, already passing): say why, plainly.
  if (notNeeded.length) {
    if (anyQueued) lines.push("");
    lines.push(notNeeded.length === 1 && one ? "**Why there's no paid re-test:**" : "**Why some endpoints get no paid re-test:**", "");
    for (const { url, j } of notNeeded) lines.push(`- ${one ? "" : `\`${url}\`: `}${j.note || "A paid test can't change this grade."}`);
    if (notNeeded.some(x => x.j.why === "strikes")) lines.push("", "If an automatic re-test delivers while this issue is open, I'll post the result here and close it.");
    lines.push("", "Each endpoint's page lists its free checks with UTC timestamps under **Recent failed checks**.");
  }
  // v1.97.17: newer grade flags (claimed settlements, listing changes, price above the seller's own docs), each with
  // what it means and how to clear it, so a seller isn't left guessing.
  const flagged = monitored.filter(x => Array.isArray(x.j.flags) && x.j.flags.length);
  if (flagged.length) {
    lines.push("", "**Also affecting the grade:**", "");
    for (const { url, j } of flagged) for (const f of j.flags) lines.push(`- ${one ? "" : `\`${short(url)}\`: `}${f.text} **To clear it:** ${f.fix}`);
  }
  if (missing.length) lines.push("", `Not in the monitored catalog (no grade yet): ${missing.map(x => `\`${x.url}\``).join(", ")}.`);
  const leftOut = leftOutFrom(issue.body, issue.title);
  if (leftOut.length) lines.push("", `One dispute covers up to ${MAX_URLS} endpoints, so ${leftOut.length === 1 ? "this one wasn't" : "these weren't"} included: ${leftOut.map(u => `\`${short(u)}\``).join(", ")}. Open another dispute for ${leftOut.length === 1 ? "it" : "them"}.`);
  if (results.some(x => x.status === 0)) lines.push("", "Some endpoints couldn't be checked just now; the maintainer will follow up.");
  lines.push(
    "",
    "Checks where our monitor was rate-limited, blocked by a firewall, or couldn't read the payment network never count against an endpoint, and a failed paid check only counts if a re-test about two hours later fails too. " +
      (anyQueued || paused.length ? "If something still looks wrong after the re-test, reply here with timestamps from your own logs." : "If you think a check was counted by mistake, reply here with timestamps from your own logs and the maintainer will look."),
    "",
    "_This reply was generated automatically._",
  );
  await say(lines.join("\n"));
  try { await github.rest.issues.addLabels({ ...context.repo, issue_number: issue.number, labels: ["grade-dispute"] }); } catch { /* label optional */ }
  return paused.length ? "queued (paused)" : anyQueued ? "queued" : notNeeded.length ? "not needed" : "already queued";
};

module.exports.endpointsFrom = endpointsFrom;
module.exports.retestCell = retestCell;

// ---------------------------------------------------------------------------------------------------------------
// Follow-up (scheduled): once the queued re-test has run, post the result on the dispute and close it if resolved.
// Progress is tracked with a label so nothing is posted twice: grade-dispute -> grade-dispute:answered.
// Skipped: issues older than 14 days. Dec 13 (#73): once the maintainer has replied, the bot still posts a finished
// test result (and closes the issue when the grade went up), but nothing else: no "still waiting" or "couldn't run"
// notes, which the maintainer is handling.
const ORDER = { A: 5, B: 4, C: 3, D: 2, F: 1 };
const hasLabel = (issue, name) => (issue.labels || []).some(l => (l.name || l) === name);
const short = (url) => url.replace(/^https?:\/\//, "");
const OUTCOME = {
  delivered: "✅ delivered",
  suspect: "⚠️ didn't deliver (first failure; confirming)",
  bad_response: "❌ didn't deliver",
  mismatch: "⚠️ our request didn't match what the endpoint expects (not counted)",
};
// Dec 9 (#68, #69): a re-test whose own payment didn't go through never reached the endpoint. That's on our side (for
// example our tester wallet ran low), so it's reported as "couldn't run", never as the endpoint's result.
const OUR_SIDE = new Set(["payment_failed"]);
const OUR_PAYMENT_LINE = "Our test payment didn't go through, so nothing was tested. That's on our side, not yours, and it never counts against the grade.";
// Dec 2026 (#71): a payment that reached the seller and was turned down (their server answered 402 again) is theirs to
// look at, not ours. PayCheck says so (lastPaidTest.sellerRejected), with what their server said.
const rejectedLine = (rows) => {
  const said = rows.map(x => x.j.lastPaidTest && x.j.lastPaidTest.sellerSaid).filter(Boolean);
  const at = rows.map(x => x.j.lastPaidTest && x.j.lastPaidTest.at).filter(Boolean).sort()[0];
  return `Our tester sent a signed payment${at ? ` at ${at.slice(0, 19).replace("T", " ")} UTC` : ""}, and your server answered 402 again without taking it${said.length ? ` (it said: "${said[0]}")` : ""}. Nothing was charged, and it never counts against the grade. Your server or facilitator logs for that time should show the real reason (for example a verification error, or an amount, token or \`payTo\` mismatch). Reply here once it's fixed and the maintainer will queue another re-test.`;
};

// Grades from the bot's first reply: rows like "| [host/path](...) | **B** | 85 |" (or the older one-endpoint table).
function gradesBefore(text, urls) {
  const out = {};
  for (const url of urls) {
    const esc = short(url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`\\|\\s*\\[?\`?${esc}\`?\\]?(?:\\([^)]*\\))?\\s*\\|\\s*\\*\\*([A-F?])\\*\\*\\s*\\|\\s*(\\d+|—)`).exec(text || "");
    if (m) out[url] = { grade: m[1], score: m[2] };
  }
  if (urls.length === 1 && !out[urls[0]]) {
    const m = /\|\s*\*\*([A-F])\*\*\s*\|\s*(\d+|—)/.exec(text || "");
    if (m) out[urls[0]] = { grade: m[1], score: m[2] };
  }
  return out;
}

async function followUp({ github, repo, issue, fetchImpl, now }) {
  const n = issue.number;
  const urls = endpointsFrom(issue.body, issue.title);
  if (!urls.length) return "no url";
  const comments = await github.paginate(github.rest.issues.listComments, { ...repo, issue_number: n, per_page: 100 });
  const owner = repo.owner.toLowerCase();
  const maintainer = comments.some(c => (c.user?.login || "").toLowerCase() === owner);
  const first = comments.find(c => c.user?.type === "Bot" && /Here's where/.test(c.body || ""));
  const before = gradesBefore(first?.body, urls);

  const opened = Date.parse(issue.created_at);
  const rows = [], blocked = [];
  let waiting = false;
  for (const url of urls) {
    let r, j;
    try { r = await fetchImpl(`${API}/v1/dispute?url=${encodeURIComponent(url)}`, { headers: { accept: "application/json" } }); j = await r.json(); }
    catch { return "api unreachable"; }
    if (r.status === 404) continue;                       // not monitored: the first reply already said so
    if (!r.ok || typeof j.done !== "boolean") return "api not ready";
    const asked = j.request && Date.parse(j.request.requestedAt) >= opened - 24 * 3600_000;
    if (!asked) {
      // No re-test was queued for this issue (the first reply said why, e.g. a funded test is needed after repeated
      // failures), but our automatic re-tests keep running. Report one only once it delivers; until then, stay quiet.
      const auto = j.lastPaidTest && Date.parse(j.lastPaidTest.at) >= opened ? j.lastPaidTest : null;
      if (auto && auto.outcome === "delivered") rows.push({ url, j, outcome: "delivered", before: before[url] });
      else if (j.delivery === "failing") waiting = true;
      continue;
    }
    if (!j.done) { waiting = true; if (j.blocked) blocked.push({ url, b: j.blocked }); continue; }
    const ran = j.lastPaidTest && Date.parse(j.lastPaidTest.at) >= Date.parse(j.request.requestedAt);
    const rejected = ran && j.lastPaidTest.outcome === "payment_failed" && !!j.lastPaidTest.sellerRejected;
    const ours = ran && OUR_SIDE.has(j.lastPaidTest.outcome) && !rejected;
    rows.push({ url, j, outcome: ran && !ours && !rejected ? j.lastPaidTest.outcome : null, ours, rejected, before: before[url] });
  }
  if (now - opened > 14 * 86400_000) return "too old";
  if (waiting) {
    if (maintainer) return "re-test still running (maintainer has replied)";
    // A free re-test blocked for days by the weekly wallet limit: say so once, with a way to get it tested now.
    if (blocked.length && !hasLabel(issue, "grade-dispute:blocked")) {
      const lines = [];
      // Dec 2026 (#75): what's already done is posted now instead of waiting for the blocked ones, which can take days.
      if (rows.length) lines.push("**Done so far:**", "", "| Endpoint | Grade before | Grade now | Score | Verdict | Re-test |", "|---|---|---|---|---|---|",
        ...rows.map(({ url, j, outcome, before, rejected }) => `| [${short(url)}](${j.page}) | ${before ? before.grade : "—"} | **${j.grade}** | ${j.score ?? "—"} | ${j.verdict ?? "—"} | ${outcome ? (OUTCOME[outcome] || outcome) : rejected ? "payment turned down by your server (not counted)" : "couldn't run (not counted)"} |`), "");
      if (rows.some(x => x.rejected)) lines.push(rejectedLine(rows.filter(x => x.rejected)), "");
      const sellerSide = blocked.filter(x => x.b.reason === "tester_price");
      if (sellerSide.length) {
        lines.push(`⏸️ **${sellerSide.length === 1 ? `The re-test for \`${short(sellerSide[0].url)}\` can't run yet` : `The re-tests for ${sellerSide.map(x => `\`${short(x.url)}\``).join(", ")} can't run yet`}.** ${sellerSide[0].b.message}`, "");
        if (sellerSide[0].b.fix) lines.push(`**To fix it:** ${sellerSide[0].b.fix}`, "");
      }
      for (const { url, b } of blocked.filter(x => x.b.reason !== "tester_price")) {
        lines.push(`⏸️ **The free re-test for \`${short(url)}\` ${b.reason === "price_above_test_cap" ? "can't run" : "is waiting"}.** ${b.message}`, "");
        if (b.fund) lines.push(
          `**To get it tested now,** fund one paid test at the endpoint's own price (**${b.fund.price}** in USDC on Base). It's paid to our tester wallet and held for this test; the tester pays your endpoint that same amount, so the money goes back to your payout wallet, and anything the test doesn't spend is returned to you. Send one x402 payment with any x402 client:`,
          "", "```", `POST ${b.fund.payUrl}&issue=${n}`, "```", "",
          "The test runs at a random time within about 3 hours of funding. I'll post the result here, and close this issue if the grade is fixed.", "");
        else if (b.fundUnavailable) lines.push(`A funded test isn't available for this endpoint (${String(b.fundUnavailable).replace(/^[a-z_]+: /, "")}), so the free re-test will run as soon as the weekly total allows.`, "");
      }
      if (blocked.some(x => x.b.reason === "wallet_weekly_cap")) lines.push("If you don't fund one, the free re-test still runs on its own once the limit allows, and the result is posted here.", "");
      else if (blocked.every(x => x.b.reason === "tester_price")) lines.push("This issue stays open until then; the result is posted here automatically.", "");
      else lines.push("This issue stays open until a funded test runs; its result is posted here automatically.", "");
      lines.push("_This reply was generated automatically._");
      await github.rest.issues.createComment({ ...repo, issue_number: n, body: lines.join("\n") });
      await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["grade-dispute:blocked"] }).catch(() => {});
      return blocked.every(x => x.b.reason === "tester_price") ? "blocked: seller's price mismatch explained" : "blocked: offered a funded test";
    }
    return "re-test still running";
  }
  if (!rows.length) return "nothing to report";
  if (maintainer && rows.every(x => !x.outcome)) return "maintainer is handling it";

  const delivered = rows.every(x => x.outcome === "delivered");
  const fixed = delivered && rows.every(x => x.j.grade === "A" || (x.before && ORDER[x.j.grade] > (ORDER[x.before.grade] || 0)));
  const one = rows.length === 1;
  const lines = [
    fixed ? `✅ **The re-test is done${one ? "" : " for every endpoint"} and the grade has been updated.**`
      : delivered && rows.some(x => x.j.listingCapped) ? "The re-test delivered, but the response still doesn't match the example in the listing, so the grade stays capped at B. The endpoint page shows which fields differ."
      : delivered ? "The re-test delivered, but the grade didn't change. The maintainer will take a look."
      : `The re-test is done. Here's what it found:`,
    "",
    "| Endpoint | Grade before | Grade now | Score | Verdict | Re-test |",
    "|---|---|---|---|---|---|",
    ...rows.map(({ url, j, outcome, before, rejected }) => `| [${short(url)}](${j.page}) | ${before ? before.grade : "—"} | **${j.grade}** | ${j.score ?? "—"} | ${j.verdict ?? "—"} | ${outcome ? (OUTCOME[outcome] || outcome) : rejected ? "payment turned down by your server (not counted)" : "couldn't run (not counted)"} |`),
    "",
  ];
  if (fixed && rows.some(x => x.j.listingCapped)) lines.push("It's capped at B because the response doesn't match the example in the listing. The endpoint page shows which fields differ.", "");
  if (rows.some(x => x.ours)) lines.push(OUR_PAYMENT_LINE, "");
  if (rows.some(x => x.rejected)) lines.push(rejectedLine(rows.filter(x => x.rejected)), "");
  if (rows.some(x => !x.outcome && !x.ours && !x.rejected)) lines.push("A re-test that couldn't run (endpoint unreachable, price changed, or our daily test budget) never counts against the grade.", "");
  lines.push(fixed ? "Closing this out. If anything looks off again, open a new dispute anytime."
                   : rows.every(x => !x.outcome) && !rows.some(x => x.rejected) ? "Nothing was tested, so there's nothing for you to fix. The maintainer will queue another re-test."
                   : "If you fix something on your side, reply here and the maintainer will queue another re-test.",
             "", "_This reply was generated automatically._");
  await github.rest.issues.createComment({ ...repo, issue_number: n, body: lines.join("\n") });
  await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["grade-dispute:answered"] }).catch(() => {});
  if (fixed) await github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: "completed" });
  return fixed ? "answered and closed" : "answered";
}

// Dec 9: disputes already answered with a "payment_failed" result (our payment never went through, so nothing was
// tested; #68, #69) get one correction. If PayCheck has queued the re-test again, the issue goes back to waiting, and
// the real result is posted here when it runs.
async function correctUnpaid({ github, repo, issue, fetchImpl }) {
  const n = issue.number;
  const comments = await github.paginate(github.rest.issues.listComments, { ...repo, issue_number: n, per_page: 100 });
  const owner = repo.owner.toLowerCase();
  if (comments.some(c => (c.user?.login || "").toLowerCase() === owner)) return "maintainer is handling it";
  const bot = comments.filter(c => c.user?.type === "Bot");
  const i = bot.map(c => /The re-test is done/.test(c.body || "")).lastIndexOf(true);
  if (i < 0 || !/\|\s*payment_failed\s*\|/.test(bot[i].body || "")) return "nothing to correct";
  if (bot.slice(i + 1).some(c => /^\*\*Correction/.test(c.body || ""))) return "already corrected";
  const urls = endpointsFrom(issue.body, issue.title);
  let requeued = urls.length > 0;
  for (const url of urls) {
    try {
      const r = await fetchImpl(`${API}/v1/dispute?url=${encodeURIComponent(url)}`, { headers: { accept: "application/json" } });
      if (r.status === 404) continue;
      const j = await r.json();
      if (!(j.pending || j.done === false)) requeued = false;
    } catch { return "api unreachable"; }
  }
  const lines = [
    `**Correction:** the re-test above never reached your endpoint${urls.length > 1 ? "s" : ""}. ${OUR_PAYMENT_LINE} Our re-test queue should have waited while paid tests were paused, and that's fixed now.`,
    "",
    requeued ? "The re-test is queued again and runs when paid tests resume. The result will be posted here." : "The maintainer will queue the re-test again.",
    "",
    "If you'd like a result sooner, you can still fund a test of your own endpoint with the link in the first reply. Our tester pays your endpoint with it, so the money goes back to your payout wallet.",
    "",
    "_This reply was generated automatically._",
  ];
  await github.rest.issues.createComment({ ...repo, issue_number: n, body: lines.join("\n") });
  if (requeued) await github.rest.issues.removeLabel({ ...repo, issue_number: n, name: "grade-dispute:answered" }).catch(() => {});
  return requeued ? "corrected; waiting for the re-test again" : "corrected";
}
module.exports.correctUnpaid = correctUnpaid;

module.exports.sweep = async ({ github, context, fetchImpl = fetch, now = Date.now() }) => {
  const repo = context.repo;
  // Disputes the bot couldn't read (no URL found): if the author has since edited the issue or posted the URL in a
  // comment, answer it now, as if it had just been opened.
  const retried = [];
  const unread = (await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 }))
    .filter(i => !i.pull_request && /^grade dispute/i.test(i.title || "") && !hasLabel(i, "grade-dispute"));
  for (const issue of unread.slice(0, 20)) {
    try {
      // Never answered at all (its "opened" run was cancelled or failed): answer it now, as if just opened.
      if (await neverAnswered({ github, repo, issue })) { retried.push(`#${issue.number}: ${await module.exports({ github, context: { repo, payload: { issue } }, fetchImpl })}`); continue; }
      const p = await pendingNoUrl({ github, repo, issue });
      if (p && endpointsFrom(p.body, issue.title).length) retried.push(`#${issue.number}: ${await module.exports({ github, context: { repo, payload: { issue: { ...issue, body: p.body } } }, fetchImpl })}`);
    } catch (e) { retried.push(`#${issue.number}: retry error ${e?.message || e}`); }
  }
  const issues = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", labels: "grade-dispute", per_page: 100 });
  const done = [];
  for (const issue of issues) {
    if (issue.pull_request) continue;
    if (hasLabel(issue, "grade-dispute:answered")) {
      if (now - Date.parse(issue.created_at) <= 14 * 86400_000) {
        try { const r = await correctUnpaid({ github, repo, issue, fetchImpl }); if (/^corrected/.test(r)) done.push(`#${issue.number}: ${r}`); }
        catch (e) { done.push(`#${issue.number}: correction error ${e?.message || e}`); }
      }
      continue;
    }
    try { done.push(`#${issue.number}: ${await followUp({ github, repo, issue, fetchImpl, now })}`); }
    catch (e) { done.push(`#${issue.number}: error ${e?.message || e}`); }
  }
  return `${issues.length} open. ${done.join("; ")}${retried.length ? ` | re-read: ${retried.join("; ")}` : ""}`;
};
module.exports.gradesBefore = gradesBefore;

// v1.79.3: an edit to a dispute, or a comment from its author, right away (not on the 30-minute sweep): if the bot's
// last reply was "couldn't find an endpoint URL" and the URL is there now, answer as if the issue had just been opened.
// Nov 11 (#44): the author added the URL as a comment, heard nothing for minutes, and closed the issue.
module.exports.onUpdate = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue, repo = context.repo;
  if (!issue || issue.pull_request || issue.state !== "open") return "skipped";
  if (!/^grade dispute/i.test(issue.title || "") || hasLabel(issue, "grade-dispute")) return "not an unread dispute";
  const c = context.payload.comment;
  if (c && (!c.user || c.user.login !== (issue.user && issue.user.login))) return "comment from someone else";
  const p = await pendingNoUrl({ github, repo, issue });
  if (!p || !endpointsFrom(p.body, issue.title).length) return "nothing new";
  return module.exports({ github, context: { repo, payload: { issue: { ...issue, body: p.body } } }, fetchImpl });
};
