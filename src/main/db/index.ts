// db 模組對外的介面（ARCHITECTURE〈模組依賴方向〉：使用的一方只 import 這個檔案）。
export { openDatabase, transaction } from './connection.js';
export { migrate } from './migrate.js';
export type { DatabaseSync } from './sqlite.js';
export { ExternalMonitorRepository } from './repositories/external-monitor.js';
export { MetaRepository } from './repositories/meta.js';
export type { ExternalSourceRecord } from './repositories/meta.js';
