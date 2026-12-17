# Phase 1D　価格帳と予算付き探索

2026-12-18。Node 24、PoB2 v0.26.0（3d6df1a6600976d50131baa5698e606f31e51db5）。性能値は Search Worker で再計算した。例の価格とテンプレートはテスト入力であり、販売価格、入手性、クラフト可能性は確認していない。

## 価格帳と出典（§13・15）

市場能力は price_estimates=false、live_listings=false、currency_exchange=true、manual_item_import=true のまま。MCP は .local/price-book.json に保存する。単一プロセス用で、書き込みは一時ファイルからの置換。利用者が登録した価格を同じユーザーのジョブで使う。リーグ別の価格帳分割は行わない。リーグを切り替えるときは対応する価格を登録し直す。

1. build_price_register に次の入力を渡す。kind は template または unique（既定）。item はそれぞれ template_id または正確なユニーク名。同じ組の再登録は現在値を置換する。ロール別の価格差は推定しない。金額は正数、source は空白不可、samples は正の整数。registered_at は時差付き ISO 8601 で、省略時は登録時刻。未来は拒否する。

```json
{"kind":"template","item":"basic","amount":7,"currency":"ex","source":"user_provided","samples":3,"registered_at":"2026-12-18T00:00:00Z"}
```

2. build_price_check に `{"kind":"template","item":"basic"}` を渡した場合の有効期間内の応答抜粋。

```json
{"price":7,"currency":"ex","source":"user_provided","samples":3,"registered_at":"2026-12-18T00:00:00Z","conversion":null,"warnings":[]}
```

3. 未登録なら market_unavailable と context.price=null。登録済みで3件未満は price_sample_insufficient、7日超は stale_price を warnings に入れ、price と original_amount は null。7日ちょうどは有効。閾値は [pricePolicy](../packages/build-service/market.ts) に集約し PriceBook の第2引数で変更可能。登録出典は利用者の申告。個々の観測値を収集しないため、分位点は quantiles=null とする。価格帳登録は装備の出典を変更しない。手動定義そのものの price は引き続き null。

### 通貨換算

[GGG API Reference の Currency Exchange](https://www.pathofexile.com/developer/docs/reference#currencyexchange) を2026-12-18に確認。build_exchange_next に空オブジェクトを渡した場合だけ公式 PoE2 エンドポイントを1回読む。初回は最古の1時間、次回以降は保存した next_change_id のみを使う。at_end なら次の正時まで待つ。自動巡回や自動再試行は行わない。429 は market_rate_limited で retry_after を秒単位で返す。ヘッダーが読めない場合は null。テストでは HTTP 応答を注入し、32秒の指示と要求1回を確認した。実サーバーへの取得試験は行っていない。

最新の取得ページだけを保存。照会の league（ジョブではビルドの league）が一致し、登録通貨と要求 currency が market_pair の内部IDに一致する場合、換算先取引量 ÷ 換算元取引量を使う。conversion に公式URL、開始・終了UTC、方向、両取引量、レートを返す。直接ペアなし、取引量なし、7日超の履歴は換算不能。ex などの略称を内部IDに自動変換しない。履歴の最初から直近までの追跡には多数の明示操作が必要になるため、当面は同一通貨での登録を推奨する。

## 予算付きジョブ（§14・16・32）

進行状況を指定してビルドを作り、メインスキルを設定する。build_optimize_gear の入力例。build_id と revision は直前の reference に置き換える。

```json
{
  "build_id":"example","revision":2,
  "equipment_budget":{"amount":10,"currency":"ex"},
  "gear_options":{"Helmet":[
    {"kind":"template","template_id":"basic","base":"Twig Circlet","mods":["+75% to all Elemental Resistances","+20 to maximum Life"]}
  ]},
  "constraints":{"min_resist":75},"reproducible":true
}
```

build_generate_start には同じ入力に profile=strongest と subprofile を追加する。明示的な無制限は `{"unlimited":true,"currency":"ex"}`。seeds で複数のビルド案も渡せる。予算帯またはサブプロファイルの省略は invalid_input。job_result で読み、反映は元の revision と candidate を build_apply_candidate に渡す。

- gear_options は利用者が用意した部位別候補。手動定義は名前指定または明示した種だけで使う。指定されていない装備も積算対象。手動レアは template_id で価格帳と対応させる。同じテンプレートIDは同一内容を指すよう管理する。装備の内容と価格の妥当性は登録者の責任。XML 再取込後はサービス独自のIDが残らないため必要に応じて再指定する。
- 同じ価格エントリまたは inventory_id の再利用は duplicate_item。実在庫は ID 欠落でも予算未検証。全装備なし、価格不明、換算不能は総額 null。金額上限は十進数と取引量の整数比で比較する。availability は null。装備出典は details.pricing.slots[].source、価格出典はその quote.source に保持。live_listing と market_estimate を取得する機能はない。
- 部位ごとに交換を再計算し、重複・予算違反、未確認価格、無効装備、属性・Spirit 等の不足、元素耐性不足、性能下限違反を優先して減らす。改善が止まるか部位数+1周で終了。最後にフルリロードで再検証する。局所的な改善を選ぶため、複数部位の同時変更で初めて成立する解を見逃し得る。best_of_evaluated の範囲に限る。
- 既定の下限は元素耐性75、DPS・EHPは同じ標準シナリオの元ビルド実測。constraints.min_resist / min_dps / min_ehp で変更できる。limits と limit_basis に明記。元の値が不明で指定もなければ判定不能。進行不明・属性不足・Spirit超過は最終候補に残さない。
- 予算確認済みだけが candidates に入る。価格不明だけの場合 strongest は candidates=[]、budget_verified=false、price_warning=price_unknown とし、性能検証済みの案を unverified に分ける。無制限でも同様。最適化では価格不明を unevaluable に記録する。preliminary は検証前。部分計算は既定で除外し、strongest の allow_partial=true の場合だけ parsed_mods_only と未対応行を残して推薦できる。
- 100評価・通常30秒の先着、再現時は評価数のみ。途中取得、取消、同時1件、最大5ラウンド、継続時の累計上限は従来どおり。continue_from は同じ予算帯・サブプロファイルを要求し、最初の価格帳・判定時刻・手動定義を引き継ぐ。価格変更を使う場合は新規ジョブにする。

### PoB2 実測例

[回帰テスト](../tests/market.test.ts) の Lv85 Sorceress、Fireball Lv1、Act 1、報酬なし、再現モード。手動レアの指輪 loop（3 ex）を装備した状態から兜 basic（7 ex）と attack（60 ex）を試した。10 ex 上限で basic を選び、計10 ex、CombinedDPS 9.8103、TotalEHP 2178.14。訪問8、実再計算4。両部位の出典は user_provided と template。

strongest は指輪なし、3種類の兜を種に1ラウンド。基準は各行のシナリオ内で評価する。異なるシナリオ間の DPS は直接比較しない。

| サブプロファイル | 上限 ex | 推薦 | 合計 ex | CombinedDPS | TotalEHP | 再計算 |
|---|---:|---|---:|---:|---:|---:|
| balanced | 10 | basic | 7 | 9.8103 | 2178.14 | 5 |
| balanced | 100 | attack | 60 | 17.3936 | 2137.79 | 7 |
| mapper | 100 | attack | 60 | 17.3936 | 2137.79 | 7 |
| bosser | 100 | attack | 60 | 8.6972 | 2050.40 | 7 |
| survivability | 無制限 | defence | 40 | 9.8103 | 2541.34 | 7 |
| budget_efficiency | 100 | basic | 7 | 9.8103 | 2178.14 | 7 |

Pareto 非劣解から次の優先順で選び、DiversityPolicy を適用する。details.recommendation に軸の実測値と優先順を返す。欠けた軸を推定せず、双方で比較できる軸を順に使う。同順位なら低価格を優先する。

- balanced は CombinedDPS、EHP、動作速度。装備最適化は objective を先頭に置く。
- mapper は mapping で移動速度補正、範囲半径、動作速度、DPS。周回時間の実測はない。
- bosser は boss_sustained の Pinnacle 条件で DPS、動作速度、EHP。戦闘中の稼働率は推定しない。
- survivability は物理最大被弾、ライフ再生、EHP。
- budget_efficiency は DPS/総額、EHP/総額、DPS。使用率の提供元は未定で、UsageProvider の契約のみ用意し rarity は null。

## 手動定義の更新と PoB2 更新時の照合

1. build_define_unique の異内容再登録は definition_conflict。同名の更新は build_replace_unique に name、全文 text、必要なら roll_policy を渡す。build_unique_history に name を渡すと changed_at、before、after が読める。旧配列形式も起動時に読み込み、保存時に current と history をまとめて書く。置換前に返した名前参照候補は定義ハッシュが違えば反映を拒否する。
2. ピン更新前に手動定義ファイルをバックアップして旧コミットとともに保管する。更新後は新コミットの索引を生成し、current の各名前で build_search（kind=unique）を行い完全一致を探す。同梱に同名があれば build_unique_info を origin=bundled と manual で取得する。同梱に複数ある場合はカテゴリ付きIDで区別する。
3. 同じスナップショットを復元しながら、同じ部位に各版を build_set_gear で設定。バリアント、指定ロール、付与スキル、ベース、raw の追加・削除行、build_audit の parsed_mods と unsupported_mechanics の差分をコミット・名前・部位ごとに照合レポートへ記録する。装備に失敗したら構造化エラーを記録する。既定は同梱優先。手動版は origin=manual で選べ、自動置換しない。


## 検証と次の判断

npm test で型検査と全35件が合格（既存28件、新規7件、スキップ0件、テスト実行191.35秒）。標本不足の警告名を仕様書に合わせ、分位点が不明なことを明示した後も、型検査と新規7件を再実行して合格した。

[Phase 1D テスト](../tests/market.test.ts) の7件で次を確認した。

| 条件 | 検証内容 |
|---|---|
| 13 | 保存後の再読込、名前空間、7日境界、標本不足、不正登録、出典 |
| 14 | 2部位で元素耐性75を満たす修復、下限の上書き、3評価での打ち切り、既存装備を含む合計額 |
| 15 | 模擬429に対する1回だけの要求、リーグ一致時の換算、履歴取得前のスナップショット分離 |
| 16 | 必須項目の拒否、5種類の優先順と予算帯、価格不明時の別枠、部分計算の明示許可 |
| 32 | 十進額の境界、実在庫ID欠落、同じ在庫IDと同じ価格エントリそれぞれの重複、継続時の価格固定 |
| 手動定義 | 異内容再登録の拒否、置換履歴の再読込、古い候補の反映拒否 |

Phase 2 前に、価格帳と手動定義の利用者別・リーグ別の分離、テンプレートIDを発行・更新する主体、公式の履歴カーソルを引き継ぐ運用を決める。現在はローカル単一利用者がIDと出典を管理する。同一品に別名や別IDを付けた場合の同一性は外部在庫の裏取りなしには保証できない。
