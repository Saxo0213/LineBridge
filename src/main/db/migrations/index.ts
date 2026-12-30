import init001 from './001_init.sql?raw';
import callAgent002 from './002_call_agent.sql?raw';
import agentRegistry003 from './003_agent_registry.sql?raw';
import callAnswerDefault004 from './004_call_answer_default.sql?raw';
import observationNativeChatIndex005 from './005_observation_native_chat_index.sql?raw';
import observationPayloadCompaction006 from './006_observation_payload_compaction.sql?raw';

export interface Migration {
  version: number;
  sql: string;
}

/** 依 version 遞增排列。新增 migration 時只在尾端加一筆。 */
export const MIGRATIONS: readonly Migration[] = [{ version: 1, sql: init001 }, { version: 2, sql: callAgent002 },
  { version: 3, sql: agentRegistry003 }, { version: 4, sql: callAnswerDefault004 },
  { version: 5, sql: observationNativeChatIndex005 }, { version: 6, sql: observationPayloadCompaction006 }];
