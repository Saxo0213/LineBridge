// 來源：D:\LINEJS\packages\contracts\src\account.ts（只取 ChatTypeSchema、NativeConversationMetadataSchema）
import { z } from 'zod';

export const ChatTypeSchema = z.enum(['direct', 'group', 'room', 'community', 'thread']);
export type ChatType = z.infer<typeof ChatTypeSchema>;

/** Native source relationships kept with an archived conversation. */
export const NativeConversationMetadataSchema = z.strictObject({
  midType: z.number().int().nonnegative().nullable(),
  parentChatId: z.string().max(256).nullable(),
  communityId: z.string().max(256).nullable(),
});
export type NativeConversationMetadata = z.infer<typeof NativeConversationMetadataSchema>;
