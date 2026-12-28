import { licenseInfo } from "../core/license";
import type { Dataset } from "../core/types";

/**
 * Kaggle のデータセット（コンペのデータは扱わない）。応答の形は 2026-12-18 に実際の呼び出しで確かめた（docs/sources.md）。
 *
 * - 取得は データセット全体の ZIP 1 つ。`www.kaggle.com` が署名つきの `storage.googleapis.com` へ転送する。
 * - 公開のデータセットは API キーなしでも応答したが、文書に保証は無い。キーを設定していれば付け、401・403 のときは
 *   「キーが必要」と出す。キーは利用者が自分で入れる（本体が OS の保護領域に保存し、プラグインは読み戻せない）。
 */
export const KAGGLE_HOST = "www.kaggle.com";
export const KAGGLE_DOWNLOAD_HOST = "storage.googleapis.com";
/** API トークン（`Authorization: Bearer`）。 */
export const KAGGLE_SECRET_TOKEN = "kaggle-token";
/** 従来のキー（kaggle.json の `username:key`。HTTP Basic）。 */
export const KAGGLE_SECRET_KEY = "kaggle-key";
const BASE = `https://${KAGGLE_HOST}/api/v1`;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function kaggleSearchUrl(query: string, page = 1): string {
  return `${BASE}/datasets/list?${new URLSearchParams({ search: query.trim(), page: String(Math.max(1, page)) })}`;
}

export function kaggleDownloadUrl(ref: string): string {
  if (!REF_RE.test(ref)) throw new Error("bad-ref");
  const [owner, slug] = ref.split("/");
  return `${BASE}/datasets/download/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}`;
}

export function parseKaggleDataset(x: Record<string, any>, secret: string | null): Dataset | null {
  const ref = typeof x.ref === "string" ? x.ref : "";
  if (!REF_RE.test(ref) || x.isPrivate === true) return null;
  const bytes = typeof x.totalBytes === "number" && x.totalBytes >= 0 ? x.totalBytes : null;
  const version = typeof x.currentVersionNumber === "number" ? x.currentVersionNumber : null;
  const licName = typeof x.licenseName === "string" && x.licenseName.toLowerCase() !== "unknown" ? x.licenseName : "";
  return {
    key: `kaggle:${ref}${version != null ? `@${version}` : ""}`,
    source: "kaggle",
    title: typeof x.title === "string" && x.title ? x.title : ref,
    description: typeof x.subtitle === "string" ? x.subtitle : "",
    license: licenseInfo(licName, null),
    landingUrl: `https://${KAGGLE_HOST}/datasets/${ref}`,
    modality: null,
    // 大きさは データセット全体（展開後）の目安。ZIP の大きさとは一致しないので照合には使わない。
    files: [{ name: `${ref.replace("/", "_")}.zip`, url: kaggleDownloadUrl(ref), bytes, importable: true, ...(secret ? { secret } : {}) }],
    moreFiles: 0,
    studyInstanceUIDs: [],
    seriesInstanceUIDs: [],
    expectedInstances: null,
    notes: ["kaggle-mixed"],
  };
}

export function parseKaggleSearch(body: string, secret: string | null): Dataset[] {
  const json = JSON.parse(body);
  const rows: Record<string, any>[] = Array.isArray(json) ? json : [];
  return rows.map((x) => parseKaggleDataset(x, secret)).filter((d): d is Dataset => d !== null);
}
