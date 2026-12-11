const STORAGE_KEY = "iptv_tester_custom_sources_v1";

const state = {
  sources: [],
  results: {}, // id -> { state: 'untested'|'testing'|'ok'|'opaque'|'fail', latency, status, size, channels, note, source: 'browser'|'cloud' }
  group: "live", // 'live' | 'tvbox' | 'all'
  category: "all",
  statusFilter: "all",
  search: "",
  sortBy: "latency-asc",
  isTesting: false,
  abortAllController: null,
  snapshotUpdatedAt: null,
};

const els = {
  tbody: document.getElementById("results-tbody"),
  emptyState: document.getElementById("empty-state"),
  categoryPills: document.getElementById("category-pills"),
  searchInput: document.getElementById("input-search"),
  statusFilter: document.getElementById("select-status-filter"),
  sortSelect: document.getElementById("select-sort"),
  proxySelect: document.getElementById("select-proxy"),
  timeoutSelect: document.getElementById("select-timeout"),
  concurrencySelect: document.getElementById("select-concurrency"),
  btnStartTest: document.getElementById("btn-start-test"),
  btnLoadSnapshot: document.getElementById("btn-load-snapshot"),
  btnExport: document.getElementById("btn-export"),
  btnOpenImport: document.getElementById("btn-open-import"),
  importModal: document.getElementById("import-modal"),
  btnCloseImport: document.getElementById("btn-close-import"),
  btnCancelImport: document.getElementById("btn-cancel-import"),
  btnConfirmImport: document.getElementById("btn-confirm-import"),
  btnClearCustom: document.getElementById("btn-clear-custom"),
  textareaImport: document.getElementById("textarea-import"),
  importGroup: document.getElementById("import-group"),
  importCategory: document.getElementById("import-category"),
  progressWrap: document.getElementById("progress-wrap"),
  progressText: document.getElementById("progress-text"),
  progressPct: document.getElementById("progress-pct"),
  progressBar: document.getElementById("progress-bar"),
  snapshotTime: document.getElementById("snapshot-time"),
  toast: document.getElementById("toast"),
  statTotal: document.getElementById("stat-total"),
  statOk: document.getElementById("stat-ok"),
  statFail: document.getElementById("stat-fail"),
  statAvg: document.getElementById("stat-avg"),
  statFastest: document.getElementById("stat-fastest"),
  countLive: document.getElementById("count-live"),
  countTvbox: document.getElementById("count-tvbox"),
  countAll: document.getElementById("count-all"),
};

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
}

function loadCustomSources() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCustomSources(list) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

async function init() {
  try {
    const res = await fetch("data/sources.json", { cache: "no-store" });
    const baseSources = await res.json();
    const customSources = loadCustomSources();
    state.sources = [...baseSources, ...customSources].map((s, idx) => ({
      ...s,
      _order: idx,
    }));
  } catch (err) {
    showToast("無法載入 sources.json：" + err.message);
  }

  // Try loading cloud snapshot silently on startup
  await loadCloudSnapshot(true);

  updateGroupCounts();
  renderCategoryPills();
  renderTable();
  bindEvents();
}

async function loadCloudSnapshot(silent = false) {
  try {
    const res = await fetch("data/status.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.snapshotUpdatedAt = data.updatedAt || null;
    if (data.results) {
      for (const [id, r] of Object.entries(data.results)) {
        state.results[id] = {
          state: r.ok ? "ok" : "fail",
          latency: r.latency ?? null,
          status: r.status ?? null,
          size: r.size ?? null,
          channels: r.channels ?? null,
          note: r.ok ? `HTTP ${r.status}` : (r.error || `HTTP ${r.status || "錯誤"}`),
          source: "cloud",
        };
      }
    }
    if (state.snapshotUpdatedAt) {
      const dt = new Date(state.snapshotUpdatedAt);
      els.snapshotTime.textContent = `雲端快照：${dt.toLocaleString("zh-TW")}`;
    }
    if (!silent) {
      showToast("已載入 GitHub Actions 雲端檢測快照");
      renderTable();
    }
  } catch {
    if (!silent) {
      showToast("尚無雲端檢測快照資料");
    }
  }
}

function updateGroupCounts() {
  const liveCount = state.sources.filter((s) => s.group === "live").length;
  const tvboxCount = state.sources.filter((s) => s.group === "tvbox").length;
  els.countLive.textContent = liveCount;
  els.countTvbox.textContent = tvboxCount;
  els.countAll.textContent = state.sources.length;
}

function getGroupSources() {
  if (state.group === "all") return state.sources;
  return state.sources.filter((s) => s.group === state.group);
}

function renderCategoryPills() {
  const groupSources = getGroupSources();
  const categories = ["all", ...new Set(groupSources.map((s) => s.category))];
  if (!categories.includes(state.category)) {
    state.category = "all";
  }

  els.categoryPills.innerHTML = categories
    .map((cat) => {
      const count =
        cat === "all"
          ? groupSources.length
          : groupSources.filter((s) => s.category === cat).length;
      const label = cat === "all" ? "全部分類" : cat;
      const active = state.category === cat ? "active" : "";
      return `<button class="pill-btn ${active}" data-cat="${escapeHtml(cat)}">${escapeHtml(label)} (${count})</button>`;
    })
    .join("");
}

function getFilteredSources() {
  const q = state.search.trim().toLowerCase();
  let list = getGroupSources().filter((s) => {
    if (state.category !== "all" && s.category !== state.category) return false;
    if (q && !s.name.toLowerCase().includes(q) && !s.url.toLowerCase().includes(q)) {
      return false;
    }
    const r = state.results[s.id];
    const st = r ? r.state : "untested";
    if (state.statusFilter === "ok" && st !== "ok" && st !== "opaque") return false;
    if (state.statusFilter === "fail" && st !== "fail") return false;
    if (state.statusFilter === "untested" && st !== "untested") return false;
    return true;
  });

  list = sortSources(list);
  return list;
}

function statusRank(st) {
  if (st === "ok") return 3;
  if (st === "opaque") return 2;
  if (st === "testing") return 1;
  if (st === "untested") return 0;
  return -1; // fail
}

function sortSources(list) {
  const copy = [...list];
  const sortBy = state.sortBy;

  copy.sort((a, b) => {
    const ra = state.results[a.id] || { state: "untested" };
    const rb = state.results[b.id] || { state: "untested" };

    if (sortBy === "default") {
      return a._order - b._order;
    }

    if (sortBy === "name-asc") {
      return a.name.localeCompare(b.name, "zh-Hant");
    }

    if (sortBy === "status") {
      const diff = statusRank(rb.state) - statusRank(ra.state);
      if (diff !== 0) return diff;
      const la = ra.latency ?? Infinity;
      const lb = rb.latency ?? Infinity;
      return la - lb;
    }

    if (sortBy === "latency-asc" || sortBy === "latency-desc") {
      const aOk = ra.state === "ok" || ra.state === "opaque";
      const bOk = rb.state === "ok" || rb.state === "opaque";
      if (aOk !== bOk) return aOk ? -1 : 1;
      if (!aOk && !bOk) return statusRank(rb.state) - statusRank(ra.state);
      const la = ra.latency ?? Infinity;
      const lb = rb.latency ?? Infinity;
      return sortBy === "latency-asc" ? la - lb : lb - la;
    }

    if (sortBy === "channels-desc") {
      const ca = ra.channels ?? -1;
      const cb = rb.channels ?? -1;
      if (cb !== ca) return cb - ca;
      return (ra.latency ?? Infinity) - (rb.latency ?? Infinity);
    }

    if (sortBy === "size-desc") {
      const sa = ra.size ?? -1;
      const sb = rb.size ?? -1;
      if (sb !== sa) return sb - sa;
      return (ra.latency ?? Infinity) - (rb.latency ?? Infinity);
    }

    return 0;
  });

  return copy;
}

function formatBytes(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function latencyClass(ms) {
  if (ms == null) return "lat-fail";
  if (ms < 350) return "lat-fast";
  if (ms < 900) return "lat-med";
  return "lat-slow";
}

function renderStats(filtered) {
  const total = filtered.length;
  let ok = 0;
  let fail = 0;
  const latencies = [];
  let fastestItem = null;

  for (const s of filtered) {
    const r = state.results[s.id];
    if (!r) continue;
    if (r.state === "ok" || r.state === "opaque") {
      ok++;
      if (typeof r.latency === "number") {
        latencies.push(r.latency);
        if (!fastestItem || r.latency < fastestItem.latency) {
          fastestItem = { name: s.name, latency: r.latency };
        }
      }
    } else if (r.state === "fail") {
      fail++;
    }
  }

  els.statTotal.textContent = total;
  els.statOk.textContent = ok;
  els.statFail.textContent = fail;
  if (latencies.length > 0) {
    const avg = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
    els.statAvg.textContent = `${avg} ms`;
  } else {
    els.statAvg.textContent = "--";
  }
  els.statFastest.textContent = fastestItem
    ? `${fastestItem.name} (${fastestItem.latency} ms)`
    : "--";
}

function renderTable() {
  const list = getFilteredSources();
  renderStats(list);

  if (list.length === 0) {
    els.tbody.innerHTML = "";
    els.emptyState.classList.remove("hidden");
    return;
  }

  els.emptyState.classList.add("hidden");

  els.tbody.innerHTML = list
    .map((item, idx) => {
      const r = state.results[item.id] || { state: "untested" };
      let statusHtml = `<span class="status-pill status-untested">未測試</span>`;
      if (r.state === "testing") {
        statusHtml = `<span class="status-pill status-testing">⏳ 測試中</span>`;
      } else if (r.state === "ok") {
        const srcTag = r.source === "cloud" ? "☁️ " : "";
        statusHtml = `<span class="status-pill status-ok">${srcTag}✅ 可用 (${r.status || 200})</span>`;
      } else if (r.state === "opaque") {
        statusHtml = `<span class="status-pill status-opaque">🟡 可達 (CORS受限)</span>`;
      } else if (r.state === "fail") {
        const srcTag = r.source === "cloud" ? "☁️ " : "";
        statusHtml = `<span class="status-pill status-fail">${srcTag}❌ ${escapeHtml(r.note || "失敗")}</span>`;
      }

      const latHtml =
        typeof r.latency === "number"
          ? `<span class="latency-val ${latencyClass(r.latency)}">${r.latency} ms</span>`
          : `<span class="latency-val lat-fail">--</span>`;

      const chParts = [];
      if (typeof r.channels === "number" && r.channels > 0) {
        chParts.push(`${r.channels} 頻道`);
      }
      if (typeof r.size === "number" && r.size > 0) {
        chParts.push(formatBytes(r.size));
      }
      const detailHtml = chParts.length
        ? `<span class="detail-sub">${chParts.join(" · ")}</span>`
        : `<span class="detail-sub">--</span>`;

      const ipTag =
        item.ipType && item.ipType !== "Auto"
          ? `<span class="tag tag-ip">${escapeHtml(item.ipType)}</span>`
          : "";
      const customTag = item.isCustom ? `<span class="tag">自訂</span>` : "";

      return `
        <tr data-id="${escapeHtml(item.id)}">
          <td class="col-idx">${idx + 1}</td>
          <td>
            <div class="source-name">${escapeHtml(item.name)}</div>
            <div class="source-meta">
              <span class="tag">${escapeHtml(item.category)}</span>
              ${ipTag}
              ${customTag}
            </div>
          </td>
          <td class="url-cell">
            <div class="url-text" title="${escapeHtml(item.url)}">${escapeHtml(item.url)}</div>
          </td>
          <td>${statusHtml}</td>
          <td>${latHtml}</td>
          <td>${detailHtml}</td>
          <td class="actions-cell">
            <button class="btn btn-ghost btn-sm btn-retest" data-id="${escapeHtml(item.id)}" title="重新測速">🔄</button>
            <button class="btn btn-ghost btn-sm btn-copy" data-url="${escapeHtml(item.url)}" title="複製網址">📋</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function buildTestUrl(rawUrl) {
  const proxy = els.proxySelect.value;
  if (proxy && rawUrl.startsWith("https://raw.githubusercontent.com/")) {
    return proxy + rawUrl;
  }
  return rawUrl;
}

function parseContentStats(text, url) {
  const size = new Blob([text]).size;
  let channels = null;

  if (text.includes("#EXTINF")) {
    const matches = text.match(/#EXTINF/g);
    channels = matches ? matches.length : 0;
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

async function testSingleSource(item, timeoutMs, globalSignal) {
  state.results[item.id] = { state: "testing", source: "browser" };
  renderTable();

  const targetUrl = buildTestUrl(item.url);

  // Check Mixed Content when hosted on HTTPS
  if (location.protocol === "https:" && targetUrl.startsWith("http://")) {
    state.results[item.id] = {
      state: "fail",
      note: "HTTPS 頁阻擋 HTTP",
      source: "browser",
    };
    renderTable();
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  const onGlobalAbort = () => controller.abort("cancelled");
  if (globalSignal) globalSignal.addEventListener("abort", onGlobalAbort);

  const start = performance.now();

  try {
    const res = await fetch(targetUrl, {
      mode: "cors",
      cache: "no-store",
      signal: controller.signal,
    });
    const text = await res.text();
    const latency = Math.round(performance.now() - start);
    clearTimeout(timer);
    if (globalSignal) globalSignal.removeEventListener("abort", onGlobalAbort);

    if (res.ok) {
      const { size, channels } = parseContentStats(text, item.url);
      state.results[item.id] = {
        state: "ok",
        status: res.status,
        latency,
        size,
        channels,
        source: "browser",
      };
    } else {
      state.results[item.id] = {
        state: "fail",
        status: res.status,
        latency,
        note: `HTTP ${res.status}`,
        source: "browser",
      };
    }
  } catch (err) {
    clearTimeout(timer);
    if (globalSignal) globalSignal.removeEventListener("abort", onGlobalAbort);

    if (controller.signal.aborted) {
      const reason = controller.signal.reason;
      state.results[item.id] = {
        state: "fail",
        note: reason === "cancelled" ? "已取消" : "連線超時",
        source: "browser",
      };
      renderTable();
      return;
    }

    // Fallback to no-cors to test server reachability & latency
    const fallbackCtrl = new AbortController();
    const fbTimer = setTimeout(() => fallbackCtrl.abort("timeout"), timeoutMs);
    const fbStart = performance.now();
    try {
      await fetch(targetUrl, {
        mode: "no-cors",
        cache: "no-store",
        signal: fallbackCtrl.signal,
      });
      const fbLatency = Math.round(performance.now() - fbStart);
      clearTimeout(fbTimer);
      state.results[item.id] = {
        state: "opaque",
        latency: fbLatency,
        note: "CORS受限",
        source: "browser",
      };
    } catch {
      clearTimeout(fbTimer);
      state.results[item.id] = {
        state: "fail",
        note: "無法連線",
        source: "browser",
      };
    }
  }

  renderTable();
}

async function startBatchTest() {
  if (state.isTesting) {
    state.abortAllController?.abort();
    state.isTesting = false;
    updateTestButtonUI();
    return;
  }

  const queue = getFilteredSources();
  if (queue.length === 0) {
    showToast("目前清單沒有可測試的項目");
    return;
  }

  const timeoutMs = Number(els.timeoutSelect.value) || 8000;
  const concurrency = Number(els.concurrencySelect.value) || 6;

  state.isTesting = true;
  state.abortAllController = new AbortController();
  updateTestButtonUI();

  els.progressWrap.classList.remove("hidden");
  let completed = 0;
  const total = queue.length;
  updateProgress(0, total);

  let cursor = 0;
  async function worker() {
    while (cursor < queue.length && state.isTesting) {
      const item = queue[cursor++];
      await testSingleSource(item, timeoutMs, state.abortAllController.signal);
      completed++;
      updateProgress(completed, total);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
  await Promise.all(workers);

  state.isTesting = false;
  updateTestButtonUI();
  showToast(`測速完成！共測試 ${completed} 個來源`);
}

function updateProgress(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  els.progressText.textContent = `正在測速... ${done} / ${total}`;
  els.progressPct.textContent = `${pct}%`;
  els.progressBar.style.width = `${pct}%`;
}

function updateTestButtonUI() {
  if (state.isTesting) {
    els.btnStartTest.textContent = "⏹ 停止測速";
    els.btnStartTest.classList.add("running");
  } else {
    els.btnStartTest.textContent = "▶ 開始測速";
    els.btnStartTest.classList.remove("running");
  }
}

async function copyText(text, msg = "已複製到剪貼簿") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(msg);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast(msg);
  }
}

function exportAvailable() {
  const list = getFilteredSources().filter((s) => {
    const r = state.results[s.id];
    return r && (r.state === "ok" || r.state === "opaque");
  });

  if (list.length === 0) {
    showToast("目前沒有標記為「可用」的來源可匯出，請先執行測速");
    return;
  }

  const text = list
    .map((s) => {
      const r = state.results[s.id];
      const lat = r?.latency != null ? ` (${r.latency}ms)` : "";
      return `${s.url} # ${s.name}${lat}`;
    })
    .join("\n");

  copyText(text, `已複製 ${list.length} 筆可用來源（依目前排序）`);
}

function handleImportConfirm() {
  const raw = els.textareaImport.value.trim();
  if (!raw) {
    showToast("請輸入至少一個網址");
    return;
  }

  const group = els.importGroup.value;
  const category = els.importCategory.value.trim() || "自訂來源";
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const existingCustom = loadCustomSources();
  const added = [];

  for (const line of lines) {
    const parts = line.split("#");
    const url = parts[0].trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const name = parts.slice(1).join("#").trim() || new URL(url).hostname;
    const item = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      group,
      category,
      name,
      url,
      ipType: "Auto",
      isCustom: true,
    };
    added.push(item);
  }

  if (added.length === 0) {
    showToast("未偵測到有效的 http/https 網址");
    return;
  }

  const nextCustom = [...existingCustom, ...added];
  saveCustomSources(nextCustom);

  const baseIdx = state.sources.length;
  state.sources.push(...added.map((s, i) => ({ ...s, _order: baseIdx + i })));

  els.textareaImport.value = "";
  els.importModal.classList.add("hidden");
  updateGroupCounts();
  renderCategoryPills();
  renderTable();
  showToast(`已新增 ${added.length} 筆自訂來源`);
}

function handleClearCustom() {
  saveCustomSources([]);
  state.sources = state.sources.filter((s) => !s.isCustom);
  els.importModal.classList.add("hidden");
  updateGroupCounts();
  renderCategoryPills();
  renderTable();
  showToast("已清除所有自訂來源");
}

function bindEvents() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.group = btn.dataset.group;
      state.category = "all";
      renderCategoryPills();
      renderTable();
    });
  });

  els.categoryPills.addEventListener("click", (e) => {
    const btn = e.target.closest(".pill-btn");
    if (!btn) return;
    state.category = btn.dataset.cat;
    renderCategoryPills();
    renderTable();
  });

  els.searchInput.addEventListener("input", (e) => {
    state.search = e.target.value;
    renderTable();
  });

  els.statusFilter.addEventListener("change", (e) => {
    state.statusFilter = e.target.value;
    renderTable();
  });

  els.sortSelect.addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    renderTable();
  });

  document.querySelectorAll("th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (key === "latency") {
        state.sortBy = state.sortBy === "latency-asc" ? "latency-desc" : "latency-asc";
      } else if (key === "status") {
        state.sortBy = "status";
      } else if (key === "channels") {
        state.sortBy = "channels-desc";
      } else if (key === "name") {
        state.sortBy = "name-asc";
      }
      els.sortSelect.value = state.sortBy;
      renderTable();
    });
  });

  els.tbody.addEventListener("click", (e) => {
    const copyBtn = e.target.closest(".btn-copy");
    if (copyBtn) {
      copyText(copyBtn.dataset.url);
      return;
    }
    const retestBtn = e.target.closest(".btn-retest");
    if (retestBtn) {
      const item = state.sources.find((s) => s.id === retestBtn.dataset.id);
      if (item) {
        testSingleSource(item, Number(els.timeoutSelect.value) || 8000);
      }
    }
  });

  els.btnStartTest.addEventListener("click", startBatchTest);
  els.btnLoadSnapshot.addEventListener("click", () => loadCloudSnapshot(false));
  els.btnExport.addEventListener("click", exportAvailable);

  els.btnOpenImport.addEventListener("click", () => els.importModal.classList.remove("hidden"));
  els.btnCloseImport.addEventListener("click", () => els.importModal.classList.add("hidden"));
  els.btnCancelImport.addEventListener("click", () => els.importModal.classList.add("hidden"));
  els.importModal.querySelector(".modal-backdrop").addEventListener("click", () => {
    els.importModal.classList.add("hidden");
  });
  els.btnConfirmImport.addEventListener("click", handleImportConfirm);
  els.btnClearCustom.addEventListener("click", handleClearCustom);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

init();
