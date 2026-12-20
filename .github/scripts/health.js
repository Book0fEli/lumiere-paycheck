// Bot health, every 2 hours. Dec 20 (v1.97.24). Instead of the maintainer checking issues by hand, one "Bot health"
// issue lists anything stuck, and mentions the maintainer so GitHub emails them:
//   - an issue one of the bots owns with no bot reply after 2 hours (a run that failed or was cancelled)
//   - a dispute held ("blocked") for more than 3 days
//   - an issue no bot owns with no reply from the maintainer after 24 hours
//   - workflow runs that failed in the last 24 hours
//   - paid tests paused on a network (tester wallet below its reserve), or the API unreachable
// New problems get a comment (a fresh notification); when everything clears, the issue is closed.
const C = require("./common.js");
const { API } = C;
const TITLE = "Bot health";

async function problems({ github, repo, fetchImpl, now }) {
  const out = [];
  const open = (await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 })).filter(i => !i.pull_request);
  for (const i of open) {
    const kind = C.kindOf(i);
    if (kind === "health") continue;
    const age = now - Date.parse(i.created_at);
    if (age < 2 * 3600_000) continue;
    const comments = await C.listComments(github, repo, i.number);
    const bot = comments.filter(c => C.isBotUser(c.user));
    const owner = comments.some(c => C.isOwner(repo, c.user && c.user.login));
    if (["dispute", "seller-test", "bulk"].includes(kind) && !bot.length)
      out.push({ key: `unanswered-${i.number}`, text: `#${i.number} (${kind}) has had no bot reply for ${Math.round(age / 3600_000)} hours. Run its workflow from the Actions tab, or check the last run's log.` });
    if (C.hasLabel(i, "grade-dispute:blocked")) {
      const held = bot.filter(c => /can't run yet|is waiting|can't run\./.test(c.body || "")).pop();
      if (held && now - Date.parse(held.created_at) > 3 * 86400_000) out.push({ key: `blocked-${i.number}`, text: `#${i.number}: a re-test has been held for ${Math.round((now - Date.parse(held.created_at)) / 86400_000)} days (see the bot's last note there).` });
    }
    if ((kind === null || kind === "bug" || kind === "feature") && !C.isOwner(repo, i.user && i.user.login) && !owner && age > 24 * 3600_000)
      out.push({ key: `waiting-${i.number}`, text: `#${i.number} "${String(i.title).slice(0, 70)}" has had no reply from you for ${Math.round(age / 86400_000) || 1} day(s).` });
  }
  try {
    const since = new Date(now - 24 * 3600_000).toISOString().slice(0, 19) + "Z";
    const runs = await github.rest.actions.listWorkflowRunsForRepo({ ...repo, status: "failure", created: `>=${since}`, per_page: 50 });
    const byName = {};
    for (const r of runs.data.workflow_runs || []) (byName[r.name] = byName[r.name] || []).push(r);
    for (const [name, rs] of Object.entries(byName)) out.push({ key: `failed-${name.replace(/[^a-z0-9]+/gi, "-")}`, text: `"${name}" failed ${rs.length} time${rs.length === 1 ? "" : "s"} in the last 24 hours (latest: ${rs[0].html_url}).` });
  } catch { /* needs actions: read; skipped if not granted */ }
  try {
    const r = await fetchImpl(`${API}/v1/bot-config`, { headers: { accept: "application/json" } });
    if (!r.ok) out.push({ key: "api", text: `The PayCheck API answered ${r.status} to ${API}/v1/bot-config.` });
    else {
      const j = await r.json();
      for (const [net, paused] of Object.entries(j.paused || {})) if (paused) out.push({ key: `paused-${net}`, text: `Paid tests on ${net[0].toUpperCase() + net.slice(1)} are paused: the tester wallet is below its reserve. Disputes and automatic tests on ${net[0].toUpperCase() + net.slice(1)} wait until it's topped up.` });
    }
  } catch { out.push({ key: "api", text: `The PayCheck API couldn't be reached (${API}/v1/bot-config).` }); }
  return out;
}

exports.problems = problems;
exports.sweep = async ({ github, context, fetchImpl = fetch, now = Date.now() }) => {
  const repo = context.repo;
  const found = await problems({ github, repo, fetchImpl, now });
  const open = (await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", per_page: 100 })).find(i => !i.pull_request && C.kindOf(i) === "health");
  const keys = (t) => new Set([...String(t || "").matchAll(/<!-- p:([^ ]+) -->/g)].map(m => m[1]));
  const body = (list) => [`@${repo.owner} the issue bots need a look:`, "", ...list.map(p => `- ${p.text} <!-- p:${p.key} -->`), "",
    `_Checked ${C.utc(new Date(now).toISOString())}. This issue updates every 2 hours and closes itself when everything is clear._`].join("\n");
  if (!found.length) {
    if (open) {
      await github.rest.issues.createComment({ ...repo, issue_number: open.number, body: "✅ All clear now. Closing." });
      await github.rest.issues.update({ ...repo, issue_number: open.number, state: "closed", state_reason: "completed" });
      return "all clear (closed)";
    }
    return "all clear";
  }
  if (!open) {
    await github.rest.issues.create({ ...repo, title: TITLE, body: body(found), labels: ["bot-health"] });
    return `opened (${found.length})`;
  }
  const before = keys(open.body);
  const fresh = found.filter(p => !before.has(p.key));
  await github.rest.issues.update({ ...repo, issue_number: open.number, body: body(found) });
  if (fresh.length) await github.rest.issues.createComment({ ...repo, issue_number: open.number, body: [`@${repo.owner} new since the last check:`, "", ...fresh.map(p => `- ${p.text}`)].join("\n") });
  return `updated (${found.length}, ${fresh.length} new)`;
};
