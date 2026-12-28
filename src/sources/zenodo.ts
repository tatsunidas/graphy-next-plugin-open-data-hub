import { isUid, looksImportable } from "../core/format";
import { licenseInfo } from "../core/license";
import type { Dataset, DatasetFile } from "../core/types";

/**
 * Zenodo（https://zenodo.org）。応答の形は 2026-12-18 に実際の呼び出しで確かめた（docs/sources.md）。
 * 匿名の検索は 1 頁 25 件まで。ファイルは `files[].links.self`（…/content）から取り、チェックサムは `md5:<16 進>`。
 */
export const ZENODO_HOST = "zenodo.org";
export const ZENODO_PAGE_SIZE = 25;
/** 1 件のレコードで一覧に出すファイルの上限（数千ファイルのレコードがある）。 */
export const ZENODO_MAX_FILES = 40;

export function zenodoSearchUrl(query: string, page = 1): string {
  const q = new URLSearchParams({ q: query.trim(), size: String(ZENODO_PAGE_SIZE), page: String(Math.max(1, page)) });
  return `https://${ZENODO_HOST}/api/records?${q.toString()}`;
}

export function zenodoRecordUrl(id: string | number): string {
  return `https://${ZENODO_HOST}/api/records/${encodeURIComponent(String(id))}`;
}

function md5Of(checksum: unknown): string | undefined {
  if (typeof checksum !== "string") return undefined;
  const m = /^md5:([0-9a-f]{32})$/i.exec(checksum.trim());
  return m ? m[1].toLowerCase() : undefined;
}

function plainText(html: unknown, max = 400): string {
  if (typeof html !== "string") return "";
  const t = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** レコード 1 件を Dataset にする。公開でないもの・ファイルの無いものは null。 */
export function parseZenodoRecord(raw: unknown): Dataset | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, any>;
  const id = r.id;
  if (typeof id !== "number" && typeof id !== "string") return null;
  const meta = (r.metadata ?? {}) as Record<string, any>;
  if (meta.access_right && meta.access_right !== "open") return null;
  const rawFiles: any[] = Array.isArray(r.files) ? r.files : [];
  const files: DatasetFile[] = [];
  for (const f of rawFiles) {
    const name = typeof f?.key === "string" ? f.key : null;
    const url = typeof f?.links?.self === "string" ? f.links.self : null;
    if (!name || !url) continue;
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      continue;
    }
    if (host !== ZENODO_HOST) continue; // 宣言した通信先だけ
    const size = typeof f.size === "number" && f.size >= 0 ? f.size : null;
    const md5 = md5Of(f.checksum);
    const expect: DatasetFile["expect"] = {};
    if (size != null) expect.size = size;
    if (md5) expect.md5 = md5;
    files.push({ name, url, bytes: size, expect: Object.keys(expect).length ? expect : undefined, importable: looksImportable(name) });
  }
  if (files.length === 0) return null;
  // 取り込めそうなものを先に、その中では小さい順
  files.sort((a, b) => Number(b.importable) - Number(a.importable) || (a.bytes ?? Infinity) - (b.bytes ?? Infinity));
  const shown = files.slice(0, ZENODO_MAX_FILES);
  const lic = meta.license;
  const licId = typeof lic === "string" ? lic : typeof lic?.id === "string" ? lic.id : "";
  const doi = typeof r.doi === "string" ? r.doi : null;
  return {
    key: `zenodo:${id}`,
    source: "zenodo",
    title: typeof meta.title === "string" ? meta.title : String(id),
    description: plainText(meta.description),
    license: licenseInfo(licId, null),
    landingUrl: doi ? `https://doi.org/${doi}` : `https://${ZENODO_HOST}/records/${id}`,
    modality: null,
    files: shown,
    moreFiles: files.length - shown.length,
    studyInstanceUIDs: (Array.isArray(r.studyInstanceUIDs) ? r.studyInstanceUIDs : []).filter(isUid),
    seriesInstanceUIDs: [],
    expectedInstances: null,
    notes: [],
  };
}

export interface ZenodoSearchResult {
  total: number;
  datasets: Dataset[];
  /** 公開でない・ファイルが無いなどで外した件数。 */
  dropped: number;
}

export function parseZenodoSearch(body: string): ZenodoSearchResult {
  const json = JSON.parse(body) as Record<string, any>;
  const hits: unknown[] = Array.isArray(json?.hits?.hits) ? json.hits.hits : [];
  const datasets = hits.map(parseZenodoRecord).filter((d): d is Dataset => d !== null);
  const total = typeof json?.hits?.total === "number" ? json.hits.total : datasets.length;
  return { total, datasets, dropped: hits.length - datasets.length };
}
