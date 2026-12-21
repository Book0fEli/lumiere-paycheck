// "Test all my endpoints": one issue, one payment, paid tests of many endpoints on one host. Dec 20 (v1.97.24).
// #54 ("include all of my endpoints in paid-test rotation") had no bot to answer it, and several seller tests named a
// host instead of one endpoint (#25-27, #36, #37). The API already sells this (GET /v1/seller-test/bulk/quote); this bot
// runs it from an issue the way seller-test.js runs a single funded test:
//   onOpened: read the host (and optional paths to include or skip), post the quote and the payment link.
//   sweep (every 15 min): "funding received", progress in one status comment, then the results, then close.
// Labels: bulk-test -> bulk-test:funded -> bulk-test:done (closed) | bulk-test:refund
const C = require("./common.js");
const { API, hasLabel, short } = C;
// Routes that sell future calls rather than return an answer (credit packs, subscriptions, top-ups) are left out unless
// picked. Dec 21: this used to be "anything at $1 or more", which left out exactly what a seller of pricey reports
// (Blockchain IQ: a $2 pack, a $129 bundle) needed tested.
const PURCHASE_PATH = /\/(credits?|buy|top-?up|subscribe|subscriptions?|purchase|checkout|recharge|deposit)(\/|$)/i;

const isBulk = (issue) => C.kindOf(issue) === "bulk";
const field = (body, label) => {
  const m = new RegExp(`(?:^|\\n)#{1,6}\\s*${label}[^\\n]*\\n([\\s\\S]*?)(?=\\n#{1,6}\\s|$)`, "i").exec(String(body || ""));
  const v = m ? m[1].trim() : "";
  return /^_no response_$/i.test(v) ? "" : v;
};
const listField = (body, label) => field(body, label).split(/[\s,]+/).map(x => x.trim()).filter(x => x && x !== "-");

/** The host from the form's "Host" field, the title ("Bulk test: api.example.com") or a URL in the text. */
function hostFrom(body, title) {
  const pick = (t) => { const m = /(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(String(t || "")); return m ? m[1].toLowerCase() : null; };
  const fromField = pick(field(body, "Host"));
  if (fromField) return fromField;
  const t = String(title || "").replace(/^bulk test\s*:?\s*/i, "");
  if (!/<host>|<endpoint>/i.test(t)) { const h = pick(t); if (h) return h; }
  const ok = (h) => h && !/(^|\.)(lumierepaycheck\.org|github\.com|githubusercontent\.com|x402\.org|basescan\.org|solscan\.io)$/.test(h);
  const urls = (String(body || "").match(/https?:\/\/[^\s<>()`"'\]\[,;]+/gi) || []).map(u => { try { return new URL(u).hostname.toLowerCase(); } catch { return null; } }).filter(ok);
  return [...new Set(urls)].length === 1 ? urls[0] : null;
}
const picksFrom = (body) => ({ only: listField(body, "Only these paths"), skip: listField(body, "Skip these paths") });

const getJson = async (fetchImpl, path) => { const r = await fetchImpl(`${API}${path}`, { headers: { accept: "application/json" } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const usd = (s) => Number(String(s || "").replace(/[^0-9.]/g, "")) || 0;
const reasonGroup = (r) => {
  const k = String(r || "").split(":")[0];
  return ({ not_needed: "tested automatically (within what our tester pays on its own)", tester_pricing: "quotes our tester a different price than other buyers or its listing (not paid-tested until they match)",
    already_funded: "a funded test is already queued", mpp: "MPP endpoint (fund it on its own)", no_quote: "no valid 402 quote seen recently", not_monitored: "not in our catalog",
    not_yet: "payment method not supported for funded tests yet" })[k] || (/over the/.test(r) ? "over the size limit for one bulk test (fund the rest in another)" : String(r).replace(/^[a-z_]+: /, ""));
};

async function quote(fetchImpl, host, picks) {
  const qs = (p) => `/v1/seller-test/bulk/quote?host=${encodeURIComponent(host)}${p.only.length ? `&only=${encodeURIComponent(p.only.join(","))}` : ""}${p.skip.length ? `&skip=${encodeURIComponent(p.skip.join(","))}` : ""}`;
  let q = await getJson(fetchImpl, qs(picks));
  let autoSkipped = [];
  // Nothing picked: leave out the pricey one-offs (credit packs and the like) so the default quote is the data routes.
  if (q.status === 200 && !picks.only.length && !picks.skip.length) {
    const pricey = (q.body.items || []).filter(i => { try { return PURCHASE_PATH.test(new URL(i.url).pathname); } catch { return false; } });
    if (pricey.length && pricey.length < (q.body.items || []).length) {
      const q2 = await getJson(fetchImpl, qs({ only: [], skip: pricey.map(i => i.url) }));
      if (q2.status === 200) { q = q2; autoSkipped = pricey; }
    }
  }
  return { ...q, autoSkipped };
}

function quoteComment(host, q, n, cfg, counts) {
  const b = q.body;
  const lines = [
    `Thanks! Here's a funded test of **${host}**: ${b.endpoints} endpoint${b.endpoints === 1 ? "" : "s"} for **${b.price}** in ${b.payWith || "USDC on Base"}, each tested once at its own price.`,
    "",
  ];
  if (counts) lines.push(`Right now: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}. ${cfg.testerPays.text}`, "");
  if (b.listingPrices && b.listingPrices.some(x => x.higher)) {
    const hi = b.listingPrices.filter(x => x.higher);
    lines.push(`⚠️ **Update your x402 Bazaar listing first.** ${hi.length} endpoint${hi.length === 1 ? "" : "s"} list a higher price than ${hi.length === 1 ? "it now quotes" : "they now quote"} (for example \`${short(hi[0].url)}\`: listed ${hi[0].listed}, quoted ${hi[0].quoted}). Once we re-read the listing (it can lag up to a day), a listing that's still higher counts as a price mismatch, and those endpoints aren't paid-tested until they match. Comment \`/status\` after updating it for a fresh quote.`, "");
  }
  lines.push(
    "**How it works:** you pay once, to our tester wallet, and it's held for these tests only. Our tester then pays each endpoint its own price at a random time within about 3 hours, so that money lands back in your payout wallet. Anything a test doesn't spend is returned to the wallet that paid. Grades come only from what the tests find.",
    "",
    "**To pay**, send one x402 payment with any x402 client:",
    "", "```", `POST ${b.payUrl}&issue=${n}`, "```", "",
    `This quote is held until ${C.utc(b.expiresAt)} (an hour). After that, comment \`/status\` and I'll post a fresh one.`,
    "",
  );
  if (q.autoSkipped.length) lines.push(`**Left out by default** (${q.autoSkipped.length}: they buy credits or subscriptions rather than return an answer): ${q.autoSkipped.slice(0, 8).map(i => `\`${short(i.url)}\` (${i.price})`).join(", ")}${q.autoSkipped.length > 8 ? ", …" : ""}. To include them, edit the issue and list their paths under **Only these paths**.`, "");
  const ex = b.excluded || [];
  const over = ex.filter(e => /^over the/.test(e.reason));
  if (over.length) lines.push(`**${over.length} more endpoint${over.length === 1 ? "" : "s"} didn't fit in one payment** (one quote covers up to its limit). Once this one is paid, I'll post a quote for the rest here automatically.`, "<!-- bulk-rest -->", "");
  if (ex.length) {
    const groups = {};
    for (const e of ex) (groups[reasonGroup(e.reason)] = groups[reasonGroup(e.reason)] || []).push(e.url);
    lines.push("**Not in this quote:**", "", ...Object.entries(groups).map(([why, urls]) => `- ${urls.length} ${why}${urls.length <= 3 ? `: ${urls.map(u => `\`${short(u)}\``).join(", ")}` : ""}`), "");
  }
  lines.push("<details><summary>Endpoints in this quote</summary>", "", "| Endpoint | Price |", "|---|---|", ...(b.items || []).map(i => `| \`${short(i.url)}\` | ${i.price} |`), "", "</details>", "",
    `More: ${cfg.links.fundedTests}`, "", "_This reply was generated automatically._");
  return lines.join("\n");
}

exports.hostFrom = hostFrom;
exports.picksFrom = picksFrom;

exports.onOpened = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue;
  if (!isBulk(issue)) return "not a bulk test";
  const repo = context.repo, n = issue.number;
  const say = (body) => github.rest.issues.createComment({ ...repo, issue_number: n, body });
  try { await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["bulk-test"] }); } catch { /* optional */ }
  const host = hostFrom(issue.body, issue.title);
  if (!host) { await say("Thanks! I couldn't find the host name in this issue. Edit it to put the host (for example `api.example.com`) under **Host**, or reply with it, and I'll pick it up within a few minutes.\n\n_This reply was generated automatically._"); return "no host"; }
  // Another open bulk test for the same host: point there.
  try {
    const open = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 });
    const dup = open.find(o => !o.pull_request && o.number < n && isBulk(o) && hostFrom(o.body, o.title) === host);
    if (dup) { await say(`Thanks! There's already an open test for **${host}** in #${dup.number}, so I'm closing this one as a duplicate. Comment \`/status\` there for a fresh quote.\n\n_This reply was generated automatically._`); await github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: "not_planned" }); return `duplicate of #${dup.number}`; }
  } catch { /* carry on */ }
  return postQuote({ github, repo, issue, host, fetchImpl });
};

async function postQuote({ github, repo, issue, host, fetchImpl, part = false }) {
  const n = issue.number, say = (body) => github.rest.issues.createComment({ ...repo, issue_number: n, body });
  const cfg = await C.config(fetchImpl);
  let q, counts = null;
  try { q = await quote(fetchImpl, host, picksFrom(issue.body)); } catch { await say("Thanks! The automatic check couldn't reach Lumière PayCheck just now. Comment `/status` in a few minutes and I'll try again.\n\n_This reply was generated automatically._"); return "api unreachable"; }
  try { const s = await getJson(fetchImpl, `/v1/sellers/${encodeURIComponent(host)}`); if (s.status === 200) counts = s.body.counts; } catch { /* optional */ }
  if (q.status !== 200) {
    const why = String(q.body.reason || q.body.error || "not available").replace(/^[a-z_]+: /, "");
    await say(`Thanks! A funded test of **${host}** isn't available right now:\n\n> ${why}\n\n${q.status === 404 ? "" : "If you change something (for example the paths you picked), edit the issue or comment `/status` and I'll check again.\n\n"}_This reply was generated automatically._`);
    return `not available: ${q.body.error || q.status}`;
  }
  await say((part ? "**Here's the quote for the rest.** Paying it is optional; the tests you've already funded run either way.\n\n" : "") + quoteComment(host, q, n, cfg, counts));
  return "quote posted";
}

async function results({ github, repo, issue, tests, fetchImpl }) {
  const rows = [];
  for (let i = 0; i < tests.length; i++) {
    const t = tests[i];
    let grade = "—";
    try { const r = await getJson(fetchImpl, `/v1/dispute?url=${encodeURIComponent(t.url)}`); if (r.status === 200) grade = r.body.grade ?? "—"; } catch { /* optional */ }
    if (tests.length > 40) await new Promise(r => setTimeout(r, 1100));     // stays under the free 60 a minute
    rows.push(`| [${short(t.url)}](${t.page}) | ${t.status === "refunded" || t.status === "refund_due" ? "couldn't run (refunded)" : t.outcome || "—"} | ${t.gradeBefore ?? "—"} | **${grade}** |`);
  }
  const delivered = tests.filter(t => t.outcome === "delivered").length;
  return [`✅ **All ${tests.length} funded tests are finished.** ${delivered} delivered.`, "",
    "| Endpoint | Result | Grade before | Grade now |", "|---|---|---|---|", ...rows, "",
    "Each endpoint's page lists the test with what came back, and its signed receipt is at `GET /v1/test-receipts?url=<endpoint>`. Unspent funding (a price that dropped, a test that couldn't run) is returned to the wallet that paid.",
    "", "_This reply was generated automatically._"].join("\n");
}

exports.onUpdate = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue, repo = context.repo, c = context.payload.comment;
  if (!issue || issue.pull_request || !isBulk(issue)) return "skipped";
  if (c && C.mayCommand(repo, issue, c.user) && C.commands(c.body).has("status")) {
    if (hasLabel(issue, "bulk-test:funded")) return progress({ github, repo, issue, fetchImpl, force: true });
    const host = hostFrom(issue.body, issue.title);
    return host ? postQuote({ github, repo, issue, host, fetchImpl }) : "no host";
  }
  if (issue.state !== "open" || hasLabel(issue, "bulk-test:funded")) return "skipped";
  // An edit (host or paths changed) or the author replying with the host after "couldn't find": a fresh quote.
  if (context.payload.action === "edited" || (c && c.user && c.user.login === (issue.user && issue.user.login))) {
    const comments = await C.listComments(github, repo, issue.number);
    const lastBot = comments.filter(x => C.isBotUser(x.user)).pop();
    const text = [issue.body || "", ...(c ? [`### Host\n\n${c.body || ""}`] : [])].join("\n\n");
    const host = hostFrom(text, issue.title);
    if (host && (!lastBot || /couldn't find the host/.test(lastBot.body || "") || context.payload.action === "edited"))
      return postQuote({ github, repo, issue: { ...issue, body: c && !hostFrom(issue.body, issue.title) ? text : issue.body }, host, fetchImpl });
  }
  return "nothing new";
};

async function progress({ github, repo, issue, fetchImpl, force = false }) {
  const n = issue.number;
  const tests = (await getJson(fetchImpl, `/v1/seller-tests?issue=${n}`)).body?.tests || [];
  if (!tests.length) return "no tests";
  const finished = tests.filter(t => ["done", "refunded"].includes(t.status));
  const body = `${finished.length} of ${tests.length} funded tests finished (${tests.filter(t => t.outcome === "delivered").length} delivered so far). Tests run at random times within about 3 hours of funding; a large batch takes a little longer. The full results are posted here as a new comment when the last one finishes.`;
  if (force) await github.rest.issues.createComment({ ...repo, issue_number: n, body: `${body}\n\n_This reply was generated automatically._` });
  else await C.upsertStatus({ github, repo, n, body });
  return `progress ${finished.length}/${tests.length}`;
}

exports.sweep = async ({ github, context, fetchImpl = fetch, now = Date.now() }) => {
  const repo = context.repo;
  const issues = (await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 })).filter(i => !i.pull_request && isBulk(i));
  const done = [];
  for (const issue of issues) {
    const n = issue.number;
    try {
      // Never answered (its "opened" run was cancelled): answer now.
      if (!hasLabel(issue, "bulk-test")) {
        const comments = await C.listComments(github, repo, n);
        if (!comments.some(c => C.isBotUser(c.user)) && now - Date.parse(issue.created_at) > 3 * 60_000) { done.push(`#${n}: ${await exports.onOpened({ github, context: { repo, payload: { issue } }, fetchImpl })}`); continue; }
      }
      const tests = (await getJson(fetchImpl, `/v1/seller-tests?issue=${n}`)).body?.tests || [];
      if (!tests.length) {
        if (now - Date.parse(issue.created_at) > 7 * 86400_000) {
          await github.rest.issues.createComment({ ...repo, issue_number: n, body: "No payment arrived within 7 days, so I'm closing this. Open a new bulk test (or reopen this one and comment `/status`) whenever you're ready.\n\n_This reply was generated automatically._" });
          await github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: "not_planned" }); done.push(`#${n}: closed (unpaid)`);
        }
        continue;
      }
      // Funding (the first payment, or a later one for the rest): say so once per payment, then post the next quote
      // when the last quote said some endpoints didn't fit.
      const comments = await C.listComments(github, repo, n);
      const counted = Math.max(0, ...comments.filter(c => C.isBotUser(c.user)).map(c => Number((/<!-- funded-count:(\d+) -->/.exec(c.body || "") || [])[1] || 0)));
      if (tests.length > counted || !hasLabel(issue, "bulk-test:funded")) {
        const fresh = tests.slice(counted);
        const amount = fresh.reduce((a, t) => a + usd(t.amount), 0);
        const tx = fresh[0] && fresh[0].fundTx;
        await github.rest.issues.createComment({ ...repo, issue_number: n, body: `💰 **Funding received** ($${amount.toFixed(2)} for ${fresh.length} ${counted ? "more " : ""}endpoint${fresh.length === 1 ? "" : "s"}${tx ? `, tx [\`${String(tx).slice(0, 10)}…\`](https://basescan.org/tx/${tx})` : ""}). The tests run at random times over the next few hours. I'll keep a status comment here and post the results when they're all done.\n<!-- funded-count:${tests.length} -->` });
        await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["bulk-test:funded"] }).catch(() => {});
        const lastQuote = comments.filter(c => C.isBotUser(c.user) && /\*\*To pay\*\*/.test(c.body || "")).pop();
        if (lastQuote && /<!-- bulk-rest -->/.test(lastQuote.body || "")) {
          const host = hostFrom(issue.body, issue.title);
          if (host) await postQuote({ github, repo, issue, host, fetchImpl, part: true });
        }
        done.push(`#${n}: funded (${fresh.length})`); continue;
      }
      const refundDue = tests.filter(t => t.status === "refund_due");
      if (refundDue.length && !hasLabel(issue, "bulk-test:refund")) {
        await github.rest.issues.createComment({ ...repo, issue_number: n, body: `${refundDue.length} of the tests couldn't run after 3 days of tries (for example: ${refundDue[0].lastError ?? "unknown"}). Their funding is being refunded to the wallet that paid; the rest carry on.` });
        await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["bulk-test:refund"] }).catch(() => {});
      }
      if (tests.every(t => ["done", "refunded"].includes(t.status))) {
        await github.rest.issues.createComment({ ...repo, issue_number: n, body: await results({ github, repo, issue, tests, fetchImpl }) });
        await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["bulk-test:done"] }).catch(() => {});
        await github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: "completed" });
        done.push(`#${n}: results posted`);
      } else done.push(`#${n}: ${await progress({ github, repo, issue, fetchImpl })}`);
    } catch (e) { done.push(`#${n}: error ${e?.message || e}`); }
  }
  return `${issues.length} open. ${done.join("; ")}`;
};
