// 來源：D:\LINEJS\apps\desktop\src\renderer\pages\MessageReactions.tsx（照搬結構與 aria 文字）。
// LineBridge 沒有搬 LINE 官方的 reaction 圖檔與付費 sticon 圖片，圖示位置改顯示 reaction 種類的文字。
import { useText } from '../../../shared/i18n/useText.js';
import type { ViewerMessage } from '../../../shared/ipc-contract.js';

type Reaction = NonNullable<ViewerMessage['reactions']>[number];

/** Reaction pills under a bubble. */
export function MessageReactions({ message }: { message: Pick<ViewerMessage, 'reactions'> }) {
  const text = useText();
  const reactions = message.reactions;
  if (!reactions || reactions.length === 0) return null;
  return <div className="message-reactions">
    {reactions.map((reaction: Reaction) => {
      const names = reaction.reactorNames.join('、');
      const label = reaction.kind === 'PAID' ? text('viewer.reactions') : reaction.kind;
      return <span key={`${reaction.kind}:${reaction.productId ?? ''}:${reaction.emojiId ?? ''}`} className="message-reaction"
        role="img" title={names} aria-label={text('viewer.arg0Arg1PeopleArg2', { arg0: label, arg1: reaction.count, arg2: names })}>
        <span className="message-reaction-fallback">{label}</span>
        {reaction.count > 1 && <span className="message-reaction-count">{reaction.count}</span>}
      </span>;
    })}
  </div>;
}
