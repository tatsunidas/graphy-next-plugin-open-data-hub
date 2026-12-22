# 開発の手順（どの開発機でも同じ）

このプラグインは画面（`ui.js`）だけでできていて、通信・取り込み・設定・秘密情報の保存は本体（GRAPHY-Next）の host API が行います。
開発には、**この リポジトリ** と **本体のリポジトリ（main か 0.10.0 以降）** の 2 つが要ります。

## 1. 用意するもの

- Node.js 20、JDK 21（本体の backend のビルド）、Maven、`gh`
- 2 つのリポジトリを同じ親フォルダに置く（例 `~/graphy-workspace/`）

```bash
cd ~/graphy-workspace
gh repo clone tatsunidas/graphy-next-plugin-open-data-hub
gh repo clone tatsunidas/GRAPHY-Next          # 既にあれば git pull
```

## 2. プラグインのビルドと検査

```bash
cd ~/graphy-workspace/graphy-next-plugin-open-data-hub
npm ci
npm run verify        # 型・単体テスト・ビルド。ui.js（配布する 1 ファイル）を作り直す
```

`ui.js` はビルド成果物です。ソース（`src/`・`catalog.json`）を変えたら、実アプリで見る前に必ず `npm run build` し直します。

## 3. 実アプリで動かす（手で触る）

本体の作業コピー（大きく触るなら専用の worktree）で、**専用のポートと、専用の空のデータフォルダ** を使います。
ほかの開発用データや、動いているほかの本体に触れないためです。下のポートは例です（使用中でないことを `ss -ltnp` で確かめる）。

```bash
GN=~/graphy-workspace/GRAPHY-Next
HUB=~/graphy-workspace/graphy-next-plugin-open-data-hub
DATA=$(mktemp -d)                                  # 専用のデータフォルダ（終わったら消す）

# (1) 本体の依存と backend の jar（毎回作り直す。古い jar を掴まない）
(cd $GN/frontend && npm ci) && (cd $GN/desktop && npm ci)      # 2 つを同時に走らせない
(cd $GN/backend && mvn -q -Dfrontend.skip=true -DskipTests clean package)

# (2) プラグインを、データフォルダの plugins/<id>/ に置く（plugin.json と ui.js の 2 つ）
mkdir -p $DATA/plugins/vis-open-data-hub
cp $HUB/plugin.json $HUB/ui.js $DATA/plugins/vis-open-data-hub/

# (3) 画面の開発サーバー（別の端末で）
(cd $GN/frontend && VITE_DEV_PORT=28763 VITE_BACKEND_URL=http://localhost:28761 npx vite --strictPort)

# (4) 本体（Electron が backend を起動する）
(cd $GN/desktop && GRAPHY_DEV=1 GRAPHY_DEVTOOLS=0 \
  GRAPHY_BACKEND_PORT=28761 GRAPHY_DICOM_SCP_PORT=28762 \
  GRAPHY_DEV_SERVER_URL=http://localhost:28763 GRAPHY_DEV_DATA_DIR=$DATA \
  ./node_modules/electron/dist/electron .)
```

メイン画面の「プラグイン」メニュー →「Open Data Hub」で開きます。`ui.js` を作り直したら (2) の写しをやり直し、本体を起動し直します。

- この置き方（データフォルダへ直接置く）では、`engines.graphy` と本体の版の照合は行われません。照合されるのは、zip からの導入と同梱の導入です。
- 取り込んだ公開データは検査日が過去なので、メイン画面の既定の検査日の条件では一覧に出ません。条件を外して検索します。
- 画面を自動で操作したいときは、(4) の末尾に `--remote-debugging-port=<ポート>` を足し、Playwright の `connectOverCDP` でつなぎます。
- 終わったら、起動したプロセスとポートが残っていないことを確かめ、データフォルダを消します。

## 4. 実アプリの検査（自動）

本体の `automator/src/spike/openDataHubCheck.ts` が、プラグインの画面を利用者と同じ順に操作します。**実際の配布元（Zenodo・TCIA・Kaggle）へ通信します。**

```bash
cd ~/graphy-workspace/GRAPHY-Next/automator && npm ci
GRAPHY_ODH_PLUGIN_DIR=~/graphy-workspace/graphy-next-plugin-open-data-hub \
GRAPHY_AUTOMATOR_HTTP_PORT=28741 GRAPHY_AUTOMATOR_SCP_PORT=28742 GRAPHY_AUTOMATOR_VITE_PORT=28743 \
npx tsx src/spike/openDataHubCheck.ts
```

結果は、合格・失敗・未達（前提待ち）を分けて数えます。`electron.launch` が時間切れになることがあり、やり直すと通ります（原因は未特定）。

## 5. Kaggle の API キー

**キーが無くても、公開のデータセットの検索と取得は通ります**（2026-12-22 に確かめた範囲。[sources.md](sources.md)）。開発と検査の多くは、キーなしで進められます。

キーつきで確かめたいときは、**その開発機の利用者が自分で** Hub の検索タブ「Kaggle の API キー」に入力します（入手と形式は README の「Kaggle の API キー」）。

- キーは本体が OS の保護領域に保存し、**データフォルダごと・開発機ごと** に別です。3 の手順のように一時のデータフォルダを使うと、フォルダを消すたびに入力し直しになります。キーつきの確認を続けるあいだは、同じデータフォルダを使い回します。
- 保存されたかは、データフォルダの `secrets.enc.json` のキー名（`plugin.vis-open-data-hub.secret.kaggle-token` か `…kaggle-key`）で分かります（値は暗号化されています）。
- OS の保護領域が使えない環境では「設定済み（この起動中だけ）」になり、本体を起動し直すと消えます。
- キーをリポジトリ・ログ・会話・スクリーンショットに残しません。公式クライアントのファイル（`~/.kaggle/access_token`・`~/.kaggle/kaggle.json`）を、プラグインや検査のコードから読みません。
- 4 の自動の検査は、キーなしで動きます。Kaggle の検索が断られたときは、失敗ではなく未達と数えます。

## 6. リリース

1. `plugin.json` の `version` を上げ、`npm run verify` を通して main にマージする。
2. `v<version>` のタグを push する。Actions が、公式鍵で署名した **下書き** の Release（zip・sha256・minisig・minisign.pub）を作る。
   署名用の secrets（`MINISIGN_SECRET_KEY`・`MINISIGN_PASSWORD`）はリポジトリに登録済みなので、**どの開発機からでも** 同じ手順で出せます。
   Actions の手動実行は、署名と検証だけの予行です（Release は作りません）。
3. 下書きの zip を本体に入れて確かめてから、公開する（`gh release edit v<version> --draft=false`）。
4. 本体に同梱する版は、本体の `desktop/bundled-plugins.json` で決まります。新しい版を同梱するときは、そこも上げます。

## 7. 取得元やカタログを変えるとき

- 取得元の API を実物で確かめた結果は [sources.md](sources.md)、設計は [design.md](design.md)。
- 通信先を足すときは、`plugin.json` の `network.hosts` に足します（宣言に無い相手へは、本体が通信しません）。
- カタログ（`catalog.json`）の項目は、`test/core.test.ts` の検査を満たすものだけにします（README の「カタログに足す」）。
