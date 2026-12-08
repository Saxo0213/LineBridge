// T8.1 介面語言（F7）：選單選了另一個語言時先跳出確認視窗，列出從哪個語言改成哪個；確認才寫入。
// 寫入成功後 main 重新載入畫面（新的 ?locale=），這裡不用自己更新文字；失敗時選單回到目前的語言並顯示錯誤。
import { useEffect, useMemo, useRef, useState } from 'react';
import { LOCALES, LOCALE_NAMES, isLocale, type Locale } from '../../shared/i18n/index.js';
import { rendererLocale, useText } from '../../shared/i18n/useText.js';
import { settingsClient } from '../api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export function LanguageSetting() {
  const text = useText();
  const client = useMemo(settingsClient, []);
  const current = useMemo(rendererLocale, []);
  const [target, setTarget] = useState<Locale | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // 確認視窗關閉（取消或失敗）後焦點回到選單。
  const selectRef = useRef<HTMLSelectElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (target === null && wasOpen.current && !busy) selectRef.current?.focus();
    wasOpen.current = target !== null;
  }, [target, busy]);

  const apply = async (): Promise<void> => {
    if (!target || busy) return;
    setBusy(true);
    try {
      await client.setLocale(target);
      // 成功時畫面會重新載入；保持 busy，避免重新載入前再按一次。
    } catch {
      setFailed(true);
      setTarget(null);
      setBusy(false);
    }
  };

  return <section className="panel dashboard-language" aria-label={text('settings.title')}>
    <h2>{text('settings.title')}</h2>
    {failed && <div className="error-banner" role="alert">
      {text('settings.languageFailed')}
      <button type="button" onClick={() => setFailed(false)}>{text('dashboard.close')}</button>
    </div>}
    <label>
      {text('settings.language')}{' '}
      <select ref={selectRef} value={target ?? current} disabled={busy} onChange={(event) => {
        const value = event.target.value;
        if (isLocale(value) && value !== current) { setFailed(false); setTarget(value); }
      }}>
        {LOCALES.map((locale) => <option key={locale} value={locale}>{LOCALE_NAMES[locale]}</option>)}
      </select>
    </label>
    {target && <ConfirmDialog title={text('settings.languageConfirmTitle')} busy={busy}
      onConfirm={() => { void apply(); }} onCancel={() => setTarget(null)}>
      <p>{text('settings.languageConfirmBody', { arg0: LOCALE_NAMES[current], arg1: LOCALE_NAMES[target] })}</p>
    </ConfirmDialog>}
  </section>;
}
