const version = "2026-12-28";
const datasets = [
  {
    id: "tcia-prostate-mri-us-biopsy-0215-dwi",
    source: "tcia",
    title: "Prostate-MRI-US-Biopsy 0215 — axial DWI (calculated b-value), 24 images",
    description: "A small MR series (prostate, diffusion-weighted, derived calculated b-value images) from the TCIA collection Prostate-MRI-US-Biopsy. Small enough for a first download test.",
    modality: "MR",
    license: {
      name: "Creative Commons Attribution 4.0 International License",
      url: "https://creativecommons.org/licenses/by/4.0/"
    },
    landingUrl: "https://doi.org/10.7937/TCIA.2020.A61IOC1A",
    expectedInstances: 24,
    studyInstanceUIDs: [
      "1.3.6.1.4.1.14519.5.2.1.171158890427293367842503808015711470941"
    ],
    seriesInstanceUIDs: [
      "1.3.6.1.4.1.14519.5.2.1.78485505130860068157010350516995609658"
    ],
    notes: [
      "tcia-citation"
    ],
    files: [
      {
        name: "1.3.6.1.4.1.14519.5.2.1.78485505130860068157010350516995609658.zip",
        url: "https://services.cancerimagingarchive.net/nbia-api/services/v1/getImage?SeriesInstanceUID=1.3.6.1.4.1.14519.5.2.1.78485505130860068157010350516995609658",
        bytes: 312270
      }
    ]
  }
];
const catalogJson = {
  version,
  datasets
};
function formatBytes(bytes, unknown = "?") {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return unknown;
  if (bytes < 1e3) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = -1;
  do {
    v /= 1e3;
    i++;
  } while (v >= 1e3 && i < units.length - 1);
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
function looksImportable(filename) {
  return /\.(zip|dcm|dicom)$/i.test(filename.trim());
}
function totalBytes(files) {
  if (files.length === 0 || files.some((f) => f.bytes == null)) return null;
  return files.reduce((a, f) => a + f.bytes, 0);
}
const UID_RE = /^[0-9]+(\.[0-9]+)*$/;
function isUid(s) {
  return typeof s === "string" && s.length <= 64 && UID_RE.test(s);
}
function commercialUse(nameOrId, url) {
  const s = `${nameOrId} ${url ?? ""}`.toLowerCase();
  if (!nameOrId.trim() && !url) return "unknown";
  if (/\bnon-?commercial\b|by-nc|\bnc-(sa|nd)\b|-nc-|-nc\b/.test(s)) return "not-allowed";
  if (/cc0|cc-zero|public ?domain|creativecommons\.org\/publicdomain/.test(s)) return "allowed";
  if (/cc[- ]by|creative commons attribution|creativecommons\.org\/licenses\/by(-sa|-nd)?\//.test(s)) return "allowed";
  if (/\b(mit|apache[- ]?(license[- ])?2(\.0)?|apache|bsd|odbl|odc-by|pddl|cdla-permissive)\b/.test(s)) return "allowed";
  return "unknown";
}
function licenseInfo(name, url) {
  const n = (name ?? "").trim();
  const u = url && /^https:\/\//.test(url) ? url : null;
  return { name: n, url: u, commercial: commercialUse(n, u) };
}
const SOURCE_HOSTS = {
  zenodo: ["zenodo.org"],
  tcia: ["services.cancerimagingarchive.net"],
  kaggle: ["www.kaggle.com"]
};
const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
function parseCatalog(raw) {
  const problems = [];
  const datasets2 = [];
  const root = raw && typeof raw === "object" ? raw : {};
  const items = Array.isArray(root.datasets) ? root.datasets : [];
  const seen = /* @__PURE__ */ new Set();
  items.forEach((it, index) => {
    const x = it && typeof it === "object" ? it : {};
    const id = typeof x.id === "string" ? x.id : "";
    const bad = (problem) => problems.push({ index, id, problem });
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) return bad("id");
    if (seen.has(id)) return bad("duplicate-id");
    const source = x.source;
    if (!(source in SOURCE_HOSTS)) return bad("source");
    if (typeof x.title !== "string" || !x.title.trim()) return bad("title");
    const lic = x.license ?? {};
    if (typeof lic.name !== "string" || !lic.name.trim()) return bad("license");
    const expectedInstances = Number.isInteger(x.expectedInstances) && x.expectedInstances > 0 ? x.expectedInstances : null;
    const files = [];
    const rawFiles = Array.isArray(x.files) ? x.files : [];
    if (rawFiles.length === 0) return bad("files");
    for (const f of rawFiles) {
      if (typeof f?.name !== "string" || typeof f?.url !== "string") return bad("file");
      let u;
      try {
        u = new URL(f.url);
      } catch {
        return bad("file-url");
      }
      if (u.protocol !== "https:" || !SOURCE_HOSTS[source].includes(u.hostname)) return bad("file-host");
      const expect = {};
      if (Number.isInteger(f.size) && f.size >= 0) expect.size = f.size;
      if (typeof f.md5 === "string") {
        if (!HEX32.test(f.md5)) return bad("md5");
        expect.md5 = f.md5;
      }
      if (typeof f.sha256 === "string") {
        if (!HEX64.test(f.sha256)) return bad("sha256");
        expect.sha256 = f.sha256;
      }
      if (!expect.md5 && !expect.sha256 && expectedInstances == null) return bad("no-verification");
      if (!looksImportable(f.name)) return bad("not-importable");
      const bytes = Number.isInteger(f.bytes) && f.bytes >= 0 ? f.bytes : expect.size ?? null;
      files.push({ name: f.name, url: f.url, bytes, expect: Object.keys(expect).length ? expect : void 0, importable: true });
    }
    const uids = Array.isArray(x.studyInstanceUIDs) ? x.studyInstanceUIDs : [];
    if (!uids.every(isUid)) return bad("studyInstanceUIDs");
    const seriesUids = Array.isArray(x.seriesInstanceUIDs) ? x.seriesInstanceUIDs : [];
    if (!seriesUids.every(isUid)) return bad("seriesInstanceUIDs");
    seen.add(id);
    datasets2.push({
      key: `catalog:${id}`,
      source,
      title: x.title,
      description: typeof x.description === "string" ? x.description : "",
      license: licenseInfo(lic.name, typeof lic.url === "string" ? lic.url : null),
      landingUrl: typeof x.landingUrl === "string" && /^https:\/\//.test(x.landingUrl) ? x.landingUrl : null,
      modality: typeof x.modality === "string" ? x.modality : null,
      files,
      moreFiles: 0,
      studyInstanceUIDs: uids,
      seriesInstanceUIDs: seriesUids,
      expectedInstances,
      notes: (Array.isArray(x.notes) ? x.notes : []).filter((n) => typeof n === "string")
    });
  });
  return { version: typeof root.version === "string" ? root.version : "", datasets: datasets2, problems };
}
const SETTINGS_KEY = "acquired";
const MAX_RECORDS = 150;
function readRecords(settings) {
  const raw = settings[SETTINGS_KEY];
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r;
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
      ...Array.isArray(x.series) ? { series: readSeries(x.series) } : {}
    });
  }
  return out;
}
function readSeries(raw) {
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r;
    if (!isUid(x.uid) || out.some((o) => o.uid === x.uid)) continue;
    out.push({ uid: x.uid, instances: Number.isFinite(x.instances) ? Math.max(0, Math.trunc(x.instances)) : 0 });
  }
  return out;
}
const sum = (series) => series.reduce((a, s) => a + s.instances, 0);
function addRecord(records, rec) {
  const prev = records.find((r) => r.key === rec.key);
  let merged = rec;
  if (prev) {
    const studyInstanceUIDs = [.../* @__PURE__ */ new Set([...prev.studyInstanceUIDs, ...rec.studyInstanceUIDs])];
    if (rec.series) {
      const series = [...(prev.series ?? []).filter((p) => !rec.series.some((s) => s.uid === p.uid)), ...rec.series];
      merged = { ...rec, studyInstanceUIDs, series, instances: sum(series) };
    } else {
      merged = { ...rec, studyInstanceUIDs, instances: Math.max(prev.instances, rec.instances), ...prev.series ? { series: prev.series } : {} };
    }
  }
  return [merged, ...records.filter((r) => r.key !== rec.key)].slice(0, MAX_RECORDS);
}
function removeRecord(records, key) {
  return records.filter((r) => r.key !== key);
}
function writeRecords(settings, records) {
  return { ...settings, [SETTINGS_KEY]: records };
}
function uidsToCheck(dataset, record) {
  return [.../* @__PURE__ */ new Set([...record?.studyInstanceUIDs ?? [], ...dataset?.studyInstanceUIDs ?? []])];
}
function seriesToCheck(dataset, record) {
  return [.../* @__PURE__ */ new Set([...(record?.series ?? []).map((s) => s.uid), ...dataset?.seriesInstanceUIDs ?? []])];
}
function localState(dataset, record, presence, seriesPresence = null) {
  const recSeries = record?.series ?? [];
  const dsSeries = dataset?.seriesInstanceUIDs ?? [];
  if (seriesPresence && (record ? recSeries.length > 0 : dsSeries.length > 0)) {
    const byUid2 = new Map(seriesPresence.map((p) => [p.seriesInstanceUID, p]));
    const wanted = record ? recSeries : dsSeries.map((uid) => ({ uid, instances: 0 }));
    let presentSeries = 0;
    let instances2 = 0;
    let fewer = false;
    for (const w of wanted) {
      const p = byUid2.get(w.uid);
      if (!p?.present) continue;
      presentSeries++;
      instances2 += p.instances;
      if (p.instances < w.instances) fewer = true;
    }
    const base2 = { basis: "series", presentStudies: 0, totalStudies: 0, presentSeries, totalSeries: wanted.length, instances: instances2 };
    if (!record) return { ...base2, status: presentSeries > 0 ? "present-elsewhere" : "not-acquired" };
    if (presentSeries === 0) return { ...base2, status: "removed" };
    if (presentSeries < wanted.length || fewer) return { ...base2, status: "partial" };
    return { ...base2, status: "present" };
  }
  const byUid = new Map(presence.map((p) => [p.studyInstanceUID, p]));
  const uids = record ? record.studyInstanceUIDs : dataset?.studyInstanceUIDs ?? [];
  let presentStudies = 0;
  let instances = 0;
  for (const uid of uids) {
    const p = byUid.get(uid);
    if (p?.present) {
      presentStudies++;
      instances += p.instances;
    }
  }
  const base = { basis: "study", presentStudies, totalStudies: uids.length, presentSeries: 0, totalSeries: 0, instances };
  if (!record) {
    if (presentStudies === 0) return { ...base, status: "not-acquired" };
    return { ...base, status: dsSeries.length > 0 ? "study-present" : "present-elsewhere" };
  }
  if (presentStudies === 0) return { ...base, status: "removed" };
  if (presentStudies < uids.length || instances < record.instances) return { ...base, status: "partial" };
  return { ...base, status: "present" };
}
const MAX_LOOKUP = 500;
async function acquire(host, dataset, files, opts = {}) {
  const uids = /* @__PURE__ */ new Set();
  const seriesUids = /* @__PURE__ */ new Set();
  let imported = 0;
  let skipped = 0;
  let failed = 0;
  let verifiedFiles = 0;
  let stop = null;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const report = (stage, receivedBytes = 0, total = f.bytes ?? -1) => opts.onProgress?.({ stage, fileIndex: i, fileCount: files.length, fileName: f.name, receivedBytes, totalBytes: total });
    report("downloading");
    const dl = await host.net.download(
      { url: f.url, ...f.secret ? { secret: f.secret } : {}, ...f.expect ? { expect: f.expect } : {} },
      { onProgress: (p) => report("downloading", p.receivedBytes, p.totalBytes > 0 ? p.totalBytes : f.bytes ?? -1), signal: opts.signal }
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
    return { ok: false, cancelled: false, error: "no-dicom", message: "", fileName: null };
  }
  opts.onProgress?.({ stage: "checking", fileIndex: files.length - 1, fileCount: files.length, fileName: "", receivedBytes: 0, totalBytes: -1 });
  let instances;
  let series = null;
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
  const record = {
    key: dataset.key,
    title: dataset.title,
    source: dataset.source,
    licenseName: dataset.license.name,
    landingUrl: dataset.landingUrl,
    acquiredAt: (opts.now?.() ?? /* @__PURE__ */ new Date()).toISOString(),
    studyInstanceUIDs: [...uids],
    instances,
    ...series ? { series } : {}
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
    stopped: stop
  };
}
const KAGGLE_HOST = "www.kaggle.com";
const KAGGLE_SECRET_TOKEN = "kaggle-token";
const KAGGLE_SECRET_KEY = "kaggle-key";
const BASE$1 = `https://${KAGGLE_HOST}/api/v1`;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
function kaggleSearchUrl(query, page = 1) {
  return `${BASE$1}/datasets/list?${new URLSearchParams({ search: query.trim(), page: String(Math.max(1, page)) })}`;
}
function kaggleDownloadUrl(ref) {
  if (!REF_RE.test(ref)) throw new Error("bad-ref");
  const [owner, slug] = ref.split("/");
  return `${BASE$1}/datasets/download/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}`;
}
function parseKaggleDataset(x, secret) {
  const ref = typeof x.ref === "string" ? x.ref : "";
  if (!REF_RE.test(ref) || x.isPrivate === true) return null;
  const bytes = typeof x.totalBytes === "number" && x.totalBytes >= 0 ? x.totalBytes : null;
  const version2 = typeof x.currentVersionNumber === "number" ? x.currentVersionNumber : null;
  const licName = typeof x.licenseName === "string" && x.licenseName.toLowerCase() !== "unknown" ? x.licenseName : "";
  return {
    key: `kaggle:${ref}${version2 != null ? `@${version2}` : ""}`,
    source: "kaggle",
    title: typeof x.title === "string" && x.title ? x.title : ref,
    description: typeof x.subtitle === "string" ? x.subtitle : "",
    license: licenseInfo(licName, null),
    landingUrl: `https://${KAGGLE_HOST}/datasets/${ref}`,
    modality: null,
    // 大きさは データセット全体（展開後）の目安。ZIP の大きさとは一致しないので照合には使わない。
    files: [{ name: `${ref.replace("/", "_")}.zip`, url: kaggleDownloadUrl(ref), bytes, importable: true, ...secret ? { secret } : {} }],
    moreFiles: 0,
    studyInstanceUIDs: [],
    seriesInstanceUIDs: [],
    expectedInstances: null,
    notes: ["kaggle-mixed"]
  };
}
function parseKaggleSearch(body, secret) {
  const json = JSON.parse(body);
  const rows = Array.isArray(json) ? json : [];
  return rows.map((x) => parseKaggleDataset(x, secret)).filter((d) => d !== null);
}
const TCIA_HOST = "services.cancerimagingarchive.net";
const BASE = `https://${TCIA_HOST}/nbia-api/services/v1`;
const tciaCollectionsUrl = () => `${BASE}/getCollectionValues`;
const tciaStudiesUrl = (collection) => `${BASE}/getPatientStudy?${new URLSearchParams({ Collection: collection })}`;
const tciaSeriesUrl = (studyInstanceUid) => `${BASE}/getSeries?${new URLSearchParams({ StudyInstanceUID: studyInstanceUid })}`;
const tciaImageUrl = (seriesInstanceUid) => `${BASE}/getImage?${new URLSearchParams({ SeriesInstanceUID: seriesInstanceUid })}`;
function array(body) {
  if (!body.trim()) return [];
  const json = JSON.parse(body);
  return Array.isArray(json) ? json.filter((x) => x && typeof x === "object") : [];
}
function parseTciaCollections(body) {
  return array(body).map((x) => x.Collection).filter((c) => typeof c === "string" && c.length > 0).sort((a, b) => a.localeCompare(b));
}
function parseTciaStudies(body) {
  const out = [];
  for (const x of array(body)) {
    if (!isUid(x.StudyInstanceUID)) continue;
    out.push({
      studyInstanceUID: x.StudyInstanceUID,
      subjectId: typeof x.PatientID === "string" ? x.PatientID : "",
      description: typeof x.StudyDescription === "string" ? x.StudyDescription : "",
      date: typeof x.StudyDate === "string" ? x.StudyDate.slice(0, 10) : "",
      seriesCount: typeof x.SeriesCount === "number" ? x.SeriesCount : null
    });
  }
  return out;
}
function parseTciaSeriesRow(x) {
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
    notes: ["tcia-citation"]
  };
}
function parseTciaSeries(body) {
  return array(body).map(parseTciaSeriesRow).filter((d) => d !== null);
}
const ZENODO_HOST = "zenodo.org";
const ZENODO_PAGE_SIZE = 25;
const ZENODO_MAX_FILES = 40;
function zenodoSearchUrl(query, page = 1) {
  const q = new URLSearchParams({ q: query.trim(), size: String(ZENODO_PAGE_SIZE), page: String(Math.max(1, page)) });
  return `https://${ZENODO_HOST}/api/records?${q.toString()}`;
}
function md5Of(checksum) {
  if (typeof checksum !== "string") return void 0;
  const m = /^md5:([0-9a-f]{32})$/i.exec(checksum.trim());
  return m ? m[1].toLowerCase() : void 0;
}
function plainText(html, max = 400) {
  if (typeof html !== "string") return "";
  const t = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}
function parseZenodoRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const r = raw;
  const id = r.id;
  if (typeof id !== "number" && typeof id !== "string") return null;
  const meta = r.metadata ?? {};
  if (meta.access_right && meta.access_right !== "open") return null;
  const rawFiles = Array.isArray(r.files) ? r.files : [];
  const files = [];
  for (const f of rawFiles) {
    const name = typeof f?.key === "string" ? f.key : null;
    const url = typeof f?.links?.self === "string" ? f.links.self : null;
    if (!name || !url) continue;
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      continue;
    }
    if (host !== ZENODO_HOST) continue;
    const size = typeof f.size === "number" && f.size >= 0 ? f.size : null;
    const md5 = md5Of(f.checksum);
    const expect = {};
    if (size != null) expect.size = size;
    if (md5) expect.md5 = md5;
    files.push({ name, url, bytes: size, expect: Object.keys(expect).length ? expect : void 0, importable: looksImportable(name) });
  }
  if (files.length === 0) return null;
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
    notes: []
  };
}
function parseZenodoSearch(body) {
  const json = JSON.parse(body);
  const hits = Array.isArray(json?.hits?.hits) ? json.hits.hits : [];
  const datasets2 = hits.map(parseZenodoRecord).filter((d) => d !== null);
  const total = typeof json?.hits?.total === "number" ? json.hits.total : datasets2.length;
  return { total, datasets: datasets2, dropped: hits.length - datasets2.length };
}
const ja = {
  title: "オープンデータ Hub",
  disclaimer: "研究・教育用です。診断には使えません。データの利用条件（ライセンス・引用）は、配布元の説明を確かめてください。",
  tabCatalog: "カタログ",
  tabSearch: "検索",
  tabLocal: "手元のデータ",
  desktopOnly: "この機能はデスクトップ版だけで使えます。",
  needsNewerCore: "この本体の版では使えません（外部の公開データを取る機能がありません）。本体を新しい版にしてください。",
  catalogIntro: "内容・ライセンス・取得先を確かめたデータの一覧です（カタログの版 {v}）。",
  catalogEmpty: "カタログに載っているデータはまだありません。「検索」から探せます。",
  catalogProblems: "カタログの {n} 件は、検査に通らなかったので表示していません。",
  source_zenodo: "Zenodo",
  source_tcia: "TCIA",
  source_kaggle: "Kaggle",
  license: "ライセンス",
  licenseUnknown: "ライセンス不明",
  commercialNo: "商用不可",
  commercialUnknown: "商用利用の可否は不明",
  size: "大きさ",
  sizeUnknown: "不明",
  sizeApprox: "（目安）",
  sizeSelected: "選んだファイル",
  landing: "配布元の説明",
  files: "ファイル",
  moreFiles: "ほか {n} 件のファイルは表示していません（配布元の説明を確かめてください）。",
  notImportable: "DICOM・ZIP 以外（取り込めません）",
  verifyChecksum: "チェックサムで照合します",
  verifyCount: "取り込んだ後、枚数（{n} 枚）で確かめます",
  verifyNone: "照合の手段がありません（配布元がチェックサムを示していません）",
  status_not_acquired: "未取得",
  status_present: "手元にあり",
  status_partial: "一部だけ",
  status_removed: "削除済み",
  status_present_elsewhere: "手元にあり（別の経路）",
  status_study_present: "同じ検査が手元にあり（シリーズは未確認）",
  statusDetail: "検査 {a}/{b}・画像 {n} 枚",
  statusDetailSeries: "シリーズ {a}/{b}・画像 {n} 枚",
  statusDetailStudyOnly: "検査 {a}/{b}・画像 {n} 枚（検査の単位で確認。シリーズの記録が無い取り込みです。もう一度取得すると、シリーズの単位で確かめられます）",
  acquire: "取得して取り込む",
  acquireAgain: "もう一度取得する",
  confirmTitle: "取得の確認",
  confirmBody: "次のデータを配布元から取得し、保管庫に取り込みます。",
  confirmCheck: "配布元の利用条件（ライセンス・引用の求め）を確かめました",
  confirmGo: "取得を始める",
  cancel: "取り消す",
  close: "閉じる",
  note_tcia_citation: "TCIA のデータを使った成果には、コレクションの引用（DOI）と TCIA の引用・謝辞が求められます。被験者の特定につながる利用は禁じられています。",
  note_kaggle_mixed: "Kaggle のデータセットは全体を 1 つの ZIP で取得します。DICOM 以外のファイルは取り込まれません。",
  busy: "取得中のデータがあります。終わるまでお待ちください。",
  stage_downloading: "取得中",
  stage_importing: "取り込み中（本体の確認に答えてください）",
  stage_checking: "取り込んだ検査を確認中",
  progressFile: "{i}/{n} {name}",
  stop: "中止",
  done: "取り込みました: 画像 {n} 枚（検査 {s} 件）。",
  doneSeries: "取り込みました: 画像 {n} 枚（シリーズ {s} 本）。",
  doneSkipped: "取り込まなかったファイル: {n} 件（DICOM でないもの、または既にあるもの）。",
  doneFailed: "{n} 件は取り込めませんでした。",
  doneVerified: "チェックサムで照合したファイル: {a}/{b}。",
  doneCount: "枚数を確かめました: {n} 枚（期待 {e} 枚）。",
  doneUnverified: "照合なし（配布元がチェックサムを示していません）。",
  doneHint: "メイン画面の一覧に出ないときは、検査日の条件を外して検索してください（公開データの検査日は過去の日付です）。",
  doneFewer: "期待した枚数（{e} 枚）より少ない {n} 枚です。配布元のデータが変わった可能性があります。",
  doneStopped: "途中で止まりました（{name}）: {reason}",
  cancelled: "取り消しました。",
  err_not_importable: "取得したファイルは DICOM でも ZIP でもないため、取り込めません（{name}）。",
  err_no_dicom: "取得したデータに、取り込める DICOM がありませんでした。",
  err_consent_denied: "通信先への接続が許可されませんでした。",
  err_secret_not_set: "API キーが設定されていません。",
  err_desktop_only: "デスクトップ版だけで使えます。",
  err_network: "通信できませんでした。ネットワークを確かめてください。",
  err_generic: "失敗しました（{code}）{message}",
  err_http: "配布元がエラーを返しました（HTTP {status}）。",
  err_rate: "配布元の回数制限に達しました。しばらく待ってからやり直してください。",
  err_parse: "配布元の応答を読み取れませんでした。",
  searchSource: "取得元",
  searchPlaceholder: "キーワード（例: CT phantom dicom）",
  search: "検索",
  searching: "検索中…",
  searchHint_zenodo: "Zenodo の公開レコードを探します。DICOM の 1 ファイルか、DICOM を入れた ZIP を取り込めます。",
  searchHint_tcia: "TCIA の公開コレクションを、コレクション → 検査 → シリーズの順にたどります。",
  searchHint_kaggle: "Kaggle の公開データセットを探します（コンペのデータは扱いません）。",
  searchTotal: "{n} 件中 {a} 件を表示（頁 {p}）。",
  searchDropped: "公開でない・ファイルが無い {n} 件は外しました。",
  searchEmpty: "見つかりませんでした。",
  prev: "前の頁",
  next: "次の頁",
  tciaLoad: "コレクションの一覧を読む",
  tciaFilter: "コレクション名で絞る",
  tciaCollections: "コレクション（{n} 件）",
  tciaStudies: "{c} の検査（{n} 件中 {a} 件を表示）",
  tciaStudyFilter: "被験者番号・検査の説明で絞る",
  tciaSeries: "シリーズ（{n} 件）",
  tciaBack: "← 戻る",
  tciaTooLarge: "一覧が大きすぎて読めませんでした。",
  series: "シリーズ {n}",
  kaggleKey: "Kaggle の API キー",
  kaggleKeyHelp: "キーは本体が OS の保護領域に保存し、このプラグインからは読み戻せません。kaggle.com にだけ送られます。キーが無くても公開のデータセットは取得できることがあります。",
  kaggleKeyKind_token: "API トークン",
  kaggleKeyKind_key: "従来のキー（ユーザー名:キー）",
  kaggleKeySet: "設定済み",
  kaggleKeySetSession: "設定済み（この起動中だけ。OS の保護領域が使えません）",
  kaggleKeyUnset: "未設定",
  kaggleKeySave: "保存",
  kaggleKeyDelete: "消す",
  kaggleKeyNeeded: "Kaggle がキーを求めました（HTTP {status}）。API キーを設定してください。",
  localIntro: "この Hub で取り込んだデータの記録です。手元にあるかは、開くたびに本体へ照会しています。",
  localEmpty: "まだ取り込んだデータはありません。",
  localAcquiredAt: "取り込み: {d}",
  localForget: "記録を消す",
  localForgetHelp: "記録だけを消します。取り込んだ検査は保管庫に残ります（消すときは本体の一覧から）。",
  refresh: "照会し直す",
  saveFailed: "記録を保存できませんでした（{code}）。取り込みは済んでいます。"
};
const en = {
  title: "Open Data Hub",
  disclaimer: "For research and education only. Not for diagnosis. Check each dataset's terms (license, citation) on the source's page.",
  tabCatalog: "Catalog",
  tabSearch: "Search",
  tabLocal: "On this computer",
  desktopOnly: "This feature is available in the desktop app only.",
  needsNewerCore: "This version of the app cannot fetch open data. Please update the app.",
  catalogIntro: "Datasets whose content, license and download location were checked (catalog version {v}).",
  catalogEmpty: "The catalog has no datasets yet. Use Search to find data.",
  catalogProblems: "{n} catalog item(s) failed validation and are hidden.",
  source_zenodo: "Zenodo",
  source_tcia: "TCIA",
  source_kaggle: "Kaggle",
  license: "License",
  licenseUnknown: "License unknown",
  commercialNo: "Non-commercial",
  commercialUnknown: "Commercial use: unknown",
  size: "Size",
  sizeUnknown: "unknown",
  sizeApprox: " (approx.)",
  sizeSelected: "Selected files",
  landing: "Source page",
  files: "Files",
  moreFiles: "{n} more file(s) are not shown (see the source page).",
  notImportable: "Not DICOM/ZIP (cannot be imported)",
  verifyChecksum: "Verified by checksum",
  verifyCount: "Checked after import by image count ({n})",
  verifyNone: "No way to verify (the source gives no checksum)",
  status_not_acquired: "Not downloaded",
  status_present: "On this computer",
  status_partial: "Partly present",
  status_removed: "Removed",
  status_present_elsewhere: "On this computer (imported elsewhere)",
  status_study_present: "Same study is on this computer (series not checked)",
  statusDetail: "studies {a}/{b}, {n} images",
  statusDetailSeries: "series {a}/{b}, {n} images",
  statusDetailStudyOnly: "studies {a}/{b}, {n} images (checked per study: this import has no series record. Download it again to check per series)",
  acquire: "Download and import",
  acquireAgain: "Download again",
  confirmTitle: "Confirm download",
  confirmBody: "The following data will be downloaded from the source and imported into the archive.",
  confirmCheck: "I have checked the source's terms (license, citation)",
  confirmGo: "Start download",
  cancel: "Cancel",
  close: "Close",
  note_tcia_citation: "Work using TCIA data must cite the collection (DOI) and TCIA, and acknowledge the source. Any use that could identify participants is prohibited.",
  note_kaggle_mixed: "A Kaggle dataset is downloaded as one ZIP. Files other than DICOM are not imported.",
  busy: "A download is in progress. Please wait until it finishes.",
  stage_downloading: "Downloading",
  stage_importing: "Importing (answer the app's confirmation)",
  stage_checking: "Checking the imported studies",
  progressFile: "{i}/{n} {name}",
  stop: "Stop",
  done: "Imported {n} image(s) in {s} study(ies).",
  doneSeries: "Imported {n} image(s) in {s} series.",
  doneSkipped: "Files not imported: {n} (not DICOM, or already present).",
  doneFailed: "{n} item(s) could not be imported.",
  doneVerified: "Files verified by checksum: {a}/{b}.",
  doneCount: "Image count checked: {n} (expected {e}).",
  doneUnverified: "Not verified (the source gives no checksum).",
  doneHint: "If the study is not listed on the main screen, clear the study-date condition and search again (open data has past study dates).",
  doneFewer: "Only {n} image(s), fewer than expected ({e}). The source data may have changed.",
  doneStopped: "Stopped part-way ({name}): {reason}",
  cancelled: "Cancelled.",
  err_not_importable: "The downloaded file is neither DICOM nor ZIP and cannot be imported ({name}).",
  err_no_dicom: "The downloaded data contained no importable DICOM.",
  err_consent_denied: "Connecting to the source was not allowed.",
  err_secret_not_set: "The API key is not set.",
  err_desktop_only: "Available in the desktop app only.",
  err_network: "Could not connect. Check the network.",
  err_generic: "Failed ({code}) {message}",
  err_http: "The source returned an error (HTTP {status}).",
  err_rate: "The source's rate limit was reached. Please try again later.",
  err_parse: "Could not read the source's response.",
  searchSource: "Source",
  searchPlaceholder: "Keywords (e.g. CT phantom dicom)",
  search: "Search",
  searching: "Searching…",
  searchHint_zenodo: "Search open Zenodo records. A single DICOM file or a ZIP of DICOM files can be imported.",
  searchHint_tcia: "Browse TCIA public collections: collection → study → series.",
  searchHint_kaggle: "Search public Kaggle datasets (competition data is not supported).",
  searchTotal: "Showing {a} of {n} (page {p}).",
  searchDropped: "{n} record(s) that are not open or have no files were left out.",
  searchEmpty: "Nothing found.",
  prev: "Previous",
  next: "Next",
  tciaLoad: "Load the collection list",
  tciaFilter: "Filter by collection name",
  tciaCollections: "Collections ({n})",
  tciaStudies: "Studies in {c} (showing {a} of {n})",
  tciaStudyFilter: "Filter by subject ID or study description",
  tciaSeries: "Series ({n})",
  tciaBack: "← Back",
  tciaTooLarge: "The list was too large to read.",
  series: "{n} series",
  kaggleKey: "Kaggle API key",
  kaggleKeyHelp: "The key is stored by the app in the OS's protected storage and cannot be read back by this plugin. It is sent to kaggle.com only. Public datasets may be available without a key.",
  kaggleKeyKind_token: "API token",
  kaggleKeyKind_key: "Legacy key (username:key)",
  kaggleKeySet: "Set",
  kaggleKeySetSession: "Set (this session only; OS protected storage is unavailable)",
  kaggleKeyUnset: "Not set",
  kaggleKeySave: "Save",
  kaggleKeyDelete: "Delete",
  kaggleKeyNeeded: "Kaggle asked for a key (HTTP {status}). Please set an API key.",
  localIntro: "Records of data imported with this Hub. Presence is checked with the app every time this opens.",
  localEmpty: "Nothing has been imported yet.",
  localAcquiredAt: "Imported: {d}",
  localForget: "Forget",
  localForgetHelp: "Removes the record only. The imported studies stay in the archive (delete them from the app's study list).",
  refresh: "Check again",
  saveFailed: "Could not save the record ({code}). The import itself is done."
};
function translator(locale) {
  const dict = locale === "ja" ? ja : en;
  return (key, vars) => {
    let s = dict[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
    return s;
  };
}
const STYLE = `
.odh{display:flex;flex-direction:column;height:100%;min-height:0;box-sizing:border-box;background:#fff;color:#1f2933;font:14px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans JP",sans-serif}
.odh *{box-sizing:border-box}
.odh-head{padding:12px 16px 4px}
.odh h1{font-size:18px;margin:0}
.odh h2{font-size:15px;margin:12px 0 6px}
.odh-disclaimer{margin:4px 0 0;font-size:12px;color:#52606d}
.odh-tabs{display:flex;gap:4px;padding:8px 16px 0;border-bottom:1px solid #cbd2d9}
.odh-tab{border:1px solid transparent;border-bottom:none;background:none;color:#334e68;padding:6px 14px;font:inherit;cursor:pointer;border-radius:6px 6px 0 0}
.odh-tab-on{background:#fff;border-color:#cbd2d9;color:#102a43;font-weight:600;margin-bottom:-1px}
.odh-body{flex:1;min-height:0;overflow:auto;padding:12px 16px}
.odh-activity{min-height:24px;padding:2px 16px;font-size:12px;color:#334e68;border-top:1px solid #e4e7eb;background:#f5f7fa}
.odh-card{border:1px solid #cbd2d9;border-radius:8px;padding:10px 12px;margin:0 0 10px;background:#fff}
.odh-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.odh-card-title{flex:1;min-width:200px;overflow-wrap:anywhere}
.odh-desc{margin:6px 0 0;color:#3e4c59;font-size:13px;overflow-wrap:anywhere}
.odh-meta{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:6px;font-size:13px;color:#3e4c59}
.odh-lic{display:inline-flex;gap:4px;flex-wrap:wrap}
.odh-url{margin-top:4px;font-size:12px;color:#52606d;overflow-wrap:anywhere}
.odh-url code,.odh-confirm code{user-select:all;background:#f5f7fa;color:#243b53;padding:0 4px;border-radius:3px}
.odh-chip{display:inline-block;padding:0 8px;border-radius:10px;font-size:12px;line-height:20px;background:#e4e7eb;color:#243b53;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}
.odh-chip-warn{background:#fff3c4;color:#8d2b0b}
.odh-chip-bad{background:#ffe3e3;color:#8a041a}
.odh-src{background:#d9e2ec;color:#102a43;font-weight:600}
.odh-st-present{background:#c6f7e2;color:#014d40}
.odh-st-present-elsewhere{background:#c6f7e2;color:#014d40}
.odh-st-study-present{background:#fff3c4;color:#8d2b0b}
.odh-st-partial{background:#fff3c4;color:#8d2b0b}
.odh-st-removed{background:#ffe3e3;color:#8a041a}
.odh-files{margin-top:8px;border-top:1px solid #e4e7eb;max-height:220px;overflow:auto}
.odh-file{display:grid;grid-template-columns:20px minmax(0,1fr) 90px minmax(0,1fr);gap:8px;align-items:center;padding:3px 0;font-size:13px;border-bottom:1px solid #f0f2f5}
.odh-file-off{color:#7b8794}
.odh-file-name{overflow-wrap:anywhere}
.odh-file-size{text-align:right;font-variant-numeric:tabular-nums}
.odh-file-note{font-size:12px;color:#52606d}
.odh-small{font-size:12px;color:#52606d;margin:4px 0}
.odh-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
.odh-btn{border:1px solid #9aa5b1;background:#fff;color:#102a43;border-radius:6px;padding:5px 12px;font:inherit;cursor:pointer}
.odh-btn:disabled{color:#9aa5b1;border-color:#cbd2d9;cursor:default}
.odh-primary{background:#0b5cad;border-color:#0b5cad;color:#fff}
.odh-primary:disabled{background:#9fb3c8;border-color:#9fb3c8;color:#fff}
.odh-confirm{margin-top:10px;padding:10px 12px;border:1px solid #0b5cad;border-radius:8px;background:#f0f7ff;color:#102a43}
.odh-confirm p{margin:4px 0}
.odh-confirm dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:2px 12px;margin:6px 0;font-size:13px}
.odh-confirm dt{color:#52606d}
.odh-confirm dd{margin:0;overflow-wrap:anywhere}
.odh-note{font-size:12px;color:#8d2b0b}
.odh-check{display:flex;gap:6px;align-items:center;margin-top:6px}
.odh-progress{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;padding:8px 12px;border-radius:8px;background:#f5f7fa;color:#102a43}
.odh-progress progress{width:220px}
.odh-result{margin-top:10px;padding:8px 12px;border-radius:8px;font-size:13px}
.odh-result p{margin:2px 0}
.odh-result-ok{background:#e3f9e5;color:#05400a}
.odh-result-warn{background:#fffbea;color:#8d2b0b}
.odh-result-err{background:#ffe3e3;color:#610316}
.odh-msg{padding:8px 12px;border-radius:8px;background:#f5f7fa;color:#243b53}
.odh-warn{background:#fffbea;color:#8d2b0b}
.odh-err{background:#ffe3e3;color:#610316}
.odh-searchbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.odh-searchbar input[type=search],.odh-searchbar input[type=password]{flex:1;min-width:180px}
.odh input[type=search],.odh input[type=password],.odh select{border:1px solid #9aa5b1;border-radius:6px;padding:5px 8px;font:inherit;background:#fff;color:#102a43}
.odh-list{display:flex;flex-direction:column;gap:2px;margin-top:8px}
.odh-list-cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.odh-row{display:flex;gap:12px;text-align:left;border:1px solid #e4e7eb;background:#fff;color:#102a43;border-radius:6px;padding:5px 10px;font:inherit;cursor:pointer;overflow-wrap:anywhere}
.odh-row:hover:not(:disabled){background:#f0f7ff}
.odh-key{margin:8px 0;padding:6px 10px;border:1px solid #e4e7eb;border-radius:8px}
.odh-key summary{cursor:pointer}
`;
const TCIA_STUDY_ROWS = 200;
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === void 0 || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}
function mountHub(container, host, catalogJson2) {
  const t = translator(host.locale);
  const catalog = parseCatalog(catalogJson2);
  const root = h("div", { class: "odh", "data-testid": "odh-root", lang: host.locale === "ja" ? "ja" : "en" });
  root.append(h("style", {}, STYLE));
  container.replaceChildren(root);
  const available = !!(host.net && host.findStudies && host.loadSettings && host.saveSettings);
  if (!available) {
    root.append(h("p", { class: "odh-msg odh-warn", "data-testid": "odh-unavailable" }, t("needsNewerCore")));
    return { dispose: () => void 0, busy: () => false };
  }
  const net = host.net;
  const findStudies = host.findStudies;
  const findSeries = host.findSeries ?? null;
  let tab = "catalog";
  let records = [];
  let settings = {};
  const presence = /* @__PURE__ */ new Map();
  const seriesPresence = /* @__PURE__ */ new Map();
  let running = null;
  let lastResult = null;
  let confirming = null;
  let disposed = false;
  const search = {
    source: "zenodo",
    query: "",
    page: 1,
    loading: false,
    error: "",
    zenodo: null,
    kaggle: null,
    tcia: { collections: null, filter: "", collection: "", studies: null, studyFilter: "", study: null, series: null },
    kaggleKey: { token: null, key: null, kind: "token" }
  };
  const selection = /* @__PURE__ */ new Map();
  const tabs = h("div", { class: "odh-tabs", role: "tablist" });
  const body = h("div", { class: "odh-body", "data-testid": "odh-body" });
  const activity = h("div", { class: "odh-activity", "data-testid": "odh-activity", "aria-live": "polite" });
  root.append(
    h("div", { class: "odh-head" }, h("h1", {}, t("title")), h("p", { class: "odh-disclaimer" }, t("disclaimer"))),
    tabs,
    body,
    activity
  );
  const errorText = (r, fileName) => {
    const code = r.error ?? "failed";
    if (r.cancelled && code !== "consent-denied") return t("cancelled");
    const known = {
      "not-importable": "err_not_importable",
      "no-dicom": "err_no_dicom",
      "consent-denied": "err_consent_denied",
      "secret-not-set": "err_secret_not_set",
      "desktop-only": "err_desktop_only",
      network: "err_network"
    };
    if (known[code]) return t(known[code], { name: fileName ?? "" });
    return t("err_generic", { code, message: r.message ? `: ${r.message}` : "" });
  };
  async function getText(url, secret) {
    const r = await net.request({ url, accept: "application/json", ...secret ? { secret } : {} });
    if (!r.ok) throw new Error(errorText(r));
    if (r.status === 429) throw new Error(t("err_rate"));
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error(t("err_http", { status: r.status })), { status: r.status });
    if (r.status < 200 || r.status >= 300) throw new Error(t("err_http", { status: r.status }));
    return r.body;
  }
  async function refreshPresence(datasets2) {
    const uids = /* @__PURE__ */ new Set();
    for (const r of records) for (const u of r.studyInstanceUIDs) uids.add(u);
    for (const d of datasets2) for (const u of d.studyInstanceUIDs) uids.add(u);
    const all = [...uids];
    for (let i = 0; i < all.length; i += 500) {
      const part = all.slice(i, i + 500);
      const res = await findStudies({ studyInstanceUIDs: part });
      for (const u of part) presence.delete(u);
      for (const p of res) presence.set(p.studyInstanceUID, p);
    }
    if (!findSeries) return;
    const series = /* @__PURE__ */ new Set();
    for (const r of records) for (const u of seriesToCheck(null, r)) series.add(u);
    for (const d of datasets2) for (const u of d.seriesInstanceUIDs) series.add(u);
    const allSeries = [...series];
    for (let i = 0; i < allSeries.length; i += 500) {
      const part = allSeries.slice(i, i + 500);
      const res = await findSeries({ seriesInstanceUIDs: part });
      for (const u of part) seriesPresence.delete(u);
      for (const p of res) seriesPresence.set(p.seriesInstanceUID, p);
    }
  }
  const recordOf = (key) => records.find((r) => r.key === key) ?? null;
  const stateOf = (d) => {
    const rec = recordOf(d.key);
    return localState(
      d,
      rec,
      uidsToCheck(d, rec).map((u) => presence.get(u)).filter((p) => !!p),
      findSeries ? seriesToCheck(d, rec).map((u) => seriesPresence.get(u)).filter((p) => !!p) : null
    );
  };
  function visibleDatasets() {
    if (tab === "catalog") return catalog.datasets;
    if (tab === "search") {
      if (search.source === "zenodo") return search.zenodo?.datasets ?? [];
      if (search.source === "kaggle") return search.kaggle ?? [];
      return search.tcia.series ?? [];
    }
    return [];
  }
  function statusDetail(st) {
    if (st.basis === "series") return t("statusDetailSeries", { a: st.presentSeries, b: st.totalSeries, n: st.instances });
    return t(st.status === "present" || st.status === "partial" ? "statusDetailStudyOnly" : "statusDetail", { a: st.presentStudies, b: st.totalStudies, n: st.instances });
  }
  function statusChip(st) {
    const key = `status_${st.status.replace(/-/g, "_")}`;
    const chip = h("span", { class: `odh-chip odh-st-${st.status}`, "data-testid": "odh-status", "data-status": st.status }, t(key));
    if (st.status !== "not-acquired") chip.title = statusDetail(st);
    chip.dataset.basis = st.basis;
    return chip;
  }
  function licenseBadges(d) {
    const box = h("span", { class: "odh-lic" });
    box.append(h("span", { class: d.license.name ? "odh-chip" : "odh-chip odh-chip-warn", "data-testid": "odh-license" }, d.license.name || t("licenseUnknown")));
    if (d.license.commercial === "not-allowed") box.append(h("span", { class: "odh-chip odh-chip-bad", "data-testid": "odh-nc" }, t("commercialNo")));
    else if (d.license.commercial === "unknown" && d.license.name) box.append(h("span", { class: "odh-chip odh-chip-warn" }, t("commercialUnknown")));
    return box;
  }
  function verifyText(d, f) {
    if (f.expect?.md5 || f.expect?.sha256) return t("verifyChecksum");
    if (d.expectedInstances != null) return t("verifyCount", { n: d.expectedInstances });
    return t("verifyNone");
  }
  function chosenFiles(d) {
    const importable = d.files.filter((f) => f.importable);
    if (importable.length <= 1) return importable;
    let sel = selection.get(d.key);
    if (!sel) {
      sel = /* @__PURE__ */ new Set([importable[0].name]);
      selection.set(d.key, sel);
    }
    return importable.filter((f) => sel.has(f.name));
  }
  function datasetCard(d) {
    const st = stateOf(d);
    const card = h("div", { class: "odh-card", "data-testid": "odh-card", "data-key": d.key });
    const multi = d.files.filter((f) => f.importable).length > 1;
    const sizeAll = totalBytes(multi ? chosenFiles(d) : d.files);
    const approx = d.files.some((f) => f.expect?.size == null);
    card.append(
      h(
        "div",
        { class: "odh-card-head" },
        h("span", { class: `odh-chip odh-src odh-src-${d.source}` }, t(`source_${d.source}`)),
        h("strong", { class: "odh-card-title" }, d.title),
        statusChip(st)
      )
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
          const s = selection.get(d.key) ?? /* @__PURE__ */ new Set();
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
            h("span", { class: "odh-file-note" }, f.importable ? verifyText(d, f) : t("notImportable"))
          )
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
  function confirmBox(d, files) {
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
      const key = `note_${n.replace(/-/g, "_")}`;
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
  function progressBox() {
    const p = running?.progress;
    const box = h("div", { class: "odh-progress", "data-testid": "odh-progress" });
    if (p) {
      const stage = t(`stage_${p.stage}`);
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
  function resultBox() {
    const r = lastResult;
    const box = h("div", { class: `odh-result odh-result-${r.kind}`, "data-testid": "odh-result", "data-kind": r.kind, role: r.kind === "err" ? "alert" : "status" });
    for (const line of r.lines) box.append(h("p", {}, line));
    return box;
  }
  async function runAcquire(d, files) {
    if (running) return;
    const abort = new AbortController();
    running = { key: d.key, abort, progress: null };
    lastResult = null;
    render();
    let out;
    try {
      out = await acquire({ net, findStudies, ...findSeries ? { findSeries } : {} }, d, files, {
        signal: abort.signal,
        onProgress: (p) => {
          if (!running) return;
          running.progress = p;
          renderActivityAndProgress();
        }
      });
    } catch (e) {
      out = { ok: false, cancelled: false, error: "failed", message: String(e?.message ?? e), fileName: null };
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
    const saved = await host.saveSettings(settings);
    if (!saved.ok) lines.push(t("saveFailed", { code: saved.error ?? "?" }));
    await refreshPresence([d]);
    lines.push(t("doneHint"));
    const warn = out.failed > 0 || out.fewerThanExpected || !!out.stopped || !saved.ok;
    lastResult = { key: d.key, kind: warn ? "warn" : "ok", lines };
    render();
  }
  function renderCatalog() {
    body.append(h("p", { class: "odh-small" }, t("catalogIntro", { v: catalog.version || "?" })));
    if (catalog.problems.length > 0) body.append(h("p", { class: "odh-msg odh-warn", "data-testid": "odh-catalog-problems" }, t("catalogProblems", { n: catalog.problems.length })));
    if (catalog.datasets.length === 0) body.append(h("p", { class: "odh-msg", "data-testid": "odh-catalog-empty" }, t("catalogEmpty")));
    for (const d of catalog.datasets) body.append(datasetCard(d));
  }
  function kaggleSecret() {
    if (search.kaggleKey.token?.hasValue) return KAGGLE_SECRET_TOKEN;
    if (search.kaggleKey.key?.hasValue) return KAGGLE_SECRET_KEY;
    return null;
  }
  async function loadKaggleKeyStatus() {
    if (!host.secrets) return;
    search.kaggleKey.token = await host.secrets.has(KAGGLE_SECRET_TOKEN);
    search.kaggleKey.key = await host.secrets.has(KAGGLE_SECRET_KEY);
  }
  async function doSearch() {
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
          const status = e.status;
          if (status === 401 || status === 403) throw new Error(t("kaggleKeyNeeded", { status }));
          throw e;
        }
      }
      await refreshPresence(visibleDatasets());
    } catch (e) {
      search.error = e instanceof SyntaxError ? t("err_parse") : String(e.message ?? e);
    }
    search.loading = false;
    render();
  }
  async function tciaStep(fn) {
    if (search.loading) return;
    search.loading = true;
    search.error = "";
    render();
    try {
      await fn();
    } catch (e) {
      search.error = e instanceof SyntaxError ? t("err_parse") : String(e.message ?? e);
    }
    search.loading = false;
    render();
  }
  function renderSearch() {
    const sel = h("select", { "data-testid": "odh-source", "aria-label": t("searchSource") });
    for (const s of ["zenodo", "tcia", "kaggle"]) sel.append(h("option", { value: s, selected: s === search.source }, t(`source_${s}`)));
    sel.addEventListener("change", () => {
      search.source = sel.value;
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
    body.append(bar, h("p", { class: "odh-small" }, t(`searchHint_${search.source}`)));
    if (search.error) body.append(h("p", { class: "odh-msg odh-err", "data-testid": "odh-search-error", role: "alert" }, search.error));
    if (search.source === "zenodo") renderPaged(search.zenodo?.datasets ?? null, search.zenodo?.total ?? null, search.zenodo?.dropped ?? 0, ZENODO_PAGE_SIZE);
    else if (search.source === "kaggle") {
      renderKaggleKey();
      renderPaged(search.kaggle, null, 0, 20);
    } else renderTcia();
  }
  function renderPaged(list, total, dropped, pageSize) {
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
  function renderKaggleKey() {
    if (!host.secrets) return;
    const k = search.kaggleKey;
    const statusText = (s) => !s?.hasValue ? t("kaggleKeyUnset") : s.persisted ? t("kaggleKeySet") : t("kaggleKeySetSession");
    const box = h("details", { class: "odh-key", "data-testid": "odh-kaggle-key" }, h("summary", {}, `${t("kaggleKey")}: ${statusText(k.token?.hasValue ? k.token : k.key)}`));
    const kind = h("select", { "aria-label": t("kaggleKey") });
    kind.append(h("option", { value: "token", selected: k.kind === "token" }, t("kaggleKeyKind_token")), h("option", { value: "key", selected: k.kind === "key" }, t("kaggleKeyKind_key")));
    kind.addEventListener("change", () => {
      k.kind = kind.value;
    });
    const input = h("input", { type: "password", autocomplete: "off", spellcheck: "false", "aria-label": t("kaggleKey"), "data-testid": "odh-kaggle-input" });
    const save = h("button", { class: "odh-btn", type: "button", "data-testid": "odh-kaggle-save" }, t("kaggleKeySave"));
    const del = h("button", { class: "odh-btn", type: "button" }, t("kaggleKeyDelete"));
    save.addEventListener("click", async () => {
      const value = input.value;
      input.value = "";
      if (!value.trim()) return;
      const r = await host.secrets.set(k.kind === "token" ? KAGGLE_SECRET_TOKEN : KAGGLE_SECRET_KEY, value.trim());
      if (!r.ok) search.error = t("err_generic", { code: r.error ?? "failed", message: "" });
      await loadKaggleKeyStatus();
      render();
    });
    del.addEventListener("click", async () => {
      await host.secrets.delete(KAGGLE_SECRET_TOKEN);
      await host.secrets.delete(KAGGLE_SECRET_KEY);
      await loadKaggleKeyStatus();
      render();
    });
    box.append(h("p", { class: "odh-small" }, t("kaggleKeyHelp")), h("div", { class: "odh-searchbar" }, kind, input, save, del));
    body.append(box);
  }
  function renderTcia() {
    const tc = search.tcia;
    if (tc.collections === null) {
      const load = h("button", { class: "odh-btn odh-primary", type: "button", "data-testid": "odh-tcia-load", disabled: search.loading }, search.loading ? t("searching") : t("tciaLoad"));
      load.addEventListener(
        "click",
        () => void tciaStep(async () => {
          tc.collections = parseTciaCollections(await getText(tciaCollectionsUrl()));
        })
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
      const filter2 = h("input", { type: "search", value: tc.studyFilter, placeholder: t("tciaStudyFilter"), "aria-label": t("tciaStudyFilter"), "data-testid": "odh-tcia-study-filter" });
      filter2.addEventListener("change", () => {
        tc.studyFilter = filter2.value;
        render();
      });
      body.append(back, h("h2", {}, t("tciaStudies", { c: tc.collection, n: hit.length, a: shown.length })), filter2);
      const list2 = h("div", { class: "odh-list", "data-testid": "odh-tcia-studies" });
      for (const s of shown) {
        const b = h("button", { class: "odh-row", type: "button", disabled: search.loading }, h("strong", {}, s.subjectId || s.studyInstanceUID), h("span", {}, s.description), h("span", {}, s.date), h("span", {}, s.seriesCount != null ? t("series", { n: s.seriesCount }) : ""));
        b.addEventListener(
          "click",
          () => void tciaStep(async () => {
            const series = parseTciaSeries(await getText(tciaSeriesUrl(s.studyInstanceUID)));
            tc.study = s;
            tc.series = series;
            await refreshPresence(series);
          })
        );
        list2.append(b);
      }
      body.append(list2);
      return;
    }
    const filter = h("input", { type: "search", value: tc.filter, placeholder: t("tciaFilter"), "aria-label": t("tciaFilter"), "data-testid": "odh-tcia-filter" });
    filter.addEventListener("input", () => {
      tc.filter = filter.value;
      renderList();
    });
    const list = h("div", { class: "odh-list odh-list-cols", "data-testid": "odh-tcia-collections" });
    const renderList = () => {
      const q = tc.filter.trim().toLowerCase();
      list.replaceChildren();
      for (const c of (tc.collections ?? []).filter((x) => !q || x.toLowerCase().includes(q))) {
        const b = h("button", { class: "odh-row", type: "button", disabled: search.loading }, c);
        b.addEventListener(
          "click",
          () => void tciaStep(async () => {
            let text;
            try {
              text = await getText(tciaStudiesUrl(c));
            } catch (e) {
              throw /too-large|large/i.test(String(e.message)) ? new Error(t("tciaTooLarge")) : e;
            }
            tc.studies = parseTciaStudies(text);
            tc.collection = c;
            tc.studyFilter = "";
          })
        );
        list.append(b);
      }
    };
    renderList();
    body.append(h("h2", {}, t("tciaCollections", { n: tc.collections.length })), filter, list);
  }
  function renderLocal() {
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
        const saved = await host.saveSettings(settings);
        if (!saved.ok) host.notify(t("saveFailed", { code: saved.error ?? "?" }));
        render();
      });
      body.append(
        h(
          "div",
          { class: "odh-card", "data-testid": "odh-local-card", "data-key": r.key },
          h("div", { class: "odh-card-head" }, h("span", { class: `odh-chip odh-src odh-src-${r.source}` }, t(`source_${r.source}`)), h("strong", { class: "odh-card-title" }, r.title), statusChip(st)),
          h(
            "div",
            { class: "odh-meta" },
            h("span", { class: r.licenseName ? "odh-chip" : "odh-chip odh-chip-warn" }, r.licenseName || t("licenseUnknown")),
            h("span", {}, t("localAcquiredAt", { d: r.acquiredAt.slice(0, 10) })),
            h("span", { "data-testid": "odh-local-detail" }, statusDetail(st))
          ),
          r.landingUrl ? h("div", { class: "odh-url" }, `${t("landing")}: `, h("code", {}, r.landingUrl)) : null,
          h("div", { class: "odh-actions" }, forget)
        )
      );
    }
  }
  function renderTabs() {
    tabs.replaceChildren();
    for (const [id, label] of [["catalog", t("tabCatalog")], ["search", t("tabSearch")], ["local", t("tabLocal")]]) {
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
  function renderActivityAndProgress() {
    activity.replaceChildren();
    if (running?.progress) {
      const p = running.progress;
      activity.append(`${t(`stage_${p.stage}`)} ${p.fileName}`);
    }
    const old = body.querySelector('[data-testid="odh-progress"]');
    if (old && running) old.replaceWith(progressBox());
  }
  function render() {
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
  render();
  void (async () => {
    try {
      settings = await host.loadSettings();
      records = readRecords(settings);
      await refreshPresence(catalog.datasets);
    } catch (e) {
      host.notify(String(e?.message ?? e));
    }
    render();
  })();
  return {
    dispose: () => {
      disposed = true;
      running?.abort.abort();
    },
    busy: () => !!running
  };
}
let open = null;
function activate(host) {
  if (!host.openWindow) {
    host.notify("Open Data Hub: open this from the main screen's Plug-ins menu.");
    return;
  }
  if (open && !open.closed) {
    open.focus?.();
    return;
  }
  const t = translator(host.locale);
  const win = host.openWindow({ title: t("title"), width: 900, height: 700 });
  open = win;
  const hub = mountHub(win.container, host, catalogJson);
  win.setCloseGuard?.(() => hub.busy() ? t("busy") : null);
  win.onClose(() => {
    hub.dispose();
    open = null;
  });
}
function brief(d) {
  const bytes = d.files.every((f) => f.bytes != null) ? d.files.reduce((a, f) => a + f.bytes, 0) : null;
  return { key: d.key, title: d.title.slice(0, 120), source: d.source, license: d.license.name || "unknown", commercialUse: d.license.commercial, modality: d.modality, bytes, sourcePage: d.landingUrl };
}
const aiTools = {
  /** 同梱のカタログの一覧。 */
  open_data_catalog: async () => {
    const c = parseCatalog(catalogJson);
    return { catalogVersion: c.version, count: c.datasets.length, datasets: c.datasets.slice(0, 15).map(brief) };
  },
  /** カタログと取り込みの記録について、いま手元にあるか（本体に照会する）。患者情報は含まない。 */
  open_data_local_status: async (_args, host) => {
    if (!host.findStudies || !host.loadSettings) return { error: "not-available" };
    const c = parseCatalog(catalogJson);
    const records = readRecords(await host.loadSettings());
    const keys = /* @__PURE__ */ new Map();
    for (const d of c.datasets) keys.set(d.key, { title: d.title, uids: d.studyInstanceUIDs, series: d.seriesInstanceUIDs });
    for (const r of records) if (!keys.has(r.key)) keys.set(r.key, { title: r.title, uids: [], series: [] });
    const all = [...new Set([...keys.values()].flatMap((k) => k.uids).concat(records.flatMap((r) => r.studyInstanceUIDs)))].slice(0, 500);
    const presence = all.length ? await host.findStudies({ studyInstanceUIDs: all }) : [];
    const allSeries = [...new Set([...keys.values()].flatMap((k) => k.series).concat(records.flatMap((r) => seriesToCheck(null, r))))].slice(0, 500);
    const seriesPresence = host.findSeries ? allSeries.length ? await host.findSeries({ seriesInstanceUIDs: allSeries }) : [] : null;
    const items = [...keys.entries()].slice(0, 20).map(([key, k]) => {
      const rec = records.find((r) => r.key === key) ?? null;
      const ds = { studyInstanceUIDs: k.uids, seriesInstanceUIDs: k.series };
      const wanted = new Set(uidsToCheck(ds, rec));
      const wantedSeries = new Set(seriesToCheck(ds, rec));
      const st = localState(ds, rec, presence.filter((p) => wanted.has(p.studyInstanceUID)), seriesPresence ? seriesPresence.filter((p) => wantedSeries.has(p.seriesInstanceUID)) : null);
      return {
        key,
        title: k.title.slice(0, 120),
        status: st.status,
        checkedPer: st.basis,
        studiesPresent: st.presentStudies,
        studiesKnown: st.totalStudies,
        seriesPresent: st.presentSeries,
        seriesKnown: st.totalSeries,
        images: st.instances
      };
    });
    return { count: items.length, items };
  }
};
const ui = { activate, aiTools };
export {
  activate,
  aiTools,
  ui as default
};
