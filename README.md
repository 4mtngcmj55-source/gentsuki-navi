# 原付ナビ

原付一種（50cc以下と新基準原付）向けのナビです。自動車専用の道を避け、右折ごとに二段階右折かどうかの目安を出します。

**使う:** https://4mtngcmj55-source.github.io/gentsuki-navi/

判定は地図データからの推定です。現地の標識と信号が必ず優先です。走行中は画面を操作しないでください。

## スマホで編集する
1. GitHubにログインして、直したいファイルを開く
2. 鉛筆のボタンを押して書き直す
3. 「Commit changes」を押す。数分でアプリに反映される
4. `index.html` の一番下にある `?v=` の数字を1つ増やすと、ホーム画面に追加したアプリも新しい版に切り替わる

| ファイル | 中身 |
|---|---|
| `index.html` | 画面の文字・色・配置 |
| `app.js` | 検索・地図・案内の動き |
| `logic.js` | 二段階右折の判定 |
| `mapview.js` | 地図の表示（地図の見た目の切り替え、案内中に進む向きを上にして傾ける） |
| `scene.js` | 案内中に出す、運転席から見た交差点と矢印の絵 |
| `test.mjs` | 判定の確認（`node test.mjs`） |
| `sw.js` / `manifest.webmanifest` / `icons/` | ホーム画面に追加したときのアプリの設定とアイコン |
| `server.js` / `start.bat` | パソコンの中だけで開くとき用 |

## 使っているデータ
- 地図・住所検索: 国土地理院
- 経路: © OpenStreetMap contributors（ODbL）、FOSSGIS の Valhalla
- 場所検索の予備: Nominatim（OpenStreetMap）
- お店・施設さがし: OpenStreetMap の Overpass API、入力中の候補と言葉さがし: Photon（komoot）
- 設定でキーを入れたときだけ: Yahoo! ローカルサーチ、Google Places API (New)、Gemini API（文で探す・希望に合う順に並べ直す）（キーは端末の localStorage にだけ保存。リポジトリには入れない）
- 地図の表示: MapLibre GL JS（`lib/maplibre/LICENSE.txt`、BSD-3-Clause）と PMTiles（`lib/pmtiles/LICENSE.txt`、BSD-3-Clause）。地図は国土地理院の地理院地図Vector（読めないときは画像の地図）
