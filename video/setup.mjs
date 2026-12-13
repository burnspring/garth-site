// Make the demo data the tour films, on a fresh demo Garth (README.md), and
// print the GARTH_PROJECT to capture with. Run with Chrome on :9222 (the
// agent turns for sam and lena are driven through it, like the take):
//
//   LOCAL_ADMIN_PASS=... node setup.mjs
//
// LOCAL_ADMIN_PASS is what `garth local-admin enable` printed for the demo
// data directory. TOFT_URL (default https://trytoft.dev) is the install the
// session deploys to; the project orders-service is linked to an app of that
// name there.
import { connect, sleep } from "./cdp.mjs";

const G = (process.env.GARTH_URL ?? "http://127.0.0.1:8094").replace(/\/$/, "");
const TOFT_URL = process.env.TOFT_URL ?? "https://trytoft.dev";
const TOFT_NAME = process.env.TOFT_NAME ?? "Toft Playground";
const PASS = process.env.LOCAL_ADMIN_PASS;
if (!PASS) { console.error("set LOCAL_ADMIN_PASS to what `garth local-admin enable` printed"); process.exit(2); }

// A tiny cookie-keeping client per person.
function client() {
  let cookie = "";
  return async (method, path, body) => {
    const r = await fetch(G + path, {
      method,
      headers: { "Content-Type": "application/json", Origin: G, ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    const set = r.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = [...new Map([...cookie.split("; ").filter(Boolean), ...set.map((c) => c.split(";")[0])].map((c) => [c.split("=")[0], c])).values()].join("; ");
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
}

const people = [
  { username: "maya.chen", admin: true, budget: 50 },
  { username: "sam.okafor", admin: false, budget: 30 },
  { username: "lena.ortiz", admin: false, budget: 30 },
];

// Each person signs in once (development sign-in; who-can-join is open on a fresh install).
const as = {};
for (const p of people) {
  as[p.username] = client();
  await as[p.username]("POST", "/api/login", { username: p.username });
}

// The local administrator makes maya an administrator; then maya does the rest.
const admin = client();
await admin("POST", "/api/auth/local/login", { username: "admin", password: PASS });
await admin("PATCH", "/api/admin/users/maya.chen", { admin: true });
const maya = as["maya.chen"];
for (const p of people) await maya("PATCH", `/api/admin/users/${p.username}`, { budget: p.budget });

// The model the agent runs, on this account's Bedrock.
const models = await maya("GET", "/api/admin/models");
if (!models.some((m) => m.id.includes("claude-haiku-4-5"))) {
  await maya("POST", "/api/admin/models", {
    id: "us.anthropic.claude-haiku-4-5-20251001-v1:0", label: "Claude Haiku 4.5", provider: "Amazon Bedrock",
    enabled: true, is_default: true, input_per_mtok: 1, output_per_mtok: 5, cache_read_per_mtok: 0.1, cache_write_per_mtok: 1.25, groups: [],
  });
}

// The Toft install sessions deploy to.
let installs = await maya("GET", "/api/admin/toft");
if (!installs.some((t) => t.url === TOFT_URL)) installs = await maya("POST", "/api/admin/toft", { name: TOFT_NAME, url: TOFT_URL });
const install = installs.find((t) => t.url === TOFT_URL);

// The projects, from the starters.
const projects = [
  { owner: "maya.chen", name: "orders-service", starter: "python", members: [{ username: "sam.okafor", role: "editor" }, { username: "lena.ortiz", role: "editor" }] },
  { owner: "sam.okafor", name: "billing-dashboard", starter: "node", members: [{ username: "maya.chen", role: "editor" }] },
  { owner: "lena.ortiz", name: "inventory-sync", starter: "go", members: [{ username: "maya.chen", role: "viewer" }] },
  { owner: "maya.chen", name: "forecast-api", starter: "r", members: [] },
];
const ids = {};
for (const p of projects) {
  const made = await as[p.owner]("POST", "/api/projects", { name: p.name, starter: p.starter, members: p.members });
  ids[p.name] = made.id;
}
await maya("POST", `/api/projects/${ids["orders-service"]}/toft-apps`, { install_id: install.id, app: "orders-service" });

// A short real session each for sam and lena, so Costs has spend and Live
// sessions isn't empty. Driven through Chrome, as a person would.
const c = await connect();
await c.send("Page.enable");
const go = async (u, w = 3000) => { await c.send("Page.navigate", { url: u }); await sleep(w); };
const js = (s) => c.evalJS(s);
async function turn(who, project, prompt) {
  await go(G + "/login", 1500);
  await js(`fetch('/api/logout',{method:'POST',credentials:'include'}).then(() => fetch('/api/login',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:${JSON.stringify(who)}})})).then(r=>r.status)`);
  await go(G + `/projects/${ids[project]}`, 4000);
  await js(`[...document.querySelectorAll("button")].find(b => /Start a session|Resume|Open session/.test(b.textContent))?.click()`);
  for (let i = 0; i < 180 && !(await js(`(() => { const t = document.querySelector('textarea[aria-label="Message the agent"]'); return !!t && !t.disabled; })()`)); i++) await sleep(1000);
  await js(`(() => { const e = document.querySelector('textarea[aria-label="Message the agent"]'); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set; set.call(e, ${JSON.stringify(prompt)}); e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(500);
  await js(`document.querySelector('button[aria-label="Send"]')?.click()`);
  await sleep(3000);
  for (let i = 0; i < 240 && (await js(`!!document.querySelector('button[aria-label="Steer"]')`)); i++) await sleep(1000);
  console.log(who, "turn done on", project);
}
await turn("sam.okafor", "billing-dashboard", "Read the code and tell me in two sentences what this app does.");
await turn("lena.ortiz", "inventory-sync", "Read the code and tell me in two sentences what this app does.");
// Leave Chrome signed in as maya, for the take.
await go(G + "/login", 1500);
await js(`fetch('/api/logout',{method:'POST',credentials:'include'})`);

console.log(`GARTH_PROJECT=${ids["orders-service"]}`);
process.exit(0);
