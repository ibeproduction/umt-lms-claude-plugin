// UMT LMS Helper (unofficial): a local, read-only MCP server over stdio.
// No dependencies. Sends data only to https://lms.umt.edu.pk.
import { createInterface } from "node:readline";
import { mkdir, writeFile } from "node:fs/promises";
import { join, extname, basename } from "node:path";
import { homedir } from "node:os";

// Fixed on purpose: credentials are only ever sent to this host.
const BASE = "https://lms.umt.edu.pk";
const MAX_FILE = 100 * 1024 * 1024;
const cfg = (k) => { const v = (process.env[k] || "").trim(); return v.startsWith("${") ? "" : v; };

let token = "", me = null;

async function post(path, params) {
  let r;
  try {
    r = await fetch(BASE + path, { method: "POST", body: new URLSearchParams(params), redirect: "error", signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(`Could not reach ${BASE} (${e.name === "TimeoutError" ? "timed out" : "network error or unexpected redirect"}). Check that the LMS opens in a browser, then try again.`);
  }
  if (!r.ok) throw new Error(`The LMS answered with HTTP ${r.status}. It may be down or blocking app access.`);
  try { return await r.json(); } catch { throw new Error("The LMS did not return app data. It may be in maintenance, or app access may be switched off by the university."); }
}

async function getToken() {
  if (token) return token;
  if (cfg("UMT_TOKEN")) return (token = cfg("UMT_TOKEN"));
  const username = cfg("UMT_USERNAME"), password = process.env.UMT_PASSWORD || "";
  if (!username || !password || password.startsWith("${user_config")) throw new Error("No sign-in is set. Open the settings for UMT LMS Helper and enter your UMT LMS username and password, or a mobile web service key.");
  const d = await post("/login/token.php", { username, password, service: "moodle_mobile_app" });
  if (!d.token) throw new Error(`UMT LMS sign-in failed: ${d.error || "no reason given"}. Check the details in the UMT LMS Helper settings. If they work on the website, the university may have app access switched off.`);
  return (token = d.token);
}

function flat(obj, pre = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = pre ? `${pre}[${k}]` : k;
    if (v !== null && typeof v === "object") flat(v, key, out); else if (v !== undefined) out[key] = String(v);
  }
  return out;
}

async function ws(fn, args = {}, retry = true) {
  const d = await post("/webservice/rest/server.php", { ...flat(args), wstoken: await getToken(), wsfunction: fn, moodlewsrestformat: "json" });
  if (d && d.exception) {
    if (d.errorcode === "invalidtoken") {
      token = ""; me = null;
      if (retry && !cfg("UMT_TOKEN")) return ws(fn, args, false);
      throw new Error("The LMS key is invalid or expired. Enter a new one in the UMT LMS Helper settings.");
    }
    throw new Error(`UMT LMS refused ${fn}: ${d.message || d.errorcode}`);
  }
  return d;
}
const user = async () => (me ??= await ws("core_webservice_get_site_info"));

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', bull: "*", hellip: "..." };
const cp = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const text = (h, max = 4000) => {
  const s = String(h ?? "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<[^>]+>/g, "")
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => cp(parseInt(n, x ? 16 : 10))).replace(/&(\w+);/g, (m, n) => ENT[n] ?? m)
    .replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  return s.length > max ? s.slice(0, max) + " ...[cut]" : s;
};
const when = (t) => (t ? new Date(t * 1000).toLocaleString("en-GB", { timeZone: "Asia/Karachi", weekday: "short", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " PKT" : null);
const files = (a) => (a || []).filter((f) => f.fileurl).map((f) => ({ name: f.filename, size_kb: Math.round((f.filesize || 0) / 1024), url: f.fileurl }));

const VERSION = "1.0.0";
const id = { type: "integer", minimum: 1 };
const tools = new Map();
function tool(name, title, description, properties, run, readOnly = true) {
  const required = Object.keys(properties).filter((k) => !("default" in properties[k]));
  const inputSchema = { type: "object", properties, required, additionalProperties: false };
  tools.set(name, { run, properties, spec: { name, title, description, inputSchema, annotations: { title, readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: true } } });
}

function checkArgs(properties, args) {
  const out = {};
  for (const k of Object.keys(args)) if (!Object.hasOwn(properties, k)) throw new Error(`Unknown input "${k}".`);
  for (const [k, p] of Object.entries(properties)) {
    const v = args[k] ?? p.default;
    if (v === undefined) throw new Error(`"${k}" is required.`);
    if (p.type === "integer" ? !Number.isSafeInteger(v) : typeof v !== p.type) throw new Error(`"${k}" must be of type ${p.type}.`);
    if (v < p.minimum || v > p.maximum) throw new Error(`"${k}" must be ${p.minimum} or more${p.maximum ? ` and at most ${p.maximum}` : ""}.`);
    out[k] = v;
  }
  return out;
}

tool("check_connection", "Check LMS connection", "Checks sign-in to UMT LMS and returns the signed-in student's name and which features the university allows.", {}, async () => {
  const s = await user(), on = new Set((s.functions || []).map((f) => f.name));
  const has = (f) => on.has(f);
  return { signed_in_as: s.fullname, site: s.sitename, lms_release: s.release, available: { courses: has("core_enrol_get_users_courses"), contents: has("core_course_get_contents"), deadlines: has("core_calendar_get_action_events_by_timesort"), assignments: has("mod_assign_get_assignments"), grades: has("gradereport_user_get_grade_items"), announcements: has("mod_forum_get_forum_discussions"), files: !!s.downloadfiles } };
});

tool("list_courses", "List my courses", "Lists the courses the student is enrolled in, with the course IDs other tools need.", { include_past: { type: "boolean", default: false, description: "Also include courses whose end date has passed" } }, async ({ include_past }) => {
  const now = Date.now() / 1000, all = await ws("core_enrol_get_users_courses", { userid: (await user()).userid });
  return all.filter((c) => include_past || !c.enddate || c.enddate > now).map((c) => ({ id: c.id, name: text(c.fullname), code: c.shortname, progress_percent: c.progress == null ? null : Math.round(c.progress), starts: when(c.startdate), ends: when(c.enddate) }));
});

tool("get_course_contents", "Get course contents", "Returns the sections, activities and file links of one course.", { course_id: id }, async ({ course_id }) =>
  (await ws("core_course_get_contents", { courseid: course_id })).map((s) => ({ section: text(s.name), summary: text(s.summary, 500) || undefined, items: (s.modules || []).map((m) => ({ name: text(m.name), type: m.modname, link: m.url, files: files(m.contents) })) })).filter((s) => s.items.length || s.summary));

tool("list_deadlines", "List upcoming deadlines", "Lists assignments, quizzes and other activities due within a number of days, soonest first, in Pakistan time.", { days: { type: "integer", minimum: 1, maximum: 180, default: 14 } }, async ({ days }) => {
  const now = Math.floor(Date.now() / 1000);
  const d = await ws("core_calendar_get_action_events_by_timesort", { timesortfrom: now, timesortto: now + days * 86400, limitnum: 50 });
  const ev = d.events || [];
  return { deadlines: ev.map((e) => ({ name: text(e.name), type: e.modulename, course: text(e.course?.fullname), due: when(e.timesort), link: e.url })), note: ev.length === 50 ? "Only the first 50 are shown; ask for fewer days." : undefined };
});

tool("list_assignments", "List assignments", "Returns the assignments of one course: instructions, due and cut-off dates, and attached files.", { course_id: id }, async ({ course_id }) => {
  const d = await ws("mod_assign_get_assignments", { courseids: [course_id] });
  return (d.courses || []).flatMap((c) => c.assignments).map((a) => ({ id: a.id, name: text(a.name), instructions: text(a.intro), due: when(a.duedate), cutoff: when(a.cutoffdate), files: files(a.introattachments) }));
});

tool("get_submission_status", "Get submission status", "Returns whether the student has submitted one assignment, and its grade and feedback if released.", { assignment_id: id }, async ({ assignment_id }) => {
  const d = await ws("mod_assign_get_submission_status", { assignid: assignment_id });
  const s = d.lastattempt?.submission ?? d.lastattempt?.teamsubmission, f = d.feedback;
  return { status: s?.status ?? "none", last_changed: when(s?.timemodified), grading_status: d.lastattempt?.gradingstatus, extension_until: when(d.lastattempt?.extensionduedate), grade: f ? text(f.gradefordisplay) : null, comments: (f?.plugins || []).flatMap((p) => p.editorfields || []).map((e) => text(e.text)).filter(Boolean) };
});

tool("get_grades", "Get course grades", "Returns the student's own grade items for one course.", { course_id: id }, async ({ course_id }) => {
  const d = await ws("gradereport_user_get_grade_items", { courseid: course_id, userid: (await user()).userid });
  return (d.usergrades?.[0]?.gradeitems || []).map((g) => ({ item: g.itemtype === "course" ? "Course total" : text(g.itemname) || g.itemtype, grade: text(g.gradeformatted), out_of: g.grademax, percent: text(g.percentageformatted), feedback: text(g.feedback, 1000) || undefined }));
});

tool("list_announcements", "List announcements", "Returns recent announcements posted in one course.", { course_id: id, limit: { type: "integer", minimum: 1, maximum: 20, default: 5 } }, async ({ course_id, limit }) => {
  const news = (await ws("mod_forum_get_forums_by_courses", { courseids: [course_id] })).filter((f) => f.type === "news"), out = [];
  for (const f of news) for (const p of (await ws("mod_forum_get_forum_discussions", { forumid: f.id, perpage: limit })).discussions || []) out.push({ subject: text(p.subject || p.name), by: p.userfullname, posted: when(p.created), message: text(p.message, 3000), files: files(p.attachments) });
  return out.slice(0, limit);
});

tool("download_course_file", "Download course file", "Saves one course file (slides, PDF, handout) to the student's chosen download folder. Never overwrites an existing file.", { file_url: { type: "string", description: "A file url returned by another tool of this plugin" } }, async ({ file_url }) => {
  if (!URL.canParse(file_url)) throw new Error("That is not a valid file link.");
  const u = new URL(file_url);
  if (u.origin !== BASE || !/^\/(webservice\/)?pluginfile\.php\//.test(u.pathname) || u.username) throw new Error("Only file links from lms.umt.edu.pk returned by this plugin can be downloaded.");
  if (!u.pathname.startsWith("/webservice/")) u.pathname = "/webservice" + u.pathname;
  const body = new URLSearchParams({ token: await getToken() });
  let r;
  try { r = await fetch(u, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(180000) }); } catch { throw new Error("The download failed or timed out."); }
  if (!r.ok) throw new Error(`The LMS answered with HTTP ${r.status} for this file.`);
  if (Number(r.headers.get("content-length")) > MAX_FILE) throw new Error("This file is over 100 MB. Download it from the website.");
  const parts = []; let n = 0;
  for await (const c of r.body) { n += c.length; if (n > MAX_FILE) throw new Error("This file is over 100 MB. Download it from the website."); parts.push(c); }
  const buf = Buffer.concat(parts);
  if ((r.headers.get("content-type") || "").includes("json") && !u.pathname.endsWith(".json")) { let m; try { m = JSON.parse(buf); } catch {} if (m?.error || m?.exception) throw new Error(`The LMS refused this file: ${m.error || m.message}`); }
  let raw; try { raw = decodeURIComponent(u.pathname.split("/").pop()); } catch { raw = "file"; }
  const name = raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^\.+|[. ]+$/g, "").slice(-150) || "file";
  const dir = cfg("UMT_DOWNLOAD_DIR") || join(homedir(), "Downloads");
  await mkdir(dir, { recursive: true });
  const ext = extname(name), stem = basename(name, ext);
  for (let i = 0; i < 100; i++) {
    const p = join(dir, i ? `${stem} (${i})${ext}` : name);
    try { await writeFile(p, buf, { flag: "wx" }); return { saved_to: p, size_kb: Math.round(n / 1024) }; } catch (e) { if (e.code !== "EEXIST") throw new Error(`Could not save the file: ${e.code}`); }
  }
  throw new Error("Too many copies of this file already exist.");
}, false);

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");

async function handle(method, params = {}) {
  if (method === "initialize") return { protocolVersion: ["2025-06-18", "2025-03-26", "2024-11-05"].includes(params.protocolVersion) ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "umt-lms-unofficial", version: VERSION } };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: [...tools.values()].map((t) => t.spec) };
  if (method === "tools/call") {
    const t = tools.get(params.name);
    if (!t) throw Object.assign(new Error("Unknown tool"), { code: -32602 });
    try { return { content: [{ type: "text", text: JSON.stringify(await t.run(checkArgs(t.properties, params.arguments || {})), null, 1) }] }; }
    catch (e) { return { isError: true, content: [{ type: "text", text: e.message }] }; }
  }
  throw Object.assign(new Error("Method not found"), { code: -32601 });
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
  if (m?.id === undefined || !m.method) return;
  try { send({ id: m.id, result: await handle(m.method, m.params) }); }
  catch (e) { send({ id: m.id, error: { code: e.code || -32603, message: e.message } }); }
});
