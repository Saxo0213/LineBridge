import { useEffect } from 'react';
import { useText } from '../shared/i18n/useText.js';

export function App() {
  const text = useText();
  useEffect(() => {
    document.title = text('app.name');
  }, [text]);
  return <h1>{text('app.heading')}</h1>;
}
