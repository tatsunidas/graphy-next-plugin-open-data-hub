import { isUid } from "./format";
import type { Dataset, SourceId } from "./types";

/**
 * 「手元にあるか」の判定。
 *
 * プラグインが覚えているのは「いつ・何を取り込み、どの検査（Study Instance UID）になったか」だけ（プラグイン全体の設定に保存）。
 * いま手元にあるかは、その UID を **毎回 本体に照会**して決める。本体で検査を消せば「削除済み」になる。
 */
export interface AcquiredRecord {
  key: string;
  title: string;
  source: SourceId;
  licenseName: string;
  landingUrl: string | null;
  /** ISO 8601。 */
  acquiredAt: string;
  studyInstanceUIDs: string[];
  /** 取り込みのとき、この検査に入っていた画像の枚数（本体に照会した値）。 */
  instances: number;
}

export interface Presence {
  studyInstanceUID: string;
  present: boolean;
  series: number;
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
  /** この Hub からは取り込んでいないが、同じ検査が手元にある。 */
  | "present-elsewhere";

export interface LocalState {
  status: LocalStatus;
  presentStudies: number;
  totalStudies: number;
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
    });
  }
  return out;
}

/** 記録を足す（同じ鍵は、UID を合わせて 1 件にまとめる）。新しい順。 */
export function addRecord(records: AcquiredRecord[], rec: AcquiredRecord): AcquiredRecord[] {
  const prev = records.find((r) => r.key === rec.key);
  const merged: AcquiredRecord = prev
    ? { ...rec, studyInstanceUIDs: [...new Set([...prev.studyInstanceUIDs, ...rec.studyInstanceUIDs])], instances: Math.max(prev.instances, rec.instances) }
    : rec;
  return [merged, ...records.filter((r) => r.key !== rec.key)].slice(0, MAX_RECORDS);
}

export function removeRecord(records: AcquiredRecord[], key: string): AcquiredRecord[] {
  return records.filter((r) => r.key !== key);
}

export function writeRecords(settings: Record<string, unknown>, records: AcquiredRecord[]): Record<string, unknown> {
  return { ...settings, [SETTINGS_KEY]: records };
}

/** 照会する UID（記録のものと、データセットが言うもの）。 */
export function uidsToCheck(dataset: Pick<Dataset, "studyInstanceUIDs"> | null, record: AcquiredRecord | null): string[] {
  return [...new Set([...(record?.studyInstanceUIDs ?? []), ...(dataset?.studyInstanceUIDs ?? [])])];
}

/** 本体の照会結果から状態を決める。`presence` に無い UID は「無い」と扱う。 */
export function localState(dataset: Pick<Dataset, "studyInstanceUIDs"> | null, record: AcquiredRecord | null, presence: Presence[]): LocalState {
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
  const base = { presentStudies, totalStudies: uids.length, instances };
  if (!record) return { ...base, status: presentStudies > 0 ? "present-elsewhere" : "not-acquired" };
  if (presentStudies === 0) return { ...base, status: "removed" };
  if (presentStudies < uids.length || instances < record.instances) return { ...base, status: "partial" };
  return { ...base, status: "present" };
}
