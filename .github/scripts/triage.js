// Issues opened without one of the forms (by hand, or by an agent through the API) that are about an endpoint: #7
// ("Re-test request"), #20, #54 ("Seller request: include all endpoints") all waited for the maintainer. Dec 20.
// This bot answers within minutes with where the endpoints stand and the form that does what they asked, prefilled.
// It never queues paid tests from free-form text (the forms and commands do that), and it stays out of issues that
// aren't about an endpoint (ideas, discussions) and the maintainer's own.
const C = require("./common.js");
const { API, short } = C;

const URL_G = /https?:\/\/[^\s<>()`"'\]\[,;]+/gi;
const NOT_OURS = /(^|\.)(lumierepaycheck\.org|github\.com|githubusercontent\.com|x402\.org|basescan\.org|solscan\.io|etherscan\.io|coinbase\.com|x402scan\.com|npmjs\.com|twitter\.com|x\.com|linkedin\.com|discord\.gg|youtube\.com)$/i;
const host = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };
const clean = (u) => u.replace(/[.,;:!?*_)]+$/, "");

function endpointsIn(text) {
  const urls = [...new Set((String(text || "").match(URL_G) || []).map(clean))].filter(u => { const h = host(u); return h && !NOT_OURS.test(h) && !/\.well-known\//.test(u); });
  // Bare host names too ("api.example.com"), when no URL on that host was given.
  const bare = [...new Set((String(text || "").match(/\b(?:[a-z0-9-]+\.)+(?:com|io|ai|dev|app|net|org|xyz|sh|tools|one|co|so|fun|tech|cloud|me)\b/gi) || []).map(h => h.toLowerCase()))]
    .filter(h => !NOT_OURS.test(h) && !urls.some(u => host(u) === h));
  return { urls: urls.slice(0, 10), hosts: [...new Set([...urls.map(host), ...bare])].slice(0, 5) };
}

// What they're asking for, from the words they used.
function intentOf(text) {
  const t = String(text || "").toLowerCase();
  // Dec 21 (#83): an offer or a pitch to us ("we now offer", "pricing", "per route") isn't a seller asking for a test or a
  // re-test, even when it mentions uptime; the maintainer answers those.
  if (/\bwe (now )?offer\b|\bour (product|service|api|pass|plan)\b|\bpartnership\b|\bsponsor|\bfor \$[0-9.]+ (per|a|for)\b|\bper route\b|\bpricing\b|\bdiscount\b|\bwe'?d (love|like) to (offer|partner|work)/.test(t)) return null;
  if (/\b(all|every|whole|entire)\b[^.\n]{0,40}\b(endpoints?|routes?)\b|\brotation\b|\bbulk\b|\binclude\b[^.\n]{0,40}\b(endpoints?|routes?)\b/.test(t)) return "bulk";
  if (/\bre-?test|retry the test|\bgrade[sd]?\b|paid (?:verification|tests?) (?:stopped|never ran)|\bdispute|\bscore\b|\bverdict\b|\buptime\b|\bwrong\b|\bincorrect|\bunfair|downgrad|marked (as )?(down|caution|avoid)/.test(t)) return "dispute";
  if (/fund(ed)? (a )?test|paid test|verify (my|our) endpoint|seller test/.test(t)) return "seller-test";
  return null;
}

const formLink = (repo, template, params) => `https://github.com/${repo.owner}/${repo.repo}/issues/new?template=${template}&${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;

exports.endpointsIn = endpointsIn;
exports.intentOf = intentOf;

exports.onOpened = async ({ github, context, fetchImpl = fetch }) => {
  const issue = context.payload.issue, repo = context.repo;
  if (!issue || issue.pull_request) return "skipped";
  if (C.kindOf(issue) !== null) return "has its own bot";
  if (C.isBotUser(issue.user) || C.isOwner(repo, issue.user && issue.user.login)) return "maintainer or bot";
  const text = `${issue.title || ""}\n${issue.body || ""}`;
  const { urls, hosts } = endpointsIn(text);
  const intent = intentOf(text);
  if (!hosts.length || !intent) return "not about an endpoint";
  const cfg = await C.config(fetchImpl);
  const lines = ["Thanks! I'm the automatic assistant for this repo. Here's where things stand right now:", ""];
  let known = 0;
  for (const h of hosts) {
    try {
      const r = await fetchImpl(`${API}/v1/sellers/${encodeURIComponent(h)}`, { headers: { accept: "application/json" } });
      if (r.status !== 200) { lines.push(`- **${h}**: not in our catalog yet (endpoints listed in the x402 Bazaar are added within a day).`); continue; }
      const j = await r.json(); known++;
      lines.push(`- **${h}**: ${j.total} endpoint${j.total === 1 ? "" : "s"} monitored (${Object.entries(j.counts || {}).map(([k, v]) => `${v} ${k}`).join(", ")}). [Seller page](${API}/sellers/${encodeURIComponent(h)})`);
    } catch { lines.push(`- **${h}**: couldn't check just now.`); }
  }
  for (const u of urls.slice(0, 5)) {
    try {
      const r = await fetchImpl(`${API}/v1/dispute?url=${encodeURIComponent(u)}`, { headers: { accept: "application/json" } });
      if (r.status !== 200) continue;
      const j = await r.json();
      lines.push(`  - \`${short(u)}\`: **${j.grade}** (${j.score}), ${j.delivery === "verified" ? "paid-tested" : "not paid-tested yet"}${j.pending ? ", re-test queued" : ""}. ${C.evidence(cfg, u, j)}`);
    } catch { /* skip */ }
  }
  // Only when it's about a seller we monitor: a directory or vendor writing to us (#74) isn't a seller request.
  if (!known) return "no monitored host";
  lines.push("");
  const h0 = hosts[0];
  if (intent === "bulk") lines.push(`**To have all of ${h0}'s endpoints paid-tested**, open a whole-host test: it posts a quote for every endpoint our tester doesn't already test on its own, and one payment covers them all (each test pays your endpoint, so the money goes back to your payout wallet): ${formLink(repo, "5-bulk-test.yml", { title: `Bulk test: ${h0}`, host: h0 })}`);
  else if (intent === "dispute") lines.push(`**To get a re-test or dispute a grade**, open a grade dispute with the endpoint URLs: a paid re-test is queued right away and the result is posted on it: ${formLink(repo, "1-grade-dispute.yml", { title: `Grade dispute: ${urls[0] ? short(urls[0]) : h0}`, ...(urls.length ? { endpoint: urls.join("\n") } : {}) })}`);
  else lines.push(`**To fund a paid test of one endpoint:** ${formLink(repo, "4-seller-test.yml", { title: `Seller test: ${urls[0] ? short(urls[0]) : h0}`, ...(urls[0] ? { endpoint: urls[0] } : {}) })}. For all of a host's endpoints at once: ${formLink(repo, "5-bulk-test.yml", { title: `Bulk test: ${h0}`, host: h0 })}`);
  lines.push("", cfg.testerPays.text, "", "The maintainer will also see this issue. _This reply was generated automatically._");
  await github.rest.issues.createComment({ ...repo, issue_number: issue.number, body: lines.join("\n") });
  await github.rest.issues.addLabels({ ...repo, issue_number: issue.number, labels: ["triaged"] }).catch(() => {});
  return `answered (${intent}, ${known} known host${known === 1 ? "" : "s"})`;
};
