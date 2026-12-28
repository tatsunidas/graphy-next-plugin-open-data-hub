/// <reference path="../graphy-plugin.d.ts" />
import catalogJson from "../catalog.json";
import { parseCatalog } from "./core/catalog";
import { localState, readRecords, seriesToCheck, uidsToCheck } from "./core/local";
import { mountHub, type HubHost } from "./ui/hubWindow";
import { translator } from "./ui/messages";

type AnyHost = HubHost & {
  surface?: string;
  openWindow?: (opts?: { title?: string; width?: number; height?: number }) => {
    container: HTMLElement;
    onClose(listener: () => void): void;
    setCloseGuard?(fn: (() => string | null) | null): void;
    focus?(): void;
    readonly closed: boolean;
  };
};

let open: { closed: boolean; focus?(): void } | null = null;

/** メイン画面の「プラグイン」メニューから呼ばれる。窓は 1 枚だけ開く。 */
export function activate(host: AnyHost): void {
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
  win.setCloseGuard?.(() => (hub.busy() ? t("busy") : null));
  win.onClose(() => {
    hub.dispose();
    open = null;
  });
}

/** カタログの 1 件を、AI に渡す小さな形にする（4 KB・深さ 3 の制限に収める）。 */
function brief(d: { key: string; title: string; source: string; license: { name: string; commercial: string }; modality: string | null; files: { bytes: number | null }[]; landingUrl: string | null }) {
  const bytes = d.files.every((f) => f.bytes != null) ? d.files.reduce((a, f) => a + (f.bytes as number), 0) : null;
  return { key: d.key, title: d.title.slice(0, 120), source: d.source, license: d.license.name || "unknown", commercialUse: d.license.commercial, modality: d.modality, bytes, sourcePage: d.landingUrl };
}

/**
 * AI アシスタント向けのツール（どちらも読み取りだけ。外部へは通信しない）。
 * 取得（ダウンロード）はツールにしていない: 外部との通信と大きな書き込みを伴うので、利用者が画面で行う。
 */
export const aiTools = {
  /** 同梱のカタログの一覧。 */
  open_data_catalog: async () => {
    const c = parseCatalog(catalogJson);
    return { catalogVersion: c.version, count: c.datasets.length, datasets: c.datasets.slice(0, 15).map(brief) };
  },
  /** カタログと取り込みの記録について、いま手元にあるか（本体に照会する）。患者情報は含まない。 */
  open_data_local_status: async (_args: Record<string, unknown>, host: AnyHost) => {
    if (!host.findStudies || !host.loadSettings) return { error: "not-available" };
    const c = parseCatalog(catalogJson);
    const records = readRecords(await host.loadSettings());
    const keys = new Map<string, { title: string; uids: string[]; series: string[] }>();
    for (const d of c.datasets) keys.set(d.key, { title: d.title, uids: d.studyInstanceUIDs, series: d.seriesInstanceUIDs });
    for (const r of records) if (!keys.has(r.key)) keys.set(r.key, { title: r.title, uids: [], series: [] });
    const all = [...new Set([...keys.values()].flatMap((k) => k.uids).concat(records.flatMap((r) => r.studyInstanceUIDs)))].slice(0, 500);
    const presence = all.length ? await host.findStudies({ studyInstanceUIDs: all }) : [];
    // シリーズの照会がある本体では、シリーズの単位で確かめる（同じ検査の別のシリーズと取り違えない）
    const allSeries = [...new Set([...keys.values()].flatMap((k) => k.series).concat(records.flatMap((r) => seriesToCheck(null, r))))].slice(0, 500);
    const seriesPresence = host.findSeries ? (allSeries.length ? await host.findSeries({ seriesInstanceUIDs: allSeries }) : []) : null;
    const items = [...keys.entries()].slice(0, 20).map(([key, k]) => {
      const rec = records.find((r) => r.key === key) ?? null;
      const ds = { studyInstanceUIDs: k.uids, seriesInstanceUIDs: k.series };
      const wanted = new Set(uidsToCheck(ds, rec));
      const wantedSeries = new Set(seriesToCheck(ds, rec));
      const st = localState(ds, rec, presence.filter((p) => wanted.has(p.studyInstanceUID)), seriesPresence ? seriesPresence.filter((p: { seriesInstanceUID: string }) => wantedSeries.has(p.seriesInstanceUID)) : null);
      return {
        key, title: k.title.slice(0, 120), status: st.status, checkedPer: st.basis,
        studiesPresent: st.presentStudies, studiesKnown: st.totalStudies, seriesPresent: st.presentSeries, seriesKnown: st.totalSeries, images: st.instances,
      };
    });
    return { count: items.length, items };
  },
};

export default { activate, aiTools };
