// T8.3 新版提示（SPEC〈發佈方式〉）：有新版本時在儀表板最上方顯示新版本號、zip 檔名和「開啟下載位置」按鈕；
// 沒有新版本或檢查失敗時不顯示任何東西。開啟下載位置不改變任何東西，不跳確認視窗。
import { useEffect, useMemo, useState } from 'react';
import type { UpdateStatus } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { updateClient } from '../api.js';

export function UpdateNotice() {
  const text = useText();
  const client = useMemo(updateClient, []);
  const [status, setStatus] = useState<UpdateStatus>({ state: 'none' });
  const [openFailed, setOpenFailed] = useState(false);
  useEffect(() => {
    let active = true;
    client.getStatus().then((value) => { if (active) setStatus(value); }, () => undefined);
    return () => { active = false; };
  }, [client]);
  if (status.state !== 'available') return null;
  const openDownload = (): void => {
    client.openDownload().then(() => setOpenFailed(false), () => setOpenFailed(true));
  };
  return <div className="dashboard-notice update-notice" role="status">
    <span>
      {text('update.available', { version: status.latestVersion, current: status.currentVersion })}
      {' '}{text('update.file', { file: status.file })}
      {openFailed && <> {text('update.openFailed')}</>}
    </span>
    <button type="button" onClick={openDownload}>{text('update.openDownload')}</button>
  </div>;
}
