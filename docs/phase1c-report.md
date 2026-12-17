# Phase 1C 生成・仮説検証

2026-12-18 JST。Windows x64、Node 24、PoB2 v0.26.0、1.0 データ、コミット 3d6df1a6600976d50131baa5698e606f31e51db5。ビルドの正は引き続きサービス側にあり、計算は独立した Search Worker が実行する。装備はテンプレートとユーザー提供の範囲。価格、価格出典、使用率は null。

## 使い方

[入力定義](../packages/build-service/contracts.ts) と [回帰例](../tests/generation.test.ts) を参照。仕様書 §6 の名前に統一した。メカニクス検索2種は同期、仮説検証と生成は非同期。いずれも MCP stdio から利用できる。

1. build_search_mechanics に {"mechanic":"frenzy_charge","role":"consumer","sources":["skill"]} を渡す。返却された source と id を build_find_synergies に渡せば、同じ機構に言及する生成・消費・発動・頻度関連の記述をたどれる。
2. build_create または build_import で開始する。最終判定には progression が必要。ビルドを参照する下記の例では ID と revision を実際の値に置換する。
3. build_generate_start で候補を生成する。job_result に job_id と partial=true を指定すると途中の preliminary と検証済み candidates を区別して読める。job_cancel で中断する。生成中も build_stats 等は Interactive Worker で動く。
4. 仮説を比較するときは build_test_hypothesis を使い、job_result の evidence を読む。生成時の seeds にも hypothesis を付けられる。検証結果を見て編集した seeds と直前の job_id を continue_from に指定すると、同一リビジョン・同一プロファイル・同じ時間モードで継続できる。
5. 反映は結果の reference と採用した行の candidate を build_apply_candidate に渡す。生成中に編集していれば revision_conflict になる。手動の条件を除く標準 Config が候補にも明記される。

以下は生成の入力例。適用可能な装備、要求、耐性、進行を事前に満たすか、候補に修復装備を指定する。制約を満たせなければ候補は空になる。

```json
{
  "build_id":"ID","revision":1,"profile":"one_button",
  "constraints":{"mapping_buttons":1,"boss_buttons":2,"boss_only_groups":[2],"count_movement":false,"min_resist":75},
  "diversity":{"target_concepts":3,"max_per_concept":1,"min_concept_distance":0.1},
  "seeds":[{"candidate":{"skills":{"main":1,"groups":[{"gems":[{"name":"Fireball","level":1}]},{"gems":[{"name":"Ice Nova","level":1}]}]}}}],
  "rounds":2,"evaluations":50,"reproducible":true
}
```

比較例は通常ノード4739を取得できる Sorceress の Fireball を想定。with を省略すると candidate 適用後が比較元。両側の変更は同じ比較元に個別に適用する。自動加算や逐次変更はしない。

```json
{
  "build_id":"ID","revision":1,
  "candidate":{"tree":{"action":"add","nodes":[{"id":4739}]}},
  "hypothesis":{
    "hypothesis_id":"spell","interaction":"Spell damage and Fireball",
    "required_conditions":["Cast Fireball"],
    "comparisons":[{"label":"Spell Damage","kind":"skill","metric":"CombinedDPS","without":{"tree":{"action":"remove","nodes":[{"id":4739}]}}}]
  }
}
```

## データと検証の範囲

- 逆引きの分類版は effect-text-v1。索引キャッシュを v3 に更新した。英語の効果文と SkillType、ユニークの tags、ノード種別を使う。対象語は各種チャージ、Infusion、Mana、Spirit、Rage、Energy、状態異常など。[分類規則](../packages/data-index/mechanics.ts) は候補発見用であり、語句が共通でも因果関係は未証明。曖昧な役割や条件付き記述は unsupported_mechanics に明示する。全文の意味解析や全機構の網羅はしていない。
- [仮説検証](../packages/build-service/evidence.ts) では比較元と対照の PoB 出力を並べ、指定指標の差と相対差を返す。属性・Spirit・装備要求等の不足、PoB が実際に有効にした装備一覧から外れた部位を分ける。使用していない武器セットは無効装備に数えない。不足、無効装備、未対応 mod、入力不成立、指標欠損などで差を解釈できない場合は delta と contributes を null にする。
- supported は測定可能な差が正で観測閾値を超えた場合の分類。条件や混在結果がある場合は conditional、測定できた比較に正の寄与がなければ unsupported、判別不能なら inconclusive。実装上の「ほぼ同じ」は比較元絶対値の1%以内とした。基準値0で相対差は null。成立条件を認定したり、ランキングのバフに昇格させたりしない。最終解釈は呼び出し側が行う。
- [生成](../packages/build-service/generation.ts) は候補ごとに PoB 予備評価、制約確認、フル再読込、比較検証を行う。各ラウンドで1親から最大4変更を次へ渡す。Phase 1B の経路・払い戻し・属性・装備の提案を利用し、降格を自動提案しない。種省略時は既存の構成から開始し、スキル未指定時は Fireball、Ice Nova、Arc のレベル1を開始例にする。全武器・全クラスの自動選定は行わない。
- 通常100要求・30秒先着、再現時は回数のみ。総ラウンド上限5、1ジョブの既定2。継続は直前の完了ジョブから1回のみ可能で、累計要求数と残り実行時間を継承する。依頼者が検討している待ち時間は除く。evaluation_budget / time_budget / round_budget で打ち切る。途中の検証は pending_evidence に保持する。ジョブと結果の保存期間は Phase 1B と同じ。
- [多様性](../packages/build-service/profiles.ts) はクラス、アセンション、主スキル、ユニーク、キーストーン、防御、操作帯を比較する。防御は Armour と物理軽減、Evasion と回避率、Energy Shield の正値を使った有無の組み合わせ。異なる単位の大小は比較しない。操作帯は0、1、2、3以上。どちらかが unknown の軸を除き、異なる軸数を比較可能な軸数で割る。既定は距離0.1、3コンセプト、各1件。代表を先に出し、上限を上げた場合のみ同群の追加案を後に並べる。

## プロファイル

### one_button

有効な武器セット・グループ・ジェムについて、能動メイン、能動バフ等、呼び出し側の combo_actions を合算する。移動専用枠は count_movement で加算できる。主攻撃に指定した移動技は攻撃ボタンに含む。予約、Meta による発動、Triggered は除外する。boss_only_groups は1始まり。マップ、ボスは各1が既定。required_uniques は名前、excluded_keystones は ID で指定する。

マナ維持は主スキルの ManaRegenRecovery と ManaPerSecondCost を比較する。チャージやコンボの必要量、非マナ消費の収支を確認できない場合は unknown とし、維持未確認や不足を推薦しない。追加ボタンの使用頻度・瞬間消費、敵の行動、実際の移動操作の快適さは検証しない。UsableWhileMoving 以外の操作感は根拠がなければ unknown。

### eccentric

元素耐性の既定下限は75。DPS と EHP は指定値を優先し、省略時は元ビルドの基準値を採用する（最低1）。元の値が欠ける場合も最低1とし、候補側の欠損は最終判定を通さない。用途に応じて明示的な下限を指定する。

rarity は null。novelty は元ビルドとの既知の構成差で、実使用率を表さない。mechanical_dependency は比較元から核を外したときの正の相対寄与の最大値。閾値以下は0、測定不能なら null。ユニークやキーストーンの軸は寄与の観測なしに novelty を増やさない。この2軸を含む構成の違いは多様性の判定には使う。評価順は依存度、新規性、指定した性能軸の順。random.seed と候補配列 uniques / keystones / attributes による抽選を再現できる。

## イヴィセレートとインファーナルステップ

[比較用の入力](../tests/fixtures/infernal-comparisons.json) は build_test_hypothesis の hypothesis に渡せる。オロ有無を主スキル別に2件、Engage＋Greentusk、Infernal Step、併用の三者を3件、単体と Giant's Blood 二刀流、単体と武器セット切替を2件、計7件にした。

固定版には Eviscerate、Infernal Step、Engage と Giant's Blood（32349）がある。Oro's Sacrifice と Greentusk は同梱ユニークの名前で解決できず、unknown_unique を返す。第3セットの解放も別途必要。比較を表現できることまで確認し、実ビルドの成立、Frenzy の秒間供給、最大 Flame 時の自傷収支、二刀流の適法性やゲーム内操作感は未検証。代用品による性能推定はしていない。

## 受け入れ確認

|条件|試験内容|
|---|---|
|17|マップ1・ボス2、上限違反、移動、コンボ、予約・自動発動、マナ不足、チャージ不明、条件付き装備の扱い|
|18|耐性・EHP・DPSを個別に引き上げて除外。固定シードで再実行。Andvarius の火力寄与がない場合に依存度と新規性を加点しない|
|19|生成中に通常の build_stats が応答し、二重開始を job_already_running で拒否|
|20|生成前後でビルド全体と revision が一致。反映後だけ revision が進み、火力が再現|
|34|取得ノード有無、チャージ切替、属性不足、予算中断、未収録装備、7比較の表現を確認|
|35|Fireball 2案と Ice Nova 1案から別の主スキルの代表を各1件採用。unknown の軸は比較対象外|

試験の低レベルスキルや緩和した耐性下限は処理を分離して確認するための入力。実用ビルドの強さを保証するものではない。市場、装備最適化、strongest、Web UI、AIチャット、Oddsforge 連携は対象外。

最終の npm test は型検査成功、24件合格、失敗・スキップ0件、192.69秒。内訳は既存16件と [Phase 1C の8件](../tests/generation.test.ts)。Phase 1D 前には装備価格の公式な取得経路と欠測時の挙動、使用率データの出所、用途別の性能下限を決める余地がある。
