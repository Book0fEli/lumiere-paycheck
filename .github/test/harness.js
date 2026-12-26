// A fake GitHub (issues, comments, labels, workflow runs) and a fake PayCheck API for the bot tests. No network.
const C = require("../scripts/common.js");

const OWNER = "Book0fEli";
function fakeGitHub({ issues = [], runs = [] } = {}) {
  let nextComment = 1e9, nextIssue = 1000;
  const store = new Map(issues.map(i => [i.number, { ...i, labels: (i.labels || []).map(l => ({ name: l.name || l })), comments: (i.comments || []).map(c => ({ ...c, id: c.id || nextComment++ })) }]));
  const log = [];
  const get = (n) => { const i = store.get(n); if (!i) throw Object.assign(new Error(`no issue ${n}`), { status: 404 }); return i; };
  const view = (i) => { const { comments, ...rest } = i; return { ...rest, comments: comments.length }; };
  const nowIso = () => new Date(github.clock()).toISOString();
  const bot = { login: "github-actions[bot]", type: "Bot" };
  const github = {
    clock: () => Date.now(),
    store, log,
    paginate: async (fn, args) => (await fn(args)).data,
    rest: {
      issues: {
        listComments: async ({ issue_number }) => ({ data: get(issue_number).comments.map(c => ({ ...c })) }),
        createComment: async ({ issue_number, body }) => { const c = { id: nextComment++, user: bot, body, created_at: nowIso() }; get(issue_number).comments.push(c); log.push({ op: "comment", n: issue_number, body }); return { data: c }; },
        updateComment: async ({ comment_id, body }) => { for (const i of store.values()) for (const c of i.comments) if (c.id === comment_id) { c.body = body; log.push({ op: "edit", n: i.number, body }); return { data: c }; } throw new Error("no comment"); },
        addLabels: async ({ issue_number, labels }) => { const i = get(issue_number); for (const l of labels) if (!i.labels.some(x => x.name === l)) i.labels.push({ name: l }); log.push({ op: "label+", n: issue_number, labels }); return { data: i.labels }; },
        removeLabel: async ({ issue_number, name }) => { const i = get(issue_number); const before = i.labels.length; i.labels = i.labels.filter(x => x.name !== name); if (before === i.labels.length) throw Object.assign(new Error("Label does not exist"), { status: 404 }); log.push({ op: "label-", n: issue_number, name }); return { data: i.labels }; },
        update: async ({ issue_number, state, state_reason, body, title }) => { const i = get(issue_number); if (state) i.state = state; if (state_reason) i.state_reason = state_reason; if (body !== undefined) i.body = body; if (title) i.title = title; log.push({ op: "update", n: issue_number, state, body }); return { data: view(i) }; },
        listForRepo: async ({ state = "open", labels } = {}) => ({ data: [...store.values()].filter(i => (state === "all" || i.state === state) && (!labels || labels.split(",").every(l => i.labels.some(x => x.name === l)))).sort((a, b) => b.number - a.number).map(view) }),
        create: async ({ title, body, labels = [] }) => { const n = nextIssue++; store.set(n, { number: n, title, body, state: "open", user: bot, labels: labels.map(name => ({ name })), created_at: nowIso(), comments: [] }); log.push({ op: "create", n, title, body }); return { data: { number: n } }; },
      },
      actions: { listWorkflowRunsForRepo: async () => ({ data: { workflow_runs: runs } }) },
    },
  };
  return github;
}

// The fake API. `state` is per endpoint URL: { grade, score, monitored, pending, request, lastPaidTest, blocked, ... }.
function fakeApi(state = {}, opts = {}) {
  const calls = [];
  const cfg = { version: "test", testerPays: C.DEFAULT_CONFIG.testerPays, disputes: C.DEFAULT_CONFIG.disputes, paused: { base: false, solana: false, keeta: false, ...(opts.paused || {}) }, links: C.DEFAULT_CONFIG.links };
  const ep = (url) => state[url] || (opts.defaultMonitored === false ? null : (state[url] = { grade: "C", score: 74 }));
  const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  const now = () => (opts.clock ? opts.clock() : Date.now());
  async function fetchImpl(u, init = {}) {
    const url = new URL(u);
    calls.push({ method: init.method || "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), body: init.body ? JSON.parse(init.body) : undefined });
    if (opts.down) throw new Error("ECONNREFUSED");
    const p = url.pathname;
    if (p === "/v1/bot-config") return res(200, cfg);
    if (p === "/v1/dispute") {
      const target = init.method === "POST" ? JSON.parse(init.body).url : url.searchParams.get("url");
      const e = ep(target);
      if (!e || e.monitored === false) return res(404, { error: "not_monitored" });
      const base = { url: target, grade: e.grade, score: e.score, verdict: e.grade === "A" ? "proceed" : "caution", uptimePct: 99, delivery: e.delivery || "unverified", page: `https://lumierepaycheck.org/e?url=${encodeURIComponent(target)}`,
        receipts: `https://lumierepaycheck.org/v1/test-receipts?url=${encodeURIComponent(target)}`, network: e.network || "eip155:8453", networkPaused: !!e.networkPaused, ...(e.listingPrice ? { listingPrice: e.listingPrice } : {}) };
      const next = e.request && Date.parse(e.request.requestedAt) + 24 * 3600_000 > now() ? new Date(Date.parse(e.request.requestedAt) + 24 * 3600_000).toISOString() : null;
      if (init.method === "POST") {
        if (e.retestNeeded === false) return res(200, { ...base, queued: false, retestNeeded: false, why: "passing", note: "It already passed our paid test." });
        if (next || e.pending) return res(200, { ...base, queued: false, note: "already requested", nextRetestAt: next });
        e.request = { requestedAt: new Date(now()).toISOString(), doneAt: null }; e.pending = true;
        return res(200, { ...base, queued: true, paused: !!e.networkPaused, nextRetestAt: new Date(now() + 24 * 3600_000).toISOString() });
      }
      return res(200, { ...base, request: e.request || null, pending: !!e.pending, lastPaidTest: e.lastPaidTest || null, ...(e.lastSkip ? { lastSkip: e.lastSkip } : {}), ...(e.hold ? { hold: e.hold } : {}), ...(e.held ? { held: e.held } : {}), done: !!(e.request && e.request.doneAt) && !e.pending, ...(e.blocked ? { blocked: e.blocked } : {}), nextRetestAt: next, listingCapped: false });
    }
    if (p === "/v1/seller-test/quote") {
      const target = url.searchParams.get("url"); const e = ep(target);
      if (!e || e.monitored === false) return res(404, { eligible: false, reason: "not_monitored: not in our catalog" });
      if (e.sellerQuote) return res(200, { url: target, ...e.sellerQuote });
      return res(200, { eligible: true, url: target, amount: "100000", price: "$0.10", network: "eip155:8453", why: "above_cap", payUrl: `https://lumierepaycheck.org/v1/seller-test?url=${encodeURIComponent(target)}`, ...(e.listingPrice ? { listingPrice: e.listingPrice } : {}) });
    }
    if (p === "/v1/seller-tests") return res(200, { tests: (opts.sellerTests || {})[url.searchParams.get("issue")] || [] });
    if (p === "/v1/seller-test/bulk/quote") {
      const host = url.searchParams.get("host"), q = (opts.bulk || {})[host];
      if (!q) return res(404, { error: "not_monitored", reason: `not_monitored: no endpoints on ${host} are in our catalog.` });
      const skip = (url.searchParams.get("skip") || "").split(",").filter(Boolean);
      const items = q.items.filter(i => !skip.includes(i.url));
      const total = items.reduce((a, i) => a + Number(i.price.slice(1)), 0);
      return res(200, { quote: "sbq_test", host, endpoints: items.length, price: `$${total.toFixed(2)}`, network: "eip155:8453", expiresAt: new Date(now() + 3600_000).toISOString(), items, excluded: q.excluded || [], listingPrices: q.listingPrices || [], payUrl: "https://lumierepaycheck.org/v1/seller-test/bulk?quote=sbq_test", payWith: "USDC on Base" });
    }
    if (p.startsWith("/v1/sellers/")) {
      const host = decodeURIComponent(p.slice("/v1/sellers/".length)), s = (opts.sellers || {})[host];
      return s ? res(200, { host, ...s }) : res(404, { error: "not_found" });
    }
    if (p === "/v1/score") return res(200, { grade: "A", score: 99, verdict: "proceed" });
    return res(404, { error: "unknown route in fake API", path: p });
  }
  fetchImpl.calls = calls; fetchImpl.state = state;
  return fetchImpl;
}

const repo = { owner: OWNER, repo: "lumiere-paycheck" };
const ctx = (payload, eventName = "issues") => ({ repo, payload, eventName });
const user = (login) => ({ login, type: "User" });
module.exports = { fakeGitHub, fakeApi, repo, ctx, user, OWNER };
