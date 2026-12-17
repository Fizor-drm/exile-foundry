# Phase 1C.5 追補プロンプト（未収録ユニークの手動定義）

Phase 1C の完了報告で、固定版 PoB2 v0.26.0 の同梱
ユニーク索引に Oro's Sacrifice と Greentusk が無く
`unknown_unique` になることが分かりました。
これは Phase 0 で確認した「剣カテゴリのユニークが0件」
というデータ欠落そのもので、1.0 新規の剣ユニーク全般に
及ぶ問題です。PoB2 の次版を待たずに進めるため、
以下の追補を実装してください。Phase 1D 以降の範囲
（市場・strongest・Web UI 等）は実装しないでください。
push・GitHub リポジトリ作成も行わないでください。

## 1. アイテムテキストによるユニーク手動定義

- 同梱索引で解決できないユニークを、アイテムテキスト
  （ゲーム内コピー形式）で定義して装備できるようにする。
  出典は `user_provided` とし、価格は `null` のまま
- 定義は再利用できる形で保存し、名前で参照できるようにする。
  ロール前提（中央値・指定値）を明示する
- PoB2 が解釈できない mod は黙って落とさず、
  `unsupported_mechanics` として列挙する。
  解釈できた mod だけで計算した場合はその旨を明示する
- 付与スキル（Grants Skill）がジェムデータに存在する場合は
  スキルとして使えるようにする。存在しない場合は
  明示エラーにする
- 同梱索引に同名ユニークが将来追加された場合は、
  どちらを正とするか（既定は同梱索引）を明示し、
  手動定義が使われた場合は出典で区別できるようにする

## 2. オロの生贄と Greentusk の定義フィクスチャ

以下の実在 mod で定義し、装備・再計算・デスクトップ
再読込の往復を確認する。ロールは中央値付近の固定値とし、
前提を記録する。

Oro's Sacrifice（Twilight Longsword、Lv54、Str62 / Dex44）:

- Grants Skill: Level 15 Infernal Step（Lv15は検証用の仮定。実際のロール幅は未確定）
- Bejewelled
- No Physical Damage
- Adds 251 to 371 Fire Damage（範囲 234–268 〜 332–410 の中央付近）
- 18% increased Attack Speed（範囲 14–22%）
- Hits with this Weapon always Ignite targets that are on Full Life
- Gain 12% of Damage as Extra Fire Damage per Sacrificial Flame
- Gain 1 Frenzy Charge every 1 second while at maximum Sacrificial Flame

Greentusk（Sanctuary Sword、Lv10、Str11 / Dex15）:

- Parried lasts for an additional +1 second（1〜2秒のうち+1秒を採用。Parry は固有 mod として追加しない）
- Adds 10 to 17 Physical Damage
- 13% increased Attack Speed（10〜15%の中央12.5%を切り上げ）
- +15 to Dexterity
- Engage applies Parried on Hit while in Off-hand
- Hits do not remove the Parried Debuff while in your Main Hand
- All Hits count as Consuming the Parried Debuff while in your Main Hand

Sacrificial Flame のスタック数や Frenzy 生成のような
PoB2 がモデル化していない条件は、Config で表現できる
範囲とできない範囲を切り分け、できないものは
未検証として明示する。推測で数値化しない。

## 3. イヴィセレート × インファーナルステップの比較実行

`tests/fixtures/infernal-comparisons.json` の7比較を、
手動定義した2ユニークを使って実際に実行できるようにする。

- 実行できた比較は `HypothesisEvidence` として結果を残す
- 実行できない比較は、理由（未対応 mod、Config 表現不可、
  第3武器セット未解放等）を分けて返す
- 実ビルドの生成そのものは必須ではない。
  比較が回ることと、回らない理由が正確に分かることが目的

## 受け入れ確認

- 手動定義ユニークの装備・再計算・export・
  デスクトップ再読込で主要指標が一致する（相対誤差1%以内）
- 未対応 mod が列挙され、黙って落ちていない
- 7比較のうち実行可能なものが実行でき、
  不可能なものは理由付きで返る
- Phase 1A〜1C の回帰テストがすべて合格し続ける

## 不変条件（継続）

- PoB2 本体を変更しない。手動定義はサービス側のデータとして持つ
- 性能値は PoB2 再計算のみ。未対応 mod の効果を
  推測で補わない
- 価格不明は `null`。入手可能性を主張しない
- コミットは意味のある単位に分ける。push はしない

## 完了報告に含めること

- 手動定義の仕組みと、解釈できた／できなかった mod の一覧
- 7比較の実行結果と、実行できなかったものの理由
- テスト件数と合否、回帰結果
- Phase 1D 前に決めること（あれば）
- コミット状況

## 補足：PoB2 上流の状況（2026-12-18 確認）

- 最新 main（01b8050、2026-12-17）でも
  `src/Data/Uniques/sword.lua` は空で未修正。
  ピン留め版 v0.26.0 から10コミット進んでいるが、
  ユニークデータの追加は含まれていない
- 未マージPR #2756「Add 48 new 1.0 unique items」に
  Oro's Sacrifice と Greentusk の両方が含まれるが、
  mergeable=false で 2026-12-14 から更新なし
- 未マージPR #2882 は Greentusk のみ追加で
  mergeable=true、2026-12-17 更新
- 上流がマージされたら、ピン留め版の更新と
  手動定義の優先順位（既定は同梱索引）で吸収する。
  それまでは本追補の手動定義で進める
