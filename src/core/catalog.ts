import { isUid, looksImportable } from "./format";
import { licenseInfo } from "./license";
import type { Dataset, DatasetFile, SourceId } from "./types";

/** 取得元ごとの、通信してよいホスト（plugin.json の network.hosts と同じ）。 */
export const SOURCE_HOSTS: Record<SourceId, string[]> = {
  zenodo: ["zenodo.org"],
  tcia: ["services.cancerimagingarchive.net"],
  kaggle: ["www.kaggle.com"],
};

export interface CatalogProblem {
  index: number;
  id: string;
  problem: string;
}

export interface CatalogResult {
  version: string;
  datasets: Dataset[];
  problems: CatalogProblem[];
}

const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/**
 * カタログ（catalog.json）を検査して Dataset の一覧にする。
 *
 * 審査済みの一覧なので、条件は検索より厳しい: ライセンス名は必須、取得先は取得元の宣言ホストの https、
 * ファイルごとに照合の手段（チェックサム、または取り込み後に確かめる枚数）が必須。満たさない項目は外して `problems` に返す。
 */
export function parseCatalog(raw: unknown): CatalogResult {
  const problems: CatalogProblem[] = [];
  const datasets: Dataset[] = [];
  const root = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const items: unknown[] = Array.isArray(root.datasets) ? root.datasets : [];
  const seen = new Set<string>();
  items.forEach((it, index) => {
    const x = (it && typeof it === "object" ? it : {}) as Record<string, any>;
    const id = typeof x.id === "string" ? x.id : "";
    const bad = (problem: string) => problems.push({ index, id, problem });
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) return bad("id");
    if (seen.has(id)) return bad("duplicate-id");
    const source = x.source as SourceId;
    if (!(source in SOURCE_HOSTS)) return bad("source");
    if (typeof x.title !== "string" || !x.title.trim()) return bad("title");
    const lic = x.license ?? {};
    if (typeof lic.name !== "string" || !lic.name.trim()) return bad("license");
    const expectedInstances = Number.isInteger(x.expectedInstances) && x.expectedInstances > 0 ? (x.expectedInstances as number) : null;
    const files: DatasetFile[] = [];
    const rawFiles: any[] = Array.isArray(x.files) ? x.files : [];
    if (rawFiles.length === 0) return bad("files");
    for (const f of rawFiles) {
      if (typeof f?.name !== "string" || typeof f?.url !== "string") return bad("file");
      let u: URL;
      try {
        u = new URL(f.url);
      } catch {
        return bad("file-url");
      }
      if (u.protocol !== "https:" || !SOURCE_HOSTS[source].includes(u.hostname)) return bad("file-host");
      const expect: DatasetFile["expect"] = {};
      if (Number.isInteger(f.size) && f.size >= 0) expect.size = f.size;
      if (typeof f.md5 === "string") {
        if (!HEX32.test(f.md5)) return bad("md5");
        expect.md5 = f.md5;
      }
      if (typeof f.sha256 === "string") {
        if (!HEX64.test(f.sha256)) return bad("sha256");
        expect.sha256 = f.sha256;
      }
      // 照合の手段: チェックサム。無いなら、取り込み後に枚数を確かめられること（TCIA の ZIP はその都度作られ、チェックサムが定まらない）
      if (!expect.md5 && !expect.sha256 && expectedInstances == null) return bad("no-verification");
      if (!looksImportable(f.name)) return bad("not-importable");
      const bytes = Number.isInteger(f.bytes) && f.bytes >= 0 ? (f.bytes as number) : expect.size ?? null;
      files.push({ name: f.name, url: f.url, bytes, expect: Object.keys(expect).length ? expect : undefined, importable: true });
    }
    const uids: unknown[] = Array.isArray(x.studyInstanceUIDs) ? x.studyInstanceUIDs : [];
    if (!uids.every(isUid)) return bad("studyInstanceUIDs");
    const seriesUids: unknown[] = Array.isArray(x.seriesInstanceUIDs) ? x.seriesInstanceUIDs : [];
    if (!seriesUids.every(isUid)) return bad("seriesInstanceUIDs");
    seen.add(id);
    datasets.push({
      key: `catalog:${id}`,
      source,
      title: x.title,
      description: typeof x.description === "string" ? x.description : "",
      license: licenseInfo(lic.name, typeof lic.url === "string" ? lic.url : null),
      landingUrl: typeof x.landingUrl === "string" && /^https:\/\//.test(x.landingUrl) ? x.landingUrl : null,
      modality: typeof x.modality === "string" ? x.modality : null,
      files,
      moreFiles: 0,
      studyInstanceUIDs: uids as string[],
      seriesInstanceUIDs: seriesUids as string[],
      expectedInstances,
      notes: (Array.isArray(x.notes) ? x.notes : []).filter((n: unknown): n is string => typeof n === "string"),
    });
  });
  return { version: typeof root.version === "string" ? root.version : "", datasets, problems };
}
