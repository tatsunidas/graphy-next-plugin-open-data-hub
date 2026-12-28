import type { AcquiredRecord, Presence, SeriesCount, SeriesPresence } from "../core/local";
import type { Dataset, DatasetFile } from "../core/types";

/** 取得に使う host の一部（テストで偽物に差し替えられる形）。 */
export interface AcquireHost {
  net: {
    download: (
      req: { url: string; secret?: string; expect?: { size?: number; sha256?: string; md5?: string } },
      opts?: { onProgress?: (p: { receivedBytes: number; totalBytes: number }) => void; signal?: AbortSignal },
    ) => Promise<any>;
    importDownload: (downloadId: string, req?: { label?: string }) => Promise<any>;
    discardDownload: (downloadId: string) => Promise<void>;
  };
  findStudies: (req: { studyInstanceUIDs: string[] }) => Promise<Presence[]>;
  /** シリーズの照会。無い本体（0.10.0・0.11.0）では、検査の単位で記録する。 */
  findSeries?: (req: { seriesInstanceUIDs: string[] }) => Promise<SeriesPresence[]>;
}

/** 本体の照会は 1 回に 500 件まで。 */
const MAX_LOOKUP = 500;

export type AcquireStage = "downloading" | "importing" | "checking";

export interface AcquireProgress {
  stage: AcquireStage;
  fileIndex: number;
  fileCount: number;
  fileName: string;
  receivedBytes: number;
  /** 分からなければ −1。 */
  totalBytes: number;
}

export type AcquireOutcome =
  | {
      ok: true;
      record: AcquiredRecord;
      imported: number;
      skipped: number;
      failed: number;
      /** チェックサムで照合できたファイルの数。 */
      verifiedFiles: number;
      fileCount: number;
      /** 期待した枚数に足りないとき true（取り込みは済んでいる）。 */
      fewerThanExpected: boolean;
      /** 途中で止まったとき、その理由（それまでに取り込んだ分は記録に入っている）。 */
      stopped: { cancelled: boolean; error: string; message: string; fileName: string } | null;
    }
  | { ok: false; cancelled: boolean; error: string; message: string; fileName: string | null };

/**
 * 選んだファイルを順に、取得 → 照合 → 取り込み（本体の確認）し、取り込んだシリーズを本体に照会して記録を作る。
 * 記録の枚数は、取り込んだシリーズの枚数の合計（同じ検査に前からあるシリーズは数えない）。
 *
 * 途中で失敗・取り消しになったら、そこで止める（取得したものは本体が消す）。それまでに取り込んだ分があれば、
 * その記録は返す（取り込み済みのものを「無かったこと」にしない）。
 */
export async function acquire(
  host: AcquireHost,
  dataset: Dataset,
  files: DatasetFile[],
  opts: { onProgress?: (p: AcquireProgress) => void; signal?: AbortSignal; now?: () => Date } = {},
): Promise<AcquireOutcome> {
  const uids = new Set<string>();
  const seriesUids = new Set<string>();
  let imported = 0;
  let skipped = 0;
  let failed = 0;
  let verifiedFiles = 0;
  let stop: { cancelled: boolean; error: string; message: string; fileName: string } | null = null;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const report = (stage: AcquireStage, receivedBytes = 0, total = f.bytes ?? -1) =>
      opts.onProgress?.({ stage, fileIndex: i, fileCount: files.length, fileName: f.name, receivedBytes, totalBytes: total });
    report("downloading");
    const dl = await host.net.download(
      { url: f.url, ...(f.secret ? { secret: f.secret } : {}), ...(f.expect ? { expect: f.expect } : {}) },
      { onProgress: (p) => report("downloading", p.receivedBytes, p.totalBytes > 0 ? p.totalBytes : (f.bytes ?? -1)), signal: opts.signal },
    );
    if (!dl.ok) {
      stop = { cancelled: !!dl.cancelled, error: dl.error ?? "failed", message: dl.message ?? "", fileName: f.name };
      break;
    }
    if (dl.kind !== "dicom" && dl.kind !== "zip") {
      await host.net.discardDownload(dl.downloadId);
      stop = { cancelled: false, error: "not-importable", message: "", fileName: f.name };
      break;
    }
    if (f.expect?.md5 || f.expect?.sha256) verifiedFiles++;
    report("importing");
    const imp = await host.net.importDownload(dl.downloadId, { label: dataset.title });
    if (!imp.ok) {
      stop = { cancelled: !!imp.cancelled, error: imp.error ?? "failed", message: imp.message ?? "", fileName: f.name };
      break;
    }
    imported += imp.imported ?? 0;
    skipped += imp.skipped ?? 0;
    failed += imp.failed ?? 0;
    for (const u of imp.studyInstanceUIDs ?? []) uids.add(u);
    for (const u of imp.seriesInstanceUIDs ?? []) seriesUids.add(u);
  }

  if (uids.size === 0) {
    if (stop) return { ok: false, ...stop };
    // 取得も取り込みも通ったが、DICOM が 1 枚も入っていなかった
    return { ok: false, cancelled: false, error: "no-dicom", message: "", fileName: null };
  }

  opts.onProgress?.({ stage: "checking", fileIndex: files.length - 1, fileCount: files.length, fileName: "", receivedBytes: 0, totalBytes: -1 });
  let instances: number;
  let series: SeriesCount[] | null = null;
  if (host.findSeries && seriesUids.size > 0) {
    series = [];
    const all = [...seriesUids];
    for (let i = 0; i < all.length; i += MAX_LOOKUP) {
      for (const p of await host.findSeries({ seriesInstanceUIDs: all.slice(i, i + MAX_LOOKUP) })) {
        if (p.present) series.push({ uid: p.seriesInstanceUID, instances: p.instances });
      }
    }
    instances = series.reduce((a, s) => a + s.instances, 0);
  } else {
    const presence = await host.findStudies({ studyInstanceUIDs: [...uids] });
    instances = presence.filter((p) => p.present).reduce((a, p) => a + p.instances, 0);
  }
  const record: AcquiredRecord = {
    key: dataset.key,
    title: dataset.title,
    source: dataset.source,
    licenseName: dataset.license.name,
    landingUrl: dataset.landingUrl,
    acquiredAt: (opts.now?.() ?? new Date()).toISOString(),
    studyInstanceUIDs: [...uids],
    instances,
    ...(series ? { series } : {}),
  };
  return {
    ok: true,
    record,
    imported,
    skipped,
    failed,
    verifiedFiles,
    fileCount: files.length,
    fewerThanExpected: dataset.expectedInstances != null && instances < dataset.expectedInstances,
    stopped: stop,
  };
}
