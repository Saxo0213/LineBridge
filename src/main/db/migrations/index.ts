import init001 from './001_init.sql?raw';

export interface Migration {
  version: number;
  sql: string;
}

/** 依 version 遞增排列。新增 migration 時只在尾端加一筆。 */
export const MIGRATIONS: readonly Migration[] = [{ version: 1, sql: init001 }];
