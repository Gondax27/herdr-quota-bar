import { exec, window } from "herdr";

const PATH_CACHE_TTL_MS = 30 * 60 * 1000;
const META_CACHE_TTL_MS = 60 * 60 * 1000;
const BACKOFF_BASE_MS = 5 * 60 * 1000;
const BACKOFF_MAX_MS = 30 * 60 * 1000;

// In-memory caches to avoid spawning ~20 subprocesses on every 5-minute poll.
const pathCache = new Map(); // name -> { exists: boolean, at: number }
const metaCache = new Map(); // id -> { item: object, at: number }
const backoffMap = new Map(); // id -> { failures: number, nextTryAt: number, lastItem: object | null }

function isWindows() {
  return window()?.platform === "windows";
}

function formatReset(iso) {
  if (!iso) return null;
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return "resetting soon";
  const mins = Math.floor(diffMs / 60000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${remMins}m`;
  return `${Math.max(1, remMins)}m`;
}

function clampPct(fraction) {
  if (typeof fraction !== "number" || Number.isNaN(fraction)) return null;
  return Math.max(0, Math.min(100, Math.round(fraction * 100)));
}

function parseKv(text) {
  const out = {};
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(/^([A-Za-z][A-Za-z0-9 ]{1,30}?)\s{2,}(.+)$/);
    if (m) out[m[1].trim().toLowerCase()] = m[2].trim();
  }
  return out;
}

function shouldSkipBackoff(id, force) {
  if (force) return null;
  const entry = backoffMap.get(id);
  if (!entry) return null;
  if (Date.now() < entry.nextTryAt) {
    return entry.lastItem;
  }
  return null;
}

function recordSuccess(id) {
  backoffMap.delete(id);
}

function recordFailure(id, item) {
  const prev = backoffMap.get(id)?.failures ?? 0;
  const failures = prev + 1;
  const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(2, failures - 1));
  backoffMap.set(id, {
    failures,
    nextTryAt: Date.now() + delay,
    lastItem: item,
  });
}

async function commandExists(name, force = false) {
  const cached = pathCache.get(name);
  if (!force && cached && Date.now() - cached.at < PATH_CACHE_TTL_MS) {
    return cached.exists;
  }

  let exists = false;
  try {
    const r = await exec(isWindows() ? "where.exe" : "which", [name], { timeout: 5000 });
    exists = r.code === 0 && Boolean(r.stdout && r.stdout.trim());
  } catch {
    exists = false;
  }
  pathCache.set(name, { exists, at: Date.now() });
  return exists;
}

async function collectAntigravity(force = false) {
  const exists = await commandExists("agy", force);
  if (!exists) return null;

  const skipped = shouldSkipBackoff("agy", force);
  if (skipped) return skipped;

  const base = {
    id: "agy",
    name: "Antigravity",
    short: "AGY",
    icon: "icons/antigravity.svg",
    tint: false,
    installed: true,
    status: "ok",
    primaryPct: null,
    summary: "",
    groups: [],
    meta: [],
    hint: null,
    error: null,
  };

  try {
    const r = await exec("agy", ["usage", "--output-format", "json"], { timeout: 20000 });
    if (r.code !== 0 && !r.stdout?.trim()) {
      const errItem = {
        ...base,
        status: "error",
        summary: "Failed to read usage",
        error: (r.stderr || "agy usage exited with an error").trim().slice(0, 160),
      };
      recordFailure("agy", errItem);
      return errItem;
    }

    const parsed = JSON.parse(r.stdout.trim());
    const rawGroups = parsed?.command?.data?.groups ?? [];
    const groups = rawGroups.map((g) => ({
      name: g.name ?? "Models",
      buckets: (g.buckets ?? []).map((b) => ({
        id: b.id ?? b.window ?? b.name,
        label: b.window === "5h" ? "5h limit" : b.window === "weekly" ? "Weekly limit" : (b.name ?? "Quota"),
        window: b.window ?? "",
        remainingPct: clampPct(b.remaining_fraction),
        resetTime: b.reset_time ?? null,
        resetIn: formatReset(b.reset_time),
      })),
    }));

    const allPcts = groups
      .flatMap((g) => g.buckets)
      .map((b) => b.remainingPct)
      .filter((v) => typeof v === "number");

    const primaryPct = allPcts.length > 0 ? Math.min(...allPcts) : null;
    const summary = primaryPct !== null ? `${primaryPct}% min remaining` : "No bucket data";

    recordSuccess("agy");
    return {
      ...base,
      status: primaryPct !== null ? "ok" : "unknown",
      primaryPct,
      summary,
      groups,
    };
  } catch (err) {
    const errItem = {
      ...base,
      status: "error",
      summary: "Unable to parse usage",
      error: String(err?.message ?? err).slice(0, 160),
    };
    recordFailure("agy", errItem);
    return errItem;
  }
}

async function collectCursor(force = false) {
  const win = isWindows();
  const candidates = win ? ["cursor-agent.cmd", "cursor-agent"] : ["cursor-agent"];
  let bin = null;
  for (const name of candidates) {
    if (await commandExists(name, force)) {
      bin = name;
      break;
    }
  }
  if (!bin) return null;

  const cachedMeta = metaCache.get("cursor");
  if (!force && cachedMeta && Date.now() - cachedMeta.at < META_CACHE_TTL_MS) {
    return cachedMeta.item;
  }

  const skipped = shouldSkipBackoff("cursor", force);
  if (skipped) return skipped;

  const base = {
    id: "cursor",
    name: "Cursor Agent",
    short: "CUR",
    icon: "icons/cursor.svg",
    tint: true,
    installed: true,
    status: "unknown",
    primaryPct: null,
    summary: "Installed",
    groups: [],
    meta: [],
    hint: null,
    error: null,
  };

  try {
    const r = await exec(bin, ["about"], { timeout: 15000 });
    const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    const kv = parseKv(text);
    const version = kv["cli version"] ?? null;
    const tier = kv["subscription tier"] ?? null;
    const email = kv["user email"] ?? null;
    const model = kv["model"] ?? null;

    const meta = [];
    if (version) meta.push({ label: "Version", value: version });
    if (tier) meta.push({ label: "Plan", value: tier });
    if (model) meta.push({ label: "Model", value: model });
    if (email) meta.push({ label: "Account", value: email });

    const loggedOut = email && /not logged in/i.test(email);
    const item = {
      ...base,
      status: loggedOut ? "warn" : "unknown",
      summary: loggedOut ? "Not logged in" : (tier && tier !== "Unknown" ? tier : "No CLI quota API"),
      meta,
      hint: loggedOut
        ? "Run cursor-agent login to connect your account."
        : "Cursor CLI does not expose quota percentages locally.",
    };
    recordSuccess("cursor");
    metaCache.set("cursor", { item, at: Date.now() });
    return item;
  } catch (err) {
    const errItem = {
      ...base,
      status: "error",
      summary: "Check failed",
      error: String(err?.message ?? err).slice(0, 160),
    };
    recordFailure("cursor", errItem);
    return errItem;
  }
}

async function collectCopilot(force = false) {
  const exists = await commandExists("copilot", force);
  if (!exists) return null;

  const cachedMeta = metaCache.get("copilot");
  if (!force && cachedMeta && Date.now() - cachedMeta.at < META_CACHE_TTL_MS) {
    return cachedMeta.item;
  }

  const skipped = shouldSkipBackoff("copilot", force);
  if (skipped) return skipped;

  const base = {
    id: "copilot",
    name: "GitHub Copilot",
    short: "CPL",
    icon: "icons/copilot.svg",
    tint: true,
    installed: true,
    status: "unknown",
    primaryPct: null,
    summary: "Detected",
    groups: [],
    meta: [],
    hint: null,
    error: null,
  };

  try {
    const r = await exec("copilot", ["--version"], { timeout: 10000 });
    const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
    if (/not found/i.test(out)) {
      const item = {
        ...base,
        status: "warn",
        summary: "Shim only",
        meta: [{ label: "Status", value: "CLI binary not installed" }],
        hint: "Run copilot in a terminal to install the GitHub Copilot CLI.",
      };
      recordSuccess("copilot");
      metaCache.set("copilot", { item, at: Date.now() });
      return item;
    }
    const version = out.split(/\r?\n/)[0]?.trim() ?? "Installed";
    const item = {
      ...base,
      status: "ok",
      summary: version,
      meta: [{ label: "Version", value: version }],
      hint: "GitHub Copilot CLI does not expose quota percentages locally.",
    };
    recordSuccess("copilot");
    metaCache.set("copilot", { item, at: Date.now() });
    return item;
  } catch (err) {
    const errItem = {
      ...base,
      status: "error",
      summary: "Check failed",
      error: String(err?.message ?? err).slice(0, 160),
    };
    recordFailure("copilot", errItem);
    return errItem;
  }
}

const PRESENCE_CATALOG = [
  {
    id: "claude",
    name: "Claude Code",
    short: "CLD",
    cmds: ["claude"],
    icon: "icons/claude.svg",
    tint: false,
    hint: "Installed. Quota parsing can be added if needed.",
  },
  {
    id: "codex",
    name: "Codex",
    short: "CDX",
    cmds: ["codex"],
    icon: "icons/codex.svg",
    tint: false,
    hint: "Installed. Quota parsing can be added if needed.",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    short: "GEM",
    cmds: ["gemini"],
    icon: "icons/gemini.svg",
    tint: true,
    hint: "Installed. Quota parsing can be added if needed.",
  },
  {
    id: "opencode",
    name: "OpenCode",
    short: "OPC",
    cmds: ["opencode"],
    icon: "icons/opencode.svg",
    tint: true,
    hint: "Installed. Quota parsing can be added if needed.",
  },
  {
    id: "amp",
    name: "Amp",
    short: "AMP",
    cmds: ["amp"],
    icon: "icons/amp.svg",
    tint: false,
    hint: "Sourcegraph Amp CLI detected.",
  },
  {
    id: "aider",
    name: "Aider",
    short: "AID",
    cmds: ["aider"],
    icon: "icons/agent.svg",
    tint: true,
    hint: "Aider CLI detected.",
  },
  {
    id: "goose",
    name: "Goose",
    short: "GOS",
    cmds: ["goose"],
    icon: "icons/goose.svg",
    tint: true,
    hint: "Block Goose CLI detected.",
  },
  {
    id: "grok",
    name: "Grok",
    short: "GRK",
    cmds: ["grok"],
    icon: "icons/grok.svg",
    tint: true,
    hint: "Grok CLI detected.",
  },
  {
    id: "kimi",
    name: "Kimi CLI",
    short: "KMI",
    cmds: ["kimi"],
    icon: "icons/kimi.svg",
    tint: false,
    hint: "Kimi CLI detected.",
  },
  {
    id: "kiro",
    name: "Kiro",
    short: "KIR",
    cmds: ["kiro-cli", "kiro"],
    icon: "icons/kiro.svg",
    tint: false,
    hint: "Kiro CLI detected.",
  },
  {
    id: "crush",
    name: "Crush",
    short: "CRU",
    cmds: ["crush"],
    icon: "icons/crush.svg",
    tint: false,
    hint: "Crush CLI detected.",
  },
  {
    id: "ollama",
    name: "Ollama",
    short: "OLL",
    cmds: ["ollama"],
    icon: "icons/ollama.svg",
    tint: true,
    hint: "Local Ollama CLI detected (no cloud quota).",
  },
  {
    id: "pi",
    name: "Pi",
    short: "PI",
    cmds: ["pi"],
    icon: "icons/pi.svg",
    tint: true,
    hint: "Pi coding agent CLI detected.",
  },
  {
    id: "qoder",
    name: "Qoder",
    short: "QDR",
    cmds: ["qodercli", "qoder"],
    icon: "icons/qoder.svg",
    tint: true,
    hint: "Qoder CLI detected.",
  },
  {
    id: "hermes",
    name: "Hermes",
    short: "HRM",
    cmds: ["hermes"],
    icon: "icons/hermes.svg",
    tint: true,
    hint: "Hermes CLI detected.",
  },
  {
    id: "mastracode",
    name: "Mastra Code",
    short: "MST",
    cmds: ["mastracode"],
    icon: "icons/mastracode.svg",
    tint: true,
    hint: "Mastra Code CLI detected.",
  },
];

async function collectSimplePresence(spec, force = false) {
  let foundCmd = null;
  for (const cmd of spec.cmds) {
    if (await commandExists(cmd, force)) {
      foundCmd = cmd;
      break;
    }
  }
  if (!foundCmd) return null;

  const cachedMeta = metaCache.get(spec.id);
  if (!force && cachedMeta && Date.now() - cachedMeta.at < META_CACHE_TTL_MS) {
    return cachedMeta.item;
  }

  let version = null;
  try {
    const r = await exec(foundCmd, ["--version"], { timeout: 5000 });
    const first = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split(/\r?\n/)[0]?.trim();
    if (r.code === 0 && first && first.length <= 48) {
      version = first;
    }
  } catch {
    // Presence still counts even if --version fails or isn't supported.
  }

  const item = {
    id: spec.id,
    name: spec.name,
    short: spec.short,
    icon: spec.icon,
    tint: Boolean(spec.tint),
    installed: true,
    status: "unknown",
    primaryPct: null,
    summary: version ?? "Installed",
    groups: [],
    meta: [
      { label: "CLI", value: foundCmd },
      ...(version ? [{ label: "Version", value: version }] : []),
    ],
    hint: spec.hint,
    error: null,
  };
  metaCache.set(spec.id, { item, at: Date.now() });
  return item;
}

export async function collectAllHarnesses({ force = false } = {}) {
  const [agy, cursor, copilot, ...others] = await Promise.all([
    collectAntigravity(force),
    collectCursor(force),
    collectCopilot(force),
    ...PRESENCE_CATALOG.map((spec) => collectSimplePresence(spec, force)),
  ]);

  const items = [agy, cursor, copilot, ...others].filter(Boolean);
  return {
    updatedAt: Date.now(),
    items,
  };
}

export { formatReset };
