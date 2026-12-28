import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KAGGLE_SECRET_TOKEN, kaggleDownloadUrl, kaggleSearchUrl, parseKaggleSearch } from "../src/sources/kaggle";
import { parseTciaCollections, parseTciaSeries, parseTciaStudies, tciaImageUrl, tciaSeriesUrl, tciaStudiesUrl } from "../src/sources/tcia";
import { parseZenodoRecord, parseZenodoSearch, zenodoSearchUrl } from "../src/sources/zenodo";

// 固定データは、2026-12-18 の実際の応答から切り出したもの（docs/sources.md）
const fx = (name: string) => readFileSync(`test/fixtures/${name}`, "utf8");
const HOSTS = JSON.parse(readFileSync("plugin.json", "utf8")).network.hosts as string[];

describe("zenodo", () => {
  it("検索の URL", () => {
    const u = new URL(zenodoSearchUrl(" ct phantom ", 2));
    expect(u.hostname).toBe("zenodo.org");
    expect(u.searchParams.get("q")).toBe("ct phantom");
    expect(u.searchParams.get("size")).toBe("25");
    expect(u.searchParams.get("page")).toBe("2");
  });
  it("実応答: 題名・ライセンス・ファイル・md5・取得先", () => {
    const r = parseZenodoSearch(fx("zenodo_search.json"));
    expect(r.total).toBe(520);
    expect(r.datasets.length).toBe(2);
    const spine = r.datasets.find((d) => d.key === "zenodo:8382160")!;
    expect(spine.title).toMatch(/^Dataset of 1000 CT Images/);
    expect(spine.license).toEqual({ name: "cc-by-4.0", url: null, commercial: "allowed" });
    expect(spine.landingUrl).toBe("https://doi.org/10.5281/zenodo.8382160");
    expect(spine.files).toEqual([
      {
        name: "CT_Spine_dataset.zip",
        url: "https://zenodo.org/api/records/8382160/files/CT_Spine_dataset.zip/content",
        bytes: 497181610,
        expect: { size: 497181610, md5: "3c2edc651afbadb7547ba340f50b0b0c" },
        importable: true,
      },
    ]);
  });
  it("取り込めるものを先に並べ、取り込めないものは印を付ける", () => {
    const d = parseZenodoSearch(fx("zenodo_search.json")).datasets.find((x) => x.key === "zenodo:4995301")!;
    expect(d.files.map((f) => f.importable)).toEqual([true, true, true, false]);
    expect(d.files[3].name).toBe("README.txt");
    expect(d.files[0].bytes!).toBeLessThanOrEqual(d.files[1].bytes!);
    for (const f of d.files) expect(HOSTS).toContain(new URL(f.url).hostname);
  });
  it("公開でないもの・ファイルの無いもの・他ホストのファイルは外す", () => {
    const base = { id: 1, metadata: { title: "t", access_right: "open" }, files: [{ key: "a.zip", size: 1, checksum: "md5:" + "a".repeat(32), links: { self: "https://zenodo.org/api/records/1/files/a.zip/content" } }] };
    expect(parseZenodoRecord(base)).not.toBeNull();
    expect(parseZenodoRecord({ ...base, metadata: { ...base.metadata, access_right: "restricted" } })).toBeNull();
    expect(parseZenodoRecord({ ...base, files: [] })).toBeNull();
    expect(parseZenodoRecord({ ...base, files: [{ ...base.files[0], links: { self: "https://evil.example/a.zip" } }] })).toBeNull();
    expect(parseZenodoRecord(null)).toBeNull();
  });
  it("md5 の形でないチェックサムは照合に使わない", () => {
    const d = parseZenodoRecord({ id: 1, metadata: { title: "t" }, files: [{ key: "a.zip", size: 5, checksum: "sha1:abc", links: { self: "https://zenodo.org/x" } }] })!;
    expect(d.files[0].expect).toEqual({ size: 5 });
    expect(d.license.commercial).toBe("unknown");
  });
  it("ファイルの多いレコードは、上限まで出して残りの数を言う", () => {
    const files = Array.from({ length: 100 }, (_, i) => ({ key: `f${i}.dcm`, size: i, checksum: "md5:" + "b".repeat(32), links: { self: `https://zenodo.org/api/records/1/files/f${i}.dcm/content` } }));
    const d = parseZenodoRecord({ id: 1, metadata: { title: "t" }, files })!;
    expect(d.files.length).toBe(40);
    expect(d.moreFiles).toBe(60);
  });
  it("壊れた応答は例外（画面で「読み取れない」と出す）", () => {
    expect(() => parseZenodoSearch("<html>")).toThrow(SyntaxError);
  });
});

describe("tcia", () => {
  it("URL は宣言したホストで、UID・名前は符号化する", () => {
    for (const u of [tciaStudiesUrl("Phantom FDA"), tciaSeriesUrl("1.2.3"), tciaImageUrl("1.2.3")]) expect(HOSTS).toContain(new URL(u).hostname);
    expect(new URL(tciaStudiesUrl("Phantom FDA")).searchParams.get("Collection")).toBe("Phantom FDA");
    expect(tciaImageUrl("1.2.3")).toBe("https://services.cancerimagingarchive.net/nbia-api/services/v1/getImage?SeriesInstanceUID=1.2.3");
  });
  it("実応答: コレクションの一覧", () => {
    expect(parseTciaCollections(fx("tcia_getCollectionValues.json"))).toEqual(["4D-Lung", "A091105", "ACNS0332", "ACRIN-6698", "ACRIN-Contralateral-Breast-MR"]);
  });
  it("実応答: 検査の一覧（被験者番号・説明・日付・シリーズ数）", () => {
    const s = parseTciaStudies(fx("tcia_getPatientStudy.json"));
    expect(s.length).toBe(3);
    expect(s[0]).toEqual({ studyInstanceUID: "1.3.6.1.4.1.14519.5.2.1.230990256327869100358151748539128406321", subjectId: "Prostate-MRI-US-Biopsy-0024", description: "MR PROSTATE WO+W CONTRAST", date: "2006-05-25", seriesCount: 3 });
  });
  it("実応答: シリーズ（ライセンス・枚数・検査 UID・取得先）", () => {
    const [d] = parseTciaSeries(fx("tcia_getSeries.json"));
    expect(d.key).toBe("tcia:1.2.840.113704.1.111.4116.1186756880.24");
    expect(d.license.commercial).toBe("not-allowed");
    expect(d.license.url).toBe("https://creativecommons.org/licenses/by-nc/3.0/");
    expect(d.expectedInstances).toBe(119);
    expect(d.studyInstanceUIDs).toEqual(["1.2.840.113704.1.111.1664.1186756141.2"]);
    // 1 件 = 1 シリーズ。手元にあるかは、このシリーズで照会する
    expect(d.seriesInstanceUIDs).toEqual(["1.2.840.113704.1.111.4116.1186756880.24"]);
    expect(d.files[0].bytes).toBe(63671682);
    expect(d.files[0].expect).toBeUndefined();
    expect(d.landingUrl).toBe("https://doi.org/10.7937/K9/TCIA.2015.ORBJKMUX");
    expect(d.notes).toEqual(["tcia-citation"]);
  });
  it("ライセンスが空のシリーズは「不明」", () => {
    const [d] = parseTciaSeries(JSON.stringify([{ SeriesInstanceUID: "1.2", StudyInstanceUID: "1.3", LicenseName: "", ImageCount: 3 }]));
    expect(d.license).toEqual({ name: "", url: null, commercial: "unknown" });
  });
  it("公開でないコレクション（200 で本文が空）は 0 件。UID の形でない行は外す", () => {
    expect(parseTciaStudies("")).toEqual([]);
    expect(parseTciaSeries(JSON.stringify([{ SeriesInstanceUID: "x", StudyInstanceUID: "1.3" }]))).toEqual([]);
  });
});

describe("kaggle", () => {
  it("URL", () => {
    expect(new URL(kaggleSearchUrl("dicom", 3)).searchParams.get("page")).toBe("3");
    expect(kaggleDownloadUrl("owner/some-data")).toBe("https://www.kaggle.com/api/v1/datasets/download/owner/some-data");
    for (const bad of ["../x", "a/b/c", "a", "a/b?x=1", "a b/c"]) expect(() => kaggleDownloadUrl(bad), bad).toThrow();
  });
  it("実応答: 題名・大きさ・ライセンス不明・版つきの鍵", () => {
    const [d] = parseKaggleSearch(fx("kaggle_datasets_list.json"), null);
    expect(d.key).toBe("kaggle:stpeteishii/read-dicom-set@8");
    expect(d.title).toBe("Read Dicom Set");
    expect(d.license).toEqual({ name: "", url: null, commercial: "unknown" });
    expect(d.files[0].bytes).toBe(36937632);
    expect(d.files[0].secret).toBeUndefined();
    expect(HOSTS).toContain(new URL(d.files[0].url).hostname);
    expect(d.landingUrl).toBe("https://www.kaggle.com/datasets/stpeteishii/read-dicom-set");
  });
  it("キーがあるときだけ、秘密の名前を付ける。非公開・形の違う ref は外す", () => {
    expect(parseKaggleSearch(fx("kaggle_datasets_list.json"), KAGGLE_SECRET_TOKEN)[0].files[0].secret).toBe("kaggle-token");
    expect(parseKaggleSearch(JSON.stringify([{ ref: "a/b", isPrivate: true }, { ref: "../etc" }, { title: "no ref" }]), null)).toEqual([]);
    expect(parseKaggleSearch(JSON.stringify({ code: 401 }), null)).toEqual([]);
  });
  it("秘密の名前は plugin.json の宣言と一致する", () => {
    const names = JSON.parse(readFileSync("plugin.json", "utf8")).network.secrets.map((s: { name: string }) => s.name);
    expect(names).toEqual(["kaggle-token", "kaggle-key"]);
  });
});
