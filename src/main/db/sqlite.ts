// db/ 取得 SQLite 的唯一出口。其他 db/ 檔案與測試都從這裡 import，日後換成 better-sqlite3 只改這一檔。
export { DatabaseSync } from 'node:sqlite';
export type { SQLInputValue, StatementSync } from 'node:sqlite';
