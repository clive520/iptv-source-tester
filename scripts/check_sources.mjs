import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const sourcesPath = path.join(rootDir, "data", "sources.json");
const statusPath = path.join(rootDir, "data", "status.json");

const TIMEOUT_MS = 10000;
const CONCURRENCY = 6;

function parseStats(text, url) {
  const size = Buffer.byteLength(text, "utf8");
  let channels = null;

  if (text.includes("#EXTINF")) {
    const m = text.match(/#EXTINF/g);
    channels = m ? m.length : 0;
  } else if (text.trim().startsWith("{")) {
    try {
      const json = JSON.parse(text);
      if (Array.isArray(json.sites)) channels = json.sites.length;
      else if (Array.isArray(json.urls)) channels = json.urls.length;
      else if (Array.isArray(json.lives)) channels = json.lives.length;
    } catch {
      // ignore non-strict JSON
    }
  } else if (url.endsWith(".txt") || text.includes("#genre#")) {
    const lines = text
      .split(/\r?\n/)
      .filter((l) => l.includes(",http") || l.includes("://"));
    if (lines.length > 0) channels = lines.length;
  }

  return { size, channels };
}

async function checkOne(item) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), TIMEOUT_MS);
  const start = performance.now();

  try {
    const res = await fetch(item.url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });
    const text = await res.text();
    const latency = Math.round(performance.now() - start);
    clearTimeout(timer);

    if (res.ok) {
      const { size, channels } = parseStats(text, item.url);
      return { ok: true, status: res.status, latency, size, channels };
    }
    return {
      ok: false,
      status: res.status,
      latency,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    clearTimeout(timer);
    const msg = controller.signal.aborted
      ? "連線超時"
      : err?.cause?.code || err?.message || "連線失敗";
    return {
      ok: false,
      status: null,
      latency: null,
      error: String(msg).slice(0, 40),
    };
  }
}

async function main() {
  const raw = await fs.readFile(sourcesPath, "utf8");
  const sources = JSON.parse(raw);
  const results = {};

  let idx = 0;
  async function worker() {
    while (idx < sources.length) {
      const item = sources[idx++];
      const res = await checkOne(item);
      results[item.id] = res;
      console.log(
        `[${res.ok ? "OK" : "FAIL"}] ${item.id} (${item.name}) - ${res.latency ?? "--"}ms ${res.error || ""}`
      );
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, sources.length) }, () => worker())
  );

  const output = {
    updatedAt: new Date().toISOString(),
    results,
  };
  await fs.writeFile(statusPath, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(`Saved ${Object.keys(results).length} results to data/status.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
