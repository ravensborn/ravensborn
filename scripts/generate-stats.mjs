// Generates assets for the profile README from the GitHub GraphQL API.
// Needs a token that can see the user's private repositories so that private
// contributions are counted. Usage: GH_TOKEN=... node scripts/generate-stats.mjs <outdir>
import { writeFileSync, mkdirSync } from "node:fs";

const USER = "ravensborn";
const OUT = process.argv[2] || "dist";
const TOKEN = process.env.GH_TOKEN;
const MOCK = process.env.MOCK === "1";

const C = {
  bg: "#0b1220", border: "#1f3a66", title: "#58a6ff", text: "#e6f1ff",
  muted: "#79c0ff", dim: "#8b9bb4", ring: "#1f3a66", accent: "#58a6ff",
};

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-stats" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL failed: ${res.status} ${JSON.stringify(json.errors || json)}`);
  return json.data;
}

const YEAR_QUERY = `
query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      totalRepositoriesWithContributedCommits
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

const BASE_QUERY = `
query($login: String!) {
  user(login: $login) {
    name
    createdAt
    pullRequests { totalCount }
    issues { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, orderBy: {field: STARGAZERS, direction: DESC}) {
      nodes { stargazerCount }
    }
  }
}`;

async function collect() {
  if (MOCK) return mockData();
  if (!TOKEN) throw new Error("GH_TOKEN is not set. Add a METRICS_TOKEN repository secret.");
  const base = (await gql(BASE_QUERY, { login: USER })).user;
  const created = new Date(base.createdAt);
  const now = new Date();
  const years = [];
  for (let y = created.getUTCFullYear(); y <= now.getUTCFullYear(); y++) {
    const from = new Date(Date.UTC(y, 0, 1));
    const to = new Date(Date.UTC(y, 11, 31, 23, 59, 59));
    years.push((await gql(YEAR_QUERY, { login: USER, from: from.toISOString(), to: to.toISOString() })).user.contributionsCollection);
  }
  const days = years.flatMap(c => c.contributionCalendar.weeks.flatMap(w => w.contributionDays))
    .filter(d => new Date(d.date) <= now)
    .sort((a, b) => a.date.localeCompare(b.date));
  const lastYear = years[years.length - 1];
  const sum = (k) => years.reduce((n, c) => n + c[k], 0);
  return {
    name: base.name || USER,
    commits: sum("totalCommitContributions") + sum("restrictedContributionsCount"),
    prs: base.pullRequests.totalCount,
    issues: base.issues.totalCount,
    reviews: sum("totalPullRequestReviewContributions"),
    reposLastYear: lastYear.totalRepositoriesWithContributedCommits,
    stars: base.repositories.nodes.reduce((n, r) => n + r.stargazerCount, 0),
    totalContributions: days.reduce((n, d) => n + d.contributionCount, 0),
    days,
    since: created,
  };
}

function mockData() {
  const days = [];
  const start = new Date(Date.UTC(2021, 0, 1));
  for (let d = new Date(start); d <= new Date(); d.setUTCDate(d.getUTCDate() + 1)) {
    days.push({ date: d.toISOString().slice(0, 10), contributionCount: Math.random() < 0.7 ? Math.floor(Math.random() * 9) + 1 : 0 });
  }
  return { name: "Yad", commits: 4312, prs: 211, issues: 58, reviews: 143, reposLastYear: 19, stars: 3,
    totalContributions: days.reduce((n, d) => n + d.contributionCount, 0), days, since: start };
}

function streaks(days) {
  let current = { len: 0, start: null, end: null };
  let longest = { len: 0, start: null, end: null };
  let run = { len: 0, start: null, end: null };
  for (const d of days) {
    if (d.contributionCount > 0) {
      if (run.len === 0) run.start = d.date;
      run.len++; run.end = d.date;
      if (run.len > longest.len) longest = { ...run };
    } else {
      run = { len: 0, start: null, end: null };
    }
  }
  // The current streak may continue through today even if today has no contributions yet.
  const today = days[days.length - 1];
  const yesterday = days[days.length - 2];
  if (today?.contributionCount > 0) current = { ...run };
  else if (yesterday?.contributionCount > 0) {
    let len = 0, start = null;
    for (let i = days.length - 2; i >= 0 && days[i].contributionCount > 0; i--) { len++; start = days[i].date; }
    current = { len, start, end: yesterday.date };
  }
  return { current, longest };
}

const fmtN = (n) => n.toLocaleString("en-US");
const fmtD = (iso) => iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const FONT = `font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"`;

function statsCard(d) {
  const W = 495, H = 195;
  const rows = [
    ["Total commits", d.commits],
    ["Contributions (all time)", d.totalContributions],
    ["Pull requests", d.prs],
    ["Issues", d.issues],
    ["Code reviews", d.reviews],
    ["Repos contributed to (last year)", d.reposLastYear],
  ];
  const lastYear = d.days.slice(-365).reduce((n, x) => n + x.contributionCount, 0);
  const r = 40, cx = 410, cy = 100, circ = 2 * Math.PI * r;
  const pct = Math.min(1, lastYear / 1000);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${FONT}>
  <rect width="${W}" height="${H}" rx="10" fill="${C.bg}" stroke="${C.border}"/>
  <text x="25" y="36" font-size="18" font-weight="600" fill="${C.title}">${esc(d.name)}'s GitHub stats</text>
  <g font-size="14" fill="${C.text}">
    ${rows.map(([label, value], i) => `
    <text x="25" y="${64 + i * 21}" font-weight="600">${esc(label)}:</text>
    <text x="320" y="${64 + i * 21}" text-anchor="end" font-weight="700">${fmtN(value)}</text>`).join("")}
  </g>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.ring}" stroke-width="7"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.accent}" stroke-width="7" stroke-linecap="round"
    stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}" transform="rotate(-90 ${cx} ${cy})">
    <animate attributeName="stroke-dashoffset" from="${circ}" to="${circ * (1 - pct)}" dur="1.2s" fill="freeze"/>
  </circle>
  <text x="${cx}" y="${cy + 2}" text-anchor="middle" font-size="18" font-weight="700" fill="${C.text}">${fmtN(lastYear)}</text>
  <text x="${cx}" y="${cy + 17}" text-anchor="middle" font-size="9" fill="${C.dim}">last 365 days</text>
  <text x="${W - 14}" y="${H - 10}" text-anchor="end" font-size="9" fill="${C.dim}">includes private contributions</text>
</svg>`;
}

function streakCard(d) {
  const W = 495, H = 195;
  const { current, longest } = streaks(d.days);
  const cols = [
    { title: fmtN(d.totalContributions), label: "Total contributions", sub: `${fmtD(d.since.toISOString().slice(0, 10))} - present` },
    { title: `${current.len}`, label: "Current streak", sub: current.len ? `${fmtD(current.start)} - ${fmtD(current.end)}` : "no active streak", ring: true },
    { title: fmtN(longest.len), label: "Longest streak", sub: longest.len ? `${fmtD(longest.start)} - ${fmtD(longest.end)}` : "" },
  ];
  const xs = [82, 247, 412];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${FONT}>
  <rect width="${W}" height="${H}" rx="10" fill="${C.bg}" stroke="${C.border}"/>
  <line x1="165" y1="30" x2="165" y2="165" stroke="${C.border}"/>
  <line x1="330" y1="30" x2="330" y2="165" stroke="${C.border}"/>
  ${cols.map((c, i) => `
  ${c.ring ? `<circle cx="${xs[i]}" cy="78" r="38" fill="none" stroke="${C.accent}" stroke-width="4"/>` : ""}
  <text x="${xs[i]}" y="${c.ring ? 86 : 84}" text-anchor="middle" font-size="${c.ring ? 26 : 28}" font-weight="700" fill="${C.text}">${esc(c.title)}</text>
  <text x="${xs[i]}" y="${c.ring ? 138 : 118}" text-anchor="middle" font-size="14" font-weight="600" fill="${C.title}">${esc(c.label)}</text>
  <text x="${xs[i]}" y="${c.ring ? 158 : 140}" text-anchor="middle" font-size="11" fill="${C.dim}">${esc(c.sub)}</text>`).join("")}
  <text x="${W - 14}" y="${H - 10}" text-anchor="end" font-size="9" fill="${C.dim}">includes private contributions</text>
</svg>`;
}

const data = await collect();
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/stats.svg`, statsCard(data));
writeFileSync(`${OUT}/streak.svg`, streakCard(data));
console.log(`wrote ${OUT}/stats.svg and ${OUT}/streak.svg`, { commits: data.commits, total: data.totalContributions });
