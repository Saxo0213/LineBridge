// F9〈agent 觸發器〉登錄欄位的格式檢查（LineBridge 新寫；欄位照 LINEJS acp_bots 只留需要的）。
// 只檢查格式；檔案和資料夾存不存在由 agent-paths.ts 讀磁碟檢查。
import { isAbsolute } from 'node:path';
import { z } from 'zod';

export const AGENT_TOOL_KINDS = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other'] as const;
export type AgentToolKind = typeof AGENT_TOOL_KINDS[number];
export const AGENT_EVENT_NAMES = ['call_incoming', 'message_received'] as const;

const ArgSchema = z.string().max(4096).refine((value) => !value.includes('\0'));

export const AgentConfigSchema = z.object({
  command: z.string().min(1).max(4096)
    .refine((value) => isAbsolute(value) && !value.includes('\0'), 'agent_command_invalid')
    .refine((value) => value.toLowerCase().endsWith('.exe'), 'agent_command_not_exe'),
  args: z.array(ArgSchema).max(64).default([]),
  cwd: z.string().min(1).max(4096).refine((value) => isAbsolute(value) && !value.includes('\0'), 'agent_cwd_invalid'),
  permissionAllow: z.array(z.enum(AGENT_TOOL_KINDS)).max(AGENT_TOOL_KINDS.length).default([])
    .transform((kinds) => [...new Set(kinds)]),
  idleMinutes: z.number().int().min(1).max(240).default(30),
  events: z.array(z.enum(AGENT_EVENT_NAMES)).max(AGENT_EVENT_NAMES.length).default([])
    .transform((names) => [...new Set(names)]),
  enabled: z.boolean().default(false),
}).strict();

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

/** 存起來的 JSON 文字 → 設定；沒有或格式不對時回 null（不對的設定不會啟動 agent）。 */
export function parseAgentConfigText(text: string | null): AgentConfig | null {
  if (text === null) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  // 〔補強〕一輪不設期限：舊設定存的 turnTimeoutMinutes 讀進來時丟掉，不讓 strict 檢查把整份設定判為無效。
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && 'turnTimeoutMinutes' in value) {
    const rest: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    delete rest.turnTimeoutMinutes;
    value = rest;
  }
  const parsed = AgentConfigSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** 這個設定會不會因為這個事件啟動 agent。 */
export function agentWantsEvent(config: AgentConfig | null, event: typeof AGENT_EVENT_NAMES[number]): boolean {
  return config !== null && config.enabled && config.events.includes(event);
}
