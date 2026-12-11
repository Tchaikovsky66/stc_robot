// 真实串口适配（serialport）。只在运行时由 main.ts 引入，测试使用假 RawPort。
import { SerialPort } from 'serialport';
import type { RawPort } from './bridge-link.ts';

export function openSerial(path: string, baudRate: number): Promise<RawPort> {
  return new Promise((resolve, reject) => {
    const sp = new SerialPort({ path, baudRate, autoOpen: false });
    const port: RawPort = {
      onData: () => {},
      onClose: () => {},
      write: (b) => { sp.write(b); },
      close: () => { if (sp.isOpen) sp.close(); },
    };
    let notified = false;
    const gone = () => { if (!notified) { notified = true; port.onClose(); } };
    sp.on('data', (d: Buffer) => port.onData(new Uint8Array(d)));
    sp.on('close', gone);
    sp.on('error', gone);
    sp.open((err) => (err ? reject(err) : resolve(port)));
  });
}
