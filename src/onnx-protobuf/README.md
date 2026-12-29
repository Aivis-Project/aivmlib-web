# ONNX protobuf

このディレクトリには、ONNX 公式の `onnx.proto` から `protobufjs-cli` で生成した ProtoBuf 定義を配置しています。

- `onnx.js`
- `onnx.d.ts`

## 生成元と手順

- `onnx.proto`: ONNX `1.24.0` (IR v14 / `IR_VERSION_2025_11_06` 以降)
- 生成ツール: `protobufjs-cli@1.1.3` (`pbjs` / `pbts`、protobufjs 7系互換)

```bash
pbjs -t static-module -w es6 --es6 -o onnx.js onnx.proto
pbts -o onnx.d.ts onnx.js
```

生成後、ライブラリのバンドル構成と TypeScript の ESM 設定に合わせるため次の2箇所を置換しています。

1. `onnx.js`: `import * as $protobuf from "protobufjs/minimal";` → `import $protobuf from 'protobufjs';`
2. `onnx.d.ts`: `import Long = require("long");` → `import Long from 'long';`
