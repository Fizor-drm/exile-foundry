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
