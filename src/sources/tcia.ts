import { isUid } from "../core/format";
import { licenseInfo } from "../core/license";
import type { Dataset } from "../core/types";

/**
 * TCIA（The Cancer Imaging Archive）の NBIA REST API v1。認証なしで呼べる公開のコレクションだけを扱う。
 * 応答の形は 2026-12-18 に実際の呼び出しで確かめた（docs/sources.md）。
 *
 * - シリーズの ZIP は配布元がその都度作る（長さを言わない・チェックサムは ZIP 全体には無い）。照合は、取り込んだ後の
 *   枚数（ImageCount）で行う。
 * - コレクション全体の `getSeries` は数 MB を超えることがあるので、検査（Study）ごとに引く。
 */
export const TCIA_HOST = "services.cancerimagingarchive.net";
const BASE = `https://${TCIA_HOST}/nbia-api/services/v1`;
export const TCIA_POLICY_URL = "https://www.cancerimagingarchive.net/data-usage-policies-and-restrictions/";

export const tciaCollectionsUrl = (): string => `${BASE}/getCollectionValues`;
export const tciaStudiesUrl = (collection: string): string => `${BASE}/getPatientStudy?${new URLSearchParams({ Collection: collection })}`;
export const tciaSeriesUrl = (studyInstanceUid: string): string => `${BASE}/getSeries?${new URLSearchParams({ StudyInstanceUID: studyInstanceUid })}`;
export const tciaImageUrl = (seriesInstanceUid: string): string => `${BASE}/getImage?${new URLSearchParams({ SeriesInstanceUID: seriesInstanceUid })}`;

function array(body: string): Record<string, any>[] {
  if (!body.trim()) return []; // 公開でないコレクションは、200 で本文が空
  const json = JSON.parse(body);
  return Array.isArray(json) ? json.filter((x) => x && typeof x === "object") : [];
}

export function parseTciaCollections(body: string): string[] {
  return array(body)
    .map((x) => x.Collection)
    .filter((c): c is string => typeof c === "string" && c.length > 0)
    .sort((a, b) => a.localeCompare(b));
}

export interface TciaStudy {
  studyInstanceUID: string;
  /** 配布元が付けた公開の被験者番号（匿名化済み）。 */
  subjectId: string;
  description: string;
  date: string;
  seriesCount: number | null;
}

export function parseTciaStudies(body: string): TciaStudy[] {
  const out: TciaStudy[] = [];
  for (const x of array(body)) {
    if (!isUid(x.StudyInstanceUID)) continue;
    out.push({
      studyInstanceUID: x.StudyInstanceUID,
      subjectId: typeof x.PatientID === "string" ? x.PatientID : "",
      description: typeof x.StudyDescription === "string" ? x.StudyDescription : "",
      date: typeof x.StudyDate === "string" ? x.StudyDate.slice(0, 10) : "",
      seriesCount: typeof x.SeriesCount === "number" ? x.SeriesCount : null,
    });
  }
  return out;
}

/** `getSeries` の 1 行を Dataset（1 シリーズ = 1 件）にする。 */
export function parseTciaSeriesRow(x: Record<string, any>): Dataset | null {
  if (!isUid(x.SeriesInstanceUID) || !isUid(x.StudyInstanceUID)) return null;
  const size = typeof x.FileSize === "number" && x.FileSize >= 0 ? x.FileSize : null;
  const count = typeof x.ImageCount === "number" && x.ImageCount > 0 ? x.ImageCount : null;
  const collection = typeof x.Collection === "string" ? x.Collection : "";
  const desc = typeof x.SeriesDescription === "string" ? x.SeriesDescription : "";
  const modality = typeof x.Modality === "string" ? x.Modality : null;
  const landing = typeof x.CollectionURI === "string" && /^https:\/\//.test(x.CollectionURI) ? x.CollectionURI : null;
  return {
    key: `tcia:${x.SeriesInstanceUID}`,
    source: "tcia",
    title: [collection, typeof x.PatientID === "string" ? x.PatientID : "", desc].filter(Boolean).join(" / "),
    description: [modality, count != null ? `${count} images` : "", typeof x.StudyDesc === "string" ? x.StudyDesc : ""].filter(Boolean).join(" · "),
    license: licenseInfo(typeof x.LicenseName === "string" ? x.LicenseName : "", typeof x.LicenseURI === "string" ? x.LicenseURI : null),
    landingUrl: landing,
    modality,
    // ZIP は圧縮されて届くので、FileSize（展開後の合計）とは一致しない。大きさは目安として見せ、照合には使わない。
    files: [{ name: `${x.SeriesInstanceUID}.zip`, url: tciaImageUrl(x.SeriesInstanceUID), bytes: size, importable: true }],
    moreFiles: 0,
    studyInstanceUIDs: [x.StudyInstanceUID],
    // 1 件 = 1 シリーズ。同じ検査のほかのシリーズと取り違えないよう、手元にあるかはシリーズで照会する
    seriesInstanceUIDs: [x.SeriesInstanceUID],
    expectedInstances: count,
    notes: ["tcia-citation"],
  };
}

export function parseTciaSeries(body: string): Dataset[] {
  return array(body).map(parseTciaSeriesRow).filter((d): d is Dataset => d !== null);
}
