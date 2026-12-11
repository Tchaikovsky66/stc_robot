# 模拟器

硬件在环网页模拟器（见 ADR-0001、issue #3）。

- `server/`：Node.js + TypeScript。`src/core/` 是纯模拟核心（Seam 1，时间只来自输入时间戳）；`src/server.ts` 是 HTTP + WebSocket 边缘。
- `web/`：TypeScript + SVG，无框架。`npm run build:web` 编译到 `web/public/dist`。
- `bridge-firmware/`：桥接板固件（PlatformIO + Arduino，ESP32）。接线与验收清单：`docs/bridge-wiring-checklist.md`。

```
npm install
npm test            # 核心与服务端测试（node:test，无需硬件）
npx playwright install chromium && npm run test:e2e
BRIDGE_PORT=/dev/cu.usbserial-xxxx npm start   # 连接桥接板（不设则为手动模式）；BRIDGE_BAUD 默认 921600
npm start           # 默认 http://localhost:8080，监听局域网；PORT/HOST/DATA_DIR 可覆盖
```

## 录制与回放

- 网页“离线”标签页：开始/停止录制，文件落在 `DATA_DIR/recordings/*.jsonl`；载入后可播放、暂停、调速、拖动进度。
- 以回放模式启动：`REPLAY_FILE=fixtures/replay-sample.jsonl npm start`。
- 固定样例由 `node fixtures/make-sample.ts` 生成（Playwright 使用）。
- 文件格式：JSON Lines；首行为头（format、version、录制开始时的现场布局），其后每行一条核心输入（服务端时间戳 `t` ms，上行字节为 base64，另含用户操作）。
