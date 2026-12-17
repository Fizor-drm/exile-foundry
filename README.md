# AI ビルド生成ツール（仮称）

Path of Exile 2 のビルドを装備・ユニーク込みで構築し、固定版の Path of Building 2 をヘッドレスで再計算する。poe2-advisor から作り直した独立プロジェクトで、Oddsforge には組み込まない。ゲームクライアントには接続しない。

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

[仕様書](docs/ai-build-generator-spec.md) ・ [Phase 0](docs/phase0-report.md)

## ローカル起動

Windows x64、Node 24 LTS、Git、Visual Studio 2022 C++ x64 開発環境、PowerShell 7 を使用。リポジトリ直下で実行する。

```powershell
./engine/setup.ps1
npm ci
npm test
node packages/mcp/server.ts
```

MCP クライアントには command に node、args に server.ts の絶対パスを指定する。stdio 専用。ビルドとスナップショットはプロセス内だけに保持する。終了前に build_export で保存する。装備価格は利用者が価格帳に登録する。通貨履歴は換算に限って使う。

## Phase 1A

[実測・対応範囲](docs/phase1a-report.md) ・ [ツール入力定義](packages/build-service/contracts.ts) ・ [実用規模のテスト用 XML](tests/fixtures/complex.xml)

MCP の長い応答は structuredContent で参照できる。各編集には直前の reference にある build_id と revision を渡す。読み取りは build_id のみ。候補反映時は候補を作成した時点の revision を使う。以下はツール名と引数の例。IDは実際の戻り値に差し替える。

```json
[
  {"name":"build_search","arguments":{"kind":"quest","query":"Mists"}},
  {"name":"build_create","arguments":{"class":"Sorceress","ascendancy":"Stormweaver","level":85,"progression":{"act":7,"quests":[2,3,4,11,27,29],"ascendancy_points":8}}},
  {"name":"build_set_tree","arguments":{"build_id":"ID","revision":1,"action":"add","nodes":[{"id":18407}],"auto_attribute":"Intelligence"}},
  {"name":"build_set_gear","arguments":{"build_id":"ID","revision":2,"gear":{"Ring 1":{"kind":"unique","name":"Cracklecreep","roll":50}}}},
  {"name":"build_set_skills","arguments":{"build_id":"ID","revision":3,"main":1,"groups":[{"gems":[{"name":"Fireball","level":3}]}]}},
  {"name":"build_export","arguments":{"build_id":"ID","format":"code"}}
]
```

progression の act は1〜6とエンドゲーム7。quests は獲得済みIDの配列、選択式報酬は choices にIDをキーとして選択文字列を指定する。省略時の進行は未確認。検索は kind に class、ascendancy、gem、unique、node、quest、config、slot を指定できる。ジェム名が重複する場合は候補のデータIDを name に指定する。スキルの main は1始まり。武器セットのノード set は共通0、個別1〜3。ツリー操作は add / replace / remove。build_apply_candidate は candidate 内に tree、gear、skills、config の変更をまとめて指定する。

build_import の input に単一ロードアウトの XML または PoB コードを渡す。出力は format に xml、code、build を指定。ゲーム用ファイルにする場合は guide が null でないことと警告を確認し、guide オブジェクトだけを JSON として保存する。ゲーム内受理は未確認。完全版の XML も保存すること。

npm run benchmark は複雑フィクスチャで各100回を計測し、最新の計測 JSON を更新する。Phase 0 は spikes/ に独立して残している。

## Phase 1B

[探索結果の読み方と制限](docs/phase1b-report.md) ・ [ベンチマーク](docs/phase1b-benchmark.md)

通常のレアジュエルは build_set_gear の部位名に「Jewel 32671」のように割当済みソケットのノードIDを指定する。装着例は [complex-jewel.xml](tests/fixtures/complex-jewel.xml) を参照。

評価と探索はジョブとして起動する。同時実行は1件。以下は独立した呼び出し例。開始時の build_id と revision を使い、返却された job_id で進行状況を取得する。

```json
[
  {"name":"build_eval_neighbors","arguments":{"build_id":"ID","revision":1,"mode":"both","evaluations":15}},
  {"name":"build_eval_uniques","arguments":{"build_id":"ID","revision":1,"slot":"Ring 1","scope":"filtered","names":["Cracklecreep","Blackheart"],"roll":80}},
  {"name":"build_compare","arguments":{"build_id":"ID","revision":1,"candidates":[{"tree":{"action":"add","nodes":[{"id":4739}]}},{"tree":{"action":"add","nodes":[{"id":44871}]}}]}},
  {"name":"build_search_start","arguments":{"build_id":"ID","revision":1,"reproducible":true,"evaluations":20,"seeds":[{"tree":{"action":"add","nodes":[{"id":4739}]}}]}},
  {"name":"job_status","arguments":{"job_id":"JOB"}},
  {"name":"job_result","arguments":{"job_id":"JOB","partial":true}},
  {"name":"job_cancel","arguments":{"job_id":"JOB"}}
]
```

最終候補が必要な場合は作成・取り込み時に progression を指定する。探索は未検証条件を除いた標準シナリオで実行し、候補の反映時も同じ前提を適用する。開始時の revision と候補の candidate を build_apply_candidate に渡すまで原本は変わらない。

## Phase 1C

[生成・仮説検証の入力例と制限](docs/phase1c-report.md) ・ [比較宣言の例](tests/fixtures/infernal-comparisons.json)

build_search_mechanics と build_find_synergies で固定版データから仮説の候補を探す。build_test_hypothesis は指定した条件を変えて PoB2 で比較し、build_generate_start は one_button または eccentric の候補を生成する。どちらも job_result で結果を取得する。標準の性能比較には未検証バフを含めない。仮説の最終判断は呼び出し側が行う。

継続時は更新した seeds と直前の job_id を continue_from に指定する。同一リビジョンで最大5ラウンド、累計100評価まで。通常時は累計30秒も上限となる。生成結果を採用するときだけ build_apply_candidate を実行する。

## Phase 1C.5

[手動ユニークの定義・装備手順と照合結果](docs/phase1c5-report.md) ・ [7比較の実測記録](docs/phase1c5-evidence.json)

build_define_unique に英語版アイテムテキストを text として渡すと、MCP サーバーが .local/manual-uniques.json に保存する。build_set_gear で kind=unique と名前を指定する。同名の同梱データを優先し、手動版を選ぶときは origin=manual を指定する。未対応の効果は audit.unsupported_mechanics を参照。parsed_mods_only の値は部分計算として扱う。

## Phase 1D

[価格帳・予算付きジョブの入力例、実測とピン更新時の手順](docs/phase1d-report.md)

build_price_register で出典と件数を登録し、build_price_check で有効期限と換算根拠を確認する。build_optimize_gear は部位別の候補と金額上限を受け取る。build_generate_start の strongest には equipment_budget と subprofile が必要。job_result の candidates が予算確認済み、unverified は価格未確認。いずれも在庫の保証はない。手動定義の更新には build_replace_unique を使い、build_unique_history で変更を確認できる。
