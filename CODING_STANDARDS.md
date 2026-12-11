# 编码规范

代码审查时读取。这里只放需要判断的规则；能用测试或 CI 检查的问题交给检查。

## 测试替身对照固件

替代真实固件或设备的**测试替身**（例如 `simulator/server/test/support/synthetic-firmware.ts`），每个函数都注明它对应的固件位置（`file:line`）。和固件不一致的地方写 `// DEVIATION: <原因>`，包括替身补上了固件里缺的步骤、改了条件或顺序。

审查完成的标准：替身里的每个函数都对上了固件，或者带有 DEVIATION 说明；PR 描述里基于替身得出的结论都注明了这些 DEVIATION。
