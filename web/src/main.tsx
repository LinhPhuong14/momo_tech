import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import { ChatPage } from './pages/ChatPage';
import './index.css';

/**
 * VỎ TẠM để Linh test chat end-to-end. Thắng thay bằng router thật (T10):
 * /auth, /onboarding, /dashboard, /budget/setup, /reallocation, /suggestions, /streak, /chat.
 */
function App() {
  const [ready, setReady] = useState(api.isLoggedIn());
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) {
      api
        .demoLogin('demo1')
        .then(() => setReady(true))
        .catch((e: Error) => setErr(e.message));
    }
  }, [ready]);

  if (err) return <p className="p-4 text-danger">Không kết nối được API: {err}</p>;
  if (!ready) return <p className="p-4 text-muted">Đang đăng nhập demo…</p>;
  return <ChatPage />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
