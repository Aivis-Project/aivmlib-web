# AGENTS.md

ブラウザおよび Node.js 環境で Aivis Voice Model ファイル (`.aivm` / `.aivmx`) のメタデータ生成・検証・読み書きを行う TypeScript ライブラリ (`aivmlib-web`)。

## 開発環境とコマンド

パッケージマネージャは **Yarn**、テストランナーは **Vitest** を使用する (Node.js 20 以上)。

```bash
yarn install   # 依存関係のインストール
yarn build     # Vite によるビルドと型定義 (.d.ts) の生成
yarn lint      # ESLint によるコードチェック・自動修正
yarn test      # Vitest によるテスト実行
```

## コーディングルール

- リンタは ESLint (`.eslintrc.json`) に従い、インデントは 4 スペース、文字列リテラルはシングルクオートを使用する
- パスエイリアス `@/` は `src/` を指す (`vite.config.ts`・`tsconfig.json`)
- コメントは日本語で記述する
- コードを変更したら `yarn lint`・`yarn test`・`yarn build` を実行してエラーがないことを確認する

## プロジェクト構造

```text
src/
  index.ts                        # 公開 API (`Aivmlib` クラスおよびスキーマのエクスポート)
  onnx-protobuf/                  # ONNX Protobuf の生成済み定義
  schemas/
    aivm-manifest.ts              # AIVM マニフェスト・メタデータの Zod スキーマ定義
    aivm-manifest-constants.ts    # デフォルトアイコン等の定数
    style-bert-vits2.ts           # Style-Bert-VITS2 ハイパーパラメータの Zod スキーマ定義
tests/                            # Vitest テスト
```

## 設計上の重要な前提

- `StyleBertVITS2HyperParametersSchema` および配下の `z.object(...)` には `.passthrough()` を設定している。既知フィールドの型検証は維持しつつ、学習フレームワーク側で追加された未知のハイパーパラメータは切り捨てずにそのまま保持する
- `aivmlib` (Python 版) とスキーマ・バリデーション仕様を揃えること。スキーマやメタデータ仕様を変更する際は、両リポジトリの整合性を確認する
- `vite-plugin-dts` の対象は `src/` に限定しており、`tests/` はビルド成果物 (`dist/`) に含めない
- このリポジトリは公開 OSS である。コード・コメント・テスト・コミットメッセージに非公開リポジトリの情報や実モデル固有の固有名詞を含めず、テストには最小の合成データを使用する
