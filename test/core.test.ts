import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCatalog } from "../src/core/catalog";
import { formatBytes, isUid, looksImportable, totalBytes } from "../src/core/format";
import { commercialUse } from "../src/core/license";
import { addRecord, localState, MAX_RECORDS, readRecords, removeRecord, uidsToCheck, writeRecords, type AcquiredRecord } from "../src/core/local";

describe("license", () => {
  it("商用可: CC BY・CC0・よく知られた許諾", () => {
    for (const n of ["cc-by-4.0", "Creative Commons Attribution 4.0 International License", "cc-zero", "CC0-1.0", "apache2.0", "MIT", "CC-BY-SA-4.0"]) expect(commercialUse(n), n).toBe("allowed");
    expect(commercialUse("", "https://creativecommons.org/licenses/by/4.0/")).toBe("allowed");
  });
  it("商用不可: NC を含むもの（名前でも URL でも）", () => {
    for (const n of ["cc-by-nc-4.0", "Creative Commons Attribution-NonCommercial 3.0 Unported License", "CC BY-NC-SA 4.0", "cc-by-nc-nd-4.0"]) expect(commercialUse(n), n).toBe("not-allowed");
    expect(commercialUse("x", "https://creativecommons.org/licenses/by-nc/3.0/")).toBe("not-allowed");
  });
  it("分からないものは不明（可にしない）", () => {
    for (const n of ["", "unknown", "other-open", "TCIA Limited Access License", "agpl-3.0-or-later", "Data files © Original Authors"]) expect(commercialUse(n), n).toBe("unknown");
  });
});

describe("format", () => {
  it("大きさ", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(312270)).toBe("312 KB");
    expect(formatBytes(1500)).toBe("1.5 KB");
    expect(formatBytes(497181610)).toBe("497 MB");
    expect(formatBytes(1219768967)).toBe("1.2 GB");
    expect(formatBytes(null, "不明")).toBe("不明");
    expect(formatBytes(-1, "x")).toBe("x");
  });
  it("取り込める形は .zip と .dcm だけ（分割 ZIP は不可）", () => {
    expect(looksImportable("a.zip")).toBe(true);
    expect(looksImportable("CT1.2.3.dcm")).toBe(true);
    expect(looksImportable("X.DCM")).toBe(true);
    expect(looksImportable("MEMTRAIN_FINAL_DICOM.zip.010")).toBe(false);
    expect(looksImportable("README.txt")).toBe(false);
    expect(looksImportable("brain.nii.gz")).toBe(false);
  });
  it("合計は、1 つでも不明なら不明", () => {
    expect(totalBytes([{ bytes: 1 }, { bytes: 2 }])).toBe(3);
    expect(totalBytes([{ bytes: 1 }, { bytes: null }])).toBeNull();
    expect(totalBytes([])).toBeNull();
  });
  it("UID の形", () => {
    expect(isUid("1.2.840.10008")).toBe(true);
    expect(isUid("1.2.a")).toBe(false);
    expect(isUid("1..2")).toBe(false);
    expect(isUid("1".repeat(65))).toBe(false);
    expect(isUid(12)).toBe(false);
  });
});

const goodItem = () => ({
  id: "x-1",
  source: "zenodo",
  title: "T",
  license: { name: "cc-by-4.0" },
  files: [{ name: "a.zip", url: "https://zenodo.org/api/records/1/files/a.zip/content", size: 10, md5: "0".repeat(32) }],
});

describe("catalog", () => {
  it("同梱のカタログは全件が検査を通る", () => {
    const c = parseCatalog(JSON.parse(readFileSync("catalog.json", "utf8")));
    expect(c.problems).toEqual([]);
    expect(c.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const d of c.datasets) {
      expect(d.license.name).not.toBe("");
      expect(d.landingUrl).toMatch(/^https:\/\//);
    }
  });
  it("正しい項目は通る", () => {
    const c = parseCatalog({ version: "v", datasets: [goodItem()] });
    expect(c.problems).toEqual([]);
    expect(c.datasets[0].key).toBe("catalog:x-1");
    expect(c.datasets[0].files[0].expect).toEqual({ size: 10, md5: "0".repeat(32) });
    expect(c.datasets[0].files[0].bytes).toBe(10);
  });
  const bad: [string, (x: any) => void, string][] = [
    ["ライセンスなし", (x) => delete x.license, "license"],
    ["宣言外のホスト", (x) => (x.files[0].url = "https://example.org/a.zip"), "file-host"],
    ["別の取得元のホスト", (x) => (x.files[0].url = "https://www.kaggle.com/a.zip"), "file-host"],
    ["http", (x) => (x.files[0].url = "http://zenodo.org/a.zip"), "file-host"],
    ["照合の手段なし", (x) => delete x.files[0].md5, "no-verification"],
    ["md5 の形", (x) => (x.files[0].md5 = "zz"), "md5"],
    ["取り込めない形", (x) => (x.files[0].name = "a.nii.gz"), "not-importable"],
    ["知らない取得元", (x) => (x.source = "elsewhere"), "source"],
    ["UID の形", (x) => (x.studyInstanceUIDs = ["abc"]), "studyInstanceUIDs"],
    ["シリーズの UID の形", (x) => (x.seriesInstanceUIDs = ["1.2", "abc"]), "seriesInstanceUIDs"],
    ["ファイルなし", (x) => (x.files = []), "files"],
    ["id の形", (x) => (x.id = "A B"), "id"],
  ];
  for (const [name, mutate, problem] of bad) {
    it(`外す: ${name}`, () => {
      const x = goodItem();
      mutate(x);
      const c = parseCatalog({ datasets: [x] });
      expect(c.datasets).toEqual([]);
      expect(c.problems.map((p) => p.problem)).toEqual([problem]);
    });
  }
  it("枚数で確かめられるなら、チェックサムなしでも通る（TCIA）", () => {
    const x: any = goodItem();
    x.source = "tcia";
    x.files = [{ name: "s.zip", url: "https://services.cancerimagingarchive.net/nbia-api/services/v1/getImage?SeriesInstanceUID=1.2" }];
    x.expectedInstances = 24;
    const c = parseCatalog({ datasets: [x] });
    expect(c.problems).toEqual([]);
    expect(c.datasets[0].expectedInstances).toBe(24);
    expect(c.datasets[0].files[0].expect).toBeUndefined();
  });
  it("同じ id は 2 件目を外す", () => {
    const c = parseCatalog({ datasets: [goodItem(), goodItem()] });
    expect(c.datasets.length).toBe(1);
    expect(c.problems[0].problem).toBe("duplicate-id");
  });
});

const rec = (over: Partial<AcquiredRecord> = {}): AcquiredRecord => ({ key: "k", title: "T", source: "tcia", licenseName: "L", landingUrl: null, acquiredAt: "2026-12-18T00:00:00.000Z", studyInstanceUIDs: ["1.2", "1.3"], instances: 30, ...over });
const p = (uid: string, present: boolean, instances = 0) => ({ studyInstanceUID: uid, present, series: present ? 1 : 0, instances });

describe("local", () => {
  // 同じ検査 S に、シリーズ A（10 枚）と B（4 枚）。取得元は 1 シリーズ = 1 件で配る
  const S = "1.2.840.99.1";
  const A = `${S}.11`;
  const B = `${S}.22`;
  const sp = (uid: string, present: boolean, instances = 0) => ({ seriesInstanceUID: uid, present, instances });
  const dsB = { studyInstanceUIDs: [S], seriesInstanceUIDs: [B] };
  const recB = (over: Partial<AcquiredRecord> = {}) => rec({ key: `tcia:${B}`, studyInstanceUIDs: [S], instances: 4, series: [{ uid: B, instances: 4 }], ...over });

  it("記録なし・同じ検査の別のシリーズだけが手元にある → 未取得（検査があるだけでは「手元にあり」と言わない）", () => {
    const s = localState(dsB, null, [p(S, true, 10)], [sp(B, false)]);
    expect(s.status).toBe("not-acquired");
    expect(s).toMatchObject({ basis: "series", presentSeries: 0, totalSeries: 1, instances: 0 });
  });
  it("記録なし・そのシリーズが手元にある → 別の経路。枚数はそのシリーズの枚数", () => {
    const s = localState(dsB, null, [p(S, true, 14)], [sp(B, true, 4)]);
    expect(s).toMatchObject({ status: "present-elsewhere", basis: "series", presentSeries: 1, totalSeries: 1, instances: 4 });
  });
  it("記録あり・同じ検査の別のシリーズを消しても、取り込んだシリーズがあれば → 手元にあり", () => {
    // 検査の枚数は 14 → 4 に減ったが、取り込んだシリーズ B は 4 枚のまま
    const s = localState(dsB, recB(), [p(S, true, 4)], [sp(B, true, 4)]);
    expect(s).toMatchObject({ status: "present", basis: "series", presentSeries: 1, totalSeries: 1, instances: 4 });
  });
  it("記録あり・取り込んだシリーズだけを消した（検査は残っている）→ 削除済み", () => {
    expect(localState(dsB, recB(), [p(S, true, 10)], [sp(B, false)]).status).toBe("removed");
  });
  it("記録あり・シリーズの枚数が減った／一部のシリーズが無い → 一部だけ", () => {
    expect(localState(dsB, recB(), [p(S, true, 13)], [sp(B, true, 3)]).status).toBe("partial");
    const two = recB({ series: [{ uid: A, instances: 10 }, { uid: B, instances: 4 }], instances: 14 });
    expect(localState(null, two, [p(S, true, 10)], [sp(A, true, 10), sp(B, false)])).toMatchObject({ status: "partial", presentSeries: 1, totalSeries: 2, instances: 10 });
  });
  it("シリーズの照会が無い本体（null）: 記録なしで同じ検査がある → 「同じ検査が手元にあり（シリーズは未確認）」", () => {
    const s = localState(dsB, null, [p(S, true, 10)], null);
    expect(s).toMatchObject({ status: "study-present", basis: "study", presentStudies: 1 });
    expect(localState(dsB, null, [p(S, false)], null).status).toBe("not-acquired");
  });
  it("0.1.0 の記録（シリーズを持たない）は、検査の単位で判定する", () => {
    const old = rec({ studyInstanceUIDs: [S], instances: 10 });
    expect(localState(dsB, old, [p(S, true, 14)], [sp(B, false)])).toMatchObject({ status: "present", basis: "study" });
  });
  it("記録の読み書き: シリーズを保つ。形の違うシリーズは落とす", () => {
    const r = recB({ series: [{ uid: B, instances: 4 }] });
    expect(readRecords(writeRecords({}, [r]))[0].series).toEqual([{ uid: B, instances: 4 }]);
    const raw = { acquired: [{ ...r, series: [{ uid: "x' or 1=1", instances: 4 }, { uid: B, instances: -3 }, 7] }] };
    expect(readRecords(raw)[0].series).toEqual([{ uid: B, instances: 0 }]);
    expect(readRecords({ acquired: [{ ...rec(), series: "x" }] })[0].series).toBeUndefined();
  });
  it("記録を足す: 同じ鍵はシリーズを合わせ、枚数はシリーズの合計。0.1.0 の記録は置き換える", () => {
    const merged = addRecord([recB({ series: [{ uid: A, instances: 10 }], instances: 10 })], recB())[0];
    expect(merged.series).toEqual([{ uid: A, instances: 10 }, { uid: B, instances: 4 }]);
    expect(merged.instances).toBe(14);
    const replaced = addRecord([rec({ key: `tcia:${B}`, studyInstanceUIDs: [S], instances: 14 })], recB())[0];
    expect(replaced.series).toEqual([{ uid: B, instances: 4 }]);
    expect(replaced.instances).toBe(4);
  });
  it("記録なし・UID も手元に無い → 未取得", () => {
    expect(localState({ studyInstanceUIDs: ["1.2"] }, null, [p("1.2", false)]).status).toBe("not-acquired");
    expect(localState({ studyInstanceUIDs: [] }, null, []).status).toBe("not-acquired");
  });
  it("記録なし・同じ検査が手元にある → 別の経路", () => {
    const s = localState({ studyInstanceUIDs: ["1.2"] }, null, [p("1.2", true, 24)]);
    expect(s).toEqual({ status: "present-elsewhere", basis: "study", presentStudies: 1, totalStudies: 1, presentSeries: 0, totalSeries: 0, instances: 24 });
  });
  it("記録あり・全部ある → 手元にあり", () => {
    expect(localState(null, rec(), [p("1.2", true, 10), p("1.3", true, 20)]).status).toBe("present");
  });
  it("記録あり・検査が 1 つ無い → 一部だけ", () => {
    expect(localState(null, rec(), [p("1.2", true, 10), p("1.3", false)])).toEqual({ status: "partial", basis: "study", presentStudies: 1, totalStudies: 2, presentSeries: 0, totalSeries: 0, instances: 10 });
  });
  it("記録あり・枚数が減った → 一部だけ", () => {
    expect(localState(null, rec(), [p("1.2", true, 10), p("1.3", true, 19)]).status).toBe("partial");
  });
  it("記録あり・1 つも無い（照会結果が空でも）→ 削除済み", () => {
    expect(localState(null, rec(), [p("1.2", false), p("1.3", false)]).status).toBe("removed");
    expect(localState(null, rec(), []).status).toBe("removed");
  });
  it("照会する UID は、記録とデータセットの両方", () => {
    expect(uidsToCheck({ studyInstanceUIDs: ["1.2", "1.9"] }, rec())).toEqual(["1.2", "1.3", "1.9"]);
  });
  it("記録の読み書き: 往復で同じ、壊れた項目は捨てる", () => {
    const s = writeRecords({ other: 1 }, [rec()]);
    expect(s.other).toBe(1);
    expect(readRecords(JSON.parse(JSON.stringify(s)))).toEqual([rec()]);
    expect(readRecords({ acquired: [{ key: "a" }, null, 3, { key: "b", title: "t", studyInstanceUIDs: ["bad uid"] }] })).toEqual([]);
    expect(readRecords({})).toEqual([]);
  });
  it("同じ鍵は 1 件にまとめ、UID は合わせる。新しい順", () => {
    const a = addRecord([rec({ key: "old" }), rec()], rec({ studyInstanceUIDs: ["1.3", "1.4"], instances: 5 }));
    expect(a.map((r) => r.key)).toEqual(["k", "old"]);
    expect(a[0].studyInstanceUIDs).toEqual(["1.2", "1.3", "1.4"]);
    expect(a[0].instances).toBe(30);
    expect(removeRecord(a, "k").map((r) => r.key)).toEqual(["old"]);
  });
  it("記録は上限まで（設定は 64 KB まで）", () => {
    let rs: AcquiredRecord[] = [];
    for (let i = 0; i < MAX_RECORDS + 20; i++) rs = addRecord(rs, rec({ key: `k${i}`, title: "あ".repeat(60), studyInstanceUIDs: [`1.2.840.113619.2.55.3.${i}.1234567890.123456789`] }));
    expect(rs.length).toBe(MAX_RECORDS);
    expect(rs[0].key).toBe(`k${MAX_RECORDS + 19}`);
    expect(new TextEncoder().encode(JSON.stringify(writeRecords({}, rs))).length).toBeLessThan(64 * 1024);
  });
});
