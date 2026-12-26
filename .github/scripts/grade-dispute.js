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
const C = require("./common.js");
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
  const kind = C.kindOf(issue);
  if (kind === "seller-test" || kind === "bulk") return kind;
  const isDispute = kind === "dispute" || (!kind && /###\s*Endpoint URL/i.test(issue.body || ""));
  if (!isDispute) return "not a dispute";
  const say = (body) => github.rest.issues.createComment({ ...context.repo, issue_number: issue.number, body });
  const urls = endpointsFrom(issue.body, issue.title);
  if (!urls.length) {
    await say(noUrlMessage("dispute"));
    return "no url";
  }

  // Dec 20: the same endpoints already disputed in an open issue (#56/#80, #44/#45, #70/#72): point there, don't run twice.
  const cfg = await C.config(fetchImpl);
  let dupes = [];
  try { dupes = await C.duplicates({ github, repo: context.repo, issue, kind: "dispute", urls, urlsOf: (o) => endpointsFrom(o.body, o.title) }); } catch { dupes = []; }
  const covered = new Set(dupes.flatMap(d => d.urls));
  if (dupes.length && urls.every(u => covered.has(u.toLowerCase().replace(/\/+$/, "")))) {
    await say(`Thanks! ${urls.length === 1 ? "This endpoint is" : "These endpoints are"} already being handled in ${dupes.map(d => `#${d.number}`).join(", ")}, so I'm closing this one as a duplicate to keep everything in one place. Follow ${dupes.length === 1 ? "that issue" : "those issues"} for the re-test result, or comment \`/status\` there for a fresh check.\n\n_This reply was generated automatically._`);
    try { await github.rest.issues.update({ ...context.repo, issue_number: issue.number, state: "closed", state_reason: "not_planned" }); } catch { /* best effort */ }
    try { await github.rest.issues.addLabels({ ...context.repo, issue_number: issue.number, labels: ["grade-dispute", "duplicate"] }); } catch { /* optional */ }
    return `duplicate of ${dupes.map(d => `#${d.number}`).join(", ")}`;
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
    const nets = [...new Set(paused.map(x => C.networkName(x.j.network)))];
    lines.push(`**Free paid re-tests${nets.length === 1 && nets[0] !== "this network" ? ` on ${nets[0]}` : ""} are paused right now.** Your request stays queued and runs when they resume; waiting never affects the grade.`, "");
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
  // v1.97.24: a Bazaar listing that still shows a different price than the live quote (e.g. right after a price cut).
  const listed = monitored.filter(x => x.j.listingPrice && x.j.listingPrice.differs);
  if (listed.length) {
    lines.push("", "**Check your listing:**", "");
    for (const { url, j } of listed) lines.push(`- ${one ? "" : `\`${short(url)}\`: `}${j.listingPrice.text}`);
  }
  if (dupes.length) lines.push("", `Some of these are also in ${dupes.map(d => `#${d.number}`).join(", ")}; results are posted on both.`);
  lines.push("", `**Evidence:** ${monitored.map(({ url, j }) => `${one ? "" : `\`${short(url)}\`: `}${C.evidence(cfg, url, j)}`).join("; ")}.`);
  if (missing.length) lines.push("", `Not in the monitored catalog (no grade yet): ${missing.map(x => `\`${x.url}\``).join(", ")}.`);
  const leftOut = leftOutFrom(issue.body, issue.title);
  if (leftOut.length) lines.push("", `One dispute covers up to ${MAX_URLS} endpoints, so ${leftOut.length === 1 ? "this one wasn't" : "these weren't"} included: ${leftOut.map(u => `\`${short(u)}\``).join(", ")}. Open another dispute for ${leftOut.length === 1 ? "it" : "them"}.`);
  if (results.some(x => x.status === 0)) lines.push("", "Some endpoints couldn't be checked just now; the maintainer will follow up.");
  lines.push(
    "",
    "Checks where our monitor was rate-limited, blocked by a firewall, or couldn't read the payment network never count against an endpoint, and a failed paid check only counts if a re-test about two hours later fails too. " +
      (anyQueued || paused.length ? "If something still looks wrong after the re-test, reply here with timestamps from your own logs." : "If you think a check was counted by mistake, reply here with timestamps from your own logs and the maintainer will look."),
    "",
    "Once you've fixed something on your side, comment `/retest` (one re-test per endpoint every 24 hours), or `/status` for a fresh check.",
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
  return `Our tester sent a signed payment${at ? ` at ${at.slice(0, 19).replace("T", " ")} UTC` : ""}, and your server answered 402 again without taking it${said.length ? ` (it said: "${said[0]}")` : ""}. Nothing was charged, and it never counts against the grade. Your server or facilitator logs for that time should show the real reason (for example a verification error, or an amount, token or \`payTo\` mismatch). Once it's fixed, reply here (or comment \`/retest\`) and I'll queue another re-test as soon as the 24-hour limit allows.`;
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
  // Dec 26 (#71): only a maintainer reply after our latest comment means "they're handling it". A /retest from the
  // maintainer, or a reply the bot has since answered (a re-test queued after it), no longer silences the status line.
  const ownBot = comments.filter(c => c.user?.type === "Bot" && !C.isStatus(c));
  const lastBotAt = ownBot.length ? Date.parse(ownBot[ownBot.length - 1].created_at) : 0;
  const maintainer = comments.some(c => (c.user?.login || "").toLowerCase() === owner && Date.parse(c.created_at) > lastBotAt
    && String(c.body || "").replace(/^\s*\/[a-z]+\s*$/gim, "").trim().length > 0);
  const first = comments.find(c => c.user?.type === "Bot" && /Here's where/.test(c.body || ""));
  const before = gradesBefore(first?.body, urls);

  const opened = Date.parse(issue.created_at);
  const rows = [], blocked = [], pendingRows = [];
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
    if (!j.done) { waiting = true; pendingRows.push({ url, j }); if (j.blocked) blocked.push({ url, b: j.blocked }); continue; }
    const ran = j.lastPaidTest && Date.parse(j.lastPaidTest.at) >= Date.parse(j.request.requestedAt);
    const rejected = ran && j.lastPaidTest.outcome === "payment_failed" && !!j.lastPaidTest.sellerRejected;
    const ours = ran && OUR_SIDE.has(j.lastPaidTest.outcome) && !rejected;
    rows.push({ url, j, outcome: ran && !ours && !rejected ? j.lastPaidTest.outcome : null, ours, rejected, before: before[url] });
  }
  if (now - opened > 30 * 86400_000) return "too old";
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
    // Dec 20: a re-test still waiting after 3 hours gets one status comment (edited in place, not a new reply each time)
    // that says what it's waiting for, so nobody has to ask.
    const oldest = pendingRows.map(x => x.j.request && x.j.request.requestedAt).filter(Boolean).sort()[0];
    // A skipped try is said right away (its request is re-queued daily, so its age never reaches 3 hours).
    if (oldest && !blocked.length && (pendingRows.some(x => x.j.lastSkip || x.j.held) || now - Date.parse(oldest) > 3 * 3600_000)) {      // held ones were already explained
      const skipped = pendingRows.filter(x => x.j.lastSkip);
      const waiting = pendingRows.find(x => x.j.held && x.j.held.text);   // Dec 26: the server says why it hasn't had its turn
      const why = waiting && !skipped.length ? waiting.j.held.text.replace(/^./, c => c.toLowerCase()).replace(/\.$/, "")
        : skipped.length ? `the last try was skipped (${C.utc(skipped[0].j.lastSkip.at)}): ${skipped[0].j.lastSkip.reason.text.replace(/^./, c => c.toLowerCase())} It's tried again daily`
        : pendingRows.some(x => x.j.networkPaused) ? `paid tests on ${C.networkName((pendingRows.find(x => x.j.networkPaused) || {}).j.network)} are paused right now; it runs as soon as they resume`
        : "the queue shares a daily test budget, so on busy days a re-test can wait until the next day";
      await C.upsertStatus({ github, repo, n, body: [
        `Waiting for the paid re-test of ${pendingRows.map(x => `\`${short(x.url)}\``).join(", ")} (asked for at ${C.utc(oldest)}).`, "",
        `It hasn't run yet because ${why}. Waiting never affects the grade, and the result is posted here as a new comment.`].join("\n") }).catch(() => {});
    }
    return "re-test still running";
  }
  if (!rows.length) return "nothing to report";
  // Dec 20: a payment the seller's server turned down is posted too (it's theirs to fix), even after the maintainer
  // has replied (#71: the maintainer re-queued it and the result never appeared).
  if (maintainer && rows.every(x => !x.outcome && !x.rejected)) return "maintainer is handling it";

  const delivered = rows.every(x => x.outcome === "delivered");
  const fixed = delivered && rows.every(x => x.j.grade === "A" || (x.before && ORDER[x.j.grade] > (ORDER[x.before.grade] || 0)));
  // Dec 22 (#75): a grade held after a price mismatch (D for 7 days after the quotes match) is explained with its date,
  // and the issue closes: nothing is left for the seller to do, and the grade rises on its own.
  const held = delivered && !fixed && rows.filter(x => x.j.hold).length === rows.filter(x => !(x.j.grade === "A" || (x.before && ORDER[x.j.grade] > (ORDER[x.before.grade] || 0)))).length && rows.some(x => x.j.hold);
  const one = rows.length === 1;
  const lines = [
    fixed ? `✅ **The re-test is done${one ? "" : " for every endpoint"} and the grade has been updated.**`
      : delivered && rows.some(x => x.j.listingCapped) ? "The re-test delivered, but the response still doesn't match the example in the listing, so the grade stays capped at B. The endpoint page shows which fields differ."
      : held ? `✅ **The re-test delivered.** The grade is on hold until ${[...new Set(rows.filter(x => x.j.hold).map(x => x.j.hold.until.slice(0, 10)))].join(" / ")}, then it moves up on its own.`
      : delivered ? "The re-test delivered, but the grade didn't change. I've left this open for the maintainer to look at."
      : `The re-test is done. Here's what it found:`,
    "",
    "| Endpoint | Grade before | Grade now | Score | Verdict | Re-test |",
    "|---|---|---|---|---|---|",
    ...rows.map(({ url, j, outcome, before, rejected }) => `| [${short(url)}](${j.page}) | ${before ? before.grade : "—"} | **${j.grade}** | ${j.score ?? "—"} | ${j.verdict ?? "—"} | ${outcome ? (OUTCOME[outcome] || outcome) : rejected ? "payment turned down by your server (not counted)" : "couldn't run (not counted)"} |`),
    "",
  ];
  if (held) for (const { url, j } of rows.filter(x => x.j.hold)) lines.push(`${one ? "" : `\`${short(url)}\`: `}${j.hold.text}`, "");
  if (fixed && rows.some(x => x.j.listingCapped)) lines.push("It's capped at B because the response doesn't match the example in the listing. The endpoint page shows which fields differ.", "");
  if (rows.some(x => x.ours)) lines.push(OUR_PAYMENT_LINE, "");
  if (rows.some(x => x.rejected)) lines.push(rejectedLine(rows.filter(x => x.rejected)), "");
  if (rows.some(x => !x.outcome && !x.ours && !x.rejected)) lines.push("A re-test that couldn't run (endpoint unreachable, price changed, or our daily test budget) never counts against the grade.", "");
  const cfg = await C.config(fetchImpl);
  lines.push(`**Evidence:** ${rows.map(({ url, j }) => `${one ? "" : `\`${short(url)}\`: `}${C.evidence(cfg, url, j)}`).join("; ")}.`, "");
  lines.push(fixed ? "Closing this out. If anything looks off again, open a new dispute anytime."
                   : held ? "Nothing else is needed from you, so I'm closing this. If anything looks off after that date, open a new dispute anytime."
                   : rows.every(x => !x.outcome) && !rows.some(x => x.rejected) ? "Nothing was tested, so there's nothing for you to fix. Another re-test is queued automatically when the 24-hour limit allows."
                   : "Once you've fixed something on your side, reply here (or comment `/retest`) and I'll queue another re-test as soon as the 24-hour limit allows.",
             "", "_This reply was generated automatically._");
  const untested = rows.every(x => !x.outcome) && !rows.some(x => x.rejected);
  lines.push(untested ? "<!-- result:untested -->" : "<!-- result:tested -->");
  await github.rest.issues.createComment({ ...repo, issue_number: n, body: lines.join("\n") });
  await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["grade-dispute:answered"] }).catch(() => {});
  if (fixed || held) await github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: "completed" });
  return fixed ? "answered and closed" : held ? "answered (grade on hold) and closed" : "answered";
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
    requeued ? "The re-test is queued again and runs when paid tests resume. The result will be posted here." : "Another re-test is queued automatically as soon as the 24-hour limit allows.",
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


// ---------------------------------------------------------------------------------------------------------------
// Dec 20 (v1.97.24): re-tests without waiting for the maintainer.
//   - /retest (the issue's author or the maintainer): queue a new paid re-test, or say when the 24-hour limit allows it.
//   - /status: a fresh table of where each endpoint stands.
//   - Automatically: after a result was posted and the author has replied since (usually "fixed it"), or when the last
//     re-test couldn't run at all, a new re-test is queued as soon as the 24-hour limit allows (#71 waited on the
//     maintainer for this).
const REQUEUE_MARK = (id) => `<!-- requeue-for:${id} -->`;

async function getDispute(fetchImpl, url) {
  const r = await fetchImpl(`${API}/v1/dispute?url=${encodeURIComponent(url)}`, { headers: { accept: "application/json" } });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}

/** Ask for a new re-test of each endpoint. Returns what happened to each. */
async function requeue({ issue, fetchImpl }) {
  const out = { queued: [], already: [], later: [], notNeeded: [], missing: [] };
  for (const url of endpointsFrom(issue.body, issue.title)) {
    const { status, j } = await getDispute(fetchImpl, url);
    if (status === 404) { out.missing.push({ url }); continue; }
    if (status !== 200) throw new Error(`api ${status}`);
    if (j.pending) { out.already.push({ url, j }); continue; }
    if (j.nextRetestAt) { out.later.push({ url, at: j.nextRetestAt, j }); continue; }
    const r = await fetchImpl(`${API}/v1/dispute`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
    const p = await r.json().catch(() => ({}));
    if (p.queued) out.queued.push({ url, j: p });
    else if (p.retestNeeded === false) out.notNeeded.push({ url, j: p });
    else out.later.push({ url, at: p.nextRetestAt || null, j: p });
  }
  return out;
}

function requeueText(r, who) {
  const L = [];
  const list = (xs) => xs.map(x => `\`${short(x.url)}\``).join(", ");
  if (r.queued.length) L.push(`🔁 **New paid re-test queued** for ${list(r.queued)}${who ? ` (${who})` : ""}. Results usually appear within a few hours, and I'll post them here.`);
  if (r.already.length) L.push(`A re-test is already queued for ${list(r.already)}; its result will be posted here.`);
  if (r.later.length) L.push(`${list(r.later)}: one re-test per endpoint every 24 hours, so the next one can run after ${r.later.map(x => x.at ? C.utc(x.at) : "the limit resets").filter((v, i, a) => a.indexOf(v) === i).join(" / ")}. I'll queue it automatically then; nothing else to do.`);
  for (const x of r.notNeeded) L.push(`\`${short(x.url)}\`: no paid re-test needed. ${x.j.note || "A paid test can't change this grade."}`);
  if (r.missing.length) L.push(`Not in the monitored catalog: ${list(r.missing)}.`);
  return L.join("\n\n");
}

async function statusTable({ issue, fetchImpl, cfg }) {
  const rows = [];
  for (const url of endpointsFrom(issue.body, issue.title)) {
    const { status, j } = await getDispute(fetchImpl, url);
    if (status === 404) { rows.push(`| \`${short(url)}\` | not monitored | | | | |`); continue; }
    const last = j.lastPaidTest ? `${OUTCOME[j.lastPaidTest.outcome] || (j.lastPaidTest.sellerRejected ? "payment turned down by your server" : j.lastPaidTest.outcome)} (${C.utc(j.lastPaidTest.at)})` : "none yet";
    const re = j.pending ? (j.blocked ? `held: ${j.blocked.reason === "tester_price" ? "price mismatch" : j.blocked.reason.replace(/_/g, " ")}` : j.networkPaused ? `queued (paid tests on ${C.networkName(j.network)} paused)` : "queued")
      : j.nextRetestAt ? `next allowed after ${C.utc(j.nextRetestAt)}` : "can be queued now (`/retest`)";
    rows.push(`| [${short(url)}](${j.page}) | **${j.grade ?? "?"}** | ${j.score ?? "—"} | ${last} | ${re} | [receipts](${j.receipts || cfg.links.receipts + encodeURIComponent(url)}) |`);
  }
  return ["| Endpoint | Grade | Score | Last paid test | Re-test | Evidence |", "|---|---|---|---|---|---|", ...rows].join("\n");
}

async function afterQueued({ github, repo, issue }) {
  for (const name of ["grade-dispute:answered", "grade-dispute:blocked"]) await github.rest.issues.removeLabel({ ...repo, issue_number: issue.number, name }).catch(() => {});
}

/** A /retest or /status comment from the author or the maintainer. */
async function onCommand({ github, repo, issue, comment, fetchImpl }) {
  const cmds = C.commands(comment.body);
  const cfg = await C.config(fetchImpl);
  const say = (body) => github.rest.issues.createComment({ ...repo, issue_number: issue.number, body });
  if (!endpointsFrom(issue.body, issue.title).length) { await say(noUrlMessage("dispute")); return "command: no url"; }
  if (cmds.has("retest")) {
    if (issue.state !== "open") await github.rest.issues.update({ ...repo, issue_number: issue.number, state: "open" }).catch(() => {});
    const r = await requeue({ issue, fetchImpl });
    if (r.queued.length) await afterQueued({ github, repo, issue });
    // Handled: the sweep won't queue again for this comment (a "later" one stays open and is queued when allowed).
    await say(`${requeueText(r, "asked for with /retest")}\n\n${r.later.length ? "" : REQUEUE_MARK(comment.id)}_This reply was generated automatically._`);
    return `command retest: ${r.queued.length} queued, ${r.later.length} later`;
  }
  await say(`Here's where things stand right now:\n\n${await statusTable({ issue, fetchImpl, cfg })}\n\n${REQUEUE_MARK(comment.id)}_This reply was generated automatically._`);
  return "command status";
}

/** Sweep: queue the re-test an author's reply (or an untested result) is waiting for, once the 24-hour limit allows. */
async function autoRetest({ github, repo, issue, fetchImpl, now }) {
  if (now - Date.parse(issue.created_at) > 30 * 86400_000) return null;
  const comments = await C.listComments(github, repo, issue.number);
  // Dec 26 (#71): measure from our last *result* (or first reply), not from any bot comment. Our "too soon, I'll queue it
  // after <time>" answer to a /retest is a bot comment too, and counting it hid the author's /retest from this sweep, so
  // the promised re-test never got queued.
  const bot = comments.filter(c => C.isBotUser(c.user) && !C.isStatus(c) && !/next one can run after|already queued for/.test(c.body || ""));
  const lastBot = bot[bot.length - 1];
  if (!lastBot) return null;
  const author = issue.user && issue.user.login;
  const after = comments.filter(c => !C.isBotUser(c.user) && Date.parse(c.created_at) > Date.parse(lastBot.created_at));
  // The trigger: the author's latest reply after our last comment, or a /retest from the maintainer; else an untested result.
  const trigger = [...after].reverse().find(c => c.user.login === author || (C.isOwner(repo, c.user.login) && C.commands(c.body).has("retest")));
  const answered = hasLabel(issue, "grade-dispute:answered");
  const untested = answered && /<!-- result:untested -->/.test(lastBot.body || "");
  if (!trigger && !untested) return null;
  if (trigger && !answered && !C.commands(trigger.body).has("retest")) return null;   // a reply while the first re-test is still running
  // The maintainer replied after the author without asking for a re-test: they're handling it.
  if (trigger && after.some(c => C.isOwner(repo, c.user.login) && Date.parse(c.created_at) > Date.parse(trigger.created_at) && !C.commands(c.body).has("retest"))) return null;
  const key = trigger ? trigger.id : `untested-${lastBot.id}`;
  if (comments.some(c => C.isBotUser(c.user) && String(c.body || "").includes(REQUEUE_MARK(key)))) return null;
  const r = await requeue({ issue, fetchImpl });
  if (!r.queued.length && !r.notNeeded.length) {
    if (r.later.length) await C.upsertStatus({ github, repo, n: issue.number, comments, body: `A new re-test of ${r.later.map(x => `\`${short(x.url)}\``).join(", ")} will be queued automatically after ${C.utc(r.later.map(x => x.at).filter(Boolean).sort().pop())} (one per endpoint every 24 hours).` }).catch(() => {});
    return r.later.length ? "re-test waits for the 24-hour limit" : null;
  }
  await afterQueued({ github, repo, issue });
  const who = trigger ? (trigger.user.login === author ? "after your reply" : "asked for by the maintainer") : "the last one couldn't run";
  await github.rest.issues.createComment({ ...repo, issue_number: issue.number, body: `${requeueText(r, who)}\n\n${REQUEUE_MARK(key)}_This reply was generated automatically._` });
  return `re-test queued (${who})`;
}
module.exports.requeue = requeue;
module.exports.autoRetest = autoRetest;
module.exports.onCommand = onCommand;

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
        try { const r = await correctUnpaid({ github, repo, issue, fetchImpl }); if (/^corrected/.test(r)) { done.push(`#${issue.number}: ${r}`); continue; } }
        catch (e) { done.push(`#${issue.number}: correction error ${e?.message || e}`); }
      }
      try { const r = await autoRetest({ github, repo, issue, fetchImpl, now }); if (r) done.push(`#${issue.number}: ${r}`); }
      catch (e) { done.push(`#${issue.number}: auto re-test error ${e?.message || e}`); }
      continue;
    }
    // A /retest the author or maintainer asked for before the 24-hour limit allowed it: queued now if it does.
    try { const r = await autoRetest({ github, repo, issue, fetchImpl, now }); if (r) { done.push(`#${issue.number}: ${r}`); continue; } }
    catch (e) { done.push(`#${issue.number}: auto re-test error ${e?.message || e}`); }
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
  if (!issue || issue.pull_request) return "skipped";
  const c = context.payload.comment;
  // Dec 20: /retest and /status, from the issue's author or the maintainer (quoted text and code are ignored).
  if (c && C.kindOf(issue) === "dispute" && C.mayCommand(repo, issue, c.user) && C.commands(c.body).size)
    return onCommand({ github, repo, issue, comment: c, fetchImpl });
  if (issue.state !== "open") return "skipped";
  if (!/^grade dispute/i.test(issue.title || "") || hasLabel(issue, "grade-dispute")) return "not an unread dispute";
  if (c && (!c.user || c.user.login !== (issue.user && issue.user.login))) return "comment from someone else";
  const p = await pendingNoUrl({ github, repo, issue });
  if (!p || !endpointsFrom(p.body, issue.title).length) return "nothing new";
  return module.exports({ github, context: { repo, payload: { issue: { ...issue, body: p.body } } }, fetchImpl });
};
