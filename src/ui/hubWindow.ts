import { acquire, type AcquireOutcome, type AcquireProgress } from "../app/acquire";
import { parseCatalog } from "../core/catalog";
import { formatBytes, totalBytes } from "../core/format";
import { addRecord, localState, readRecords, removeRecord, seriesToCheck, uidsToCheck, writeRecords, type AcquiredRecord, type LocalState, type Presence, type SeriesPresence } from "../core/local";
import type { Dataset, DatasetFile, SourceId } from "../core/types";
import { KAGGLE_SECRET_KEY, KAGGLE_SECRET_TOKEN, kaggleSearchUrl, parseKaggleSearch } from "../sources/kaggle";
import { parseTciaCollections, parseTciaSeries, parseTciaStudies, tciaCollectionsUrl, tciaSeriesUrl, tciaStudiesUrl, type TciaStudy } from "../sources/tcia";
import { parseZenodoSearch, zenodoSearchUrl, ZENODO_PAGE_SIZE } from "../sources/zenodo";
import { translator, type MessageKey, type Translate } from "./messages";
import { STYLE } from "./style";

/** 画面が使う host の一部（本体の `MainScreenPluginHost` の部分集合。テストでは偽物を渡す）。 */
export interface HubHost {
  locale: string;
  notify: (message: string) => void;
  net?: {
    request: (req: { url: string; accept?: string; secret?: string }) => Promise<any>;
    download: (req: any, opts?: any) => Promise<any>;
    importDownload: (downloadId: string, req?: { label?: string }) => Promise<any>;
    discardDownload: (downloadId: string) => Promise<void>;
  };
  findStudies?: (req: { studyInstanceUIDs: string[] }) => Promise<Presence[]>;
  /** シリーズの照会（本体の新しい版だけ）。無ければ、検査の単位で確かめる。 */
  findSeries?: (req: { seriesInstanceUIDs: string[] }) => Promise<SeriesPresence[]>;
  loadSettings?: () => Promise<Record<string, unknown>>;
  saveSettings?: (value: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  secrets?: {
    set: (name: string, value: string) => Promise<{ ok: boolean; persisted: boolean; error?: string }>;
    has: (name: string) => Promise<{ hasValue: boolean; persisted: boolean }>;
    delete: (name: string) => Promise<boolean>;
  };
}

type Tab = "catalog" | "search" | "local";
const TCIA_STUDY_ROWS = 200;

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

/**
 * Hub の画面を `container` の中に組む。戻り値の `dispose` は窓を閉じるときに呼ぶ（取得中なら中止する）。
 */
export function mountHub(container: HTMLElement, host: HubHost, catalogJson: unknown): { dispose: () => void; busy: () => boolean } {
  const t: Translate = translator(host.locale);
  const catalog = parseCatalog(catalogJson);

  const root = h("div", { class: "odh", "data-testid": "odh-root", lang: host.locale === "ja" ? "ja" : "en" });
  root.append(h("style", {}, STYLE));
  container.replaceChildren(root);

  const available = !!(host.net && host.findStudies && host.loadSettings && host.saveSettings);
  if (!available) {
    root.append(h("p", { class: "odh-msg odh-warn", "data-testid": "odh-unavailable" }, t("needsNewerCore")));
    return { dispose: () => undefined, busy: () => false };
  }
  const net = host.net!;
  const findStudies = host.findStudies!;
  const findSeries = host.findSeries ?? null;

  // ---- 状態 ----
  let tab: Tab = "catalog";
  let records: AcquiredRecord[] = [];
  let settings: Record<string, unknown> = {};
  const presence = new Map<string, Presence>();
  const seriesPresence = new Map<string, SeriesPresence>();
  let running: { key: string; abort: AbortController; progress: AcquireProgress | null } | null = null;
  let lastResult: { key: string; kind: "ok" | "warn" | "err"; lines: string[] } | null = null;
  let confirming: { dataset: Dataset; files: DatasetFile[] } | null = null;
  let disposed = false;

  const search = {
    source: "zenodo" as SourceId,
    query: "",
    page: 1,
    loading: false,
    error: "" as string,
    zenodo: null as null | { total: number; datasets: Dataset[]; dropped: number },
    kaggle: null as null | Dataset[],
    tcia: { collections: null as null | string[], filter: "", collection: "", studies: null as null | TciaStudy[], studyFilter: "", study: null as null | TciaStudy, series: null as null | Dataset[] },
    kaggleKey: { token: null as null | { hasValue: boolean; persisted: boolean }, key: null as null | { hasValue: boolean; persisted: boolean }, kind: "token" as "token" | "key" },
  };
  /** ファイルの選択（データセットの鍵 → 選んだファイル名）。 */
  const selection = new Map<string, Set<string>>();

  // ---- 骨組み ----
  const tabs = h("div", { class: "odh-tabs", role: "tablist" });
  const body = h("div", { class: "odh-body", "data-testid": "odh-body" });
  const activity = h("div", { class: "odh-activity", "data-testid": "odh-activity", "aria-live": "polite" });
  root.append(
    h("div", { class: "odh-head" }, h("h1", {}, t("title")), h("p", { class: "odh-disclaimer" }, t("disclaimer"))),
    tabs,
    body,
    activity,
  );

  // ---- 共通 ----
  const errorText = (r: { error?: string; message?: string; cancelled?: boolean }, fileName?: string | null): string => {
    const code = r.error ?? "failed";
    // 通信先の確認で断ったときは、取り消しでも理由を出す（何を断ったのかが分かるように）
    if (r.cancelled && code !== "consent-denied") return t("cancelled");
    const known: Record<string, MessageKey> = {
      "not-importable": "err_not_importable",
      "no-dicom": "err_no_dicom",
      "consent-denied": "err_consent_denied",
      "secret-not-set": "err_secret_not_set",
      "desktop-only": "err_desktop_only",
      network: "err_network",
    };
    if (known[code]) return t(known[code], { name: fileName ?? "" });
    return t("err_generic", { code, message: r.message ? `: ${r.message}` : "" });
  };

  /** 検索・一覧の GET。失敗は文言にして投げる。 */
  async function getText(url: string, secret?: string | null): Promise<string> {
    const r = await net.request({ url, accept: "application/json", ...(secret ? { secret } : {}) });
    if (!r.ok) throw new Error(errorText(r));
    if (r.status === 429) throw new Error(t("err_rate"));
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error(t("err_http", { status: r.status })), { status: r.status });
    if (r.status < 200 || r.status >= 300) throw new Error(t("err_http", { status: r.status }));
    return r.body as string;
  }

  async function refreshPresence(datasets: Dataset[]): Promise<void> {
    const uids = new Set<string>();
    for (const r of records) for (const u of r.studyInstanceUIDs) uids.add(u);
    for (const d of datasets) for (const u of d.studyInstanceUIDs) uids.add(u);
    const all = [...uids];
    for (let i = 0; i < all.length; i += 500) {
      const part = all.slice(i, i + 500);
      const res = await findStudies({ studyInstanceUIDs: part });
      for (const u of part) presence.delete(u);
      for (const p of res) presence.set(p.studyInstanceUID, p);
    }
    if (!findSeries) return;
    const series = new Set<string>();
    for (const r of records) for (const u of seriesToCheck(null, r)) series.add(u);
    for (const d of datasets) for (const u of d.seriesInstanceUIDs) series.add(u);
    const allSeries = [...series];
    for (let i = 0; i < allSeries.length; i += 500) {
      const part = allSeries.slice(i, i + 500);
      const res = await findSeries({ seriesInstanceUIDs: part });
      for (const u of part) seriesPresence.delete(u);
      for (const p of res) seriesPresence.set(p.seriesInstanceUID, p);
    }
  }

  const recordOf = (key: string): AcquiredRecord | null => records.find((r) => r.key === key) ?? null;
  const stateOf = (d: Pick<Dataset, "key" | "studyInstanceUIDs" | "seriesInstanceUIDs">): LocalState => {
    const rec = recordOf(d.key);
    return localState(
      d,
      rec,
      uidsToCheck(d, rec).map((u) => presence.get(u)).filter((p): p is Presence => !!p),
      findSeries ? seriesToCheck(d, rec).map((u) => seriesPresence.get(u)).filter((p): p is SeriesPresence => !!p) : null,
    );
  };

  function visibleDatasets(): Dataset[] {
    if (tab === "catalog") return catalog.datasets;
    if (tab === "search") {
      if (search.source === "zenodo") return search.zenodo?.datasets ?? [];
      if (search.source === "kaggle") return search.kaggle ?? [];
      return search.tcia.series ?? [];
    }
    return [];
  }

  // ---- 部品 ----
  /** 状態の内訳（何の単位で確かめたか・いくつあるか・画像の枚数）。 */
  function statusDetail(st: LocalState): string {
    if (st.basis === "series") return t("statusDetailSeries", { a: st.presentSeries, b: st.totalSeries, n: st.instances });
    return t(st.status === "present" || st.status === "partial" ? "statusDetailStudyOnly" : "statusDetail", { a: st.presentStudies, b: st.totalStudies, n: st.instances });
  }

  function statusChip(st: LocalState): HTMLElement {
    const key = `status_${st.status.replace(/-/g, "_")}` as MessageKey;
    const chip = h("span", { class: `odh-chip odh-st-${st.status}`, "data-testid": "odh-status", "data-status": st.status }, t(key));
    if (st.status !== "not-acquired") chip.title = statusDetail(st);
    chip.dataset.basis = st.basis;
    return chip;
  }

  function licenseBadges(d: Pick<Dataset, "license">): HTMLElement {
    const box = h("span", { class: "odh-lic" });
    box.append(h("span", { class: d.license.name ? "odh-chip" : "odh-chip odh-chip-warn", "data-testid": "odh-license" }, d.license.name || t("licenseUnknown")));
    if (d.license.commercial === "not-allowed") box.append(h("span", { class: "odh-chip odh-chip-bad", "data-testid": "odh-nc" }, t("commercialNo")));
    else if (d.license.commercial === "unknown" && d.license.name) box.append(h("span", { class: "odh-chip odh-chip-warn" }, t("commercialUnknown")));
    return box;
  }

  function verifyText(d: Dataset, f: DatasetFile): string {
    if (f.expect?.md5 || f.expect?.sha256) return t("verifyChecksum");
    if (d.expectedInstances != null) return t("verifyCount", { n: d.expectedInstances });
    return t("verifyNone");
  }

  function chosenFiles(d: Dataset): DatasetFile[] {
    const importable = d.files.filter((f) => f.importable);
    if (importable.length <= 1) return importable;
    let sel = selection.get(d.key);
    if (!sel) {
      // 既定: 取り込めるものが複数あるときは、最初の 1 つだけ（大きなレコードを丸ごと取らない）
      sel = new Set([importable[0].name]);
      selection.set(d.key, sel);
    }
    return importable.filter((f) => sel!.has(f.name));
  }

  function datasetCard(d: Dataset): HTMLElement {
    const st = stateOf(d);
    const card = h("div", { class: "odh-card", "data-testid": "odh-card", "data-key": d.key });
    // ファイルを選べるデータは、選んだ分の大きさを出す（一覧に出し切れないレコードの合計は分からない）
    const multi = d.files.filter((f) => f.importable).length > 1;
    const sizeAll = totalBytes(multi ? chosenFiles(d) : d.files);
    // 照合に使える大きさ（配布元が示す、取得するファイルそのものの大きさ）が無いものは、目安
    const approx = d.files.some((f) => f.expect?.size == null);
    card.append(
      h(
        "div",
        { class: "odh-card-head" },
        h("span", { class: `odh-chip odh-src odh-src-${d.source}` }, t(`source_${d.source}` as MessageKey)),
        h("strong", { class: "odh-card-title" }, d.title),
        statusChip(st),
      ),
    );
    if (d.description) card.append(h("p", { class: "odh-desc" }, d.description));
    const meta = h("div", { class: "odh-meta" }, licenseBadges(d));
    meta.append(h("span", { "data-testid": "odh-size" }, `${multi ? t("sizeSelected") : t("size")}: ${formatBytes(sizeAll, t("sizeUnknown"))}${sizeAll != null && approx ? t("sizeApprox") : ""}`));
    if (d.modality) meta.append(h("span", {}, d.modality));
    card.append(meta);
    if (d.landingUrl) card.append(h("div", { class: "odh-url" }, `${t("landing")}: `, h("code", { "data-testid": "odh-landing" }, d.landingUrl)));

    const importable = d.files.filter((f) => f.importable);
    if (d.files.length > 1 || importable.length === 0) {
      const list = h("div", { class: "odh-files" });
      const sel = new Set(chosenFiles(d).map((f) => f.name));
      for (const f of d.files) {
        const id = `odh-f-${Math.random().toString(36).slice(2)}`;
        const cb = h("input", { type: "checkbox", id, disabled: !f.importable || !!running, checked: sel.has(f.name) });
        cb.addEventListener("change", () => {
          const s = selection.get(d.key) ?? new Set<string>();
          if (cb.checked) s.add(f.name);
          else s.delete(f.name);
          selection.set(d.key, s);
          render();
        });
        list.append(
          h(
            "label",
            { class: f.importable ? "odh-file" : "odh-file odh-file-off", for: id },
            cb,
            h("span", { class: "odh-file-name" }, f.name),
            h("span", { class: "odh-file-size" }, formatBytes(f.bytes, t("sizeUnknown"))),
            h("span", { class: "odh-file-note" }, f.importable ? verifyText(d, f) : t("notImportable")),
          ),
        );
      }
      card.append(list);
      if (d.moreFiles > 0) card.append(h("p", { class: "odh-small" }, t("moreFiles", { n: d.moreFiles })));
    } else if (importable.length === 1) {
      card.append(h("p", { class: "odh-small" }, verifyText(d, importable[0])));
    }

    const files = chosenFiles(d);
    const btn = h("button", { class: "odh-btn odh-primary", type: "button", "data-testid": "odh-acquire", disabled: files.length === 0 || !!running }, st.status === "not-acquired" || st.status === "study-present" ? t("acquire") : t("acquireAgain"));
    btn.addEventListener("click", () => {
      confirming = { dataset: d, files };
      render();
    });
    card.append(h("div", { class: "odh-actions" }, btn));

    if (confirming?.dataset.key === d.key) card.append(confirmBox(confirming.dataset, confirming.files));
    if (running?.key === d.key) card.append(progressBox());
    if (lastResult?.key === d.key) card.append(resultBox());
    return card;
  }

  function confirmBox(d: Dataset, files: DatasetFile[]): HTMLElement {
    const box = h("div", { class: "odh-confirm", "data-testid": "odh-confirm", role: "group", "aria-label": t("confirmTitle") });
    const size = totalBytes(files);
    box.append(h("strong", {}, t("confirmTitle")), h("p", {}, t("confirmBody")));
    const dl = h("dl", {});
    dl.append(h("dt", {}, t("license")), h("dd", {}, licenseBadges(d)));
    dl.append(h("dt", {}, t("size")), h("dd", {}, formatBytes(size, t("sizeUnknown"))));
    dl.append(h("dt", {}, t("files")), h("dd", {}, files.map((f) => f.name).join(", ")));
    if (d.landingUrl) dl.append(h("dt", {}, t("landing")), h("dd", {}, h("code", {}, d.landingUrl)));
    box.append(dl);
    for (const n of d.notes) {
      const key = `note_${n.replace(/-/g, "_")}` as MessageKey;
      box.append(h("p", { class: "odh-note" }, t(key)));
    }
    const id = `odh-c-${Math.random().toString(36).slice(2)}`;
    const check = h("input", { type: "checkbox", id, "data-testid": "odh-confirm-check" });
    const go = h("button", { class: "odh-btn odh-primary", type: "button", disabled: true, "data-testid": "odh-confirm-go" }, t("confirmGo"));
    const cancel = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-confirm-cancel" }, t("cancel"));
    check.addEventListener("change", () => {
      go.disabled = !check.checked;
    });
    cancel.addEventListener("click", () => {
      confirming = null;
      render();
    });
    go.addEventListener("click", () => {
      confirming = null;
      void runAcquire(d, files);
    });
    box.append(h("label", { class: "odh-check", for: id }, check, t("confirmCheck")), h("div", { class: "odh-actions" }, cancel, go));
    return box;
  }

  function progressBox(): HTMLElement {
    const p = running?.progress;
    const box = h("div", { class: "odh-progress", "data-testid": "odh-progress" });
    if (p) {
      const stage = t(`stage_${p.stage}` as MessageKey);
      const file = p.fileName ? t("progressFile", { i: p.fileIndex + 1, n: p.fileCount, name: p.fileName }) : "";
      box.append(h("div", {}, `${stage} ${file}`));
      if (p.stage === "downloading") {
        const known = p.totalBytes > 0;
        const bar = h("progress", known ? { max: "1", value: String(Math.min(1, p.receivedBytes / p.totalBytes)) } : {});
        box.append(bar, h("span", { class: "odh-small" }, known ? `${formatBytes(p.receivedBytes)} / ${formatBytes(p.totalBytes)}` : formatBytes(p.receivedBytes)));
      }
    }
    const stop = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-stop", disabled: p?.stage !== "downloading" }, t("stop"));
    stop.addEventListener("click", () => running?.abort.abort());
    box.append(stop);
    return box;
  }

  function resultBox(): HTMLElement {
    const r = lastResult!;
    const box = h("div", { class: `odh-result odh-result-${r.kind}`, "data-testid": "odh-result", "data-kind": r.kind, role: r.kind === "err" ? "alert" : "status" });
    for (const line of r.lines) box.append(h("p", {}, line));
    return box;
  }

  // ---- 取得 ----
  async function runAcquire(d: Dataset, files: DatasetFile[]): Promise<void> {
    if (running) return;
    const abort = new AbortController();
    running = { key: d.key, abort, progress: null };
    lastResult = null;
    render();
    let out: AcquireOutcome;
    try {
      out = await acquire({ net, findStudies, ...(findSeries ? { findSeries } : {}) }, d, files, {
        signal: abort.signal,
        onProgress: (p) => {
          if (!running) return;
          running.progress = p;
          renderActivityAndProgress();
        },
      });
    } catch (e) {
      out = { ok: false, cancelled: false, error: "failed", message: String((e as Error)?.message ?? e), fileName: null };
    }
    running = null;
    if (disposed) return;
    if (!out.ok) {
      lastResult = { key: d.key, kind: out.cancelled ? "warn" : "err", lines: [errorText(out, out.fileName)] };
      render();
      return;
    }
    const lines = [out.record.series ? t("doneSeries", { n: out.record.instances, s: out.record.series.length }) : t("done", { n: out.record.instances, s: out.record.studyInstanceUIDs.length })];
    if (out.skipped > 0) lines.push(t("doneSkipped", { n: out.skipped }));
    if (out.failed > 0) lines.push(t("doneFailed", { n: out.failed }));
    if (out.verifiedFiles > 0) lines.push(t("doneVerified", { a: out.verifiedFiles, b: out.fileCount }));
    if (out.fewerThanExpected) lines.push(t("doneFewer", { n: out.record.instances, e: d.expectedInstances ?? 0 }));
    else if (d.expectedInstances != null) lines.push(t("doneCount", { n: out.record.instances, e: d.expectedInstances }));
    if (out.verifiedFiles === 0 && d.expectedInstances == null) lines.push(t("doneUnverified"));
    if (out.stopped) lines.push(t("doneStopped", { name: out.stopped.fileName, reason: errorText(out.stopped, out.stopped.fileName) }));
    records = addRecord(records, out.record);
    settings = writeRecords(settings, records);
    const saved = await host.saveSettings!(settings);
    if (!saved.ok) lines.push(t("saveFailed", { code: saved.error ?? "?" }));
    await refreshPresence([d]);
    lines.push(t("doneHint"));
    const warn = out.failed > 0 || out.fewerThanExpected || !!out.stopped || !saved.ok;
    lastResult = { key: d.key, kind: warn ? "warn" : "ok", lines };
    render();
  }

  // ---- タブ: カタログ ----
  function renderCatalog(): void {
    body.append(h("p", { class: "odh-small" }, t("catalogIntro", { v: catalog.version || "?" })));
    if (catalog.problems.length > 0) body.append(h("p", { class: "odh-msg odh-warn", "data-testid": "odh-catalog-problems" }, t("catalogProblems", { n: catalog.problems.length })));
    if (catalog.datasets.length === 0) body.append(h("p", { class: "odh-msg", "data-testid": "odh-catalog-empty" }, t("catalogEmpty")));
    for (const d of catalog.datasets) body.append(datasetCard(d));
  }

  // ---- タブ: 検索 ----
  function kaggleSecret(): string | null {
    if (search.kaggleKey.token?.hasValue) return KAGGLE_SECRET_TOKEN;
    if (search.kaggleKey.key?.hasValue) return KAGGLE_SECRET_KEY;
    return null;
  }

  async function loadKaggleKeyStatus(): Promise<void> {
    if (!host.secrets) return;
    search.kaggleKey.token = await host.secrets.has(KAGGLE_SECRET_TOKEN);
    search.kaggleKey.key = await host.secrets.has(KAGGLE_SECRET_KEY);
  }

  async function doSearch(): Promise<void> {
    if (search.loading) return;
    search.loading = true;
    search.error = "";
    render();
    try {
      if (search.source === "zenodo") {
        search.zenodo = parseZenodoSearch(await getText(zenodoSearchUrl(search.query || "dicom", search.page)));
      } else if (search.source === "kaggle") {
        const secret = kaggleSecret();
        try {
          search.kaggle = parseKaggleSearch(await getText(kaggleSearchUrl(search.query || "dicom", search.page), secret), secret);
        } catch (e) {
          const status = (e as { status?: number }).status;
          if (status === 401 || status === 403) throw new Error(t("kaggleKeyNeeded", { status }));
          throw e;
        }
      }
      await refreshPresence(visibleDatasets());
    } catch (e) {
      search.error = e instanceof SyntaxError ? t("err_parse") : String((e as Error).message ?? e);
    }
    search.loading = false;
    render();
  }

  async function tciaStep(fn: () => Promise<void>): Promise<void> {
    if (search.loading) return;
    search.loading = true;
    search.error = "";
    render();
    try {
      await fn();
    } catch (e) {
      search.error = e instanceof SyntaxError ? t("err_parse") : String((e as Error).message ?? e);
    }
    search.loading = false;
    render();
  }

  function renderSearch(): void {
    const sel = h("select", { "data-testid": "odh-source", "aria-label": t("searchSource") });
    for (const s of ["zenodo", "tcia", "kaggle"] as SourceId[]) sel.append(h("option", { value: s, selected: s === search.source }, t(`source_${s}` as MessageKey)));
    sel.addEventListener("change", () => {
      search.source = sel.value as SourceId;
      search.page = 1;
      search.error = "";
      if (search.source === "kaggle") void loadKaggleKeyStatus().then(render);
      render();
    });
    const bar = h("div", { class: "odh-searchbar" }, h("label", {}, t("searchSource"), " ", sel));
    if (search.source !== "tcia") {
      const input = h("input", { type: "search", value: search.query, placeholder: t("searchPlaceholder"), "data-testid": "odh-query", "aria-label": t("search") });
      input.addEventListener("input", () => {
        search.query = input.value;
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          search.page = 1;
          void doSearch();
        }
      });
      const go = h("button", { class: "odh-btn odh-primary", type: "button", "data-testid": "odh-search", disabled: search.loading }, search.loading ? t("searching") : t("search"));
      go.addEventListener("click", () => {
        search.page = 1;
        void doSearch();
      });
      bar.append(input, go);
    }
    body.append(bar, h("p", { class: "odh-small" }, t(`searchHint_${search.source}` as MessageKey)));
    if (search.error) body.append(h("p", { class: "odh-msg odh-err", "data-testid": "odh-search-error", role: "alert" }, search.error));

    if (search.source === "zenodo") renderPaged(search.zenodo?.datasets ?? null, search.zenodo?.total ?? null, search.zenodo?.dropped ?? 0, ZENODO_PAGE_SIZE);
    else if (search.source === "kaggle") {
      renderKaggleKey();
      renderPaged(search.kaggle, null, 0, 20);
    } else renderTcia();
  }

  function renderPaged(list: Dataset[] | null, total: number | null, dropped: number, pageSize: number): void {
    if (list === null) return;
    if (total != null) body.append(h("p", { class: "odh-small", "data-testid": "odh-search-total" }, t("searchTotal", { n: total, a: list.length, p: search.page })));
    if (dropped > 0) body.append(h("p", { class: "odh-small" }, t("searchDropped", { n: dropped })));
    if (list.length === 0) body.append(h("p", { class: "odh-msg", "data-testid": "odh-search-empty" }, t("searchEmpty")));
    for (const d of list) body.append(datasetCard(d));
    const prev = h("button", { class: "odh-btn", type: "button", disabled: search.page <= 1 || search.loading }, t("prev"));
    const next = h("button", { class: "odh-btn", type: "button", disabled: list.length + dropped < pageSize || search.loading }, t("next"));
    prev.addEventListener("click", () => {
      search.page--;
      void doSearch();
    });
    next.addEventListener("click", () => {
      search.page++;
      void doSearch();
    });
    body.append(h("div", { class: "odh-actions" }, prev, next));
  }

  function renderKaggleKey(): void {
    if (!host.secrets) return;
    const k = search.kaggleKey;
    const statusText = (s: { hasValue: boolean; persisted: boolean } | null) => (!s?.hasValue ? t("kaggleKeyUnset") : s.persisted ? t("kaggleKeySet") : t("kaggleKeySetSession"));
    const box = h("details", { class: "odh-key", "data-testid": "odh-kaggle-key" }, h("summary", {}, `${t("kaggleKey")}: ${statusText(k.token?.hasValue ? k.token : k.key)}`));
    const kind = h("select", { "aria-label": t("kaggleKey") });
    kind.append(h("option", { value: "token", selected: k.kind === "token" }, t("kaggleKeyKind_token")), h("option", { value: "key", selected: k.kind === "key" }, t("kaggleKeyKind_key")));
    kind.addEventListener("change", () => {
      k.kind = kind.value as "token" | "key";
    });
    // 値は画面にも状態にも残さない（保存したら欄を空にする）
    const input = h("input", { type: "password", autocomplete: "off", spellcheck: "false", "aria-label": t("kaggleKey"), "data-testid": "odh-kaggle-input" });
    const save = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-kaggle-save" }, t("kaggleKeySave"));
    const del = h("button", { class: "odh-btn", type: "button" }, t("kaggleKeyDelete"));
    save.addEventListener("click", async () => {
      const value = input.value;
      input.value = "";
      if (!value.trim()) return;
      const r = await host.secrets!.set(k.kind === "token" ? KAGGLE_SECRET_TOKEN : KAGGLE_SECRET_KEY, value.trim());
      if (!r.ok) search.error = t("err_generic", { code: r.error ?? "failed", message: "" });
      await loadKaggleKeyStatus();
      render();
    });
    del.addEventListener("click", async () => {
      await host.secrets!.delete(KAGGLE_SECRET_TOKEN);
      await host.secrets!.delete(KAGGLE_SECRET_KEY);
      await loadKaggleKeyStatus();
      render();
    });
    box.append(h("p", { class: "odh-small" }, t("kaggleKeyHelp")), h("div", { class: "odh-searchbar" }, kind, input, save, del));
    body.append(box);
  }

  function renderTcia(): void {
    const tc = search.tcia;
    if (tc.collections === null) {
      const load = h("button", { class: "odh-btn odh-primary", type: "button", "data-testid": "odh-tcia-load", disabled: search.loading }, search.loading ? t("searching") : t("tciaLoad"));
      load.addEventListener("click", () =>
        void tciaStep(async () => {
          tc.collections = parseTciaCollections(await getText(tciaCollectionsUrl()));
        }),
      );
      body.append(load);
      return;
    }
    if (tc.study) {
      const back = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-tcia-back" }, t("tciaBack"));
      back.addEventListener("click", () => {
        tc.study = null;
        tc.series = null;
        render();
      });
      body.append(back, h("h2", {}, `${tc.collection} / ${tc.study.subjectId} — ${t("tciaSeries", { n: tc.series?.length ?? 0 })}`));
      for (const d of tc.series ?? []) body.append(datasetCard(d));
      return;
    }
    if (tc.collection) {
      const back = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-tcia-back" }, t("tciaBack"));
      back.addEventListener("click", () => {
        tc.collection = "";
        tc.studies = null;
        render();
      });
      const q = tc.studyFilter.trim().toLowerCase();
      const all = tc.studies ?? [];
      const hit = q ? all.filter((s) => `${s.subjectId} ${s.description}`.toLowerCase().includes(q)) : all;
      const shown = hit.slice(0, TCIA_STUDY_ROWS);
      const filter = h("input", { type: "search", value: tc.studyFilter, placeholder: t("tciaStudyFilter"), "aria-label": t("tciaStudyFilter"), "data-testid": "odh-tcia-study-filter" });
      filter.addEventListener("change", () => {
        tc.studyFilter = filter.value;
        render();
      });
      body.append(back, h("h2", {}, t("tciaStudies", { c: tc.collection, n: hit.length, a: shown.length })), filter);
      const list = h("div", { class: "odh-list", "data-testid": "odh-tcia-studies" });
      for (const s of shown) {
        const b = h("button", { class: "odh-row", type: "button", disabled: search.loading }, h("strong", {}, s.subjectId || s.studyInstanceUID), h("span", {}, s.description), h("span", {}, s.date), h("span", {}, s.seriesCount != null ? t("series", { n: s.seriesCount }) : ""));
        b.addEventListener("click", () =>
          void tciaStep(async () => {
            const series = parseTciaSeries(await getText(tciaSeriesUrl(s.studyInstanceUID)));
            tc.study = s;
            tc.series = series;
            await refreshPresence(series);
          }),
        );
        list.append(b);
      }
      body.append(list);
      return;
    }
    const filter = h("input", { type: "search", value: tc.filter, placeholder: t("tciaFilter"), "aria-label": t("tciaFilter"), "data-testid": "odh-tcia-filter" });
    filter.addEventListener("input", () => {
      tc.filter = filter.value;
      renderList();
    });
    const list = h("div", { class: "odh-list odh-list-cols", "data-testid": "odh-tcia-collections" });
    const renderList = (): void => {
      const q = tc.filter.trim().toLowerCase();
      list.replaceChildren();
      for (const c of (tc.collections ?? []).filter((x) => !q || x.toLowerCase().includes(q))) {
        const b = h("button", { class: "odh-row", type: "button", disabled: search.loading }, c);
        b.addEventListener("click", () =>
          void tciaStep(async () => {
            let text: string;
            try {
              text = await getText(tciaStudiesUrl(c));
            } catch (e) {
              throw /too-large|large/i.test(String((e as Error).message)) ? new Error(t("tciaTooLarge")) : e;
            }
            tc.studies = parseTciaStudies(text);
            tc.collection = c;
            tc.studyFilter = "";
          }),
        );
        list.append(b);
      }
    };
    renderList();
    body.append(h("h2", {}, t("tciaCollections", { n: tc.collections.length })), filter, list);
  }

  // ---- タブ: 手元のデータ ----
  function renderLocal(): void {
    const refresh = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-refresh" }, t("refresh"));
    refresh.addEventListener("click", () => void refreshPresence([]).then(render));
    body.append(h("p", { class: "odh-small" }, t("localIntro")), h("div", { class: "odh-actions" }, refresh));
    if (records.length === 0) body.append(h("p", { class: "odh-msg", "data-testid": "odh-local-empty" }, t("localEmpty")));
    for (const r of records) {
      const st = stateOf({ key: r.key, studyInstanceUIDs: [], seriesInstanceUIDs: [] });
      const forget = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-forget", title: t("localForgetHelp") }, t("localForget"));
      forget.addEventListener("click", async () => {
        records = removeRecord(records, r.key);
        settings = writeRecords(settings, records);
        const saved = await host.saveSettings!(settings);
        if (!saved.ok) host.notify(t("saveFailed", { code: saved.error ?? "?" }));
        render();
      });
      body.append(
        h(
          "div",
          { class: "odh-card", "data-testid": "odh-local-card", "data-key": r.key },
          h("div", { class: "odh-card-head" }, h("span", { class: `odh-chip odh-src odh-src-${r.source}` }, t(`source_${r.source}` as MessageKey)), h("strong", { class: "odh-card-title" }, r.title), statusChip(st)),
          h(
            "div",
            { class: "odh-meta" },
            h("span", { class: r.licenseName ? "odh-chip" : "odh-chip odh-chip-warn" }, r.licenseName || t("licenseUnknown")),
            h("span", {}, t("localAcquiredAt", { d: r.acquiredAt.slice(0, 10) })),
            h("span", { "data-testid": "odh-local-detail" }, statusDetail(st)),
          ),
          r.landingUrl ? h("div", { class: "odh-url" }, `${t("landing")}: `, h("code", {}, r.landingUrl)) : null,
          h("div", { class: "odh-actions" }, forget),
        ),
      );
    }
  }

  // ---- 描画 ----
  function renderTabs(): void {
    tabs.replaceChildren();
    for (const [id, label] of [["catalog", t("tabCatalog")], ["search", t("tabSearch")], ["local", t("tabLocal")]] as [Tab, string][]) {
      const b = h("button", { class: id === tab ? "odh-tab odh-tab-on" : "odh-tab", type: "button", role: "tab", "aria-selected": id === tab ? "true" : "false", "data-testid": `odh-tab-${id}` }, label);
      b.addEventListener("click", () => {
        if (tab === id) return;
        tab = id;
        confirming = null;
        render();
        void refreshPresence(visibleDatasets()).then(render);
      });
      tabs.append(b);
    }
  }

  function renderActivityAndProgress(): void {
    activity.replaceChildren();
    if (running?.progress) {
      const p = running.progress;
      activity.append(`${t(`stage_${p.stage}` as MessageKey)} ${p.fileName}`);
    }
    const old = body.querySelector('[data-testid="odh-progress"]');
    if (old && running) old.replaceWith(progressBox());
  }

  function render(): void {
    if (disposed) return;
    renderTabs();
    const scroll = body.scrollTop;
    body.replaceChildren();
    if (tab === "catalog") renderCatalog();
    else if (tab === "search") renderSearch();
    else renderLocal();
    body.scrollTop = scroll;
    renderActivityAndProgress();
  }

  // ---- 初期化 ----
  render();
  void (async () => {
    try {
      settings = await host.loadSettings!();
      records = readRecords(settings);
      await refreshPresence(catalog.datasets);
    } catch (e) {
      host.notify(String((e as Error)?.message ?? e));
    }
    render();
  })();

  return {
    dispose: () => {
      disposed = true;
      running?.abort.abort();
    },
    busy: () => !!running,
  };
}
