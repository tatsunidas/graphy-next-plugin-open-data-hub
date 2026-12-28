import type { Presence, SeriesPresence } from "../src/core/local";

/**
 * 本体の host の偽物。実装（frontend/src/plugins/pluginNetApi.ts）と同じ形・同じ厳しさにする:
 * 例外は投げず `{ok:false,error}` を返す、照合が合わなければ取得は失敗、取り込みは確認を経る、取り込み後は札が無効。
 */
export interface FakeFile {
  bytes: number;
  md5?: string;
  kind: "dicom" | "zip" | "other";
  /** 取り込むと入る検査（UID → 枚数）。シリーズは検査ごとに 1 本（`<検査の UID>.1`）とみなす。 */
  studies?: Record<string, number>;
  /** 取り込むと入るシリーズ（シリーズの UID → 検査の UID と枚数）。同じ検査に複数のシリーズを入れるときに使う。 */
  series?: Record<string, { study: string; n: number }>;
}

export function makeFakeHost(opts: { /** シリーズの照会が無い本体（0.10.0・0.11.0）を模す。 */ legacyCore?: boolean; locale?: string; files?: Record<string, FakeFile>; settings?: Record<string, unknown>; confirmImport?: boolean; request?: (url: string, secret?: string) => { status: number; body: string } } = {}) {
  const files = opts.files ?? {};
  /** 保管庫: シリーズの UID → 検査の UID と枚数。 */
  const stored = new Map<string, { study: string; n: number }>();
  const studyCount = (uid: string) => [...stored.values()].filter((v) => v.study === uid).reduce((a, v) => a + v.n, 0);
  const studySeries = (uid: string) => [...stored.values()].filter((v) => v.study === uid).length;
  /** 検査の UID → 枚数（読むだけ。テストの確認用）。 */
  const archive = {
    has: (uid: string) => studyCount(uid) > 0,
    get: (uid: string) => (studyCount(uid) > 0 ? studyCount(uid) : undefined),
    get size() {
      return new Set([...stored.values()].map((v) => v.study)).size;
    },
    /** 検査を 1 本のシリーズ（`<検査の UID>.1`）として置く。 */
    set: (uid: string, n: number) => void stored.set(`${uid}.1`, { study: uid, n }),
    /** 検査ごと消す。 */
    delete: (uid: string) => {
      for (const [k, v] of [...stored]) if (v.study === uid) stored.delete(k);
    },
  };
  const downloads = new Map<string, FakeFile>();
  let settings: Record<string, unknown> = JSON.parse(JSON.stringify(opts.settings ?? {}));
  const secrets = new Map<string, string>();
  const calls = { request: [] as { url: string; secret?: string }[], download: [] as any[], importDownload: [] as string[], discard: [] as string[], findStudies: [] as string[][], findSeries: [] as string[][], saveSettings: 0, notify: [] as string[] };
  let seq = 0;
  const state = { confirmImport: opts.confirmImport ?? true, saveOk: true };

  const host = {
    locale: opts.locale ?? "ja",
    notify: (m: string) => void calls.notify.push(m),
    net: {
      request: async (req: { url: string; accept?: string; secret?: string }) => {
        calls.request.push({ url: req.url, secret: req.secret });
        if (req.secret && !secrets.has(req.secret)) return { ok: false, error: "secret-not-set" };
        if (!opts.request) return { ok: false, error: "network" };
        const r = opts.request(req.url, req.secret);
        return { ok: true, status: r.status, contentType: "application/json", body: r.body };
      },
      download: async (req: { url: string; expect?: { size?: number; md5?: string; sha256?: string } }, o?: { onProgress?: (p: { receivedBytes: number; totalBytes: number }) => void; signal?: AbortSignal }) => {
        calls.download.push(req);
        const f = files[req.url];
        if (!f) return { ok: false, error: "failed", message: "HTTP 404" };
        o?.onProgress?.({ receivedBytes: Math.floor(f.bytes / 2), totalBytes: f.bytes });
        await Promise.resolve();
        if (o?.signal?.aborted) return { ok: false, cancelled: true, error: "cancelled" };
        if (req.expect?.size != null && req.expect.size !== f.bytes) return { ok: false, error: "failed", message: "size mismatch" };
        if (req.expect?.md5 && req.expect.md5 !== f.md5) return { ok: false, error: "failed", message: "checksum mismatch" };
        const id = `dl-${++seq}`;
        downloads.set(id, f);
        return { ok: true, downloadId: id, filename: req.url.split("/").pop() ?? "x", kind: f.kind, bytes: f.bytes, sha256: "0".repeat(64), md5: f.md5 ?? "0".repeat(32) };
      },
      importDownload: async (id: string) => {
        calls.importDownload.push(id);
        const f = downloads.get(id);
        if (!f) return { ok: false, error: "not-found" };
        downloads.delete(id);
        if (!state.confirmImport) return { ok: false, cancelled: true, error: "cancelled" };
        let imported = 0;
        const skipped = 0;
        const incoming: Record<string, { study: string; n: number }> = { ...(f.series ?? {}) };
        for (const [uid, n] of Object.entries(f.studies ?? {})) incoming[`${uid}.1`] = { study: uid, n };
        const studies = new Set<string>();
        const series: string[] = [];
        for (const [uid, v] of Object.entries(incoming)) {
          // 本体は、既にある画像も取り込み直す（上書き。「スキップ」は DICOM でないファイルの数）
          stored.set(uid, v);
          imported += v.n;
          studies.add(v.study);
          series.push(uid);
        }
        return { ok: true, imported, skipped, failed: 0, errors: [], studyInstanceUIDs: [...studies], ...(opts.legacyCore ? {} : { seriesInstanceUIDs: series }) };
      },
      discardDownload: async (id: string) => {
        calls.discard.push(id);
        downloads.delete(id);
      },
    },
    findStudies: async (req: { studyInstanceUIDs: string[] }): Promise<Presence[]> => {
      calls.findStudies.push(req.studyInstanceUIDs);
      return req.studyInstanceUIDs.map((u) => ({ studyInstanceUID: u, present: archive.has(u), series: studySeries(u), instances: archive.get(u) ?? 0 }));
    },
    ...(opts.legacyCore
      ? {}
      : {
          findSeries: async (req: { seriesInstanceUIDs: string[] }): Promise<SeriesPresence[]> => {
            calls.findSeries.push(req.seriesInstanceUIDs);
            return req.seriesInstanceUIDs.map((u) => ({ seriesInstanceUID: u, present: stored.has(u), instances: stored.get(u)?.n ?? 0 }));
          },
        }),
    loadSettings: async () => JSON.parse(JSON.stringify(settings)),
    saveSettings: async (v: Record<string, unknown>) => {
      calls.saveSettings++;
      if (!state.saveOk) return { ok: false, error: "too-large" };
      settings = JSON.parse(JSON.stringify(v));
      return { ok: true };
    },
    secrets: {
      set: async (name: string, value: string) => {
        if (name !== "kaggle-token" && name !== "kaggle-key") return { ok: false, persisted: false, error: "secret-not-declared" };
        secrets.set(name, value);
        return { ok: true, persisted: true };
      },
      has: async (name: string) => ({ hasValue: secrets.has(name), persisted: secrets.has(name) }),
      delete: async (name: string) => secrets.delete(name),
    },
  };
  return { host, calls, stored, archive, downloads, state, secrets, settings: () => settings };
}
