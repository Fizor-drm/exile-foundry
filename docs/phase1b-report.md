# Phase 1B 評価と探索

2026-12-18 JST。Windows x64、Node 24、PoB2 v0.26.0、データ 1.0、コミット 3d6df1a6600976d50131baa5698e606f31e51db5。リーグ指定なし。装備価格・価格出典は null、価格標本0件。ゲームクライアント、外部ビルド、市場 API は使用していない。

## 計測からの判断

[プロファイルと原データ](phase1b-benchmark.md) を先に取得した。混合100回の初回 Lua 初期化を除いた所要時間は、低負荷で25.143秒から20.301秒、CPU飽和時は40.505秒から28.618秒へ変化した。過去の劣化を同じ旧方式の負荷差で再現できた。初回起動込みの飽和時は改善後も33.466秒。実際の探索ではフル計算比率や起動回数も異なり、100評価完了は保証しない。入力保持と全検証を維持し、割当と武器セットが同じ場合だけ属性の再適用を差分化した。

Interactive と Search は別の LuaJIT。両方とも40計算または応答で取得した RSS が1.5 GiB以上なら次の要求前に再生成する。環境変数 POB_RSS_LIMIT_BYTES で変更可能。Windows の WorkingSetSize を使う。計算中の瞬間的な超過は制限しない。回帰では実測 RSS をそのまま上限にセットし、次の要求が新プロセスの1回目になることを確認する。1.5 GiB までメモリを強制消費する試験はしていない。

## ジュエルの往復

依頼変更により実在キャラクターの代わりに [complex.xml](../tests/fixtures/complex.xml) を土台に [complex-jewel.xml](../tests/fixtures/complex-jewel.xml) を合成。Lv92 Stormweaver、Spark、取り込み時の user_defined、ロールは XML 記載通り。34300 に直結する通常ソケット32671を1点で取得。通常109→110、全通常報酬を明示した場合の上限115に収まり払い戻しなし。XML単体では進行は不明のまま。Notes は空で、キャラクター名や個人情報を含まない。

提示例の Ruby と火貫通・Rage を、Spark で装着効果を観測できる Emerald に変更した。PoB 同梱 Data/ModJewel.lua の JewelLightningDamage（8〜12%）と JewelAilmentThreshold（12〜18%）から 10% increased Lightning Damage と 15% increased Elemental Ailment Threshold を選択した。名称は Chimeric Vessel。ゲーム内の入手性や実用性は対象外。

サービスで import → 取り外し → 手動再装着 → code 出力。独立した固定版デスクトップの SimpleGraphic で [desktop.lua](../tests/desktop.lua) の入出力名だけを jewel.code と verified-jewel.xml に置換し、Import タブ経由で読み込んだ。[再保存結果](../tests/fixtures/desktop-jewel.xml) でも Socket の nodeId=32671、itemId=11 とアイテム本文を保持。通常の npm test はこの保存済み XML と再計算した出力を照合する。デスクトップの再起動は不要。

|項目|再装着後のヘッドレスとデスクトップの共通値|
|---|---:|
|TotalDPS / CombinedDPS|2676.9535714286|
|TotalEHP|6316.4544216793|
|Life / EnergyShield|1590 / 1635|
|Spirit / SpiritUnreserved|180 / 29|
|Fire / Cold / Lightning / Chaos Resist|75 / 75 / 75 / 0|
|Int|390|

12指標すべて差0。回帰の許容値は相対1%、期待値0は完全一致。空ソケットでは CombinedDPS は2620.0285714286。通常のレア Ruby、Emerald、Sapphire を対象とし、特殊・ユニーク・未解釈 mod は unsupported_mechanics、非ソケットや装着中のノード削除は invalid_slot。装着中はツリー編集にフル読込を使う。XML と PoB コードを正とし、ゲーム用ガイドの欠落に passive_jewels を加える。

## ジョブと比較

新規入口は build_eval_neighbors、build_eval_uniques、build_compare、build_search_start。最後は固定した変更案を seeds として受け取る探索専用入口。既存 build_search は索引検索のまま。全入口は source revision をコピーし、同時実行1件。job_result に partial=true を付けて途中結果を取得する。job_cancel は計算を中断し結果を破棄。結果はプロセス内で完了後15分、最大16件。明示的な build_apply_candidate のみが確定状態を更新する。ジョブの reference と candidate を一緒に渡す。

- 通常モードは100評価または30秒まで。起動を含む。evaluations は基準・検証・中断を含む要求数、completed_recalculations は応答取得数、visits は試行数、cache_hits は再利用数。打ち切りは truncated と reason で区別。途中の preliminary は未検証で、最終制約を通った candidates と分ける。期限の約3分の2経過後にも上位案のフル検証を試みる。起動や計算が長い場合は検証済み0件もあり得る。
- 通常キャッシュは10分、最大256件。reproducible は毎回空のジョブ専用キャッシュを使い時間予算を無効にする。Worker の異常検出用タイムアウトは維持する。固定 seed と開始時 revision、予算、索引版を再利用する。ジョブIDは実行ごとに異なる。
- evaluation_key は計算入力全体とエンジン・索引版、search_state_key は評価キーと制約、concept_key はクラス、アセンション、主スキル、ユニーク、キーストーンで構成。類似判定は代理指標であり操作方式や防御の仕組みを推測しない。
- 標準比較は元のプリセットを再構築し user_defined は baseline に統一する。独自の条件・任意 mod ブロックを除外し、除外情報を返す。条件付き効果の証拠を自動認定する機能はない。適用用 candidate にも Config リセットを明記する。通常の editor での値と標準比較の基準値は異なる場合がある。
- frontier は共通割当の隣接点、path は Notable / Keystone までの最短経路。ユニークは部位カテゴリ別に全件または名前・カテゴリ・レベルで絞る。装備不能・要求不足は unevaluable、一部 mod 未対応は unsupported_mechanics を併記。ロール中央値50が既定。伸び順は指定軸の PoB 差分。Pareto の既知軸は CombinedDPS、TotalEHP、Speed。値が欠ける軸は比較から外す。価格・操作数・奇抜度は null。
- 探索は複数開始案を予備評価し、不足量と指定軸の順位、探索深さ、使用済み回数から次の探索元を決める。経路一括、末端の払い戻しと隣接点への付け替え、単点追加を試す。修復順は属性経路、指定された repair_gear、disclosed=true の明示降格。最終制約は既定の元素耐性75、要求、予算、進行等。進行不明を通さない。コンセプトごとの代表をフル再読込し、best_of_evaluated として返す。武器セットの新規配分は seed で指定できるが自動展開は共通点を対象とする。

## 受け入れ試験

[探索テスト](../tests/search.test.ts)、[既存契約とジュエル](../tests/service.test.ts)、[stdio](../tests/mcp.test.ts) を npm test で一括実行。

|条件|確認方法|
|---|---|
|9|単点と複数点の全返却案を別ビルドへ適用。主要指標と差分、原本不変を確認|
|10|指輪の指定2種とロール80、部位・カテゴリ指定、全件走査、未対応理由、価格 null と0標本を確認|
|11・12・33|2開始案、10評価、時間指定1 ms の再現モードで計数とフル検証を確認。通常キャッシュを温めた後もジョブID以外が一致|
|26|Spirit 不足に +35 Spirit のアミュレット、Int 不足で属性経路を試行後に指定した Fireball 14→1。進行不明は最終0件。試験用の最低耐性は0|
|27・28|Config、ロール、主グループのハッシュ差と、未検証条件を含む比較で基準値を水増ししないことを確認|
|ジョブ|二重開始・未完了・不明ID、途中読取、並行編集、revision_conflict、キャンセル、10 ms での時間打ち切り、RSS 再生成|

Phase 1C の前に、コンセプトの多様性の基準、条件の証拠を認定する手順、修復装備候補を供給する範囲を決める余地がある。今回はプロファイル生成、仮説生成、逆引き、市場連携、Web UI を含めていない。

最終実行は型検査成功、16件合格、失敗・スキップ0、228.44秒。内訳は1A既存8件、ジュエル1件、探索・ジョブ・RSS関連7件。指輪は通常38件と生成系1件を走査し、未対応分を明示した。
