// 桥接板传输层：把“打开串口”抽象成 open()，负责重连。核心与协议都不知道串口的存在。
export interface RawPort {
  /** 由传输层赋值：收到字节时调用 */
  onData: (bytes: Uint8Array) => void;
  /** 由传输层赋值：串口关闭或出错时调用 */
  onClose: () => void;
  write(bytes: Uint8Array): void;
  close(): void;
}

export interface BridgeLinkOptions {
  open: () => Promise<RawPort>;
  retryMs: number;
  onStatus: (up: boolean) => void;
  onBytes: (bytes: Uint8Array) => void;
}

export interface BridgeLink {
  write(bytes: Uint8Array): void;
  close(): void;
}

export function createBridgeLink(opts: BridgeLinkOptions): BridgeLink {
  let port: RawPort | undefined;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => { if (!closed) timer = setTimeout(attempt, opts.retryMs); };
  const attempt = async () => {
    let p: RawPort;
    try { p = await opts.open(); } catch { schedule(); return; }
    if (closed) { p.close(); return; }
    port = p;
    p.onData = (b) => { if (port === p) opts.onBytes(b); };
    p.onClose = () => {
      if (port !== p) return;
      port = undefined;
      opts.onStatus(false);
      schedule();
    };
    opts.onStatus(true);
  };
  void attempt();

  return {
    write(bytes) { try { port?.write(bytes); } catch { /* 写失败等 onClose */ } },
    close() { closed = true; clearTimeout(timer); const p = port; port = undefined; p?.close(); },
  };
}
