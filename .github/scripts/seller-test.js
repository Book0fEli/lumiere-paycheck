// Seller-funded tests, run entirely by this bot and the Lumière PayCheck API (no secrets needed):
//   onOpened: a "Seller test" issue was filed -> check eligibility, post the price and payment link.
//   sweep (every 15 min): for open seller-test issues, post "funding received", then the result, then close.
// Progress is tracked with labels so nothing is posted twice:
//   seller-test -> seller-test:funded -> seller-test:done (closed) | seller-test:refund -> (closed when refunded)
const API = process.env.PAYCHECK_URL || "https://lumierepaycheck.org";
const DOCS = "https://lumierepaycheck.org/docs/sellers#6-seller-funded-tests";

const C = require("./common.js");
// Dec 20: a seller test turned into a whole-host test (bulk-test label) belongs to bulk-test.js from then on.
const isSellerTest = (issue) => C.kindOf(issue) === "seller-test";
// The endpoint URL from the issue: the form's field, other ways of writing it, or the title (issue-url.js).
const { urlsFrom, pendingNoUrl, neverAnswered, noUrlMessage } = require("./issue-url.js");
const endpointFrom = (body, title) => urlsFrom(body, title, 1)[0] || null;
const getJson = async (fetchImpl, path) => { const r = await fetchImpl(`${API}${path}`, { headers: { accept: "application/json" } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const hasLabel = (issue, name) => (issue.labels || []).some(l => (l.name || l) === name);

function payInstructions(q, issueNumber) {
  const payUrl = `${q.payUrl}&issue=${issueNumber}`;
  return [
    `**Price:** ${q.price} in USDC on Base (your endpoint's own price). **How to pay:** send one x402 payment to:`,
    "",
    "```",
    `POST ${payUrl}`,
    "```",
    "",
    "Any x402 client works. For example, with Node.js (uses a wallet that holds the USDC; the key stays on your machine):",
    "",
    "```bash",
    "npm i @x402/fetch @x402/evm viem",
    `PRIVATE_KEY=0x... node --input-type=module -e '`,
    `import { wrapFetchWithPayment, x402Client } from "@x402/fetch";`,
    `import { registerExactEvmScheme } from "@x402/evm/exact/client";`,
    `import { privateKeyToAccount } from "viem/accounts";`,
    `const client = registerExactEvmScheme(new x402Client(), { signer: privateKeyToAccount(process.env.PRIVATE_KEY) });`,
    `client.setSpendControls({ maxAmountPerPayment: "${q.price}" });`,
    `const res = await wrapFetchWithPayment(fetch, client)("${payUrl}", { method: "POST" });`,
    `console.log(res.status, await res.text());'`,
    "```",
    "",
    "A `201` response means it's funded. You don't need to do anything else: this issue updates on its own.",
  ].join("\n");
}

exports.onOpened = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue;
  if (!isSellerTest(issue)) return "not a seller test";
  const repo = context.repo, n = issue.number;
  const say = (body) => github.rest.issues.createComment({ ...repo, issue_number: n, body });
  const close = () => github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: "not_planned" });
  try { await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["seller-test"] }); } catch { /* optional */ }
  const url = endpointFrom(issue.body, issue.title);
  if (!url) { await say(noUrlMessage("seller test")); return "no url"; }
  // Dec 20: an open seller test for the same endpoint already (#16-18, #25-27, #39-41): point there.
  try {
    const d = await C.duplicates({ github, repo, issue, kind: "seller-test", urls: [url], urlsOf: (o) => [endpointFrom(o.body, o.title)].filter(Boolean) });
    if (d.length) {
      await say(`Thanks! There's already an open seller test for \`${url}\` in #${d[0].number}, so I'm closing this one as a duplicate. The payment link and the result are there.\n\n_This reply was generated automatically._`);
      await close(); return `duplicate of #${d[0].number}`;
    }
  } catch { /* carry on */ }
  let q;
  try { q = await getJson(fetchImpl, `/v1/seller-test/quote?url=${encodeURIComponent(url)}`); }
  catch { await say("Thanks! The automatic check couldn't reach Lumière PayCheck just now. Please try again in a few minutes by opening a new seller test."); return "api unreachable"; }
  const b = q.body || {};
  // Dec 20: a host with no path that isn't itself an endpoint (#25-27, #36, #37): they mean the whole host. Turn this
  // into a whole-host test (bulk-test.js answers it right away).
  let path = "/"; try { path = new URL(url).pathname; } catch { /* keep "/" */ }
  if (q.status === 404 && (!path || path === "/")) {
    try { await github.rest.issues.addLabels({ ...repo, issue_number: n, labels: ["bulk-test"] }); } catch { /* optional */ }
    await github.rest.issues.removeLabel({ ...repo, issue_number: n, name: "seller-test" }).catch(() => {});
    const bulk = require("./bulk-test.js");
    const host = new URL(url).hostname;
    return `whole host: ${await bulk.onOpened({ github, context: { repo, payload: { issue: { ...issue, title: `Bulk test: ${host}`, labels: [{ name: "bulk-test" }] } } }, fetchImpl })}`;
  }
  if (!b.eligible) {
    const why = String(b.reason || "not eligible");
    if (/^already_funded/.test(why)) {
      await say(`A funded test for \`${url}\` is already queued, so there's nothing to pay. Its result will be posted on the issue it was funded from, and on the endpoint's page: ${API}/e?url=${encodeURIComponent(url)}`);
    } else {
      await say(`Thanks! A funded test isn't available for \`${url}\` right now:\n\n> ${why.replace(/^[a-z_]+: /, "")}\n\nEndpoint page: ${API}/e?url=${encodeURIComponent(url)}\n\n_This reply was generated automatically._`);
    }
    await close();
    return `not eligible: ${why.split(":")[0]}`;
  }
  await say([
    b.why === "paused"
      ? `Thanks for verifying \`${url}\`. Free paid tests are paused right now, so here's how to fund one paid test of it yourself.`
      : `Thanks for verifying \`${url}\`. It costs more than our tester pays on its own, so here's how to fund one paid test of it.`,
    "",
    ...(b.listingPrice && b.listingPrice.higher ? [`⚠️ **Update your x402 Bazaar listing first.** ${b.listingPrice.text}`, ""] : []),
    payInstructions(b, n),
    "",
    "**What happens next**",
    "- Your payment goes to our tester wallet and is held for this test only: our free tests can't spend it.",
    "- Our tester pays your endpoint the same price at a random time within about 3 hours, so the money goes back to your payout wallet. Anything the test doesn't spend (your price dropped, or your endpoint answered without charging) is returned to the wallet that paid.",
    "- The grade comes only from what the test finds, pass or fail. Every funded test and its result is listed on your endpoint's page.",
    "- If the test can't run within 3 days (endpoint down, or the price went up), the whole funding is refunded automatically to the wallet that paid.",
    "- You can fund another test whenever you like (one waiting per endpoint at a time).",
    "- If no payment arrives within 7 days, this issue closes on its own.",
    "",
    `More: ${DOCS}`,
    "",
    "_This reply was generated automatically._",
  ].join("\n"));
  return "instructions posted";
};

function resultComment(t, score) {
  const passed = t.outcome === "delivered";
  const first = t.outcome === "suspect";
  const unpayable = t.outcome === "quote_unpayable";
  const lines = [
    passed ? `✅ **The funded test delivered.** \`${t.url}\` was paid ${t.amount} and returned a valid response.`
      : unpayable ? `⚠️ **The funded test couldn't pay: standard x402 clients can't pay this quote.** No payment was made, so your whole funding is returned. The details below say what's wrong with the quote and how to fix it; once it's fixed, open a new seller test and it'll be paid for real.`
      : first ? `⚠️ **The funded test didn't deliver this time** (first failure, not counted against the grade yet).`
      : `❌ **The funded test didn't deliver.**`,
    "",
    `| Result | Grade before | Grade now | Score | Verdict |`,
    `|---|---|---|---|---|`,
    `| ${t.outcome} | ${t.gradeBefore ?? "—"} | **${score?.grade ?? "—"}** | ${score?.score ?? "—"} | ${score?.verdict ?? "—"} |`,
    "",
  ];
  if (t.detail) lines.push(`Details: ${String(t.detail).slice(0, 400)}`, "");
  if (t.spent) lines.push(`Your funding: ${t.amount}. The test spent ${t.spent}${t.unspentReturned ? `; the unspent ${t.unspentReturned} is being returned to the wallet that paid${t.refundTx ? ` (tx [\`${String(t.refundTx).slice(0, 10)}…\`](https://basescan.org/tx/${t.refundTx}))` : ""}` : ""}.`, "");
  if (first) lines.push("A first failure only counts if a second test within 24 hours fails too. If you fix the issue, you can fund another test right away by opening a new seller test; if it delivers, the grade updates.", "");
  lines.push(`Endpoint page (with the full test history): ${t.page}`, "", "_This reply was generated automatically._");
  return lines.join("\n");
}

// v1.79.3: an edit, or a comment from the issue's author, right away instead of on the 15-minute sweep: if the bot
// couldn't read the URL before and it's there now, start over as if the issue had just been opened.
exports.onUpdate = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue, repo = context.repo;
  const cm = context.payload.comment;
  // Dec 20: /status from the author or the maintainer: where the funded test stands.
  if (issue && !issue.pull_request && cm && isSellerTest(issue) && C.mayCommand(repo, issue, cm.user) && C.commands(cm.body).has("status")) {
    let tests = [];
    try { tests = (await getJson(fetchImpl, `/v1/seller-tests?issue=${issue.number}`)).body?.tests || []; } catch { /* below */ }
    const t = tests[tests.length - 1];
    const url = endpointFrom(issue.body, issue.title);
    const text = !t ? `No payment has arrived for this issue yet${url ? `, so \`${url}\` hasn't been tested` : ""}. Once it does, the test runs within about 3 hours.`
      : t.status === "done" ? `The funded test finished: **${t.outcome}** at ${C.utc(t.resultAt)}. Details: ${t.page}`
      : t.status === "queued" ? `Funded (${t.amount}) and queued${t.runAfter ? ` to run after ${C.utc(t.runAfter)}` : ""}${t.attempts ? `; ${t.attempts} attempt${t.attempts === 1 ? "" : "s"} so far${t.lastError ? ` (last: ${t.lastError})` : ""}` : ""}.`
      : `Status: ${t.status}${t.refundTx ? ` (refund tx ${t.refundTx})` : ""}.`;
    await github.rest.issues.createComment({ ...repo, issue_number: issue.number, body: `${text}\n\n_This reply was generated automatically._` });
    return "command status";
  }
  if (!issue || issue.pull_request || issue.state !== "open" || !isSellerTest(issue) || hasLabel(issue, "seller-test:funded")) return "skipped";
  const c = context.payload.comment;
  if (c && (!c.user || c.user.login !== (issue.user && issue.user.login))) return "comment from someone else";
  const p = await pendingNoUrl({ github, repo, issue });
  if (!p || !endpointFrom(p.body, issue.title)) return "nothing new";
  return exports.onOpened({ github, context: { repo, payload: { issue: { ...issue, body: p.body } } }, fetchImpl });
};

exports.sweep = async ({ github, context, fetchImpl = fetch }) => {
  const repo = context.repo;
  let updated = 0;
  // Seller tests the bot never answered (their "opened" run was cancelled or failed): answer them now.
  const missed = (await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 }))
    .filter(i => !i.pull_request && /^seller test/i.test(i.title || "") && !hasLabel(i, "seller-test"));
  for (const issue of missed.slice(0, 20)) {
    try { if (await neverAnswered({ github, repo, issue })) { await exports.onOpened({ github, context: { repo, payload: { issue } }, fetchImpl }); updated++; } }
    catch { /* next sweep */ }
  }
  const issues = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", labels: "seller-test", per_page: 100 });
  for (const issue of issues) {
    if (issue.pull_request) continue;
    const n = issue.number;
    const say = (body) => github.rest.issues.createComment({ ...repo, issue_number: n, body });
    const label = (name) => github.rest.issues.addLabels({ ...repo, issue_number: n, labels: [name] }).catch(() => {});
    const close = (reason = "completed") => github.rest.issues.update({ ...repo, issue_number: n, state: "closed", state_reason: reason });
    let tests;
    try { tests = (await getJson(fetchImpl, `/v1/seller-tests?issue=${n}`)).body?.tests || []; } catch { continue; }
    const t = tests[tests.length - 1];
    if (!t && !hasLabel(issue, "seller-test:funded")) {
      // The bot couldn't read the URL: if the author has since edited the issue or posted it in a comment, start over.
      try {
        const p = await pendingNoUrl({ github, repo, issue });
        if (p && endpointFrom(p.body, issue.title)) { await exports.onOpened({ github, context: { repo, payload: { issue: { ...issue, body: p.body } } }, fetchImpl }); updated++; continue; }
      } catch { /* try again next sweep */ }
    }
    if (!t) {
      if (Date.now() - Date.parse(issue.created_at) > 7 * 86400_000) {
        await say("No payment arrived within 7 days, so I'm closing this. Open a new seller test whenever you're ready.\n\n_This reply was generated automatically._");
        await close("not_planned"); updated++;
      }
      continue;
    }
    if (!hasLabel(issue, "seller-test:funded")) {
      await say(`💰 **Funding received** (${t.amount}${t.fundTx ? `, tx [\`${String(t.fundTx).slice(0, 10)}…\`](https://basescan.org/tx/${t.fundTx})` : ""}). The test is scheduled at a random time within about 3 hours. I'll post the result here.`);
      await label("seller-test:funded"); updated++;
    }
    if (t.status === "done" && !hasLabel(issue, "seller-test:done")) {
      let score = null;
      try { score = (await getJson(fetchImpl, `/v1/score?url=${encodeURIComponent(t.url)}`)).body; } catch { /* optional */ }
      await say(resultComment(t, score));
      await label("seller-test:done"); await close(); updated++;
    } else if (t.status === "refund_due" && !hasLabel(issue, "seller-test:refund")) {
      await say(`The test couldn't run after ${t.attempts} attempts over 3 days (last reason: ${t.lastError ?? "unknown"}). Your funding of ${t.amount} is being refunded to the wallet that paid it; I'll post the refund transaction here.`);
      await label("seller-test:refund"); updated++;
    } else if (t.status === "refunded") {
      await say(`↩️ **Refunded** ${t.amount}${t.refundTx ? ` (tx [\`${String(t.refundTx).slice(0, 10)}…\`](https://basescan.org/tx/${t.refundTx}))` : ""}. Once the endpoint is reachable at its listed price, you can open a new seller test.\n\n_This reply was generated automatically._`);
      await close("not_planned"); updated++;
    }
  }
  return `${issues.length} open, ${updated} updated`;
};
