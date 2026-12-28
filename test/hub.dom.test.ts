// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activate, aiTools } from "../src/ui";
import { mountHub } from "../src/ui/hubWindow";
import { DICTS, MESSAGE_KEYS } from "../src/ui/messages";
import { makeFakeHost } from "./fakeHost";

const fx = (name: string) => readFileSync(`test/fixtures/${name}`, "utf8");
const bundled = JSON.parse(readFileSync("catalog.json", "utf8"));
const item = bundled.datasets[0];
const URL0: string = item.files[0].url;
const STUDY: string = item.studyInstanceUIDs[0];
const SERIES: string = item.seriesInstanceUIDs[0];
/** 同じ検査の、カタログには無い別のシリーズ。 */
const SIBLING = `${STUDY}.777`;
const KEY = `catalog:${item.id}`;

const tick = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(root: ParentNode, testid: string) => root.querySelector<T>(`[data-testid="${testid}"]`);
const qa = (root: ParentNode, testid: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)];
const mount = (f: ReturnType<typeof makeFakeHost>, catalog: unknown = bundled) => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  return { el, hub: mountHub(el, f.host, catalog) };
};

describe("文言", () => {
  it("日本語と英語で、差し込みの名前が一致する", () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const k of MESSAGE_KEYS) expect(vars(DICTS.en[k]), k).toBe(vars(DICTS.ja[k]));
  });
});

describe("Hub の画面", () => {
  it("既定のまま: カタログが出て、未取得 → 確認 → 取得 → 手元にあり、記録が保存される", async () => {
    const f = makeFakeHost({ files: { [URL0]: { bytes: 137366, kind: "zip", series: { [SERIES]: { study: STUDY, n: 24 } } } } });
    const { el } = mount(f);
    await tick();
    const cards = qa(el, "odh-card");
    expect(cards.length).toBe(bundled.datasets.length);
    const card = cards[0];
    expect(card.dataset.key).toBe(KEY);
    expect(q(card, "odh-status")!.dataset.status).toBe("not-acquired");
    expect(q(card, "odh-license")!.textContent).toBe(item.license.name);
    expect(q(card, "odh-landing")!.textContent).toBe(item.landingUrl);
    // 取得の前に、本体へ 1 回も取得を頼んでいない
    expect(f.calls.download).toEqual([]);

    q<HTMLButtonElement>(card, "odh-acquire")!.click();
    const confirm = q(el, "odh-confirm")!;
    expect(confirm.textContent).toContain(item.license.name);
    const go = q<HTMLButtonElement>(confirm, "odh-confirm-go")!;
    expect(go.disabled).toBe(true); // 利用条件の確認にチェックするまで押せない
    go.click();
    await tick();
    expect(f.calls.download).toEqual([]);
    const check = q<HTMLInputElement>(confirm, "odh-confirm-check")!;
    check.checked = true;
    check.dispatchEvent(new Event("change"));
    expect(go.disabled).toBe(false);
    go.click();
    await tick(30);

    expect(f.calls.download.map((d) => d.url)).toEqual([URL0]);
    expect(f.archive.get(STUDY)).toBe(24);
    const after = q(el, "odh-card")!;
    expect(q(after, "odh-status")!.dataset.status).toBe("present");
    const result = q(after, "odh-result")!;
    expect(result.dataset.kind).toBe("ok");
    expect(/画像 (\d+) 枚/.exec(result.textContent!)![1]).toBe("24");
    expect(result.textContent).toContain("枚数を確かめました: 24 枚（期待 24 枚）");
    expect(result.textContent).not.toContain("チェックサムで照合"); // 照合していないものを、照合したように書かない
    expect(f.calls.saveSettings).toBe(1);
    expect((f.settings().acquired as { key: string; instances: number }[]).map((r) => [r.key, r.instances])).toEqual([[KEY, 24]]);

    // 「手元のデータ」に 1 件、枚数つきで出る
    q<HTMLButtonElement>(el, "odh-tab-local")!.click();
    await tick();
    const local = qa(el, "odh-local-card");
    expect(local.length).toBe(1);
    expect(q(local[0], "odh-status")!.dataset.status).toBe("present");
    expect(/画像 (\d+) 枚/.exec(q(local[0], "odh-local-detail")!.textContent!)![1]).toBe("24");
  });

  it("本体で検査を消すと「削除済み」になる（記録ではなく本体の照会で決める）", async () => {
    const rec = { key: KEY, title: item.title, source: "tcia", licenseName: "L", landingUrl: null, acquiredAt: "2026-12-18T00:00:00.000Z", studyInstanceUIDs: [STUDY], instances: 24 };
    const f = makeFakeHost({ settings: { acquired: [rec] } });
    f.stored.set(SERIES, { study: STUDY, n: 24 });
    const { el } = mount(f);
    await tick();
    expect(q(el, "odh-status")!.dataset.status).toBe("present");
    f.archive.delete(STUDY);
    q<HTMLButtonElement>(el, "odh-tab-local")!.click();
    await tick();
    expect(q(q(el, "odh-local-card")!, "odh-status")!.dataset.status).toBe("removed");
    // 記録を消すのは記録だけ（設定に書く）
    q<HTMLButtonElement>(el, "odh-forget")!.click();
    await tick();
    expect(f.settings().acquired).toEqual([]);
    expect(q(el, "odh-local-empty")).not.toBeNull();
  });

  it("この Hub を通さずに入れた同じ検査は「別の経路」と出る", async () => {
    const f = makeFakeHost();
    f.stored.set(SERIES, { study: STUDY, n: 24 });
    const { el } = mount(f);
    await tick();
    expect(q(el, "odh-status")!.dataset.status).toBe("present-elsewhere");
  });

  it("同じ検査の別のシリーズだけが手元にあっても「未取得」のまま。取得すると、枚数はそのシリーズの枚数", async () => {
    const f = makeFakeHost({ files: { [URL0]: { bytes: 137366, kind: "zip", series: { [SERIES]: { study: STUDY, n: 24 } } } } });
    f.stored.set(SIBLING, { study: STUDY, n: 30 });
    const { el } = mount(f);
    await tick();
    const chip = q(el, "odh-status")!;
    expect(chip.dataset.status).toBe("not-acquired");
    expect(chip.dataset.basis).toBe("series");
    expect(f.calls.findSeries.flat()).toContain(SERIES);

    q<HTMLButtonElement>(el, "odh-acquire")!.click();
    const check = q<HTMLInputElement>(el, "odh-confirm-check")!;
    check.checked = true;
    check.dispatchEvent(new Event("change"));
    q<HTMLButtonElement>(el, "odh-confirm-go")!.click();
    await tick(40);
    expect(q(el, "odh-status")!.dataset.status).toBe("present");
    expect(q(el, "odh-status")!.title).toBe("シリーズ 1/1・画像 24 枚");
    expect(q(el, "odh-result")!.dataset.kind).toBe("ok"); // 期待 24 枚に対して 24 枚（検査全体の 54 枚ではない）
    expect(q(el, "odh-result")!.textContent).toContain("画像 24 枚（シリーズ 1 本）");
    const saved = (f.settings().acquired as { instances: number; series: unknown }[])[0];
    expect(saved.instances).toBe(24);
    expect(saved.series).toEqual([{ uid: SERIES, instances: 24 }]);

    // 同じ検査の別のシリーズを本体で消しても、取り込んだシリーズは「手元にあり」のまま
    f.stored.delete(SIBLING);
    q<HTMLButtonElement>(el, "odh-tab-local")!.click();
    await tick();
    q<HTMLButtonElement>(el, "odh-refresh")!.click();
    await tick();
    expect(q(q(el, "odh-local-card")!, "odh-status")!.dataset.status).toBe("present");
    // 取り込んだシリーズだけを消すと「削除済み」
    f.stored.delete(SERIES);
    f.stored.set(SIBLING, { study: STUDY, n: 30 });
    q<HTMLButtonElement>(el, "odh-refresh")!.click();
    await tick();
    expect(q(q(el, "odh-local-card")!, "odh-status")!.dataset.status).toBe("removed");
  });

  it("シリーズの照会が無い本体: 同じ検査があるだけなら「同じ検査が手元にあり（シリーズは未確認）」と出し、「手元にあり」と言わない", async () => {
    const f = makeFakeHost({ legacyCore: true });
    f.stored.set(SIBLING, { study: STUDY, n: 30 });
    const { el } = mount(f);
    await tick();
    const chip = q(el, "odh-status")!;
    expect(chip.dataset.status).toBe("study-present");
    expect(chip.textContent).toBe("同じ検査が手元にあり（シリーズは未確認）");
    expect(q(el, "odh-acquire")!.textContent).toBe(DICTS.ja.acquire);
  });

  it("0.1.0 の記録（シリーズなし）は、検査の単位で確かめたことを詳細に出す", async () => {
    const rec = { key: KEY, title: item.title, source: "tcia", licenseName: "L", landingUrl: null, acquiredAt: "2026-12-18T00:00:00.000Z", studyInstanceUIDs: [STUDY], instances: 24 };
    const f = makeFakeHost({ settings: { acquired: [rec] } });
    f.stored.set(SERIES, { study: STUDY, n: 24 });
    const { el } = mount(f);
    await tick();
    const chip = q(el, "odh-status")!;
    expect(chip.dataset.status).toBe("present");
    expect(chip.dataset.basis).toBe("study");
    expect(chip.title).toContain("検査の単位で確認");
  });

  it("本体の確認で取り消したら、記録を作らず「取り消しました」と出す", async () => {
    const f = makeFakeHost({ confirmImport: false, files: { [URL0]: { bytes: 1, kind: "zip", series: { [SERIES]: { study: STUDY, n: 24 } } } } });
    const { el } = mount(f);
    await tick();
    q<HTMLButtonElement>(el, "odh-acquire")!.click();
    const check = q<HTMLInputElement>(el, "odh-confirm-check")!;
    check.checked = true;
    check.dispatchEvent(new Event("change"));
    q<HTMLButtonElement>(el, "odh-confirm-go")!.click();
    await tick(30);
    expect(q(el, "odh-result")!.dataset.kind).toBe("warn");
    expect(q(el, "odh-result")!.textContent).toBe("取り消しました。");
    expect(f.calls.saveSettings).toBe(0);
    expect(q(el, "odh-status")!.dataset.status).toBe("not-acquired");
  });

  it("通信先の確認で断ったら、何を断ったかを出す（エラー扱いにはしない）", async () => {
    const f = makeFakeHost();
    f.host.net.download = async () => ({ ok: false, cancelled: true, error: "consent-denied" });
    const { el } = mount(f);
    await tick();
    q<HTMLButtonElement>(el, "odh-acquire")!.click();
    const check = q<HTMLInputElement>(el, "odh-confirm-check")!;
    check.checked = true;
    check.dispatchEvent(new Event("change"));
    q<HTMLButtonElement>(el, "odh-confirm-go")!.click();
    await tick(30);
    expect(q(el, "odh-result")!.dataset.kind).toBe("warn");
    expect(q(el, "odh-result")!.textContent).toBe("通信先への接続が許可されませんでした。");
  });

  it("取得に失敗したら、理由つきのエラーを出す", async () => {
    const f = makeFakeHost(); // 配布元に無い
    const { el } = mount(f);
    await tick();
    q<HTMLButtonElement>(el, "odh-acquire")!.click();
    const check = q<HTMLInputElement>(el, "odh-confirm-check")!;
    check.checked = true;
    check.dispatchEvent(new Event("change"));
    q<HTMLButtonElement>(el, "odh-confirm-go")!.click();
    await tick(30);
    const r = q(el, "odh-result")!;
    expect(r.dataset.kind).toBe("err");
    expect(r.textContent).toContain("HTTP 404");
  });

  it("検査に通らないカタログの項目は出さず、件数を知らせる", async () => {
    const bad = { ...item, id: "bad", license: {} };
    const { el } = mount(makeFakeHost(), { version: "t", datasets: [item, bad] });
    await tick();
    expect(qa(el, "odh-card").length).toBe(1);
    expect(q(el, "odh-catalog-problems")!.textContent).toContain("1");
  });

  it("Zenodo の検索: 実応答の 2 件が出て、取り込めないファイルは選べない。商用不可・ライセンス不明の印", async () => {
    const urls: string[] = [];
    const f = makeFakeHost({
      request: (url) => {
        urls.push(url);
        return { status: 200, body: fx("zenodo_search.json") };
      },
    });
    const { el } = mount(f, { version: "t", datasets: [] });
    await tick();
    expect(q(el, "odh-catalog-empty")).not.toBeNull();
    q<HTMLButtonElement>(el, "odh-tab-search")!.click();
    await tick();
    const input = q<HTMLInputElement>(el, "odh-query")!;
    input.value = "ct spine";
    input.dispatchEvent(new Event("input"));
    q<HTMLButtonElement>(el, "odh-search")!.click();
    await tick(20);
    expect(new URL(urls[0]).searchParams.get("q")).toBe("ct spine");
    expect(/(\d+) 件中 (\d+) 件/.exec(q(el, "odh-search-total")!.textContent!)!.slice(1)).toEqual(["520", "2"]);
    const cards = qa(el, "odh-card");
    expect(cards.map((c) => c.dataset.key).sort()).toEqual(["zenodo:4995301", "zenodo:8382160"]);
    const multi = cards.find((c) => c.dataset.key === "zenodo:4995301")!;
    const boxes = [...multi.querySelectorAll<HTMLInputElement>(".odh-file input")];
    expect(boxes.map((b) => b.disabled)).toEqual([false, false, false, true]);
    expect(boxes.map((b) => b.checked)).toEqual([true, false, false, false]); // 既定は 1 つだけ
    // 大きさは、選んだファイルの分（レコード全体の合計ではない）
    expect(q(multi, "odh-size")!.textContent).toBe("選んだファイル: 252 MB");
    boxes[1].click();
    const again = qa(el, "odh-card").find((c) => c.dataset.key === "zenodo:4995301")!;
    expect(q(again, "odh-size")!.textContent).toBe("選んだファイル: 724 MB");
  });

  it("検索の失敗: 回数制限・HTTP エラー・壊れた応答を、別の文言で出す", async () => {
    for (const [resp, text] of [
      [{ status: 429, body: "" }, "回数制限"],
      [{ status: 500, body: "" }, "HTTP 500"],
      [{ status: 200, body: "<html>" }, "読み取れません"],
    ] as const) {
      const f = makeFakeHost({ request: () => resp });
      const { el } = mount(f);
      await tick();
      q<HTMLButtonElement>(el, "odh-tab-search")!.click();
      await tick();
      q<HTMLButtonElement>(el, "odh-search")!.click();
      await tick(20);
      expect(q(el, "odh-search-error")!.textContent, text).toContain(text);
    }
  });

  it("TCIA: コレクション → 検査 → シリーズとたどれ、商用不可の印が出る", async () => {
    const f = makeFakeHost({
      request: (url) => {
        if (url.includes("getCollectionValues")) return { status: 200, body: fx("tcia_getCollectionValues.json") };
        if (url.includes("getPatientStudy")) return { status: 200, body: fx("tcia_getPatientStudy.json") };
        return { status: 200, body: fx("tcia_getSeries.json") };
      },
    });
    const { el } = mount(f);
    await tick();
    q<HTMLButtonElement>(el, "odh-tab-search")!.click();
    await tick();
    const sel = q<HTMLSelectElement>(el, "odh-source")!;
    sel.value = "tcia";
    sel.dispatchEvent(new Event("change"));
    q<HTMLButtonElement>(el, "odh-tcia-load")!.click();
    await tick(20);
    const cols = [...q(el, "odh-tcia-collections")!.querySelectorAll("button")];
    expect(cols.length).toBe(5);
    cols[0].click();
    await tick(20);
    const studies = [...q(el, "odh-tcia-studies")!.querySelectorAll("button")];
    expect(studies.length).toBe(3);
    studies[0].click();
    await tick(20);
    const card = q(el, "odh-card")!;
    expect(card.dataset.key).toBe("tcia:1.2.840.113704.1.111.4116.1186756880.24");
    expect(q(card, "odh-nc")).not.toBeNull();
    expect(f.calls.request.map((r) => new URL(r.url).pathname.split("/").pop())).toEqual(["getCollectionValues", "getPatientStudy", "getSeries"]);
  });

  it("Kaggle: キーを保存すると欄が空になり、検索に秘密の名前が付く。401 は「キーが必要」", async () => {
    let status = 401;
    const f = makeFakeHost({ request: () => ({ status, body: status === 200 ? fx("kaggle_datasets_list.json") : "{}" }) });
    const { el } = mount(f);
    await tick();
    q<HTMLButtonElement>(el, "odh-tab-search")!.click();
    await tick();
    const sel = q<HTMLSelectElement>(el, "odh-source")!;
    sel.value = "kaggle";
    sel.dispatchEvent(new Event("change"));
    await tick();
    q<HTMLButtonElement>(el, "odh-search")!.click();
    await tick(20);
    expect(q(el, "odh-search-error")!.textContent).toContain("API キーを設定");
    expect(f.calls.request[0].secret).toBeUndefined();

    const input = q<HTMLInputElement>(el, "odh-kaggle-input")!;
    expect(input.type).toBe("password");
    input.value = "tok-123";
    q<HTMLButtonElement>(el, "odh-kaggle-save")!.click();
    expect(input.value).toBe(""); // 押した時点で欄から消す（保存の完了を待たない）
    await tick(20);
    expect(f.secrets.get("kaggle-token")).toBe("tok-123");
    expect(el.innerHTML).not.toContain("tok-123");
    expect(JSON.stringify(f.settings())).not.toContain("tok-123");
    status = 200;
    q<HTMLButtonElement>(el, "odh-search")!.click();
    await tick(20);
    expect(f.calls.request.at(-1)!.secret).toBe("kaggle-token");
    expect(q(el, "odh-card")!.dataset.key).toBe("kaggle:stpeteishii/read-dicom-set@8");
  });

  it("古い本体（API が無い）では、使えない旨だけを出す", () => {
    const el = document.createElement("div");
    mountHub(el, { locale: "ja", notify: () => undefined }, bundled);
    expect(q(el, "odh-unavailable")!.textContent).toContain("本体を新しい版に");
    expect(q(el, "odh-card")).toBeNull();
  });

  it("英語の表示", async () => {
    const { el } = mount(makeFakeHost({ locale: "en" }));
    await tick();
    expect(q(el, "odh-tab-local")!.textContent).toBe("On this computer");
    expect(q(el, "odh-acquire")!.textContent).toBe("Download and import");
  });
});

describe("activate と AI ツール", () => {
  it("窓は 1 枚だけ開き、取得中は閉じる前に確認する", async () => {
    const f = makeFakeHost();
    let opened = 0;
    let focused = 0;
    let guard: (() => string | null) | null = null;
    let onClose: (() => void) | null = null;
    const win = { container: document.createElement("div"), closed: false, onClose: (l: () => void) => void (onClose = l), setCloseGuard: (g: (() => string | null) | null) => void (guard = g), focus: () => void focused++ };
    const host = { ...f.host, surface: "mainscreen.menu", openWindow: () => (opened++, win) };
    activate(host);
    activate(host);
    await tick();
    expect([opened, focused]).toEqual([1, 1]);
    expect(guard!()).toBeNull();
    expect(win.container.querySelector('[data-testid="odh-root"]')).not.toBeNull();
    onClose!();
    activate(host);
    expect(opened).toBe(2);
    onClose!();
  });

  it("open_data_catalog: カタログの要約（小さく、深さ 3 まで）", async () => {
    const r = await aiTools.open_data_catalog();
    expect(r.count).toBe(bundled.datasets.length);
    expect(r.datasets[0]).toMatchObject({ key: KEY, source: "tcia", commercialUse: "allowed", bytes: 312270 });
    expect(JSON.stringify(r).length).toBeLessThan(4096);
  });

  it("open_data_local_status: 本体に照会した状態を返し、通信・書き込みはしない", async () => {
    const f = makeFakeHost();
    const none = await aiTools.open_data_local_status({}, f.host);
    expect(none.items![0]).toMatchObject({ key: KEY, status: "not-acquired", images: 0 });
    f.stored.set(SERIES, { study: STUDY, n: 24 });
    const some = await aiTools.open_data_local_status({}, f.host);
    expect(some.items![0]).toMatchObject({ key: KEY, status: "present-elsewhere", checkedPer: "series", seriesPresent: 1, seriesKnown: 1, images: 24 });
    expect(JSON.stringify(some)).not.toContain(STUDY); // UID は返さない
    expect(JSON.stringify(some)).not.toContain(SERIES);
    // 同じ検査の別のシリーズだけがあるときは「未取得」
    const g = makeFakeHost();
    g.stored.set(SIBLING, { study: STUDY, n: 30 });
    expect((await aiTools.open_data_local_status({}, g.host)).items![0]).toMatchObject({ status: "not-acquired", checkedPer: "series", images: 0 });
    // シリーズの照会が無い本体では、検査の単位で「同じ検査が手元にあり」
    const old = makeFakeHost({ legacyCore: true });
    old.stored.set(SIBLING, { study: STUDY, n: 30 });
    expect((await aiTools.open_data_local_status({}, old.host)).items![0]).toMatchObject({ status: "study-present", checkedPer: "study" });
    expect([f.calls.request.length, f.calls.download.length, f.calls.saveSettings]).toEqual([0, 0, 0]);
  });
});
