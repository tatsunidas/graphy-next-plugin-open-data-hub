# 取得元の確認結果

確かめた日: 2026-12-18。公式の文書と、実際の呼び出しで確かめた。**確認**・**未確認**を分けて書く。
API の形は配布元が変えることがある。変わったら、ここと `test/fixtures/` を取り直す。

## 通信先

| 取得元 | ホスト | 確かめ方 |
|---|---|---|
| Zenodo | `zenodo.org` | 検索・ファイルの取得とも、このホストだけ（転送なし） |
| TCIA | `services.cancerimagingarchive.net` | 一覧・ZIP とも、このホストだけ（転送なし） |
| Kaggle | `www.kaggle.com`、`storage.googleapis.com` | 取得は `www.kaggle.com` が 302 で `storage.googleapis.com` の署名つき URL へ転送する |

## Zenodo

確認:

- 検索: `GET https://zenodo.org/api/records?q=…&size=…&page=…`。匿名は 1 頁 25 件まで（文書）。応答は `hits.total` と `hits.hits[]`。
- レコード: `id`、`conceptrecid`、`doi`、`metadata.title`、`metadata.description`（HTML）、`metadata.license.id`（例 `cc-by-4.0`、`cc-zero`）、
  `metadata.access_right`（`open` など）、`files[]`。
- ファイル: `files[].key`（名前）、`size`、`checksum`（`md5:<16 進 32 桁>`）、`links.self`
  （`https://zenodo.org/api/records/<id>/files/<名前>/content`）。取得は 200 で `content-length` あり。
- 1 件のレコードに 1,000 を超えるファイルがあることがある（実例: 1,383 件）。
- 回数の制限: 文書ではゲスト 60 回/分・2,000 回/時、検索は 30 回/分。超過は 429。応答に `x-ratelimit-*` の見出しがある。
- **名乗らない User-Agent（汎用のクライアントの既定）は 403 になった。** 本体は `GRAPHY-Next (+URL)` と名乗り、これは 200。
- 実アプリで、1 ファイルの取得 → MD5 の照合 → 取り込みまで通した。

未確認:

- 版の固定: レコード ID が版ごとに不変か（`conceptrecid` が版を束ねる、という理解は実応答で確かめていない）。
- 絞り込みの構文（ファイル形式・ライセンスでの絞り込み）。

## TCIA（NBIA REST API v1）

基点 `https://services.cancerimagingarchive.net/nbia-api/services/v1`。認証なしで呼べるのは公開のコレクションだけ。

確認:

- `getCollectionValues` → `[{"Collection":"…"}]`（157 件）。
- `getPatientStudy?Collection=…` → `StudyInstanceUID`、`StudyDate`、`StudyDescription`、`PatientID`（配布元の公開の被験者番号）、`SeriesCount`。
  2,799 件のコレクションで約 1 MB。
- `getSeries?StudyInstanceUID=…` → `SeriesInstanceUID`、`StudyInstanceUID`、`Modality`、`SeriesDescription`、`ImageCount`、
  `FileSize`（展開後の合計）、`LicenseName`、`LicenseURI`、`CollectionURI`（DOI）。
- `getSeries?Collection=…` は、コレクション全体を 1 度に返す（頁の指定なし）。大きなコレクションでは数 MB を超える。
- `getImage?SeriesInstanceUID=…` → ZIP。`Transfer-Encoding: chunked`（長さを言わない）。Range には対応しない。
  ZIP の中は `LICENSE`（テキスト）と `00000001.dcm`…。ZIP は圧縮されるので `FileSize` より小さい。
- `getImageWithMD5Hash` は ZIP に `md5hashes.csv` を入れる（ファイルごとの MD5。ZIP 全体のチェックサムは無い）。
- ライセンスが空のシリーズがある（全体の約 5%）。空のものは「不明」と扱う。
- 制限つきのコレクションは、一覧に出ず、`getSeries` は 200 で本文が空。
- 実アプリで、1 シリーズ（24 枚）の取得 → 取り込み → 枚数の一致まで通した。

未確認:

- 回数の制限（文書に記載が無い）。
- この API の今後（ZIP に入る `LICENSE` に、旧い取得ツールはサポートが終わった旨の記載がある。REST API の廃止予定は確かめられていない）。
- 利用の方針: 引用と謝辞は必須。他のツールからの直接の取得の提供が、TCIA の方針でどう扱われるかは確かめられていない。
  このプラグインは、ライセンス・配布元の説明（DOI）・引用の求めを、取得の前に画面に出す。

## Kaggle

基点 `https://www.kaggle.com/api/v1`。データセットだけを扱う（コンペのデータは認証が必須で、扱わない）。

確認:

- 検索: `GET /datasets/list?search=…&page=…` → 20 件/頁。`ref`（`owner/slug`）、`title`、`subtitle`、`totalBytes`、`licenseName`、
  `currentVersionNumber`、`isPrivate`。
- 取得: `GET /datasets/download/{owner}/{slug}` → 302 で `storage.googleapis.com` の署名つき URL（ZIP）。
- 認証: トークンは `Authorization: Bearer`、従来のキーは HTTP Basic（`username:key`）。公式クライアントのソースで確かめた。
- 公開のデータセットの検索は、キーなしで 200 だった（実アプリでも検索まで通した）。
- 2026-12-22、実アプリ（本体 main の手元ビルド）で、利用者が API トークン（`kaggle-token`。Bearer）を入力した状態で確かめた:
  検索（`dicom` で 20 件）、取得と取り込み（`abbymorgan/cranial-ct` 版 1、CC0、約 66.5 MB の ZIP → CT 226 枚・1 検査。
  画面の枚数と本体の検査一覧の枚数が一致）。
- 同じ日に、トークンを消した状態でも、同じデータセットの検索と取得（取り込みの確認が出るところまで）が通った。

未確認:

- **キーなしで使えることは、文書に保証が無い。**
- **Kaggle がトークンを実際に検査したかは、区別できていない**（確かめた公開データは、キーが無くても同じ結果になる。キーが必須のデータは試していない）。
- 従来のキー（`kaggle-key`。HTTP Basic）は、実アプリで通していない。
- トークンが転送先（`storage.googleapis.com`）に付かないことは、本体の実装と単体テストで確かめた。実際の通信を傍受して見てはいない。
- 利用規約の、自動取得についての条項（規約のページを取得できず、読めていない）。
- 回数の制限。

## カタログの候補

| 取得元 | データ | ライセンス | 確かめたこと |
|---|---|---|---|
| TCIA | Prostate-MRI-US-Biopsy の 1 シリーズ（MR・DWI・24 枚・展開後 312 KB） | CC BY 4.0 | 取得・ファイルごとの MD5 の一致・取り込み・枚数 |

これは、取得の動作を確かめるための小さなデータで、内容の確認（1 枚描いて向きを見る）はしていない。
