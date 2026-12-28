/** 取得元。 */
export type SourceId = "zenodo" | "tcia" | "kaggle";

/** 商用利用の可否。ライセンスの名前から判定できないときは unknown（「不明」と出す）。 */
export type CommercialUse = "allowed" | "not-allowed" | "unknown";

export interface LicenseInfo {
  /** 配布元が示す名前（無ければ空）。 */
  name: string;
  url: string | null;
  commercial: CommercialUse;
}

/** 取得する 1 ファイル（Zenodo はファイル、TCIA はシリーズの ZIP、Kaggle はデータセット全体の ZIP）。 */
export interface DatasetFile {
  name: string;
  url: string;
  /** 配布元が示す大きさ（バイト）。分からなければ null。 */
  bytes: number | null;
  /** 取得したものと照合する値。無ければ照合しない（画面に「照合なし」と出す）。 */
  expect?: { size?: number; md5?: string; sha256?: string };
  /** 名前から見て取り込めそうか（.zip / .dcm）。取得してみるまで確定しない。 */
  importable: boolean;
  /** 付ける秘密の名前（plugin.json の network.secrets）。 */
  secret?: string;
}

export interface Dataset {
  /** 取得元の中で版まで決まる鍵。例 `zenodo:8382160`、`tcia:<SeriesInstanceUID>`、`kaggle:owner/slug`。 */
  key: string;
  source: SourceId;
  title: string;
  description: string;
  license: LicenseInfo;
  /** 配布元の説明ページ（DOI など）。利用条件と引用の確認先。 */
  landingUrl: string | null;
  modality: string | null;
  files: DatasetFile[];
  /** 一覧に出し切れなかったファイルの数（Zenodo の大きなレコード）。 */
  moreFiles: number;
  /** 取り込むと入る検査の Study Instance UID（分かっているときだけ。手元にあるかの照会に使う）。 */
  studyInstanceUIDs: string[];
  /** 取り込むと入るシリーズの Series Instance UID（分かっているときだけ。TCIA は 1 件）。あれば、手元にあるかはシリーズで照会する。 */
  seriesInstanceUIDs: string[];
  /** 期待する画像の枚数（分かっているときだけ。取り込み後の確認に使う）。 */
  expectedInstances: number | null;
  /** 利用上の注意（引用の求めなど）。 */
  notes: string[];
}
