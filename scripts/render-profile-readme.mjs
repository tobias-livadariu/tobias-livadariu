import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  flipFrameHorizontally,
  imageAtlasToAsciiFrames,
} from "./ascii-image-pipeline.mjs";
import { STATIC_ASCII_PROFILES } from "./ascii-image-profiles.mjs";
import { PROFILE_SVG_PATH } from "./profile-readme.config.mjs";
import {
  ASCII_FRAMES_CACHE_PATH,
  decodeFrames,
  encodeFrames,
  fingerprintFrameInputs,
} from "./ascii-frames-cache.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const USERNAME = process.env.PROFILE_USERNAME ?? "tobias-livadariu";
const OUTPUT_PATH = path.join(ROOT, ...PROFILE_SVG_PATH.split("/"));
const README_PATH = path.join(ROOT, "README.md");
const ISLAND_PNG_PATH = path.join(ROOT, "assets", "source", "islands-1.png");
const ISLAND_JSON_PATH = path.join(ROOT, "assets", "source", "islands-1.json");
const ASCII_FRAMES_PATH = path.join(ROOT, ...ASCII_FRAMES_CACHE_PATH.split("/"));
// Rebuilding samples the spritesheet in a real browser; every other run
// replays the committed cache and needs no extra dependencies.
const REBUILD_FRAMES =
  process.argv.includes("--rebuild-frames") ||
  process.env.PROFILE_REBUILD_FRAMES === "1";
// The vendored .ascii face still carries every one of Iosevka's 2809 glyph
// outlines; only its cmap was trimmed. Embedding it spent 64 KB of the ~211 KB
// a visitor downloads on glyphs that can never be drawn. This subset keeps the
// same 95 printable ASCII codepoints and the same advance widths, at 5 KB.
// Rebuild it with `npm run build:font`. See scripts/README.md.
const IOSEVKA_REGULAR_PATH = path.join(
  ROOT,
  "assets",
  "generated",
  "iosevka-term-regular.ascii.subset.woff2",
);

const PALETTE = {
  bg: "#0d1117",
  fg: "#c5c9c5",
  fgBright: "#dcd7ba",
  fgDim: "#a6a69c",
  comment: "#727169",
  separator: "#5e6173",
  pink: "#fb7da7",
  mint: "#76c5a4",
  yellow: "#e3cf65",
  orange: "#fdad5d",
  lavender: "#af98e6",
  cyan: "#51c7da",
  fadedBlue: "#5a6a85",
};

const LANGUAGE_COLORS = {
  TypeScript: "#51c7da",
  JavaScript: "#e3cf65",
  "C#": "#af98e6",
  "C++": "#fdad5d",
  C: "#a6a69c",
  Python: "#76c5a4",
  Ruby: "#fb7da7",
  CSS: "#7fb4ca",
  SCSS: "#fb7da7",
  HTML: "#fdad5d",
  PHP: "#a292a3",
  Vue: "#76c5a4",
  Shell: "#c5c9c5",
  Dockerfile: "#51c7da",
  Other: "#727169",
};

// Iosevka Term advances exactly half an em per character.
const FONT_SIZE = 16;
const CHAR_WIDTH = FONT_SIZE / 2;
const LINE_HEIGHT = 21;
const GUTTER_WIDTH = 7 * CHAR_WIDTH;
const HORIZONTAL_PADDING = CHAR_WIDTH;
const FIRST_BASELINE_Y = FONT_SIZE + 6;
const BOTTOM_PADDING = 4;
const ABOUT_TITLE_GAP = 3;
const ABOUT_TITLE_BLOCKS = [
  [
    "      .o.        .o8                                 .  ",
    "     .888.      \"888                               .o8  ",
    "    .8\"888.      888oooo.   .ooooo.  oooo  oooo  .o888oo",
    "   .8' `888.     d88' `88b d88' `88b `888  `888    888  ",
    "  .88ooo8888.    888   888 888   888  888   888    888  ",
    " .8'     `888.   888   888 888   888  888   888    888 .",
    "o88o     o8888o  `Y8bod8P' `Y8bod8P'  `V88V\"V8P'   \"888\"",
  ],
  [
    "ooo        ooooo          ",
    "`88.       .888'          ",
    " 888b     d'888   .ooooo. ",
    " 8 Y88. .P  888  d88' `88b",
    " 8  `888'   888  888ooo888",
    " 8    Y     888  888    .o",
    "o8o        o888o `Y8bod8P'",
  ],
];
const ABOUT_TITLE_ROWS = combineBlocks(ABOUT_TITLE_BLOCKS, ABOUT_TITLE_GAP);
const TITLE_COLS = Math.max(...ABOUT_TITLE_ROWS.map((line) => line.length));
const ISLAND_COLS = TITLE_COLS - 10;
const ISLAND_ROWS = Math.round((ISLAND_COLS * CHAR_WIDTH) / LINE_HEIGHT);
// The single README planet matches the mirrored, left-hand About-modal planet.
const ISLAND_FLIP_X = true;
// Commit stats cover this many days back from the moment of the render, not the
// calendar month. A calendar window reports almost nothing on the 1st and grows
// through the month, which reads as inactivity on an otherwise busy profile and
// disagrees with the contribution graph beside it.
const COMMIT_WINDOW_DAYS = 31;
// Rendered with the braces in the comment colour so it reads as a category
// rather than a repository that happens to be called PRIVATE.
const PRIVATE_BUCKET_LABEL = "{PRIVATE}";
const DAY_MS = 24 * 60 * 60 * 1000;

const FALLBACK_STATS = {
  languages: [
    { name: "TypeScript", color: LANGUAGE_COLORS.TypeScript, bytes: 31 },
    { name: "JavaScript", color: LANGUAGE_COLORS.JavaScript, bytes: 18 },
    { name: "C#", color: LANGUAGE_COLORS["C#"], bytes: 13 },
    { name: "Python", color: LANGUAGE_COLORS.Python, bytes: 12 },
    { name: "Ruby", color: LANGUAGE_COLORS.Ruby, bytes: 9 },
    { name: "CSS", color: LANGUAGE_COLORS.CSS, bytes: 8 },
    { name: "Other", color: LANGUAGE_COLORS.Other, bytes: 9 },
  ],
  commitRepos: [
    { name: "portfolio-website", count: 31 },
  ],
};

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function padRight(value, width) {
  const text = String(value);
  return text.length >= width ? text.slice(0, width) : text + " ".repeat(width - text.length);
}

function combineBlocks(blocks, gap = 3) {
  const height = Math.max(...blocks.map((block) => block.length));
  const widths = blocks.map((block) => Math.max(...block.map((line) => line.length)));

  return Array.from({ length: height }, (_, row) =>
    blocks
      .map((block, index) => padRight(block[row] ?? "", widths[index]))
      .join(" ".repeat(gap)),
  );
}

function tspan({ color = PALETTE.fg, text }) {
  // White space still advances the pen, but needs no colour of its own.
  if (text.trim() === "") return text;
  return `<tspan fill="${color}">${escapeXml(text)}</tspan>`;
}

function textElement({ x, y, segments, className = "" }) {
  const attr = className ? ` class="${className}"` : "";
  return `<text${attr} x="${x}" y="${y}">${segments.map(tspan).join("")}</text>`;
}

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

function parseHex(color) {
  const match = HEX_COLOR.exec(color);

  return match
    ? [
        Number.parseInt(match[1], 16),
        Number.parseInt(match[2], 16),
        Number.parseInt(match[3], 16),
      ]
    : null;
}

// Each channel has an interval of acceptable values. Keep its intersection
// across the run so that even a gradual colour change can share one tspan.
// Keep the first colour wherever possible, moving it only as far as needed.
function rowToRuns(row, threshold = 0) {
  const runs = [];
  let low;
  let high;
  let rgb;

  for (const cell of row) {
    const last = runs.at(-1);
    if (last && (cell.char === " " || cell.color === last.color)) {
      last.text += cell.char;
      continue;
    }

    const next = parseHex(cell.color);
    if (
      rgb &&
      next &&
      next.every((v, i) => v + threshold >= low[i] && v - threshold <= high[i])
    ) {
      for (let i = 0; i < 3; i += 1) {
        low[i] = Math.max(low[i], next[i] - threshold);
        high[i] = Math.min(high[i], next[i] + threshold);
        rgb[i] = Math.max(low[i], Math.min(high[i], rgb[i]));
      }
      last.color = "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
      last.text += cell.char;
      continue;
    }

    runs.push({ color: cell.color, text: cell.char });
    rgb = next;
    low = rgb?.map((v) => v - threshold);
    high = rgb?.map((v) => v + threshold);
  }

  return runs;
}

async function buildIslandFrames(columns, rows, imageBuffer, atlasText) {
  const atlas = JSON.parse(atlasText);
  const frameKeys = atlas.animations?.["islands-1"] ?? Object.keys(atlas.frames);
  const sources = frameKeys
    .map((key) => atlas.frames[key])
    .filter(Boolean)
    .map((frame) => frame.frame);

  return imageAtlasToAsciiFrames({
    imageBuffer,
    sources,
    columns,
    rows,
    profile: STATIC_ASCII_PROFILES.modalHeaderPlanet,
  });
}

async function readFrameCache() {
  try {
    return JSON.parse(await fs.readFile(ASCII_FRAMES_PATH, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  }
}

async function loadIslandFrames(columns, rows) {
  const profile = STATIC_ASCII_PROFILES.modalHeaderPlanet;
  const [imageBuffer, atlasText, projection] = await Promise.all([
    fs.readFile(ISLAND_PNG_PATH),
    fs.readFile(ISLAND_JSON_PATH, "utf8"),
    fs.readFile(path.join(__dirname, "ascii-globe.mjs"), "utf8"),
  ]);
  const fingerprint = fingerprintFrameInputs({
    imageBuffer,
    atlasText,
    projection,
    profile,
    columns,
    rows,
    flipX: ISLAND_FLIP_X,
  });

  let frames;

  if (REBUILD_FRAMES) {
    frames = await buildIslandFrames(columns, rows, imageBuffer, atlasText);
    await fs.mkdir(path.dirname(ASCII_FRAMES_PATH), { recursive: true });
    await fs.writeFile(
      ASCII_FRAMES_PATH,
      `${JSON.stringify({ profileId: profile.id, columns, rows, fingerprint, ...encodeFrames(frames) })}\n`,
      "utf8",
    );
    console.log(`Rebuilt ${ASCII_FRAMES_CACHE_PATH} (${frames.length} frames)`);
  } else {
    const cache = await readFrameCache();

    if (!cache) {
      throw new Error(
        `Missing ${ASCII_FRAMES_CACHE_PATH}. Run \`npm run build:frames\` to build it.`,
      );
    }

    if (cache.fingerprint !== fingerprint) {
      throw new Error(
        `${ASCII_FRAMES_CACHE_PATH} was built from different source art, tuning ` +
          `profile, or grid size. Run \`npm run build:frames\` to refresh it.`,
      );
    }

    frames = decodeFrames(cache);
  }

  return frames.map((frame) => {
    const displayFrame = ISLAND_FLIP_X ? flipFrameHorizontally(frame) : frame;
    return displayFrame.map((row) => rowToRuns(row, profile.color.mergeThreshold));
  });
}

function authHeaders() {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "tobias-livadariu-profile-readme",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  // PROFILE_TOKEN is a personal access token, used when the stats need to see
  // more than the workflow's own repository: private repositories for the
  // {PRIVATE} total, and contributions to repositories the user does not own.
  // Without it everything still renders, just from public owned repos alone.
  // `||`, not `??`: a workflow that maps an unset secret hands us an empty
  // string, and that must fall through to GITHUB_TOKEN rather than replace it.
  const token = process.env.PROFILE_TOKEN || process.env.GITHUB_TOKEN;

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

// Statuses worth another go: GitHub answers these to load, not to a bad request.
const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [500, 1500, 4000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetches JSON from the GitHub API, retrying transient failures.
 *
 * Callers count things, so a request that fails for a passing reason must not
 * be mistaken for an empty answer: that turns a blip into an undercount of the
 * user's own activity, reported with no sign anything went wrong. Errors carry
 * `status` so callers can tell "this repository has no commits" from "this
 * request did not work".
 */
async function githubJson(url) {
  let lastError;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      await sleep(RETRY_DELAYS_MS[attempt - 1]);
    }

    let response;

    try {
      response = await fetch(url, { headers: authHeaders() });
    } catch (error) {
      lastError = error;
      continue;
    }

    if (response.ok) {
      return response.json();
    }

    const error = new Error(`${response.status} ${response.statusText}: ${url}`);
    error.status = response.status;

    // Rate limiting arrives as a 403 with nothing left in the budget.
    const rateLimited =
      response.status === 403 &&
      response.headers.get("x-ratelimit-remaining") === "0";

    if (!TRANSIENT_STATUSES.has(response.status) && !rateLimited) {
      throw error;
    }

    lastError = error;
  }

  throw lastError;
}

async function githubGraphql(query, variables) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}: graphql`);
    error.status = response.status;
    throw error;
  }

  const payload = await response.json();

  if (payload.errors?.length) {
    throw new Error(payload.errors.map((entry) => entry.message).join("; "));
  }

  return payload;
}

async function fetchRepos() {
  const repos = [];

  for (let page = 1; page <= 3; page += 1) {
    const batch = await githubJson(
      `https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated&page=${page}`,
    );
    repos.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }

  return repos.filter((repo) => !repo.fork && !repo.archived);
}

async function fetchLanguageStats(repos) {
  const totals = new Map();

  // The profile repo is generated output, not work worth counting as a language.
  for (const repo of repos.filter((repo) => repo.name !== USERNAME)) {
    try {
      const languages = await githubJson(repo.languages_url);
      for (const [name, bytes] of Object.entries(languages)) {
        totals.set(name, (totals.get(name) ?? 0) + Number(bytes));
      }
    } catch {
      if (repo.language) {
        // repo.size is in kilobytes while the languages endpoint reports bytes.
        // Adding it raw let a repo whose language call failed count for about a
        // thousandth of its real weight.
        const bytes = Math.max(1, (repo.size ?? 1) * 1024);
        totals.set(repo.language, (totals.get(repo.language) ?? 0) + bytes);
      }
    }
  }

  const sorted = [...totals.entries()]
    .map(([name, bytes]) => ({
      name,
      bytes,
      color: LANGUAGE_COLORS[name] ?? LANGUAGE_COLORS.Other,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const visibleLanguageRows = 7;
  const top =
    sorted.length > visibleLanguageRows
      ? sorted.slice(0, visibleLanguageRows - 1)
      : sorted.slice(0, visibleLanguageRows);
  const otherBytes =
    sorted.length > visibleLanguageRows
      ? sorted.slice(visibleLanguageRows - 1).reduce((sum, item) => sum + item.bytes, 0)
      : 0;

  if (otherBytes > 0) {
    top.push({ name: "Other", bytes: otherBytes, color: LANGUAGE_COLORS.Other });
  }

  return top.length > 0 ? top : FALLBACK_STATS.languages;
}

/**
 * Counts the user's own commits per repository over the trailing window.
 *
 * Repositories come from the owner's repo list rather than the public events
 * feed. Events are capped at roughly 300 entries, and the head SHA an event
 * records stops resolving after any force push, so a repository could silently
 * drop out of these stats while still being worked on.
 *
 * Only the default branch is counted, and only commits authored by the user,
 * which is what GitHub's own contribution graph shows. Matching it is the point:
 * these numbers sit next to that graph on the profile.
 */
/** Counts the user's commits on one repository's default branch in the window. */
async function countCommitsOnDefaultBranch(repo, windowStart, now) {
  const shas = new Set();

  for (let page = 1; page <= 10; page += 1) {
    const params = new URLSearchParams({
      sha: repo.default_branch,
      since: windowStart.toISOString(),
      until: now.toISOString(),
      author: USERNAME,
      per_page: "100",
      page: String(page),
    });

    let commits;

    try {
      commits = await githubJson(
        `https://api.github.com/repos/${repo.full_name}/commits?${params}`,
      );
    } catch (error) {
      // A repository with no commits answers 409 and a missing branch 404;
      // both legitimately mean "nothing here". Anything else would make the
      // count too low, so surface it instead of quietly reporting fewer
      // commits than were actually made.
      if (error.status === 409 || error.status === 404) {
        break;
      }

      throw error;
    }

    for (const commit of commits) {
      shas.add(commit.sha);
    }

    if (commits.length < 100) {
      break;
    }
  }

  return shas.size;
}

/**
 * Total commits across the user's private repositories.
 *
 * Reported as one bucket and never by name: the profile is public, so the fact
 * that private work happened is shareable while what it was is not. Needs a
 * token that can list private repositories; without one this is 0 and the
 * bucket simply does not appear.
 */
async function fetchPrivateCommitTotal(windowStart, now) {
  let owned;

  try {
    owned = await githubJson(
      "https://api.github.com/user/repos?per_page=100&affiliation=owner&sort=pushed",
    );
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return 0;
    }

    throw error;
  }

  const active = owned.filter(
    (repo) =>
      repo.private &&
      !repo.fork &&
      !repo.archived &&
      repo.pushed_at &&
      new Date(repo.pushed_at) >= windowStart,
  );

  let total = 0;

  for (const repo of active) {
    total += await countCommitsOnDefaultBranch(repo, windowStart, now);
  }

  return total;
}

/**
 * Commits to repositories the user does not own, from the contributions graph.
 *
 * There is no REST endpoint for "repositories I have contributed to", and the
 * graph already counts only default branch commits in non-forks, which is
 * exactly the wanted behaviour: work landed on someone's main branch counts,
 * commits pushed to an arbitrary branch of a large project do not.
 */
async function fetchExternalContributions(windowStart, now) {
  const query = `query($login:String!,$from:DateTime!,$to:DateTime!){
    user(login:$login){
      contributionsCollection(from:$from,to:$to){
        commitContributionsByRepository(maxRepositories:25){
          repository{nameWithOwner owner{login} isPrivate}
          contributions{totalCount}
        }
      }
    }
  }`;

  let payload;

  try {
    payload = await githubGraphql(query, {
      login: USERNAME,
      from: windowStart.toISOString(),
      to: now.toISOString(),
    });
  } catch (error) {
    console.warn(`Skipping external contributions: ${error.message}`);
    return [];
  }

  const byRepository =
    payload?.data?.user?.contributionsCollection?.commitContributionsByRepository ?? [];

  return byRepository
    .filter(
      (entry) =>
        entry.repository &&
        !entry.repository.isPrivate &&
        entry.repository.owner?.login !== USERNAME,
    )
    .map((entry) => ({
      name: entry.repository.nameWithOwner,
      count: entry.contributions.totalCount,
    }))
    .filter((entry) => entry.count > 0);
}

/**
 * Commits per repository over the trailing window, from three sources.
 *
 * Owned public repositories come from the repo list rather than the events
 * feed: events are capped near 300 entries and the head SHA one records stops
 * resolving after a force push, so an actively worked repository could drop out
 * silently. Repositories the user does not own come from the contributions
 * graph, and private work is folded into a single unnamed bucket.
 */
async function fetchRecentCommitStats(repos) {
  const now = new Date();
  const windowStart = new Date(now.getTime() - COMMIT_WINDOW_DAYS * DAY_MS);
  const active = repos.filter(
    (repo) => repo.pushed_at && new Date(repo.pushed_at) >= windowStart,
  );

  const owned = [];

  for (const repo of active) {
    const count = await countCommitsOnDefaultBranch(repo, windowStart, now);

    if (count > 0) {
      owned.push({ name: repo.name, count });
    }
  }

  const [external, privateTotal] = await Promise.all([
    fetchExternalContributions(windowStart, now),
    fetchPrivateCommitTotal(windowStart, now).catch((error) => {
      console.warn(`Skipping private commit total: ${error.message}`);
      return 0;
    }),
  ]);

  const entries = [...owned, ...external];

  if (privateTotal > 0) {
    entries.push({ name: PRIVATE_BUCKET_LABEL, count: privateTotal, private: true });
  }

  const sorted = entries
    .filter((repo) => repo.count > 0)
    .sort((a, b) => b.count - a.count);
  const visibleCommitRows = 7;
  const top =
    sorted.length > visibleCommitRows
      ? sorted.slice(0, visibleCommitRows - 1)
      : sorted.slice(0, visibleCommitRows);
  const otherCount =
    sorted.length > visibleCommitRows
      ? sorted.slice(visibleCommitRows - 1).reduce((sum, repo) => sum + repo.count, 0)
      : 0;

  if (otherCount > 0) {
    top.push({ name: "Other", count: otherCount });
  }

  return top;
}

async function fetchProfileStats() {
  if (process.env.PROFILE_README_OFFLINE === "1") {
    return FALLBACK_STATS;
  }

  try {
    const repos = await fetchRepos();
    const [languages, commitRepos] = await Promise.all([
      fetchLanguageStats(repos),
      fetchRecentCommitStats(repos).catch((error) => {
        console.warn(`Using fallback commit stats: ${error.message}`);
        return FALLBACK_STATS.commitRepos;
      }),
    ]);

    return {
      languages,
      commitRepos,
    };
  } catch (error) {
    console.warn(`Using fallback profile stats: ${error.message}`);
    return FALLBACK_STATS;
  }
}

function allocateDistributionCells(items, total, cells, colorForItem, valueForItem) {
  if (items.length === 0 || total <= 0 || cells <= 0) {
    return [];
  }

  const raw = items
    .map((item, index) => ({
      ...item,
      index,
      color: colorForItem(item, index),
      exactCells: (valueForItem(item) / Math.max(1, total)) * cells,
    }))
    .map((item) => ({
      ...item,
      cells: Math.max(0, Math.floor(item.exactCells)),
    }));
  let used = raw.reduce((sum, item) => sum + item.cells, 0);
  const remainderOrder = [...raw].sort(
    (a, b) => b.exactCells - b.cells - (a.exactCells - a.cells) || a.index - b.index,
  );
  let remainderIndex = 0;

  while (used < cells && remainderOrder.length > 0) {
    remainderOrder[remainderIndex % remainderOrder.length].cells += 1;
    used += 1;
    remainderIndex += 1;
  }

  return raw.filter((item) => item.cells > 0);
}

function makeDistributionBar(
  items,
  total,
  cells = 76,
  colorForItem = (item) => item.color,
  valueForItem = (item) => item.bytes,
  character = "#",
) {
  const distribution = allocateDistributionCells(
    items,
    total,
    cells,
    colorForItem,
    valueForItem,
  ).map(
    (item) => ({
      text: character.repeat(item.cells),
      color: item.color,
    }),
  );

  return distribution.length > 0
    ? distribution
    : [{ text: "-".repeat(cells), color: PALETTE.comment }];
}

function makeDistributionText(text, items, total, colorForItem, valueForItem) {
  let offset = 0;

  return allocateDistributionCells(
    items,
    total,
    text.length,
    colorForItem,
    valueForItem,
  ).map((item) => {
    const segment = {
      text: text.slice(offset, offset + item.cells),
      color: item.color,
    };
    offset += item.cells;
    return segment;
  });
}

function makeValueBarSegments(value, max, color, width = 26, character = "#") {
  const filled = value > 0 && max > 0 ? Math.max(1, Math.round((value / max) * width)) : 0;

  return [
    { text: "[", color: PALETTE.comment },
    { text: character.repeat(filled), color },
    { text: "-".repeat(Math.max(0, width - filled)), color: PALETTE.comment },
    { text: "]", color: PALETTE.comment },
  ].filter((segment) => segment.text.length > 0);
}

function pct(value, total) {
  return `${((value / Math.max(1, total)) * 100).toFixed(1)}%`;
}

const GUTTER_COLOR_CYCLE = [
  PALETTE.yellow,
  PALETTE.orange,
  PALETTE.pink,
  PALETTE.lavender,
  PALETTE.cyan,
  PALETTE.mint,
];

function gutterColor(lineNumber) {
  return GUTTER_COLOR_CYCLE[(lineNumber - 1) % GUTTER_COLOR_CYCLE.length];
}

function gutterSegments(lineNumber) {
  const color = gutterColor(lineNumber);

  return [
    { text: "#", color },
    { text: String(lineNumber).padStart(3, " "), color },
    { text: "|", color },
  ];
}

// Matches dotfiles starship.toml + git-status.zsh — letters lowercase, no
// internal spaces, single leading space after the branch, per-letter colors
// from starship.toml.
const GIT_STATE_COLORS = {
  "!": PALETTE.pink,
  d: PALETTE.pink,
  r: PALETTE.cyan,
  m: PALETTE.orange,
  D: PALETTE.mint,
  s: PALETTE.mint,
  u: PALETTE.lavender,
};

function promptSegments(directory, branch, states = []) {
  const stateSegments = states.length
    ? [
        { text: " ", color: PALETTE.fg },
        ...states.map((state) => ({
          text: state,
          color: GIT_STATE_COLORS[state] ?? PALETTE.pink,
        })),
      ]
    : [];

  return [
    { text: "@", color: PALETTE.mint },
    { text: directory, color: PALETTE.cyan },
    { text: " ", color: PALETTE.fg },
    { text: "|", color: PALETTE.separator },
    { text: " ", color: PALETTE.fg },
    { text: branch, color: PALETTE.yellow },
    ...stateSegments,
  ];
}

function commandSegments(command) {
  return [
    { text: "% ", color: PALETTE.comment },
    { text: command, color: PALETTE.fgBright },
  ];
}

function infoBlockRows() {
  return [
    [],
    [{ text: "tobias@uwaterloo", color: PALETTE.mint }],
    [{ text: "----------------", color: PALETTE.comment }],
    [
      { text: "Name:     ", color: PALETTE.yellow },
      { text: "Tobias Livadariu", color: PALETTE.fgBright },
    ],
    [
      { text: "School:   ", color: PALETTE.yellow },
      { text: "University of Waterloo", color: PALETTE.fgBright },
    ],
    [
      { text: "Program:  ", color: PALETTE.yellow },
      { text: "Software Engineering", color: PALETTE.fgBright },
    ],
    [
      { text: "Frontend: ", color: PALETTE.yellow },
      {
        text: "React, Redux, Tailwind, GraphQL, TypeScript, JavaScript, HTML, CSS, SCSS",
        color: PALETTE.fgBright,
      },
    ],
    [
      { text: "Backend:  ", color: PALETTE.yellow },
      {
        text: "Node, .NET, Rails, Flask, Laravel, FastAPI, Python, Ruby, C#, PHP",
        color: PALETTE.fgBright,
      },
    ],
    [
      { text: "Data+AI:  ", color: PALETTE.yellow },
      {
        text: "MySQL, PostgreSQL, MongoDB, BigQuery, Azure, GCP, Docker, Flink, LangChain",
        color: PALETTE.fgBright,
      },
    ],
    [
      { text: "Open to:  ", color: PALETTE.yellow },
      { text: "Internships, Feedback, Project Conversations", color: PALETTE.fgBright },
    ],
  ];
}

const FRAME_MS = 140;
const REVEAL_TURNS = 1 / 5;
const SWEEP_ANGLE = 14;
const SWEEP_SLOPE = Math.tan(SWEEP_ANGLE * Math.PI / 180);
const FADE_DEPTH = 4 * LINE_HEIGHT;
const SWEEP_TAIL = 10 * LINE_HEIGHT;
const ERODE_MS = 210;
const EXIT_MS = 5 * FRAME_MS;
const SKETCH_DEPTH = SWEEP_TAIL + 2 * LINE_HEIGHT;
const STAR_COUNT = 29;
const STAR_CLEARANCE = 28;
const SHIMMER_MS = 420;

function frameCss(frameCount, distance, revealMs) {
  const turnMs = frameCount * FRAME_MS;
  // A clone rewinds Chrome's keyframes, but a running transition keeps
  // its progress. Compare them until Orion has faded (80% of EXIT_MS).
  // The child holds that choice until the sweep ends or another rewind.
  const armMs = 4 * FRAME_MS;
  const exitClockMs = armMs + 60;
  // Give adjacent frames the same boundary on a common clock. With separate
  // delays, browser rounding can leave two frames visible at the handoff.
  const turns = Array.from({ length: frameCount }, (_, i) => {
    const start = (100 * i) / frameCount;
    const end = (100 * (i + 1)) / frameCount;
    return `@keyframes f${i}{${start}%{--rows:inline}${end}%{--rows:none}}`;
  });
  // Hide the rows themselves. Chrome still lays out text inside a hidden
  // SVG group, and hiding a sketch group can restart its entrance.
  // On a Chrome rewind, the display transition holds the outgoing rows
  // above frame zero. The delay expires before the second frame ends,
  // and doesn't repeat when a normal rotation wraps around.
  return `
.island-frame + .island-frame { --rows: none }
.surface > *, .sketch > * { display: var(--rows, inline) }
@media (prefers-reduced-motion: no-preference) {
  @property --wave-left { syntax: "&lt;number&gt;"; inherits: true; initial-value: 0 }
  @property --exit-left { syntax: "&lt;number&gt;"; inherits: true; initial-value: 0 }
  svg { --armed: 0; --exit-duration: ${exitClockMs}ms; animation: arm ${armMs}ms step-end forwards }
  @keyframes arm { to { --armed: ${exitClockMs}; --exit-duration: 0ms } }
  @keyframes countdown {
    from { --wave-left: ${armMs}; --hold-choice: none }
    to { --wave-left: 1; --hold-choice: none }
  }
  .gate {
    --hold-choice: opacity ${revealMs - armMs}ms step-end;
    --wave-left: 0;
    --exit-left: var(--armed);
    transition: --exit-left var(--exit-duration) linear;
    animation: countdown ${armMs}ms linear;
  }
  .intro, .departure { transition: var(--hold-choice, none) }
  .intro { opacity: calc(var(--wave-left) - var(--exit-left)) }
  .departure { opacity: calc(1 + var(--exit-left) - var(--wave-left)) }
  .rewind { opacity: calc(${exitClockMs} - var(--exit-left)) }
  .sweep { animation: sweep ${revealMs}ms linear forwards }
  @keyframes sweep { to { transform: translateY(${distance}px) } }

  .island-frame { animation: var(--frame) ${turnMs}ms step-end infinite }
  ${turns.join("\n  ")}
  .globe { --hold: ${ERODE_MS}ms; animation: release ${ERODE_MS}ms step-end forwards }
  @keyframes release { to { --hold: 0ms } }
  .island-frame + .island-frame .surface > * { transition: display var(--hold) allow-discrete }
  .afterimage { animation: settle ${EXIT_MS}ms ease-in-out }
  .erosion { transform: scale(1.3); animation: erode ${ERODE_MS}ms cubic-bezier(.18,.68,.55,1) }
  .orion { animation: scatter ${EXIT_MS}ms ease-in }
  .beacon { animation: shimmer ${SHIMMER_MS}ms step-end var(--delay) 3 }
  .beacon .cross { opacity: var(--cross) }
  .beacon .peak { opacity: var(--peak) }
  .beacon .rays { opacity: var(--rays) }
  @keyframes settle {
    0%, 64% { opacity: 1 }
    100% { opacity: 0 }
  }
  @keyframes scatter {
    0%, 60% { opacity: 1 }
    80%, 100% { opacity: 0 }
  }
  @keyframes erode {
    from { transform: scale(0) }
  }
  @keyframes shimmer {
    0%, 100% { --cross: 1; --peak: 0; --rays: 0 }
    24%, 70% { --cross: 0; --peak: 1; --rays: 0 }
    44% { --cross: 0; --peak: 1; --rays: 1 }
  }

  .spark { animation: twinkle var(--period) step-end var(--delay) infinite }
  .spark .point { opacity: var(--point) }
  .spark .cross { opacity: var(--cross) }
  .spark .peak { opacity: var(--peak) }
  @keyframes twinkle {
    0%, 62%, 100% { --point: 1; --cross: 0; --peak: 0 }
    32%, 51% { --point: 0; --cross: 1; --peak: 0 }
    44% { --point: 0; --cross: 0; --peak: 1 }
    86% { --point: 0; --cross: 0; --peak: 0 }
  }
}`;
}

function rowText(runs) {
  return runs.map(({ text }) => text).join("");
}

// The front crosses a point when its travel reaches y + x * SWEEP_SLOPE.
// Tint only the ink. The background stays the same colour throughout.
function renderSweep(width, height, distance, artX) {
  const radius = ISLAND_COLS * CHAR_WIDTH / 2;
  // Bow the back edge down over the centre of the globe. The pale glyphs
  // give way to the original colours first on the side nearest the viewer.
  const arcRadius = (radius ** 2 + FADE_DEPTH ** 2) / (2 * FADE_DEPTH);
  const arcY = FADE_DEPTH - SWEEP_TAIL - arcRadius;
  // Chrome can paint SVG time zero on return before the CSS gate catches
  // up. Cover that sample with the background if the exit clock has moved.
  // A newly armed departure still has a full clock, so the cover is clear.
  return `<defs>
  <linearGradient id="shade" gradientUnits="userSpaceOnUse" x1="0" y1="-${FADE_DEPTH}" x2="0" y2="0">
    <stop stop-color="${PALETTE.bg}" stop-opacity="0"/>
    <stop offset="1" stop-color="${PALETTE.bg}"/>
  </linearGradient>
  <linearGradient id="band" x1="0" y1="0" x2="0" y2="1">
    <stop stop-color="white" stop-opacity="0"/>
    <stop offset=".54" stop-color="white" stop-opacity=".64"/>
    <stop offset="1" stop-color="white" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="tint" x1="0" y1="0" x2="1" y2=".6" spreadMethod="reflect">
    <stop stop-color="${PALETTE.mint}"/>
    <stop offset=".35" stop-color="${PALETTE.cyan}"/>
    <stop offset=".6" stop-color="${PALETTE.lavender}"/>
    <stop offset=".9" stop-color="${PALETTE.fgBright}"/>
  </linearGradient>
  <radialGradient id="rim" gradientUnits="userSpaceOnUse" cx="${artX + radius}" cy="${arcY}" r="${arcRadius}">
    <stop offset=".95" stop-color="white" stop-opacity="0"/>
    <stop offset="1" stop-color="white"/>
  </radialGradient>
  <mask id="arc" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">
    <g transform="skewY(-${SWEEP_ANGLE})">
      <rect class="sweep" y="-${SKETCH_DEPTH}" width="${width}" height="${SKETCH_DEPTH}" fill="url(#rim)"/>
    </g>
  </mask>
  <mask id="ink" mask-type="alpha"><use href="#terminal"/></mask>
  <mask id="shine" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">
    <g transform="skewY(-${SWEEP_ANGLE})">
      <rect class="sweep" y="-${SWEEP_TAIL}" width="${width}" height="${SWEEP_TAIL}" fill="url(#band)"/>
    </g>
  </mask>
</defs>
<g class="gate">
  <g class="intro" opacity="0">
    <g mask="url(#ink)" style="mix-blend-mode:screen">
      <rect width="${width}" height="${height}" fill="url(#tint)" mask="url(#shine)"/>
    </g>
    <g transform="skewY(-${SWEEP_ANGLE})">
      <rect class="sweep" y="-${FADE_DEPTH}" width="${width}" height="${distance + FADE_DEPTH}" fill="url(#shade)"/>
    </g>
  </g>
  <rect class="rewind" width="100%" height="100%" fill="${PALETTE.bg}" opacity="0" visibility="hidden">
    <set attributeName="visibility" to="visible" dur="1ms"/>
  </rect>
</g>`;
}

// The mask moves continuously while the globe rotates in steps. Only
// include rows the band can reach during this frame's 140 ms on screen.
function renderSketch(frame, travel, x, firstRowY) {
  const cover = [];
  const rows = [];
  for (const [row, runs] of frame.entries()) {
    const y = firstRowY + row * LINE_HEIGHT;
    const line = rowText(runs);
    const left = line.search(/\S/);
    if (left === -1) continue;
    const sx = x + left * CHAR_WIDTH;
    const glyphs = line.trim();
    const width = glyphs.length * CHAR_WIDTH;
    if (y - FONT_SIZE + sx * SWEEP_SLOPE > travel.end) continue;
    if (y + LINE_HEIGHT + (sx + width) * SWEEP_SLOPE < travel.start - SKETCH_DEPTH) continue;

    const trace = glyphs
      .replace(/[i;:r,s]/g, ".")
      .replace(/[XA253hM]/g, ":")
      .replace(/[HGS#9B]/g, "+")
      .replace(/[&@]/g, "*");
    cover.push(`M${sx} ${y - FONT_SIZE}h${width}v${LINE_HEIGHT}H${sx}Z`);
    rows.push(`<text x="${sx}" y="${y}">${escapeXml(trace)}</text>`);
  }

  if (!rows.length) return "";
  return `<g class="gate"><g class="intro sketch" opacity="0" fill="${PALETTE.cyan}" mask="url(#arc)">
<path fill="${PALETTE.bg}" d="${cover.join("")}"/>
${rows.join("\n")}
</g></g>`;
}

function renderAnimatedIslandFrames(frames, x, firstRowY, distance) {
  const revealFrames = frames.length * REVEAL_TURNS;
  const advance = distance / revealFrames;
  // The backing keeps the restarted animation from showing between glyphs.
  const backing = `<rect x="${x}" y="${firstRowY - FONT_SIZE}" width="${ISLAND_COLS * CHAR_WIDTH}" height="${ISLAND_ROWS * LINE_HEIGHT}" fill="${PALETTE.bg}"/>`;
  const surfaces = frames.map((frame, index) => {
    const rows = frame.map((segments, row) =>
      textElement({ x, y: firstRowY + row * LINE_HEIGHT, segments }),
    );
    const travel = { start: index * advance, end: (index + 1) * advance };
    const sketch = index < revealFrames ? renderSketch(frame, travel, x, firstRowY) : "";
    return `<g class="island-frame" style="--frame:f${index}">
<g class="surface">
${backing}
${rows.join("\n")}
</g>${sketch}
</g>`;
  });
  return `<g class="globe">
${surfaces.join("\n")}
</g>`;
}

// Reserve the widest silhouette seen at each latitude over a full turn.
function islandEdges(frames) {
  return Array.from({ length: ISLAND_ROWS }, (_, row) => {
    const lines = frames.map((frame) => rowText(frame[row])).filter((line) => line.trim());
    return {
      left: Math.min(...lines.map((line) => line.search(/\S/))),
      right: Math.max(...lines.map((line) => line.trimEnd().length - 1)),
    };
  });
}

function seededRandom(seed) {
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
}

// Sample the ink above a star across a full turn. Keep the hue, lifting
// stars on the night side enough to read against the terminal background.
function starColor(frames, col, row) {
  const sum = [0, 0, 0];
  for (const frame of frames) {
    let end = 0;
    for (const { text, color } of frame[row]) {
      end += text.length;
      if (end <= col) continue;
      const rgb = parseHex(color);
      for (let i = 0; i < 3; i++) sum[i] += rgb[i];
      break;
    }
  }
  const scale = Math.max(1 / frames.length, 208 / Math.max(...sum));
  return `rgb(${sum.map((value) => Math.round(value * scale)).join(",")})`;
}

// Orion's bright stars, projected onto the terminal grid around Alnilam.
// East is left. One row is 21 px high and one column is 8 px wide.
function renderOrion(frames, x, y) {
  const stars = {
    meissa: [1, -12],
    betelgeuse: [-14, -9],
    bellatrix: [8, -8],
    alnitak: [-3, 1],
    alnilam: [0, 0],
    mintaka: [3, -1],
    saiph: [-8, 9],
    rigel: [16, 8],
  };
  const outline = [
    ["betelgeuse", "meissa", "bellatrix", "mintaka", "rigel"],
    ["betelgeuse", "alnitak", "saiph", "rigel"],
    ["alnitak", "alnilam", "mintaka"],
  ];
  const links = [];
  for (const chain of outline) {
    for (let i = 1; i < chain.length; i++) {
      const [a, b] = stars[chain[i - 1]];
      const [c, d] = stars[chain[i]];
      const dx = (c - a) * CHAR_WIDTH;
      const dy = (d - b) * LINE_HEIGHT;
      const steps = Math.round(Math.hypot(dx, dy) / 12);
      for (let j = 1; j < steps; j++) {
        const px = Math.round(a * CHAR_WIDTH + dx * j / steps);
        const py = Math.round(b * LINE_HEIGHT + dy * j / steps);
        links.push(`<text x="${px}" y="${py - 4}">.</text>`);
      }
    }
  }
  const cx = Math.floor(ISLAND_COLS / 2);
  const cy = Math.floor(ISLAND_ROWS / 2);
  const nodes = Object.entries(stars).map(([name, [col, row]], i) => {
    const fill = starColor(frames, cx + col, cy + row);
    const delay = -(i * 137 % SHIMMER_MS);
    const bright = name === "betelgeuse" || name === "rigel";
    const rays = bright
      ? '<text x="-8">- -</text><g class="rays" opacity="0"><text y="-15">.</text><text y="7">.</text></g>'
      : '<text class="rays" x="-8" opacity="0">- -</text>';
    return `<g class="beacon" transform="translate(${col * CHAR_WIDTH} ${row * LINE_HEIGHT})" fill="${fill}" style="--delay:${delay}ms">
<text class="cross">+</text>
<text class="peak" y="4" opacity="0">*</text>
${rays}
</g>`;
  });
  // Leave the belt, sword and dotted outline clear. Faint points between
  // them and the limb continue the sky outside the globe.
  const field = [
    [-11, -12], [12, -11], [-22, -9], [18, -7, "+"], [-6, -6], [-26, -5],
    [26, -5], [-16, -3], [14, -3], [-29, 0], [21, 0], [-10, 2],
    [30, 2], [-21, 4, "+"], [17, 5], [-14, 6], [25, 7], [-23, 8],
    [-1, 11], [-12, 12], [9, 13],
  ].map(([col, row, glyph = "."], i) => {
    const tinted = i % 3 === 0;
    const fill = tinted ? starColor(frames, cx + col, cy + row) : PALETTE.fadedBlue;
    const baseline = row * LINE_HEIGHT - (glyph === "." ? 4 : 0);
    return `<text x="${col * CHAR_WIDTH}" y="${baseline}" fill="${fill}" opacity="${tinted ? .55 : .85}">${glyph}</text>`;
  });
  const sword = [3, 4, 5].map((row) =>
    `<text x="8" y="${row * LINE_HEIGHT - (row === 4 ? 0 : 4)}" fill="${starColor(frames, cx + 1, cy + row)}">${row === 4 ? "+" : "."}</text>`,
  );
  return `<g class="orion" transform="translate(${x + cx * CHAR_WIDTH} ${y + cy * LINE_HEIGHT})">
${field.join("")}
<g fill="${PALETTE.fadedBlue}">${links.join("")}</g>
${nodes.join("\n")}
${sword.join("\n")}
</g>`;
}

function renderDeparture(frames, x, y) {
  const radius = ISLAND_COLS * CHAR_WIDTH / 2;
  const cx = x + radius;
  const cy = y + (ISLAND_ROWS - 1) / 2 * LINE_HEIGHT - Math.round(FONT_SIZE / 3);
  return `<defs>
  <radialGradient id="edge">
    <stop offset=".82" stop-color="white"/>
    <stop offset="1" stop-color="white" stop-opacity="0"/>
  </radialGradient>
  <mask id="dissolve" maskUnits="userSpaceOnUse" x="${x}" y="${y - LINE_HEIGHT}" width="${radius * 2}" height="${(ISLAND_ROWS + 1) * LINE_HEIGHT}">
    <g transform="translate(${cx} ${cy})"><circle class="erosion" r="${radius}" fill="url(#edge)"/></g>
  </mask>
</defs>
<g class="gate"><g class="departure" opacity="0">
  <g class="afterimage" opacity="0" mask="url(#dissolve)">
    <rect x="${x}" y="${y - FONT_SIZE}" width="${radius * 2}" height="${ISLAND_ROWS * LINE_HEIGHT}" fill="${PALETTE.bg}"/>
    ${renderOrion(frames, x, y)}
  </g>
</g></g>`;
}

function renderStars(frames, x, y, msPerPixel) {
  // The portfolio's star seed keeps the sky stable across daily renders.
  const random = seededRandom(48017);

  const edges = islandEdges(frames);
  const stars = [];
  const radius = ISLAND_COLS * CHAR_WIDTH / 2;
  for (let attempt = 0; stars.length < STAR_COUNT && attempt < 1000; attempt++) {
    // Sample an angle first, then bias distance towards the limb. Work in
    // pixels so the tall terminal cells don't turn the ring into an ellipse.
    const angle = random() * 2 * Math.PI;
    const distance = radius + STAR_CLEARANCE + 100 * random() ** 2;
    const col = Math.round(distance * Math.cos(angle) / CHAR_WIDTH + (TITLE_COLS - 1) / 2);
    const row = Math.round(distance * Math.sin(angle) / LINE_HEIGHT + (ISLAND_ROWS - 1) / 2);
    if (col < 1 || col >= TITLE_COLS - 1 || row < -1 || row >= ISLAND_ROWS) continue;
    // Allow one star to spill into the empty space after the command.
    if (row === -1 && (col < 20 || stars.some((s) => s.y < y))) continue;

    const islandCol = col - (TITLE_COLS - ISLAND_COLS) / 2;
    const nearPlanet = edges.some(({ left, right }, i) => {
      const dx = Math.max(0, left - islandCol, islandCol - right) * CHAR_WIDTH;
      return Math.hypot(dx, (i - row) * LINE_HEIGHT) < STAR_CLEARANCE;
    });
    if (nearPlanet) continue;

    const sx = x + col * CHAR_WIDTH;
    const sy = y + row * LINE_HEIGHT;
    if (stars.some((s) => Math.hypot(s.x - sx, s.y - sy) < STAR_CLEARANCE)) continue;
    stars.push({ x: sx, y: sy });
  }

  const lights = [PALETTE.fadedBlue, PALETTE.fadedBlue, PALETTE.fgDim, PALETTE.cyan];
  const cover = [];
  const trace = [];
  const sky = stars.map(({ x, y }) => {
    const size = random();
    const fill = lights[Math.floor(random() * lights.length)];
    const period = Math.round(3000 + random() * 4000);
    // At the back of the sketch, land inside a lit phase of twinkle.
    // Leave time on both sides of the handoff before the dark phase (86–100%).
    const handoff = (y + x * SWEEP_SLOPE + SKETCH_DEPTH) * msPerPixel;
    const delay = Math.round(handoff - (.04 + random() * .72) * period);
    // Use the globe's curved mask and cyan ink while the wave crosses the sky.
    cover.push(`M${x} ${y - FONT_SIZE}h${CHAR_WIDTH}v${LINE_HEIGHT}h-${CHAR_WIDTH}Z`);
    trace.push(size < .35 ? `<text x="${x}" y="${y - 4}">.</text>` : `<text x="${x}" y="${y}">+</text>`);
    if (size < .35) {
      return `<text class="star" x="${x}" y="${y - 4}" fill="${PALETTE.fadedBlue}">.</text>`;
    }
    // Align the ink centres of Iosevka's period, plus and asterisk.
    const style = `--period:${period}ms;--delay:${delay}ms`;
    return `<g class="star spark" transform="translate(${x} ${y})" fill="${fill}" style="${style}">
<text class="point" y="-4" opacity="${size < .7 ? 1 : 0}">.</text>
<text class="cross" opacity="${size >= .7 ? 1 : 0}">+</text>
<text class="peak" y="4" opacity="0">*</text>
</g>`;
  }).join("\n");
  return `${sky}
<g class="gate"><g class="intro" opacity="0" fill="${PALETTE.cyan}" mask="url(#arc)">
<path fill="${PALETTE.bg}" d="${cover.join("")}"/>
${trace.join("\n")}
</g></g>`;
}

function pushLine(elements, lineNumber, y, contentSegments, x) {
  elements.push(
    textElement({
      x,
      y,
      segments: gutterSegments(lineNumber),
      className: "gutter",
    }),
  );
  if (contentSegments && contentSegments.length > 0) {
    elements.push(
      textElement({
        x: x + GUTTER_WIDTH,
        y,
        segments: contentSegments,
      }),
    );
  }
}

const DISTRIBUTION_BAR_TOTAL_WIDTH = TITLE_COLS;
const DISTRIBUTION_BAR_CELLS = DISTRIBUTION_BAR_TOTAL_WIDTH - 2;

function percentageSegments(percentage, percentageWidth, color) {
  const digits = percentage.slice(0, -1);
  const leadingPadding = " ".repeat(Math.max(0, percentageWidth - percentage.length));

  return [
    { text: `${leadingPadding}${digits}`, color },
    { text: "%", color: PALETTE.comment },
  ];
}

function languageMetricValueSegments(
  percentage,
  percentageWidth,
  commitCountWidth,
  color,
) {
  return [
    { text: " ", color },
    ...percentageSegments(percentage, percentageWidth, color),
    { text: " ".repeat(3 + commitCountWidth), color },
  ];
}

function recentCommitMetricValueSegments(
  count,
  percentage,
  percentageWidth,
  commitCountWidth,
  color,
) {
  return [
    { text: " ", color },
    ...percentageSegments(percentage, percentageWidth, color),
    { text: " | ", color: PALETTE.comment },
    { text: String(count).padStart(commitCountWidth, " "), color },
  ];
}

function headingPadding(width, side) {
  if (width <= 0) {
    return "";
  }

  const remaining = width - 1;
  const trailing = remaining % 2 === 1 ? "<" : "";
  const leftPadding = `>${"<>".repeat(Math.floor(remaining / 2))}${trailing}`;

  if (side === "left") {
    return leftPadding;
  }

  return [...leftPadding]
    .reverse()
    .map((character) => (character === "<" ? ">" : "<"))
    .join("");
}

function metricHeadingSegments({
  marker,
  label,
  items,
  total,
  lineNumber,
  valueForItem,
}) {
  const labelSegments =
    total > 0 && items.length > 0
      ? makeDistributionText(
          label,
          items,
          total,
          (_item, index) => gutterColor(lineNumber + 2 + index),
          valueForItem,
        )
      : [{ text: label, color: gutterColor(lineNumber + 2) }];
  const heading = [
    { text: ` ${marker} `, color: PALETTE.comment },
    ...labelSegments,
    { text: ` ${marker} `, color: PALETTE.comment },
  ];
  const headingWidth = segmentsCharLength(heading);
  const availablePadding = Math.max(0, DISTRIBUTION_BAR_TOTAL_WIDTH - headingWidth);
  const leftPadding = Math.floor(availablePadding / 2);
  const rightPadding = availablePadding - leftPadding;

  return [
    { text: headingPadding(leftPadding, "left"), color: PALETTE.comment },
    ...heading,
    { text: headingPadding(rightPadding, "right"), color: PALETTE.comment },
  ];
}

function makeAlternatingSeparator(width) {
  function getCurrChar(index) {
    if (index === 0 || index === baseWidth - 1) {
      return "=";
    }
    if (index === 1 || index === baseWidth - 2) {
      return "-";
    }
    if (index === 2 || index === baseWidth - 3) {
      return "#";
    }
    if (index === 3 || index === baseWidth - 4) {
      return "-";
    }
    if (index === 4 || index === baseWidth - 5) {
      return "=";
    }
    return index % 2 === 0 ? "-" : "|";
  }

  const baseWidth = width % 2 === 0 ? width - 1 : width;
  const characters = Array.from({ length: baseWidth }, (_value, index) =>
    getCurrChar(index),
  );

  if (baseWidth !== width) {
    const center = Math.floor(characters.length / 2);
    const plusIndex = characters[center] === "|" ? center : Math.max(1, center - 1);
    characters.splice(plusIndex, 0, "|");
  }

  return characters.join("");
}

function metricLines(stats) {
  const lines = [];
  const languages = stats.languages.slice(0, 7);
  const totalLanguageBytes = languages.reduce((sum, item) => sum + item.bytes, 0);
  const commitRepos = stats.commitRepos.slice(0, 7);
  const totalCommits = commitRepos.reduce((sum, repo) => sum + repo.count, 0);
  const languagePercentages = languages.map((language) =>
    pct(language.bytes, totalLanguageBytes),
  );
  const commitPercentages = commitRepos.map((repo) => pct(repo.count, totalCommits));
  const percentageWidth = Math.max(
    "0.0%".length,
    ...languagePercentages.map((percentage) => percentage.length),
    ...commitPercentages.map((percentage) => percentage.length),
  );
  const commitCountWidth = Math.max(
    1,
    ...commitRepos.map((repo) => String(repo.count).length),
  );
  const metricValueWidth = 1 + percentageWidth + 3 + commitCountWidth;
  // Give the bars any space the longest name leaves unused.
  const longestName = Math.max(
    0,
    ...languages.map(({ name }) => name.length),
    ...commitRepos.map(({ name }) => name.length),
  );
  const available = DISTRIBUTION_BAR_TOTAL_WIDTH - metricValueWidth - 3;
  const metricLabelWidth = Math.min(available - 28, Math.max(24, longestName + 2));
  const barWidth = available - metricLabelWidth;
  const updated = new Date().toISOString().slice(0, 10);

  lines.push(promptSegments("repos/tobias-livadariu", "main", ["m", "u"]));
  lines.push(commandSegments("profile-metrics --ascii --public"));
  lines.push((lineNumber) =>
    metricHeadingSegments({
      marker: "#",
      label: "LANGUAGES",
      items: languages,
      total: totalLanguageBytes,
      lineNumber,
      valueForItem: (language) => language.bytes,
    }),
  );
  lines.push((lineNumber) => [
    { text: "[", color: PALETTE.comment },
    ...makeDistributionBar(
      languages,
      totalLanguageBytes,
      DISTRIBUTION_BAR_CELLS,
      (_language, index) => gutterColor(lineNumber + 1 + index),
      (language) => language.bytes,
      "#",
    ),
    { text: "]", color: PALETTE.comment },
  ]);

  for (const [index, language] of languages.entries()) {
    lines.push((lineNumber) => {
      const lineColor = gutterColor(lineNumber);
      const percentage = languagePercentages[index];

      return [
        { text: `${padRight(language.name, metricLabelWidth)} `, color: lineColor },
        ...makeValueBarSegments(
          language.bytes,
          totalLanguageBytes,
          lineColor,
          barWidth,
        ),
        ...languageMetricValueSegments(
          percentage,
          percentageWidth,
          commitCountWidth,
          lineColor,
        ),
      ];
    });
  }

  lines.push([
    { text: makeAlternatingSeparator(DISTRIBUTION_BAR_TOTAL_WIDTH), color: PALETTE.comment },
  ]);
  lines.push((lineNumber) =>
    metricHeadingSegments({
      marker: "@",
      label: "MONTHLY-COMMITS",
      items: commitRepos,
      total: totalCommits,
      lineNumber,
      valueForItem: (repo) => repo.count,
    }),
  );
  lines.push((lineNumber) => [
    { text: "[", color: PALETTE.comment },
    ...makeDistributionBar(
      commitRepos,
      totalCommits,
      DISTRIBUTION_BAR_CELLS,
      (_repo, index) => gutterColor(lineNumber + 1 + index),
      (repo) => repo.count,
      "@",
    ),
    { text: "]", color: PALETTE.comment },
  ]);

  for (const [index, repo] of commitRepos.entries()) {
    lines.push((lineNumber) => {
      const lineColor = gutterColor(lineNumber);
      const percentage = commitPercentages[index];

      return [
        ...metricLabelSegments(repo, metricLabelWidth, lineColor),
        ...makeValueBarSegments(
          repo.count,
          totalCommits,
          lineColor,
          barWidth,
          "@",
        ),
        ...recentCommitMetricValueSegments(
          repo.count,
          percentage,
          percentageWidth,
          commitCountWidth,
          lineColor,
        ),
      ];
    });
  }

  lines.push([]);
  lines.push([
    { text: "updated: ", color: PALETTE.comment },
    { text: updated, color: PALETTE.fgDim },
  ]);

  return lines;
}

function resolveLine(line, lineNumber) {
  return typeof line === "function" ? line(lineNumber) : line;
}

function segmentsCharLength(segments) {
  return segments.reduce((sum, segment) => sum + segment.text.length, 0);
}

/**
 * The label cell for one commit row.
 *
 * The private bucket is not a repository, so its braces are drawn in the same
 * colour as the dividers and other punctuation while the word itself keeps the
 * row colour. That reads as a category marker rather than a repo named PRIVATE.
 */
function metricLabelSegments(repo, width, lineColor) {
  if (!repo.private) {
    return [{ text: `${padRight(repo.name, width)} `, color: lineColor }];
  }

  const trailing = " ".repeat(Math.max(0, width - PRIVATE_BUCKET_LABEL.length));

  return [
    { text: "{", color: PALETTE.comment },
    { text: "PRIVATE", color: lineColor },
    { text: "}", color: PALETTE.comment },
    { text: `${trailing} `, color: lineColor },
  ];
}

function renderProfileStream(elements, frames, stats) {
  const bodyX = HORIZONTAL_PADDING;
  const contentX = bodyX + GUTTER_WIDTH;
  const artX = contentX + ((TITLE_COLS - ISLAND_COLS) / 2) * CHAR_WIDTH;
  let lineNumber = 1;
  let y = FIRST_BASELINE_Y;
  let columns = TITLE_COLS;

  function line(segments) {
    columns = Math.max(columns, segmentsCharLength(segments));
    pushLine(elements, lineNumber, y, segments, bodyX);
    lineNumber += 1;
    y += LINE_HEIGHT;
  }

  line(promptSegments("repos/tobias-livadariu", "main", ["m", "u"]));
  line(commandSegments("tobifetch"));
  const artY = y;
  for (let row = 0; row < ISLAND_ROWS; row += 1) {
    line([]);
  }

  for (const text of ABOUT_TITLE_ROWS) {
    line([{ text, color: PALETTE.cyan }]);
  }
  for (const segments of infoBlockRows()) {
    line(segments);
  }

  line([]);
  for (const item of metricLines(stats)) {
    line(resolveLine(item, lineNumber));
  }

  return { artX, artY, contentX, endY: y, contentWidth: GUTTER_WIDTH + columns * CHAR_WIDTH };
}

async function buildSvg() {
  const [fontData, frames, stats] = await Promise.all([
    fs.readFile(IOSEVKA_REGULAR_PATH),
    loadIslandFrames(ISLAND_COLS, ISLAND_ROWS),
    fetchProfileStats(),
  ]);
  const fontBase64 = fontData.toString("base64");
  const elements = [];

  const { artX, artY, contentX, endY, contentWidth } = renderProfileStream(elements, frames, stats);

  const svgWidth = Math.ceil(HORIZONTAL_PADDING + contentWidth + HORIZONTAL_PADDING);
  const height = Math.ceil(endY - LINE_HEIGHT + FONT_SIZE + BOTTOM_PADDING);
  const distance = Math.ceil(height + svgWidth * SWEEP_SLOPE + SWEEP_TAIL);
  const revealMs = frames.length * FRAME_MS * REVEAL_TURNS;
  const css = `
@font-face {
  font-family: "Iosevka Term Web";
  src: url(data:font/woff2;base64,${fontBase64}) format("woff2");
  font-weight: 400;
  font-style: normal;
}
text {
  font-size: ${FONT_SIZE}px;
  font-family: "Iosevka Term Web", "Iosevka Term", ui-monospace, "SFMono-Regular", Menlo, monospace;
  font-variant-ligatures: none;
  font-feature-settings: "calt" 0, "liga" 0, "dlig" 0, "zero" 1;
  dominant-baseline: alphabetic;
  white-space: pre;
}
.gutter tspan:first-child, .gutter tspan:last-child { fill-opacity: .62 }
svg {
  text-rendering: geometricPrecision;
  shape-rendering: crispEdges;
}
${frameCss(frames.length, distance, revealMs)}
`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="title desc" viewBox="0 0 ${svgWidth} ${height}" width="${svgWidth}" height="${height}">
<title id="title">Tobias Livadariu terminal profile</title>
<desc id="desc">ASCII terminal profile with animated island art, tobifetch details, language distribution, and public commit distribution over the last ${COMMIT_WINDOW_DAYS} days.</desc>
<style>${css}</style>
<rect width="100%" height="100%" fill="${PALETTE.bg}" />
${renderAnimatedIslandFrames(frames, artX, artY, distance)}
${renderDeparture(frames, artX, artY)}
${renderStars(frames, contentX, artY, revealMs / distance)}
<g id="terminal">${elements.join("")}</g>
${renderSweep(svgWidth, height, distance, artX)}
</svg>
`;
  return { svg, width: svgWidth, height };
}

async function main() {
  const { svg, width, height } = await buildSvg();
  await fs.writeFile(OUTPUT_PATH, svg, "utf8");
  await syncReadmeImage(width, height);
  console.log(`Wrote ${path.relative(ROOT, OUTPUT_PATH)}`);
}

async function syncReadmeImage(width, height) {
  const readme = await fs.readFile(README_PATH, "utf8");
  const imageSrc = PROFILE_SVG_PATH.startsWith("./") ? PROFILE_SVG_PATH : `./${PROFILE_SVG_PATH}`;
  // With both dimensions GitHub adds height:auto and max-width:100%.
  // Leave room for the widest profile column and stay below its 2000px cap.
  const displayWidth = Math.min(1000, Math.floor(2000 * width / height));
  const displayHeight = Math.round(displayWidth * height / width);
  const imageMarkup = `<img src="${imageSrc}" width="${displayWidth}" height="${displayHeight}" alt="ASCII terminal profile for Tobias Livadariu" />`;
  const nextReadme = readme.replace(
    /<img src="[^"]*profile-terminal\.v\d+\.svg" width="(?:100%|\d+)"(?: height="\d+")? alt="ASCII terminal profile for Tobias Livadariu" \/>/,
    imageMarkup,
  );

  if (nextReadme === readme && !readme.includes(imageMarkup)) {
    throw new Error("Could not find the profile SVG image reference in README.md");
  }

  if (nextReadme !== readme) {
    await fs.writeFile(README_PATH, nextReadme, "utf8");
  }
}

await main();
