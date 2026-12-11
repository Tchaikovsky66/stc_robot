# 桥接板固件

ESP32-WROOM-32 + PlatformIO + Arduino 框架（arduino-esp32 2.x，旧版 PCNT 驱动）。

- `include/pins.h`：引脚分配与常量（唯一来源）。
- `include/protocol.h`：协议编解码与自同步解析器，纯 C++，与 `../server/src/core/protocol.ts` 互认。
- `src/main.cpp`：三个 PCNT 单元数步，GPIO 中断记录输入边沿，屏幕 TXD 旁听，回送输出与 1 秒超时回各路“未触发”安全电平（0x82 帧下发）。
- `test/host_protocol.cpp`：电脑上用 g++ 运行的协议测试。

```
pio run                      # 编译检查
pio run -t upload            # 烧录
g++ -std=c++17 -Iinclude test/host_protocol.cpp -o /tmp/host_protocol && /tmp/host_protocol
```

接线和验收见 `../docs/bridge-wiring-checklist.md`。
