// 來源：D:\LINEJS\apps\desktop\src\renderer\LineMediaImage.tsx（LineMediaImage、LineMediaImageRequest 的 attachment 分支、
//   observeAttachment、TALL_IMAGE_RATIO）。
// LineBridge 刪除：頭像、貼圖、sticon、相簿等其他 target（LineBridge 只提供圖片附件，F8〈安全〉）、帳號頭像重新整理
//   （accountAvatarRefreshed）、AvatarPlaceholder（已在 Avatar.tsx）。
// 改寫：URL 用 attachmentUrl（lb-attachment://<attachment_id>，T7.2）。
// LineBridge 新增：onOpen（F8〈訊息呈現〉「縮圖，點擊後放大檢視」）：圖片載入成功後可以點擊。
import { useEffect, useRef, useState } from 'react';
import { attachmentUrl } from '../../../shared/ipc-contract.js';

type Props = {
  attachmentId: string;
  /** Stored state of the attachment (for example status and size). It is part of the component key. */
  revision: string;
  fallback: string;
  className: string;
  alt: string;
  onOpen(): void;
};

/** An inline image taller than twice the 240 x 320 box shows as a cropped top strip (see `.inline-attachment-image.tall`). */
const TALL_IMAGE_RATIO = (320 / 240) * 2;

const visibleAttachments = new Map<Element, (visible: boolean) => void>();
let attachmentObserver: IntersectionObserver | null = null;

function observeAttachment(element: Element, update: (visible: boolean) => void): () => void {
  visibleAttachments.set(element, update);
  if (typeof IntersectionObserver === 'undefined') { update(true); return () => visibleAttachments.delete(element); }
  attachmentObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) visibleAttachments.get(entry.target)?.(entry.isIntersecting);
  }, { rootMargin: '160px' });
  attachmentObserver.observe(element);
  return () => {
    visibleAttachments.delete(element);
    attachmentObserver?.unobserve(element);
    if (visibleAttachments.size === 0) { attachmentObserver?.disconnect(); attachmentObserver = null; }
  };
}

export function LineMediaImage(props: Props) {
  // `revision` is the stored state of the attachment. A change of it clears a failed load, so a file that was copied again loads at once.
  return <LineMediaImageRequest key={JSON.stringify([props.attachmentId, props.revision])} {...props} />;
}

function LineMediaImageRequest({ attachmentId, fallback, className, alt, onOpen }: Props) {
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [tall, setTall] = useState(false);
  const sentinel = useRef<HTMLSpanElement>(null);
  const url = attachmentUrl(attachmentId);

  useEffect(() => {
    if (!sentinel.current) return;
    return observeAttachment(sentinel.current, setVisible);
  }, [attachmentId]);

  return <span ref={sentinel} className="inline-attachment-image-container" aria-label={alt}>
    {visible && !failed
      ? <button type="button" className="inline-attachment-image-button" onClick={onOpen} aria-label={alt}>
        <img className={tall ? `${className} tall` : className} src={url} alt={alt} onError={() => setFailed(true)}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            setTall(naturalWidth > 0 && naturalHeight / naturalWidth > TALL_IMAGE_RATIO);
          }} />
      </button>
      : <span className="inline-attachment-image-placeholder">{fallback}</span>}
  </span>;
}
