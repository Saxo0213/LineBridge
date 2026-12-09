// F9〔補強〕agent 的工具詢問卡片（狀態頁）：每筆一張，顯示標題、類別、倒數，附「允許」與「拒絕」。
// 按鈕本身就是決定（同 T4.5 待確認送出），60 秒沒回答 main 會當成取消。收到 agentQuestionsChanged 時重新讀取。
// 沒有詢問時不顯示這個區塊。
// kind 是 registration 時是外部 agent 的登記要求（MCP request_agent_registration）：卡片寫明 token 只屬於哪個 LINE 帳號，按鈕是確認／取消。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AgentQuestionView } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { agentClient, DashboardIpcError } from '../api.js';
import { countdownText, remainingSeconds } from './dashboard-model.js';

export function AgentQuestions({ version }: { version: number }) {
  const text = useText();
  const client = useMemo(agentClient, []);
  const [questions, setQuestions] = useState<AgentQuestionView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(() => {
    client.listQuestions().then(setQuestions, () => setQuestions([]));
  }, [client]);
  useEffect(load, [load, version]);
  useEffect(() => {
    if (questions.length === 0) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [questions.length]);

  const decide = (id: string, decision: 'allow' | 'reject'): void => {
    if (busy) return;
    setBusy(id);
    setError(null);
    client.decideQuestion(id, decision).then(() => undefined, (err: unknown) => {
      const code = err instanceof DashboardIpcError ? err.code : 'dashboard_write_failed';
      setError(code === 'dashboard_question_not_found' ? text('agent.questions.ended') : text('agent.failed', { arg0: code }));
    }).finally(() => { setBusy(null); load(); });
  };

  if (questions.length === 0 && !error) return null;
  return <section className="panel dashboard-pending" aria-label={text('agent.questions.title')}>
    <h2>{text('agent.questions.title')}</h2>
    {error && <div className="error-banner" role="alert">
      {error}
      <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
    </div>}
    {questions.length === 0 ? <p className="dashboard-empty">{text('agent.questions.none')}</p>
      : <ul className="dashboard-pending-list">{questions.map((question) => {
        const seconds = remainingSeconds(question.expiresAt, now);
        return <li key={question.id}><article className="dashboard-pending-card" aria-label={question.title}>
          <header>
            <strong>{question.title}</strong>
            <span className="dashboard-pending-countdown" role="timer">
              {seconds > 0 ? text('pending.countdown', { arg0: countdownText(seconds) }) : text('pending.countdownEnded')}
            </span>
          </header>
          {question.kind === 'registration'
            ? <p>{text('agent.questions.registration', { arg0: question.title, arg1: question.accountFolder ?? '' })}</p>
            : <p>{text('agent.questions.kind', { arg0: question.kind })}</p>}
          <div className="button-row">
            <button type="button" className="primary" disabled={busy !== null} onClick={() => decide(question.id, 'allow')}>
              {text(question.kind === 'registration' ? 'agent.questions.confirm' : 'agent.questions.allow')}</button>
            <button type="button" className="dashboard-stop-button-danger" disabled={busy !== null} onClick={() => decide(question.id, 'reject')}>
              {text(question.kind === 'registration' ? 'agent.questions.cancel' : 'agent.questions.reject')}</button>
          </div>
        </article></li>;
      })}</ul>}
  </section>;
}
