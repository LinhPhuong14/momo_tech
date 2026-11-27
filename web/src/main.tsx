import { StrictMode, useEffect, useState } from 'react';
import { api } from './api';
import { createRoot } from 'react-dom/client';
import { Landing } from './pages/Landing';
import { DemoApp } from './demo/DemoApp';
import { ChatPage } from './pages/ChatPage';
import { usePath } from './router';
import './fonts.css';
import './index.css';

/**
 * Router tạm: / landing, /demo app điện thoại, /chat màn chat độc lập.
 * Thắng thay bằng router thật (T10) khi gắn các màn chính.
 */
function App() {
  const path = usePath();
  useEffect(() => {
    document.title = path.startsWith('/demo') ? 'Demo — Ví Nhỏ' : 'Ví Nhỏ — trợ lý ngân sách có tâm trạng';
  }, [path]);
  if (path.startsWith('/demo')) return <DemoApp />;
  if (path.startsWith('/chat')) return <ChatRoute />;
  return <Landing />;
}

/** /chat độc lập: tự đăng nhập demo1 như vỏ cũ. */
function ChatRoute() {
  const [ready, setReady] = useState(api.isLoggedIn());
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) api.demoLogin('demo1').then(() => setReady(true), (e: Error) => setErr(e.message));
  }, [ready]);
  if (err) return <p className="p-4 text-danger">Không kết nối được API: {err}</p>;
  if (!ready) return <p className="p-4 text-body">Đang đăng nhập demo…</p>;
  return <ChatPage />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
