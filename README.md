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

MCP クライアントには command に node、args に server.ts の絶対パスを指定する。stdio 専用。ビルドとスナップショットはプロセス内だけに保持する。終了前に build_export で保存する。価格は不明で、通貨履歴を装備価格に使わない。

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
