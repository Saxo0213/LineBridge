import { useText } from '../shared/i18n/useText.js';

export function App() {
  const text = useText();
  return <h1>{text('app.heading')}</h1>;
}
