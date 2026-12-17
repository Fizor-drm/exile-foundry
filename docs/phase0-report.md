# Phase 0 実測記録（2026-12-17 JST）

仕様 v0.2 はリポジトリ直下の提供ファイルを参照。内容の相違なし。新規の独立スパイク。PoB2 のソース変更なし。リーグ未指定、価格不使用。以下のパスはリポジトリ基準。

## 0A　再計算とデータ

Windows x64、i5-9400F、Node 24.21.0、LuaJIT 2.1.1795877850。VS 2022 x64 開発環境の PowerShell 7 で `./spikes/setup.ps1`、続いて `node spikes/bench.ts`。依存は .local 内。タグと HEAD を engine/version-lock.json に照合。LuaJIT の新しい字句解析に合わせて HeadlessWrapper と Launch の #@ 行のみロード時にメモリ上で読み飛ばす。公式 HeadlessWrapper の OnFrame と calcsTab.mainOutput を使用。標準出力の @@ 行だけが JSON 応答。計測の全標本は spikes/results/bench.json。

### §12-1、25

spikes/fixtures/known.xml は Lv85 Stormweaver、Fireball Lv3、合成 Ruby Ring、4739 と 22419（Int）。計算値を除いた小型の動作確認用ビルド。独立コピーの同一コミットの runtime/Path{space}of{space}Building-PoE2.exe を起動し、同 XML を開いた画面の左列を desktop.png に保存、表示値を desktop.json に転記した。再確認時は同版の Builds に XML を置き、開いて Projectile を選ぶ。

|指標|画面|ヘッドレス|相対誤差|
|---|---:|---:|---:|
|Hit DPS（TotalDPS）|9.8|9.80833|0.085%|
|Total DPS inc. Ignite（CombinedDPS）|9.8|9.81269|0.1295%|
|EHP|870|870.09148|0.0105%|
|Life / Spirit|1124 / 100|1124 / 100|0|
|火 / 冷 / 雷 / 混沌|−50 / −20 / −50 / 0|同左|0|
|Str / Dex / Int|7 / 7 / 50|同左|0|

DPS、EHP、Life は絶対差÷期待値の絶対値が1%以下。他と期待値ゼロは完全一致、欠損・非有限は失敗。18407 を追加して両属性を Str に変更した状態（Str 17、Int 45、Life 1145）と元の状態を交互に評価。SwitchAttributeNode が作る hashOverrides を実ノードへ ReplaceNode → tree:ProcessStats → buildFlag → OnFrame。変更状態を SaveDB して再読込した系と、直接追加・削除した系で全返却項目が100組完全一致。適用範囲はこの編集に限る。

### §12-2

起動と事前の読込・編集を除き、Node の送信直前から JSON 応答までを直列に測定。各100回、中央値は50・51番目の平均、p95 は昇順95番目。XML は全体を毎回送信。

|方式|中央値 ms|p95 ms|
|---|---:|---:|
|フルリロード|178.18|364.37|
|in-place|34.71|105.33|

単独起動から ready 3.35秒。Windows Working Set は起動時276 MiB、フル100回後1216 MiB、編集後1220 MiB、ピーク1224 MiB。長期の上限やリークの有無は未確認。新規2プロセス同時起動は3.21 / 3.29秒、同じXMLを同時再計算して両方完了まで246 ms、結果一致、314 / 317 MiB。これは初回の値。処理中に片方を強制終了して engine_crashed、もう片方は1 msの期限で engine_timeout と終了を確認。新プロセス起動3.94秒、入力再送で一致。再起動は試験ハーネスが担当。

TypeScript / Node 継続を推奨。Interactive 常駐1、Search は必要時1を推奨し、長時間のメモリ増加と操作中の応答を再測定する。暫定100評価（編集90＋フル10）の p95 単純積算は13.1秒、起動込みの通常モード上限案30秒。ジョブ全体の p95 保証ではない。単発保護は15秒、再現モードの探索打ち切りは回数のみ。

### §12-3

[固定版](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/3d6df1a6600976d50131baa5698e606f31e51db5/src) の treeVersion 1_0。完全な抽出結果は実行時の .local/index.json、概要と実例は spikes/results/catalog.json。data.uniques の配列要素単位で通常435＋生成8＝443。バリアントを別件に数えない。

- body 72、helmet 53、ring 38、gloves 37、shield 30、amulet 26、boots 25、mace 24、belt 21、flask 18、staff 17、bow 11、spear 10、jewel 9、sceptre 9、focus / quiver / wand 各8、talisman 6、crossbow 5。
- axe、claw、coin、dagger、fishing、flail、incursionlimb、new、race、sword、traptool は各0。ゲーム内の不存在を意味しない。
- 数値幅の括弧を検出した行は429件、Variant 宣言あり222件。例は Blackflame の (7-13)、Variant: Pre 0.5.0 / Current、{variant:1} / {variant:2}。原文も保持。Special/Generated.lua の8件（Against the Darkness 等）は変数 mod の組合せ未評価、探索対象外。
- 10クラス、27アセンション、data.gems 1243件（サポート等含む）、5422ノード、隣接リスト延べ11390、isAttribute 305件。副は alternate_ascendancies がなく null。PassiveSpec:SelectSecondaryAscendClass も早期 return。副の実配分は未検証。
- CountAllocNodes の順は総使用、アセンション、副、ソケット、セット1/2/3。既知入力 [2,0,0,0,0,0,0]。Modules/Build.lua の通常消費は総使用から（セット合計−最大セット）を引く。進行・クエスト報酬に応じた上限は別途必要。

## 0B　外部依存（§12-29、31）

`node spikes/export.ts` で固定フィクスチャ専用の出力と照合を行う。結果は spikes/results/compatibility.json と同ディレクトリの3ファイル。すべての公式文書は2026-12-17 JST確認。ゲームへの操作・書込、外部市場APIの試行は実施していない。

### .build

[GGG Build Planner](https://www.pathofexile.com/developer/docs/game#buildplanner) Version 1 Experimental の単一 JSON。Modules/BuildExportPoE2.lua の BuildTable に specIndex / skillSetId / itemSetId を明示する。省略すると空の配列になった。known.build は Sorceress1、パッシブ4件、Fireball、Ring1。ゲーム内 ID の受理は未確認。

- 既知入力の omitted_features はレア mod、戦闘 Config、計算結果、キャラレベル、属性 override の独立情報、ジェムレベル・品質の構造化情報、メイン指定。mod と Level 3 は additional_text に残る。intelligence11 のように選択が ID に反映される場合も、PoB の override と自動選択履歴を独立して保持できない。
- 形式上の非対応は別に unsupported で記録。Meta Gem、ユニークのロール・バリアント（専用欄は unique_name のみ）、第3セットも含む。完全再現には PoB XML を添付する。これは固定入力の監査であり任意 XML の差分検出器ではない。

TreeData/1_0/tree.lua の Duelist → Master at Arms → Manifold Master（50042）。ModParser の AdditionalWeaponSet フラグを Classes/ItemsTab.lua:GetWeaponSetCount が参照。実配分で2→3、CountAllocNodes は [1,2,0,0,0,0,1]。既存データでセット3選択中も3を返すため、表示だけで解放を判定できない。buildPassives が allocMode を直接出すため armour_and_evasion2 が weapon_set=3 になり、公式0〜2を逸脱した。

|方式|判断|
|---|---|
|共通0または1/2に変換|配分とポイントの意味が変わる。ユーザーが選び再計算できる場合だけ検討|
|3を維持し警告|比較実験専用。ファイル全体が拒否される可能性も未確認|
|除外し欠落警告|既定案。該当IDを返し、後続の孤立と予算を再確認。保証できなければガイド出力を停止|

Fizor の実機確認手順（任意の手動確認）

1. Windows の Documents/My Games/Path of Exile 2/BuildPlanner に既存ファイルを上書きせず known.build を単独で追加。ゲーム版、一覧表示、ツリー、Fireball の案内、Ring1 の注記とエラーを記録。
2. 同じ条件で set3-filtered.build、次に仕様外の set3-experimental.build を1件ずつ入れ替える。Master at Arms で解放前後を比較。全体拒否、該当ノード無視、共通や別セットへの変換、第3専用の区別、ポイントと再読込後の表示を記録。両方が失敗した場合は3が原因と断定しない。
3. テスト用ファイルだけを取り除き元に戻す。受理されても文書の上限変更までは既定で3を出さない。

### MarketCapability

|能力|可否|根拠と範囲|
|---|---|---|
|price_estimates|false|[API Reference](https://www.pathofexile.com/developer/docs/reference) と [Data Exports](https://www.pathofexile.com/developer/docs/data#data2) に PoE2 装備の価格経路なし。追加公開はパッシブツリー|
|live_listings|false|[Public Stashes](https://www.pathofexile.com/developer/docs/reference#publicstashes) は PoE1 限定。PoE2 装備の公開検索経路なし|
|currency_exchange|true|[Currency Exchange](https://www.pathofexile.com/developer/docs/reference#currencyexchange) は public、realm poe2 対応。リーグ別の通貨ペアの時間集計履歴のみ。文書上の能力で疎通未試験|
|manual_item_import|true|[Developer Guidelines](https://www.pathofexile.com/developer/docs/index) の手動入力範囲。利用者が明示提供するテキストのみ想定。fixtures/item.txt の合成例を PoB Item が Rare / Ruby Ring / 2 mods と解析。実物や在庫の証明にはならない|

同 index に新規アプリ受付停止と文書外の逆解析禁止が明記されている。クリップボード監視なし。価格は null、見積・在庫・予算保証は market_unavailable。通貨履歴を装備価格に流用しない。0C は市場経路を呼ばずテンプレートだけで完結する。

## 0C　小規模な生成実験

`node spikes/generate.ts`。仮説は spikes/fixtures/hypotheses.json に固定。測定値、修復段階ごとの不足と警告、比較対、装備テンプレートは spikes/results/generation.json。最終入力は同ディレクトリの fire.xml、cold.xml、speed.xml。各 XML と .build の版・出典は対応する JSON を参照。

### 実験条件

- 1.0、リーグ未指定、Lv85 Sorceress / Stormweaver、キーストーンなし。スキルごとに 18407 または 9485 への PoB 経路を割当、属性は Int。各3通常ポイント、アセンション内配分なし。baseline は新規ビルドの既定設定（EFFECTIVE）、追加の戦闘条件なし。Archmage 14 と Arctic Armour 8 を固定。Spirit 100 はこの PoB 初期状態の値。キャンペーン実績の証明なし。
- 核は左指輪のみ、現行単一版、ロール50パーセンタイル。価格はロール依存、今回は不明。その他は5部位の合成レア、残りは意図的に未装備。実在・クラフト可否・市場在庫を保証しない。
- 構造検査は既知クラス・アセンション、ノードと経路、ジェム名・レベル、ベースと装備先を検査。不足は PoB の Req と属性、SpiritUnreserved、各元素耐性との差で記録。警告中の性能は採用しない。修復は不足が残る間、胴→頭→手→足→ベルトを追加。全段階で再構築する単純な固定順。
- 最終条件は属性充足、未予約 Spirit 非負、火冷雷各75以上、警告なし、通常5点以内、他の配分なし、Hit DPS と EHP が正。混沌耐性に下限なし。XML を再読込し、同じ装備から指輪だけ外した対照も再読込。両方が有効かつ Hit DPS（TotalDPS）が増加した組だけを残す。指輪全体の寄与を検証する。個別 mod の因果分解や複数投射物の総ヒット数は未検証。

### 結果

best_of_evaluated、truncated=false。新規 Worker 起動3.15秒、実験10.40秒。探索状態30件（5仮説×6段階）、対照構築4件。実再計算は **76 / 500**。Modules/Build.lua の outputRevision を使い、空の初期化と編集で各2回×34、最終 XML と対照 XML の読込各4回。1回は BuildOutput 単位で内部の MAIN / CALCS は別計上しない。計測外の独立 Worker で保存済み3 XML を再読込し全返却値の一致を確認。

|仮説（メインLv14）|指輪なし Hit DPS|指輪あり Hit DPS|EHP|Life|判定|
|---|---:|---:|---:|---:|---|
|Fireball × Cracklecreep|90.50|107.22|2261.35|1124|支持|
|Ice Nova × Polcirkeln|52.92|63.56|2323.28|1151|支持|
|Spark × Snakepit|59.56|88.81|2261.35|1124|支持|
|Spark × Cracklecreep|59.56|59.56|2261.35|1124|増加なし、除外|

採用3件の火・冷・雷は75、混沌0、総 Spirit 140、未予約10、Int 115（要求103）。Fireball の初期不足は Int 78、Spirit 30、火100・冷125・雷125。胴で予約超過を解消し足までで属性が充足したが、耐性は4・29・29不足しベルトが必要だった。

火の指輪は Fireball に寄与し、Spark の負の対照では増加なし。冷気の指輪にはマナ増加もあり Archmage との寄与を切り分けていない。Snakepit の詠唱速度・スペルダメージを含む構成は単体指標で改善。連鎖や分岐の実戦価値は判定対象外。第5仮説の Lv20 Fireball は全5部位でも Int が42不足し、比較不能。次の修復候補はジェムレベル変更、属性の追加経路、別部位。現状は実用性能・マナ維持・入手性の検証を含まない。

## Phase 1A 前に決めること

1. TypeScript / Node の採用、LuaJIT の固定と Windows 以外の対応範囲。
2. Worker の常駐数、メモリ監視と再生成条件、障害時に再送する確定状態。
3. 既定の評価数と時間制限。フル中心の0Cと編集中心の予算を分け、複雑な実用ビルドでも測る。
4. 市場なしを既定とする範囲、手入力の出典管理、通貨履歴を使う用途。
5. XML を完全版とし、ガイドでの第3セット除外・出力停止条件、実機確認結果の記録方法。
6. 装備の実現性、進行報酬、副アセンション未提供時の扱い、制約が競合したときにジェムレベルを下げてよいか。

依頼範囲からの仕様逸脱なし。ゲーム実機での受理は未確認。スパイクの数値は上記の小型条件に限定される。
