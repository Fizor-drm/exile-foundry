# Phase 1A 実装・検証記録

2026-12-17〜18 JST、Windows x64、Intel Core i5-9400F、Node 24.21.0。対象は [固定版](../engine/version-lock.json) v0.26.0、ゲームパッチ1.0、リーグ未指定。外部の装備価格は使っていない。Phase 0 のコード・成果物は維持した。対象は単一ビルドの編集と評価、入出力に限る。

## 実装

- [共通サービス](../packages/build-service/service.ts) は型付きの入力スキーマを MCP と共有する。依存は Index、Calculator と市場能力。SDK、DOM、ゲーム、ネットワークへの依存なし。全ツールは成功・失敗ともに provenance を返す。装備別の source とロール、価格・価格出典・時刻（不明は null）、パッチ、リーグ、エンジンコミット、シナリオを含む。装備の価格はロールに依存する。失敗には code、message、hint と必要に応じて候補や不足量が付く。
- [契約](../packages/build-service/contracts.ts) には最適性、評価上限、修復順、明示が必要なジェム降格の型を配置。市場は price_estimates / live_listings が false、currency_exchange / manual_item_import が true。価格照会は market_unavailable。通貨履歴は参照しない。
- [編集](../packages/build-service/editor.ts) は BuildState の複製に対して行う。クラス・アセンションの始点を保持し、追加では既存の接続可能な全ノードを始点に幅優先探索。共通から別セットへは進めるが別セットから共通や他のセットへは進めない。replace は自動経路補完なし。削除で孤立が生じる場合は cascade 指定時だけ連鎖削除。属性の自動選択は入力で指定可能。未指定は PoB の通常割当と同じ Strength。自動・明示の区別はサービス側で保持する。
- [検証](../packages/build-service/validation.ts) は Structural の後、PoB の要求属性・装備/ジェム要求レベル・予約結果を判定。interactive は不足を拒否、search は不足を記録、final は耐性と指定された性能等も検査。価格や操作数の制約を確認できない場合は未達と区別して拒否する。PoB の CalcDefence.lua では override がない場合 Spirit にも下限1がある。報酬なし・30予約の不足は29。副アセンションは null。
- 通常ポイント消費は CountAllocNodes の総使用からセット間共有分（セット合計−最大）を引く。明示した進行時はレベル−1＋獲得クエストポイント＋PoB追加分、武器セットは獲得ポイント＋PoB変換分、アセンションは指定した取得枠で検査する。進行不明なら予算は null、物理的上限だけを検査し PoB の既定報酬を使用した旨を警告する。進行不明は final で通さない。
- 変更は再計算・検証後にも revision を照合して確定。候補ペイロードは元の build_id と revision を添えた変更集合。複数変更が原子的に適用される。復元は新しい revision になる。プロセス終了で消えるので、必要なビルドは XML に保存する。
- [データ索引](../packages/data-index/index.ts) はエンジンのコミットと索引形式の版をキーに .local へ生成。実測10クラス、27アセンション、ジェム1,243、ユニーク443（生成系8は検索・参照可能だが装備テンプレートの対象外）、ノード5,422、属性選択305。ベース、要求レベル、範囲、バリアントと原文を保持。複数候補の同名ジェムはIDを返して選択を促す。
- [MCP](../packages/mcp/server.ts) は stdio 専用17ツール。入力をサービスで検証し、結果を text と structuredContent に載せる。標準出力に PoB ログを混ぜない。

## 複雑なビルドとデスクトップ比較

[入力XML](../tests/fixtures/complex.xml) は Lv92 Sorceress / Stormweaver。実用規模の合成フィクスチャで、ユーザーの実在キャラクターではない。Spark とサポート3個、Orb of Storms と Lightning Exposure、Archmage / Arctic Armour / Mana Remnants の5グループ。Snakepit を含む装備10部位。ツリーは開始点込み122ノード、属性50箇所、通常消費109、アセンション8、武器セット1/2が3/8、共有分3。取得済みクエストは未指定。PoB の既定設定を保持した user_defined。PoB の未使用セットポイント警告あり。マナ毎秒消費523.41に対して再生287.3で、継続使用や入手性の保証はない。

サービスで import → export(code) した文字列を、同一コミットの独立したデスクトップ版の Import タブに渡した。[画面](../tests/fixtures/desktop.png) と [デスクトップで再保存したXML](../tests/fixtures/desktop.xml) が独立した期待値。画面表示の丸め前の PlayerStat を比較した。

|指標|デスクトップ|ヘッドレス|
|---|---:|---:|
|Hit / Combined DPS|2620.028571|2620.028571|
|Total EHP|6316.454422|6316.454422|
|Life / Energy Shield|1590 / 1635|1590 / 1635|
|総 Spirit / 未予約|180 / 29|180 / 29|
|火・冷・雷・混沌|75 / 75 / 75 / 0|75 / 75 / 75 / 0|
|Int|390|390|

比較12指標の最大相対誤差0%。許容誤差は1%以内、ゼロは完全一致、欠損は失敗。ツリー（属性・セット含む）、SkillSet、全 Item と装備先も一致。コード再取込時にも指標を照合。Phase 0 の小型 XML と予約付き XML も回帰対象。

手動での再確認は build_import に入力XML、build_export にその build_id と format=code を渡し、デスクトップの Import/Export Build から新規ビルドとして読み込む。自動取得では固定版の runtime、src、manifest.xml の別コピーを用意し、コピーのルートに phase1.code、src に [desktop.lua](../tests/desktop.lua) を追加する。runtime の実行ファイルに追加したスクリプトの絶対パスを引数として渡す。SimpleGraphic のデスクトップ環境で元の Launch.lua を実行し、Import タブの SetText と enterFunc を使い、再計算後に verified.xml を出力する。ヘッドレス用ラッパーは使用しない。固定版の本体ファイルは書き換えない。

## Worker と評価上限

[Worker 管理](../packages/engine-adapter/pool.ts) は Interactive 1常駐、Search 1オンデマンド。各プロセス内を直列化。起動待ち60秒、単発タイムアウト15秒。成功した計算要求40件の次の要求前に旧プロセスを終了して新規起動。上限は BuildOutput 内部の呼出回数や RSS の上限ではない。クラッシュ・期限切れは当該処理を失敗として返し、次の要求で自動再起動する。正はサービス側の BuildState。直前に計算した XML の SHA-256 が編集元と一致するツリー編集のみ in-place を使い、ImportFromNodeList 後に SwitchAttributeNode → ReplaceNode → ProcessStats → buildFlag → OnFrame。再生成、別ビルド、装備・スキル・Config 変更、評価・出力ではフル再読込。

[計測コード](../tests/benchmark.ts) を npm run benchmark で実行。22419 を Strength / Intelligence に交互変更し、各方式100要求。状態の直列化・往復・検証、41・81件目の再起動を含む。初回起動は別計測、メモリ採取コマンドと索引生成は時間から除外。p95 は昇順95番目。混合は10件に1回フル、他90回は in-place。2回目は方式間でも全返却スタッツを照合。生データは [初回](phase1a-benchmark-first.json) と [再計測](phase1a-benchmark.json)。初回から再計測までに入力保持・検証項目も追加されたため、差の原因は未特定。

|試行|100件の構成|中央値 ms|p95 ms|初回起動除外 秒|起動込み 秒|30秒時点の完了件数|最大 Peak Working Set MiB|
|---|---|---:|---:|---:|---:|---:|---:|
|初回|混合|129.43|437.00|23.85|27.29|100|627|
|初回|フル|242.37|534.75|33.55|36.83|80|1015|
|再計測|混合|234.34|615.06|42.89|47.58|64|622|
|再計測|フル|492.94|1319.52|69.72|75.60|40|1035|

起動時のメモリは約265〜277 MiB。40件ごとに PID が変わり、複雑なフル再計算では約1 GiB に達した。再生成してもメモリの固定上限は保証しない。30秒完了数は起動と実測サンプルの累積による。既定値は100件・通常30秒を維持し、1Bでは先に到達した上限で打ち切り、途中結果を返すのが妥当。再現モードは回数のみ。100件完了を約束する場合は別途時間枠の検討が必要。

## 互換性と範囲

単一ロードアウトの PoB2 1_0 を編集対象にする。複数セットのロードアウト、パッシブのジュエル装着、特殊 override、マスタリー選択、Spectre / BeastCompanion 等は編集で意味を失うため明示エラー。通常の武器セット別パッシブとジェムのセット指定は対応。XML は PoB の計算再現用で、リビジョン、装備出典、仮説の根拠、アプリ側の進行情報は別管理。自動レベルは取り込み時のレベルに固定する。Config は指定条件を部分更新し、シナリオ指定時はボス系を Pinnacle、その他の標準シナリオを None とする。未検証条件を自動で追加しない。

.build は単一オブジェクト guide と XML、omitted_features、compatibility_warnings を返す。Meta Gem、レア mod、ユニークロール、スキル設定、Config、算出値などの欠落を列挙する。セット3は解放フラグを検査し、既定で除外して該当ノードIDと incomplete_tree を返す。セット3が選択中、専用装備あり、除外後の接続やIDに問題があれば guide=null と guide_suppressed。ゲーム内受理は未確認。手順は [Phase 0B](phase0-report.md) に記載。ゲーム操作・外部市場への照会なし。

## 回帰テスト

2026-12-18 JST、npm test で TypeScript strict 型検査合格、8件合格・失敗0・スキップ0。最終の Node テスト部分は74.23秒。新規デスクトップ起動は一括テストに含めず、実機で保存済みの期待値を使用する。

|対象|確認内容|
|---|---|
|[MCP](../tests/mcp.test.ts)|SDKクライアントから stdio 子プロセスへ接続、17件の列挙、作成・評価・異常応答・切断|
|[サービス](../tests/service.test.ts) §8・24|索引固定件数、出典、市場能力、価格不明、未知クラス・パッチ・壊れた入力|
|§4・5・6|進行・ポイント分離、経路、自動・明示属性、削除、セット、予約、80%ロール、手動レア、スナップショット|
|§5|孤立・不明ID・3種の予算・Spirit・装備・ジェム・属性不足の拒否と状態不変、searchとfinalの差|
|§7・23|デスクトップの構造・指標、XMLとコードの往復、旧小型フィクスチャ|
|§29|第3セットの未解放拒否、解放後の除外と警告、選択中の出力停止|
|§30・36|再生成、処理中の強制終了、1 ms タイムアウト、再起動後の全状態照合、同じ revision の並行反映、古い候補の拒否、Search の起動・停止|
|その他|バリアント、メイン選択、テンプレート、未検証条件、最終性能・価格制約|
