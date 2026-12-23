// F6〈設定〉頁：介面語言（F7）。
import { useText } from '../../shared/i18n/useText.js';
import { LanguageSetting } from './LanguageSetting.js';

export function Settings() {
  const text = useText();
  return <section className="dashboard-page" aria-label={text('nav.settings')}>
    <LanguageSetting />
  </section>;
}
