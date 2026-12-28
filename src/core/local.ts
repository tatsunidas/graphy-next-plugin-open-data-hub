import { isUid } from "./format";
import type { Dataset, SourceId } from "./types";

/**
 * 「手元にあるか」の判定。
 *
 * プラグインが覚えているのは「いつ・何を取り込み、どのシリーズ（Series Instance UID）が何枚入ったか」だけ（プラグイン全体の設定に保存）。
 * いま手元にあるかは、その UID を **毎回 本体に照会**して決める。本体でシリーズを消せば「削除済み」になる。
 *
 * 判定の単位はシリーズ。同じ検査（Study）に別のシリーズが後から足される・一部だけ配られることがあるので
 * （TCIA は 1 シリーズ = 1 件）、検査の UID と検査全体の枚数では「自分が取り込んだ物」を見分けられない。
 * 検査の単位で判定するのは、シリーズが分からないとき（0.1.0 の記録、シリーズの照会が無い本体、カタログに検査の UID しか無い）だけ。
 */
export interface SeriesCount {
  uid: string;
  /** 取り込みのとき、このシリーズに入っていた画像の枚数（本体に照会した値）。 */
  instances: number;
}
export interface AcquiredRecord {
  key: string;
  title: string;
  source: SourceId;
  licenseName: string;
  landingUrl: string | null;
  /** ISO 8601。 */
  acquiredAt: string;
  studyInstanceUIDs: string[];
  /** 取り込んだ画像の枚数。シリーズがあればその合計、無ければ（0.1.0 の記録）検査全体の枚数。 */
  instances: number;
  /** 取り込んだシリーズ。0.1.0 の記録と、シリーズの照会が無い本体で取り込んだ記録には無い。 */
  series?: SeriesCount[];
}

export interface Presence {
  studyInstanceUID: string;
  present: boolean;
  series: number;
  instances: number;
}

export interface SeriesPresence {
  seriesInstanceUID: string;
  present: boolean;
  instances: number;
}

export type LocalStatus =
  /** 取り込んだ記録が無く、分かっている UID も手元に無い。 */
  | "not-acquired"
  /** 取り込んだ検査が、取り込んだときの枚数以上ある。 */
  | "present"
  /** 一部の検査・画像だけがある。 */
  | "partial"
  /** 取り込んだ記録はあるが、検査が 1 つも無い（本体で消した・DB を替えた）。 */
  | "removed"
  /** この Hub からは取り込んでいないが、同じシリーズ（シリーズが分からないデータは同じ検査）が手元にある。 */
  | "present-elsewhere"
  /** 同じ検査は手元にあるが、このシリーズがあるかは確かめられない（シリーズの照会が無い本体）。 */
  | "study-present";

export interface LocalState {
  status: LocalStatus;
  /** 何の単位で判定したか。 */
  basis: "series" | "study";
  presentStudies: number;
  totalStudies: number;
  /** 判定がシリーズの単位のときだけ数える（検査の単位では 0）。 */
  presentSeries: number;
  totalSeries: number;
  /** 手元にある画像の枚数（シリーズの単位ならそのシリーズの合計、検査の単位なら検査全体）。 */
  instances: number;
}

export const SETTINGS_KEY = "acquired";
/** 設定は 64 KB まで。記録が増えすぎたら古いものから落とす。 */
export const MAX_RECORDS = 150;

export function readRecords(settings: Record<string, unknown>): AcquiredRecord[] {
  const raw = settings[SETTINGS_KEY];
  if (!Array.isArray(raw)) return [];
  const out: AcquiredRecord[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, any>;
    if (typeof x.key !== "string" || typeof x.title !== "string") continue;
    const uids = (Array.isArray(x.studyInstanceUIDs) ? x.studyInstanceUIDs : []).filter(isUid);
    if (uids.length === 0) continue;
    out.push({
      key: x.key,
      title: x.title,
      source: x.source === "tcia" || x.source === "kaggle" ? x.source : "zenodo",
      licenseName: typeof x.licenseName === "string" ? x.licenseName : "",
      landingUrl: typeof x.landingUrl === "string" ? x.landingUrl : null,
      acquiredAt: typeof x.acquiredAt === "string" ? x.acquiredAt : "",
      studyInstanceUIDs: uids,
      instances: Number.isFinite(x.instances) ? Math.max(0, Math.trunc(x.instances)) : 0,
      ...(Array.isArray(x.series) ? { series: readSeries(x.series) } : {}),
    });
  }
  return out;
}

function readSeries(raw: unknown[]): SeriesCount[] {
  const out: SeriesCount[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, any>;
    if (!isUid(x.uid) || out.some((o) => o.uid === x.uid)) continue;
    out.push({ uid: x.uid, instances: Number.isFinite(x.instances) ? Math.max(0, Math.trunc(x.instances)) : 0 });
  }
  return out;
}

const sum = (series: SeriesCount[]): number => series.reduce((a, s) => a + s.instances, 0);

/**
 * 記録を足す（同じ鍵は 1 件にまとめる）。新しい順。
 *
 * シリーズつきの記録どうしは、シリーズを合わせる（同じシリーズは新しい方の枚数）。枚数はシリーズの合計。
 * 前の記録にシリーズが無く（0.1.0）新しい記録にあるときは、シリーズは新しい記録のものだけにする
 * （前の記録の枚数は検査全体の値で、どのシリーズの分かが分からない）。
 */
export function addRecord(records: AcquiredRecord[], rec: AcquiredRecord): AcquiredRecord[] {
  const prev = records.find((r) => r.key === rec.key);
  let merged: AcquiredRecord = rec;
  if (prev) {
    const studyInstanceUIDs = [...new Set([...prev.studyInstanceUIDs, ...rec.studyInstanceUIDs])];
    if (rec.series) {
      const series = [...(prev.series ?? []).filter((p) => !rec.series!.some((s) => s.uid === p.uid)), ...rec.series];
      merged = { ...rec, studyInstanceUIDs, series, instances: sum(series) };
    } else {
      merged = { ...rec, studyInstanceUIDs, instances: Math.max(prev.instances, rec.instances), ...(prev.series ? { series: prev.series } : {}) };
    }
  }
  return [merged, ...records.filter((r) => r.key !== rec.key)].slice(0, MAX_RECORDS);
}

export function removeRecord(records: AcquiredRecord[], key: string): AcquiredRecord[] {
  return records.filter((r) => r.key !== key);
}

export function writeRecords(settings: Record<string, unknown>, records: AcquiredRecord[]): Record<string, unknown> {
  return { ...settings, [SETTINGS_KEY]: records };
}

type DatasetUids = Pick<Dataset, "studyInstanceUIDs"> & Partial<Pick<Dataset, "seriesInstanceUIDs">>;

/** 照会する検査の UID（記録のものと、データセットが言うもの）。 */
export function uidsToCheck(dataset: DatasetUids | null, record: AcquiredRecord | null): string[] {
  return [...new Set([...(record?.studyInstanceUIDs ?? []), ...(dataset?.studyInstanceUIDs ?? [])])];
}

/** 照会するシリーズの UID（記録のものと、データセットが言うもの）。 */
export function seriesToCheck(dataset: DatasetUids | null, record: AcquiredRecord | null): string[] {
  return [...new Set([...(record?.series ?? []).map((s) => s.uid), ...(dataset?.seriesInstanceUIDs ?? [])])];
}

/**
 * 本体の照会結果から状態を決める。照会結果に無い UID は「無い」と扱う。
 *
 * @param seriesPresence シリーズの照会結果。**null は「本体にシリーズの照会が無い」**（空の配列は「照会したが 1 つも無い」）。
 */
export function localState(dataset: DatasetUids | null, record: AcquiredRecord | null, presence: Presence[], seriesPresence: SeriesPresence[] | null = null): LocalState {
  const recSeries = record?.series ?? [];
  const dsSeries = dataset?.seriesInstanceUIDs ?? [];

  if (seriesPresence && (record ? recSeries.length > 0 : dsSeries.length > 0)) {
    const byUid = new Map(seriesPresence.map((p) => [p.seriesInstanceUID, p]));
    const wanted: SeriesCount[] = record ? recSeries : dsSeries.map((uid) => ({ uid, instances: 0 }));
    let presentSeries = 0;
    let instances = 0;
    let fewer = false;
    for (const w of wanted) {
      const p = byUid.get(w.uid);
      if (!p?.present) continue;
      presentSeries++;
      instances += p.instances;
      if (p.instances < w.instances) fewer = true;
    }
    const base = { basis: "series" as const, presentStudies: 0, totalStudies: 0, presentSeries, totalSeries: wanted.length, instances };
    if (!record) return { ...base, status: presentSeries > 0 ? "present-elsewhere" : "not-acquired" };
    if (presentSeries === 0) return { ...base, status: "removed" };
    if (presentSeries < wanted.length || fewer) return { ...base, status: "partial" };
    return { ...base, status: "present" };
  }

  const byUid = new Map(presence.map((p) => [p.studyInstanceUID, p]));
  const uids = record ? record.studyInstanceUIDs : (dataset?.studyInstanceUIDs ?? []);
  let presentStudies = 0;
  let instances = 0;
  for (const uid of uids) {
    const p = byUid.get(uid);
    if (p?.present) {
      presentStudies++;
      instances += p.instances;
    }
  }
  const base = { basis: "study" as const, presentStudies, totalStudies: uids.length, presentSeries: 0, totalSeries: 0, instances };
  if (!record) {
    if (presentStudies === 0) return { ...base, status: "not-acquired" };
    // シリーズで配られるデータなのに、シリーズを確かめられない: 「手元にあり」とは言わない
    return { ...base, status: dsSeries.length > 0 ? "study-present" : "present-elsewhere" };
  }
  if (presentStudies === 0) return { ...base, status: "removed" };
  if (presentStudies < uids.length || instances < record.instances) return { ...base, status: "partial" };
  return { ...base, status: "present" };
}
