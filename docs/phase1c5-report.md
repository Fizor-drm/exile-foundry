# Phase 1C.5 手動ユニークの検証

PoB2 v0.26.0（3d6df1a6600976d50131baa5698e606f31e51db5）、データ 1.0、Windows x64、Node 24。以下はユーザー提供の英語テキストと合成した検査用キャラクターによる結果。リーグ、価格、価格出典は null。入手可能性は未確認。

## 定義と保存

MCP の build_define_unique に text と任意の roll_policy を渡す。英語のゲーム内コピー形式で、Rarity: Unique、名前、ベース、効果行が必要。Item Class 行と区切り線は任意。コピーの Requirements 内の属性行は mod 扱いせず、実際の要求値は固定版のベースと PoB 再計算で検証する。未知のベースや誤った部位は装備時に拒否される。対象は固定版にベースがあるアイテム。詳細コピーの全表記、ローカライズされた文面、複数プロセスからの同時編集は未検証。

- MCP サーバーは .local/manual-uniques.json に原文と前提を保存し、起動時に読み直す。Git 管理外。同名・同内容の再登録は再利用する。異なる内容は definition_conflict で拒否する。変更する場合はサーバー停止中に保存ファイルの該当定義を更新する。既存ビルドとスナップショットには適用済みテキストが残る。
- build_search の kind=unique と build_unique_info で確認できる。解決順は同梱索引、手動定義。origin に manual または bundled を指定して選べる。手動定義の出典は user_provided。同梱索引自体は変更しない。既存の一括探索の母集合には追加しない。
- build_set_gear の kind=unique に名前を指定する。保存不要なら kind=manual と text でも装備できる。fixed は入力された固定値、median は提供者が中央値と宣言した固定値（50パーセンタイル）。いずれも数値の補間や再抽選はしない。異なる roll や variant は拒否。PoB コードの再取込時には値そのものを保持し、サービス独自の中央値宣言は復元しない。
- Grants Skill の名前を索引で照合し、不明なら unknown_gem。装備後は audit.granted_skills に PoB が実際に生成した付与グループを返す。build_set_skills のグループに granted_by と付与元スロットを指定し、先頭ジェムに付与名とレベルを指定する。付与元を失う場合は missing_granted_skill。付与グループと通常ジェムを二重に置かない。
- 暗黙・明示・エンチャント・ルーンの各行を PoB の解釈結果で区分。audit.parsed_mods、unsupported_mechanics と calculation_scope を確認する。未解釈行があれば parsed_mods_only。export も部分計算を明示する。最終生成の未対応 mod 制約は維持する。

登録後の入力例。各操作で最新の reference を付ける。

```json
[
  {"name":"build_set_gear","arguments":{"build_id":"ID","revision":1,"gear":{"Weapon 1":{"kind":"unique","name":"Oro's Sacrifice","origin":"manual"}}}},
  {"name":"build_set_skills","arguments":{"build_id":"ID","revision":2,"main":1,"groups":[{"granted_by":"Weapon 1","gems":[{"name":"Infernal Step","level":15}]}]}}
]
```

## 効果行とデスクトップ照合

[オロの生贄](../tests/fixtures/oro.txt) は Twilight Longsword、Lv54、Str62、Dex44。火ダメージ下限251・上限371と攻撃速度18%は指定範囲の中央。Infernal Step の付与レベルは検証用に15と仮定した。ユーザー確認の個体例は13〜19だが、出典間で異なるため付与レベルのロール幅は未確定。

|解釈|効果|
|---|---|
|済|Grants Skill: Level 15 Infernal Step|
|済|No Physical Damage|
|済|Adds 251 to 371 Fire Damage|
|済|18% increased Attack Speed|
|未対応|Bejewelled|
|未対応|Hits with this Weapon always Ignite targets that are on Full Life|
|未対応|Gain 12% of Damage as Extra Fire Damage per Sacrificial Flame|
|未対応|Gain 1 Frenzy Charge every 1 second while at maximum Sacrificial Flame|

[Greentusk](../tests/fixtures/greentusk.txt) は Sanctuary Sword、Lv10、Str11、Dex15。2026-12-18 の訂正値で再計算した。物理ダメージは下限8〜12の中央10、上限14〜20の中央17。攻撃速度は10〜15%の中央12.5%を切り上げて13%、Dexterity は10〜20の中央+15。Parried 延長は1〜2秒の中央を整数で取れないため、ベースの implicit と同じ+1秒を1回だけ採用した。オフハンドの片手剣に共通する Grants Skill: Parry は固有 mod として追加しない。端数のある中央値を丸めた固定値なので roll_policy は fixed、分位は null とする。

ロール幅の出典（ユーザー確認日 2026-12-18）は [Mobalytics 武器](https://mobalytics.gg/poe-2/database/weapons)、[Mobalytics 両手剣](https://mobalytics.gg/poe-2/database/two-handed-swords)、[PoE2Fun Greentusk](https://poe2fun.com/unique/Greentusk)、[PoE Caddy Oro’s Sacrifice](https://poecaddy.com/economy/conquerors-of-wraeclast/unique-weapons/oros-sacrifice)。

|解釈|効果|
|---|---|
|済|Adds 10 to 17 Physical Damage|
|済|13% increased Attack Speed|
|済|+15 to Dexterity|
|未対応|Parried lasts for an additional +1 second|
|未対応|Engage applies Parried on Hit while in Off-hand|
|未対応|Hits do not remove the Parried Debuff while in your Main Hand|
|未対応|All Hits count as Consuming the Parried Debuff while in your Main Hand|

[実行スクリプト](../tests/manual-run.ts) は node tests/manual-run.ts でコードと比較記録を生成する。事前に .local/desktop を用意する。独立したデスクトップコピーで [ハーネス](../tests/desktop.lua) の入出力を oro.code / verified-oro.xml と greentusk.code / verified-greentusk.xml に置換してそれぞれ実行し、Import タブから再保存した。通常のテストはこの固定された再保存結果と比較する。

|装備・主スキル|TotalDPS|TotalEHP|Life|照合結果|
|---|---:|---:|---:|---|
|[オロ＋付与 Infernal Step 15](../tests/fixtures/desktop-oro.xml)|404.71599|1571.921182266|1586|113項目差0|
|[Greentusk＋Eviscerate 1](../tests/fixtures/desktop-greentusk.xml)|10.54725|1571.921182266|1586|114項目差0|

デスクトップの Infernal Step は CombinedAvg を保存するため、両装備共通の TotalDPS を記載。異なる主スキルの優劣は判定しない。装備本文・付与元・レベル・全 PlayerStat を照合。許容誤差1%、期待値0は完全一致。未対応行もアイテム本文に残る。

## 7比較の実行

[宣言](../tests/fixtures/infernal-comparisons.json) と [HypothesisEvidence 全文](phase1c5-evidence.json)。基準を含む10要求、キャッシュヒット5回。Lv95 Warrior、Act 1、報酬なし、baseline。要求不足を分離する検査用テンプレートとして Twig Circlet に Str+200、Dex+150、Int+50 を設定した。実在の装備構成としては扱わない。

前回の Greentusk の手袋指定を Weapon 2 に修正。Engage 側の主手は追加 mod のない Sanctuary Sword。両剣の併用は Giant's Blood（32349）を取得。オロなしの対照では武器なしによるスキル無効化を避けるため同ベースの追加 mod なし Twilight Longsword を使用した。Infernal Step はオロに紐付け、対照に通常ジェムで代用しない。

|比較（左 / 右）|左|右|部分差（左−右）|
|---|---:|---:|---:|
|Eviscerate、オロ / 同ベース|443.35|22.28|+421.07|
|付与 Infernal Step、オロ / 同ベース|404.72|付与元なし|判定不能|
|Engage＋Greentusk / Infernal Step|7.49|443.35|−435.85|
|併用 / Infernal Step|240.29|443.35|−203.06|
|併用 / Engage＋Greentusk|240.29|7.49|+232.79|
|Giant's Blood オロ二刀流 / オロ単体|443.35|443.35|0.00|
|第3武器セット利用 / オロ単体|未解放|443.35|判定不能|

2行目は TotalDPS、他は Eviscerate の CombinedDPS。小数第2位表示。5件の partial_delta は PoB が扱えた範囲の差。武器、キーストーン、経路も変わるため Frenzy 供給量や実戦の回転率の差を表さない。残り2件は missing_granted_skill と weapon_set_locked。第3セットには AdditionalWeaponSet が必要。全7件の delta と contributes は null、全体は inconclusive。

ConfigOptions.lua の useFrenzyCharges、overrideFrenzyCharges、conditionGainedFrenzyChargeRecently、conditionParriedRecently は使用・保有数・直近イベントの仮定を置ける。今回の比較でこれらを強制していない。最大 Sacrificial Flame の維持、秒間自傷収支、Frenzy 毎秒生成と消費の収支、武器の持ち手による Parried の付与・消費は再現できない。各比較の unverified_conditions、reasons に config_unverified と未検証範囲を記録した。未対応効果や価格を推測していない。

Phase 1D 前には手動定義の更新・履歴管理の方針と、同梱データ更新時に再照合する手順を決める余地がある。市場や strongest の実装は含めていない。

訂正前の npm test は型検査成功、既存24件と追加4件の計28件合格、失敗・スキップ0件、131.66秒。[追加試験](../tests/manual.test.ts) では保存・再読込、同名優先順位、未知スキル拒否、各剣の全効果行とデスクトップ再保存値、7比較の記録を照合した。別途 stdio の MCP クライアントから両定義を登録し、サーバー再起動後も名前で取得できた。

訂正後は node tests/manual-run.ts で7比較を再実行し、Greentusk のデスクトップ再保存 XML を更新した。node --test tests/manual.test.ts は4件合格、失敗・スキップ0件。
