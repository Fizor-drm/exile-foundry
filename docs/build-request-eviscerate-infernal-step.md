# ビルド依頼：Eviscerate × Infernal Step（Fizor 実使用）

2026-12-17 Fizor 提示。MCP 完成後に実際に作らせる最初の実使用ビルド。
生成プロファイルとしては `one_button` 寄りの高速マッピング型として扱い、
生成品質ベンチマークの実用ビルド例も兼ねる。

## 依頼内容

- 核スキル1：**Eviscerate**
  Frenzy Charge を消費して敵間をテレポートしながら斬る。
  使用中は Frenzy Charge を得られない。1チャージあたり3回打撃、
  敵の格で追加打撃、打撃ごとにダメージ増加。
- 核スキル2：**Infernal Step**
  ユニーク両手剣 **Oro's Sacrifice** が付与するスキル
  （付与レベルはロールで13〜18）。テレポート打撃のたびに
  Sacrificial Flame が増え、Flame ごとに火ダメージを受ける
  （1スタックあたり400火ダメージ）。
  Flame ごとにダメージと追加打撃が増える。
- クラス／アセンション：Duelist / Master at Arms を想定
  （武器セット複数運用が前提になるため）。

## 狙う相互作用（仮説）

1. Infernal Step を繰り返して Sacrificial Flame を最大まで溜めると、
   Oro's Sacrifice の効果で毎秒 Frenzy Charge を得られる。
2. その Frenzy Charge を Eviscerate で消費する。
3. つまり Infernal Step 自体が移動・殲滅・Frenzy 供給を兼ね、
   Engage＋Greentusk への依存を減らせる可能性がある。
   操作は「Infernal Step → Eviscerate」の2ボタン、
   できればそれに近い操作量を目指す。
4. Flame ごとの「ダメージの12%を火ダメージとして追加」も
   Eviscerate 側に乗るか検証する。

## 制約（Fizor のプレイスタイル）

- 高速マッピング優先。コンボ手順は増やさない
  （ボス用に手順が増える場合は、その内訳を明示する）
- 受動的な召喚／見守り系は使わない
- 脆くてよく死ぬ形は避ける。特に Infernal Step の自傷
  （Flame ごとの火ダメージ）を持続回復で相殺できること。
  火耐性、Armour の火ダメージ適用、Recoup、Leech、Regen の
  どれで受けるかを候補ごとに明示する
- 耐性は元素75%を基本とし、Chaos 耐性の扱いも明示する
- 価格は市場能力の範囲外のため主張しない。
  核ユニーク（Oro's Sacrifice、必要なら Greentusk）は
  ロール前提を明示し、入手可否は Fizor 確認とする

## MCP に検証させる比較（HypothesisEvidence）

- Oro's Sacrifice あり／なし（同条件）での
  Eviscerate と Infernal Step の再計算値
- Frenzy 供給の比較：
  Engage＋Greentusk 経由 vs Infernal Step（最大 Flame）経由 vs 併用。
  Eviscerate の回転率に必要な供給速度を満たすか
- 武器構成の比較：Oro's Sacrifice 単体、
  Giant's Blood で両手剣二刀流、武器セット切替
  （Eviscerate 用セット／Engage 用セット／Infernal Step 用セット）
- 自傷の持続可能性：Flame 最大維持時の秒間自傷量と
  回復量の差し引き。PoB2 で表現できない部分は未検証として明示する
- 物理スケーリングとの不整合：Oro's Sacrifice は物理ダメージなし・
  火ダメージ武器のため、物理前提のノード／Leech／出血が
  無駄になっていないか audit する

## 未確認事項（Fizor 確認待ち）

- 現在のレベルと、想定する完成レベル帯
- Oro's Sacrifice は未所有（2026-12-18 Fizor確認）。購入前提。
  価格目安は2026-12-17時点で約3 chaos／約30〜38 ex、出品約5,400件と豊富
  （poecaddy／poeoverlay、購入直前に再確認）
- 予算感（Greentusk の所有状況は未確認）
- Giant's Blood 二刀流や武器セット切替の操作感は許容できるか
- ボス火力とマッピング速度のどちらを優先するか

## 参考（2026-12-17 確認）

- FGKorbyn21 の Eviscerate Master-at-Arms ビルドは
  Oro's Sacrifice（Infernal Step Lv18）と Greentusk を
  武器セットに組み込んでいる実例がある
- Oro's Sacrifice：Twilight Longsword、要求 Lv54 / Str62 / Dex44、
  物理ダメージなし、火ダメージ追加、Flame ごとに
  ダメージの12%を火ダメージとして追加、最大 Flame で
  毎秒 Frenzy Charge 1個

## Oro's Sacrifice の火力と価格についての注意（2026-12-18 調査）

- 武器DPSは405〜515で、高級レア両手剣と比べると低め。
  クリティカル率5%でクリティカルスケーリングも弱く、
  物理ダメージがないため物理前提の伸ばし方と相性が悪い。
  Infernal Step 自体のスケーリングも Flicker Strike より弱いと
  評価されている。自傷も敬遠要因。
- 価格が安い理由は火力の低さだけではなく、出品約5,400件という
  供給の多さと、使うビルドが限られるニッチさも大きい。
  安い個体は Infernal Step 付与レベル（13〜18）や火ダメージの
  ロールが低い可能性が高いため、購入時はロール確認が必須。
- このビルドでの価値は武器DPSそのものより、
  テレポート＋Frenzy供給という仕組み側にある。
  Eviscerate の主火力は別武器セットや Giant's Blood の
  もう一方の剣で担う構成も比較対象にする。

## 日本語正式名（2026-12-18 確認）

- Oro's Sacrifice：**オロの生贄**（ベース：黄昏のロングソード）
- Infernal Step：**インファーナルステップ**
- Sacrificial Flame：**生贄の炎**
- Eviscerate：**イヴィセレート**
