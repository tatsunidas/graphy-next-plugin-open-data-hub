import { describe, expect, it } from "vitest";
import { acquire } from "../src/app/acquire";
import type { Dataset } from "../src/core/types";
import { makeFakeHost } from "./fakeHost";

const U1 = "https://zenodo.org/api/records/1/files/a.zip/content";
const U2 = "https://zenodo.org/api/records/1/files/b.zip/content";
const MD5 = "a".repeat(32);
const ds = (over: Partial<Dataset> = {}): Dataset => ({
  key: "zenodo:1",
  source: "zenodo",
  title: "T",
  description: "",
  license: { name: "cc-by-4.0", url: null, commercial: "allowed" },
  landingUrl: "https://doi.org/10.5281/zenodo.1",
  modality: null,
  files: [
    { name: "a.zip", url: U1, bytes: 100, expect: { size: 100, md5: MD5 }, importable: true },
    { name: "b.zip", url: U2, bytes: 50, importable: true },
  ],
  moreFiles: 0,
  studyInstanceUIDs: [],
  seriesInstanceUIDs: [],
  expectedInstances: null,
  notes: [],
  ...over,
});
const now = () => new Date("2026-12-18T03:00:00Z");

describe("acquire", () => {
  it("取得 → 照合 → 取り込み → 本体に照会して記録を作る", async () => {
    const f = makeFakeHost({ files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", studies: { "1.2": 20 } }, [U2]: { bytes: 50, kind: "zip", studies: { "1.3": 4 } } } });
    const stages: string[] = [];
    const d = ds();
    const out = await acquire(f.host, d, d.files, { now, onProgress: (p) => stages.push(`${p.stage}:${p.fileIndex}`) });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.record).toEqual({ key: "zenodo:1", title: "T", source: "zenodo", licenseName: "cc-by-4.0", landingUrl: "https://doi.org/10.5281/zenodo.1", acquiredAt: "2026-12-18T03:00:00.000Z", studyInstanceUIDs: ["1.2", "1.3"], instances: 24, series: [{ uid: "1.2.1", instances: 20 }, { uid: "1.3.1", instances: 4 }] });
    expect([out.imported, out.skipped, out.failed, out.verifiedFiles, out.fileCount]).toEqual([24, 0, 0, 1, 2]);
    expect(out.stopped).toBeNull();
    // 照合の値は、そのまま本体へ渡る
    expect(f.calls.download[0]).toEqual({ url: U1, expect: { size: 100, md5: MD5 } });
    expect(f.calls.download[1]).toEqual({ url: U2 });
    expect(stages.filter((s) => s.startsWith("importing"))).toEqual(["importing:0", "importing:1"]);
    expect(stages.at(-1)).toBe("checking:1");
    expect(f.downloads.size).toBe(0);
  });
  it("チェックサムが合わなければ、取り込まずに失敗", async () => {
    const f = makeFakeHost({ files: { [U1]: { bytes: 100, md5: "b".repeat(32), kind: "zip", studies: { "1.2": 20 } } } });
    const d = ds();
    const out = await acquire(f.host, d, [d.files[0]], { now });
    expect(out).toEqual({ ok: false, cancelled: false, error: "failed", message: "checksum mismatch", fileName: "a.zip" });
    expect(f.calls.importDownload).toEqual([]);
    expect(f.archive.size).toBe(0);
  });
  it("DICOM でも ZIP でもないものは、取り込まずに消す", async () => {
    const f = makeFakeHost({ files: { [U2]: { bytes: 50, kind: "other" } } });
    const d = ds();
    const out = await acquire(f.host, d, [d.files[1]], { now });
    expect(out).toMatchObject({ ok: false, error: "not-importable", fileName: "b.zip" });
    expect(f.calls.discard).toEqual(["dl-1"]);
    expect(f.calls.importDownload).toEqual([]);
  });
  it("本体の確認で取り消したら、取り消しとして返す（記録は作らない）", async () => {
    const f = makeFakeHost({ confirmImport: false, files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", studies: { "1.2": 20 } } } });
    const d = ds();
    const out = await acquire(f.host, d, [d.files[0]], { now });
    expect(out).toMatchObject({ ok: false, cancelled: true });
    expect(f.archive.size).toBe(0);
    expect(f.calls.findStudies).toEqual([]);
  });
  it("中止の合図で取得が止まる", async () => {
    const f = makeFakeHost({ files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", studies: { "1.2": 20 } } } });
    const ac = new AbortController();
    const d = ds();
    const out = await acquire(f.host, d, [d.files[0]], { now, signal: ac.signal, onProgress: () => ac.abort() });
    expect(out).toMatchObject({ ok: false, cancelled: true });
    expect(f.calls.importDownload).toEqual([]);
  });
  it("2 つ目で失敗しても、1 つ目で取り込んだ分は記録に残し、止まった理由を返す", async () => {
    const f = makeFakeHost({ files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", studies: { "1.2": 20 } } } });
    const d = ds();
    const out = await acquire(f.host, d, d.files, { now });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.record.studyInstanceUIDs).toEqual(["1.2"]);
    expect(out.record.instances).toBe(20);
    expect(out.stopped).toEqual({ cancelled: false, error: "failed", message: "HTTP 404", fileName: "b.zip" });
  });
  it("ZIP に DICOM が 1 枚も無ければ no-dicom", async () => {
    const f = makeFakeHost({ files: { [U2]: { bytes: 50, kind: "zip", studies: {} } } });
    const d = ds();
    expect(await acquire(f.host, d, [d.files[1]], { now })).toMatchObject({ ok: false, error: "no-dicom" });
  });
  it("既にある検査を取り込み直しても、記録の枚数は本体の照会の値（増えない）", async () => {
    const f = makeFakeHost({ files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", studies: { "1.2": 20 } } } });
    f.archive.set("1.2", 20);
    const d = ds();
    const out = await acquire(f.host, d, [d.files[0]], { now });
    expect(out.ok && [out.imported, out.skipped, out.record.instances]).toEqual([20, 0, 20]);
    expect(f.archive.get("1.2")).toBe(20);
  });
  it("期待した枚数に足りなければ印を付ける（取り込みは済んでいる）", async () => {
    const f = makeFakeHost({ files: { [U2]: { bytes: 50, kind: "zip", studies: { "1.3": 23 } } } });
    const d = ds({ expectedInstances: 24 });
    const out = await acquire(f.host, d, [d.files[1]], { now });
    expect(out.ok && out.fewerThanExpected).toBe(true);
    const f2 = makeFakeHost({ files: { [U2]: { bytes: 50, kind: "zip", studies: { "1.3": 24 } } } });
    const out2 = await acquire(f2.host, d, [d.files[1]], { now });
    expect(out2.ok && out2.fewerThanExpected).toBe(false);
  });
  it("秘密の名前は、付いているファイルにだけ渡す", async () => {
    const url = "https://www.kaggle.com/api/v1/datasets/download/o/s";
    const f = makeFakeHost({ files: { [url]: { bytes: 5, kind: "zip", studies: { "1.5": 1 } } } });
    const d = ds({ files: [{ name: "o_s.zip", url, bytes: 5, importable: true, secret: "kaggle-token" }] });
    await acquire(f.host, d, d.files, { now });
    expect(f.calls.download[0]).toEqual({ url, secret: "kaggle-token" });
  });

  // 同じ検査（Study）に、取得元の別々の 1 件として配られるシリーズ（TCIA は 1 シリーズ = 1 件）
  const S = "1.2.840.99.1";
  const A = `${S}.11`;
  const B = `${S}.22`;
  const UA = "https://services.cancerimagingarchive.net/nbia-api/services/v1/getImage?SeriesInstanceUID=" + A;
  const UB = "https://services.cancerimagingarchive.net/nbia-api/services/v1/getImage?SeriesInstanceUID=" + B;
  const tcia = (series: string, url: string, n: number): Dataset =>
    ds({ key: `tcia:${series}`, source: "tcia", files: [{ name: `${series}.zip`, url, bytes: 100, importable: true }], studyInstanceUIDs: [S], seriesInstanceUIDs: [series], expectedInstances: n });
  const twoSeries = () => makeFakeHost({ files: { [UA]: { bytes: 100, kind: "zip", series: { [A]: { study: S, n: 10 } } }, [UB]: { bytes: 100, kind: "zip", series: { [B]: { study: S, n: 4 } } } } });

  it("同じ検査の 2 本目のシリーズを取得しても、記録の枚数はそのシリーズの枚数（検査全体ではない）", async () => {
    const f = twoSeries();
    const a = tcia(A, UA, 10);
    const b = tcia(B, UB, 4);
    const outA = await acquire(f.host, a, a.files, { now });
    const outB = await acquire(f.host, b, b.files, { now });
    expect(outA.ok && outB.ok).toBe(true);
    if (!outA.ok || !outB.ok) return;
    expect(outA.record.instances).toBe(10);
    expect(outB.record.instances).toBe(4);
    expect(outB.record.series).toEqual([{ uid: B, instances: 4 }]);
    expect(outB.fewerThanExpected).toBe(false);
    expect(f.archive.get(S)).toBe(14);
  });

  it("既に手元にある検査にシリーズが足される取り込みでも、記録の枚数は取り込んだシリーズの枚数", async () => {
    const f = makeFakeHost({ files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", series: { [B]: { study: S, n: 4 } } } } });
    f.stored.set(A, { study: S, n: 10 });
    const d = ds();
    const out = await acquire(f.host, d, [d.files[0]], { now });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.record.instances).toBe(4);
    expect(out.record.series).toEqual([{ uid: B, instances: 4 }]);
  });

  it("シリーズの照会が無い本体では、検査の単位で記録する（シリーズは持たない）", async () => {
    const f = makeFakeHost({ legacyCore: true, files: { [U1]: { bytes: 100, md5: MD5, kind: "zip", studies: { "1.2": 20 } } } });
    const d = ds();
    const out = await acquire(f.host, d, [d.files[0]], { now });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.record.instances).toBe(20);
    expect(out.record.series).toBeUndefined();
  });
});
