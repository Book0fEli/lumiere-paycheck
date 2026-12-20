// Shared by every issue bot (grade disputes, seller tests, whole-host tests, triage, health). Dec 20 (v1.97.24).
//
// - config(): the tester's price caps, limits and paused networks, read from the API (GET /v1/bot-config) instead of
//   written into each bot and form. #54 read an old form that said $0.05 after the API had moved to $0.01 by default.
// - kindOf(): which bot an issue belongs to, so the triage bot leaves the others' issues alone.
// - commands(): "/retest" and "/status" in a comment, ignoring quoted text and code (a quoted "/retest" does nothing).
// - upsertStatus(): one status comment per issue, edited in place as things move along.
// - duplicates(): open issues of the same kind that already cover these endpoints.
const API = process.env.PAYCHECK_URL || "https://lumierepaycheck.org";

const isBotUser = (u) => !!u && (u.type === "Bot" || /\[bot\]$/.test(u.login || ""));
const isOwner = (repo, login) => String(login || "").toLowerCase() === String(repo.owner || "").toLowerCase();
const hasLabel = (issue, name) => (issue.labels || []).some(l => (l.name || l) === name);
const short = (url) => String(url).replace(/^https?:\/\//, "");
const utc = (iso) => String(iso || "").slice(0, 16).replace("T", " ") + " UTC";

// Used when the API can't be reached: the values as of v1.97.24.
const DEFAULT_CONFIG = {
  testerPays: { standardUsd: 0.01, qualifiedUsd: 0.05,
    text: "Our tester pays up to $0.01 per call on its own, and up to $0.05 for endpoints that agents look up through Lumière PayCheck or that real payments settle to. Above that, a seller can fund a test at their own price; our tester pays the endpoint with it, so the money goes back to the seller's payout wallet." },
  disputes: { maxUrls: 10, retestEveryHours: 24, strikes: 2 },
  paused: { base: false, solana: false, keeta: false },
  links: { sellerDocs: `${API}/docs/sellers`, fundedTests: `${API}/docs/sellers#6-seller-funded-tests`, disputes: `${API}/docs/sellers#5-if-you-think-a-grade-is-wrong`,
           receipts: `${API}/v1/test-receipts?url=`, endpointPage: `${API}/e?url=` },
};
let cached = null;
async function config(fetchImpl = fetch) {
  if (cached) return cached;
  try {
    const r = await fetchImpl(`${API}/v1/bot-config`, { headers: { accept: "application/json" } });
    const j = r.ok ? await r.json() : null;
    cached = j && j.testerPays ? { ...DEFAULT_CONFIG, ...j } : DEFAULT_CONFIG;
  } catch { cached = DEFAULT_CONFIG; }
  return cached;
}
config.reset = () => { cached = null; };

const networkName = (n) => { const v = String(n || "").toLowerCase(); return v.startsWith("solana") ? "Solana" : v.startsWith("keeta") ? "Keeta" : v.startsWith("eip155:8453") || v === "base" ? "Base" : v.startsWith("eip155:") ? "this EVM network" : "this network"; };

// Which bot an issue belongs to. Titles first (the forms set them), then labels.
function kindOf(issue) {
  const t = String(issue.title || "");
  if (/^grade dispute/i.test(t) || hasLabel(issue, "grade-dispute")) return "dispute";
  if (/^bulk test/i.test(t) || hasLabel(issue, "bulk-test")) return "bulk";
  if (/^seller test/i.test(t) || hasLabel(issue, "seller-test")) return "seller-test";
  if (/^bot health/i.test(t) || hasLabel(issue, "bot-health")) return "health";
  if (hasLabel(issue, "bug")) return "bug";
  if (hasLabel(issue, "enhancement")) return "feature";
  // An issue opened without the form but with an "Endpoint URL" heading is answered as a dispute (grade-dispute.js);
  // found by the replay tests: #7 got both the dispute reply and the triage reply.
  if (/###\s*Endpoint URL/i.test(issue.body || "")) return "dispute";
  return null;
}

// "/retest" or "/status" at the start of a line, outside quotes (> ...), fenced code and inline code.
function commands(text) {
  const plain = String(text || "")
    .replace(/```[\s\S]*?```/g, "\n").replace(/~~~[\s\S]*?~~~/g, "\n")
    .split("\n").filter(l => !/^\s*>/.test(l)).join("\n")
    .replace(/`[^`\n]*`/g, "");
  const out = new Set();
  for (const m of plain.matchAll(/^[ \t]*\/(retest|re-test|status)\b/gim)) out.add(m[1].toLowerCase().replace("re-test", "retest"));
  return out;
}

// Can this person use the commands? The issue's author, or the repo owner.
const mayCommand = (repo, issue, user) => !!user && !isBotUser(user) && (isOwner(repo, user.login) || user.login === (issue.user && issue.user.login));

const STATUS_MARK = "<!-- paycheck-status -->";
const hash = (t) => { let h = 5381; for (const ch of String(t)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); };
async function listComments(github, repo, n) {
  return github.paginate(github.rest.issues.listComments, { ...repo, issue_number: n, per_page: 100 });
}
// One status comment per issue: edited in place (no new notification), created the first time.
async function upsertStatus({ github, repo, n, body, comments }) {
  const all = comments || await listComments(github, repo, n);
  const mine = all.find(c => isBotUser(c.user) && String(c.body || "").includes(STATUS_MARK));
  // Only edited when what it says changes (the time in it would otherwise change on every sweep).
  const sig = `<!-- sig:${hash(body)} -->`;
  if (mine && String(mine.body || "").includes(sig)) return "unchanged";
  const text = `${STATUS_MARK}${sig}\n**Status** (updated ${utc(new Date().toISOString())})\n\n${body}\n\n_This status is updated automatically. Comment \`/status\` for a fresh check, or \`/retest\` after you've fixed something._`;
  if (mine) { await github.rest.issues.updateComment({ ...repo, comment_id: mine.id, body: text }); return "updated"; }
  await github.rest.issues.createComment({ ...repo, issue_number: n, body: text });
  return "created";
}
const isStatus = (c) => String(c.body || "").includes(STATUS_MARK);

// Open issues of the same kind (other than this one) that already cover these URLs: [{ number, urls }].
async function duplicates({ github, repo, issue, kind, urls, urlsOf }) {
  if (!urls.length) return [];
  const open = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 });
  const want = new Set(urls.map(u => u.toLowerCase().replace(/\/+$/, "")));
  const out = [];
  for (const o of open) {
    if (o.pull_request || o.number === issue.number || o.number > issue.number || kindOf(o) !== kind) continue;
    const theirs = urlsOf(o).map(u => u.toLowerCase().replace(/\/+$/, "")).filter(u => want.has(u));
    if (theirs.length) out.push({ number: o.number, urls: theirs });
  }
  return out;
}

// Evidence links for one endpoint: its page and its signed paid-test receipts.
const evidence = (cfg, url, j = {}) => `[endpoint page](${j.page || cfg.links.endpointPage + encodeURIComponent(url)}) · [signed test receipts](${j.receipts || cfg.links.receipts + encodeURIComponent(url)})`;

module.exports = { API, config, DEFAULT_CONFIG, isBotUser, isOwner, hasLabel, short, utc, networkName, kindOf, commands, mayCommand,
  STATUS_MARK, isStatus, listComments, upsertStatus, duplicates, evidence };
