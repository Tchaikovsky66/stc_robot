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

## 联调验收：迪文屏模拟器 MCP

验证屏幕相关的验收项（例如 #11「接入旁听时屏幕照常工作」）时，用已注册的迪文屏模拟器 MCP（`mcp__dwin-simulator__*`）代替真屏：

1. `load_dwin_set` 载入 `dwin_project/2025机械手DW-1.0C/DWIN_SET` 的绝对路径。
2. `connect_serial` 连接单片机屏幕串口，波特率 57600；`get_serial_status` 确认已连接。
3. 跑固件，同时打开模拟器网页。对照 `get_current_page`（屏幕当前页）和网页步骤栏的页号；对照 `read_vp`（0x0024 当前 X 位置、0x0025 当前 Y 位置、0x000B 当前脉冲数）和网页显示的变量。`read_events` 可读屏幕事件流。

两边页号和变量一致，并且屏幕照常响应，就说明旁听没有干扰屏幕。

## 几何来源

现场布局的默认尺寸是从固件参数和 CAD 推断的，已经错过一次（X 右限位应为 40mm）。CAD 原图 `机械手资料/机械手第2次加工1.dwg` 是 DWG 格式，agent 读不了。需要人工把它导出成 PDF 或 DXF 放到同一目录；导出前，涉及尺寸的改动请标明是推断值。
