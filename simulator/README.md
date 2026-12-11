# 模拟器

硬件在环网页模拟器（见 ADR-0001、issue #3）。

- `server/`：Node.js + TypeScript。`src/core/` 是纯模拟核心（Seam 1，时间只来自输入时间戳）；`src/server.ts` 是 HTTP + WebSocket 边缘。
- `web/`：TypeScript + SVG，无框架。`npm run build:web` 编译到 `web/public/dist`。
- `bridge-firmware/`：桥接板固件（占位，见 #5）。

```
npm install
npm test            # 核心与服务端测试（node:test，无需硬件）
npx playwright install chromium && npm run test:e2e
npm start           # 默认 http://localhost:8080，监听局域网；PORT/HOST/DATA_DIR 可覆盖
```
