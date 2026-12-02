import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell } from './app/AppShell';
import { APP_ROUTES } from './app/routes';
import { APP_NAME } from './components/Budget';
import { DemoApp } from './demo/DemoApp';
import { AuthPage } from './pages/AuthPage';
import { Landing } from './pages/Landing';
import { HowItWorks } from './pages/HowItWorks';
import { NotFound } from './pages/NotFound';
import { Redirect, useLocation } from './router';
import { adoptDemoSession, getSession, sessionJustExpired } from './session';
import './fonts.css';
import './index.css';

/**
 * Công khai: / landing, /auth đăng nhập, /demo app điện thoại (giữ nguyên, Change Boundaries #6–7, #9).
 * Còn lại theo `APP_ROUTES`: cần đăng nhập, thiếu token thì về /auth?redirect=<màn đang mở>.
 */
function App() {
  const { path, search } = useLocation();
  const route = APP_ROUTES[path];

  useEffect(() => {
    // /auth tự đặt tiêu đề theo thẻ đang mở (Đăng nhập / Đăng ký); /onboarding theo bước
    if (path === '/auth' || path === '/onboarding') return;
    document.title = route
      ? `${route.title} | ${APP_NAME}`
      : path.startsWith('/demo')
          ? `Bản thử | ${APP_NAME}`
          : path === '/' || path === ''
            ? `${APP_NAME} | Chi tiêu không quá tay`
            : path === '/vi-va-momo'
              ? `Ví và MoMo | ${APP_NAME}`
            : `Không tìm thấy trang | ${APP_NAME}`;
  }, [path, route]);

  if (path === '/auth') return <AuthPage />;
  if (route) {
    if (!getSession() && !adoptDemoSession())
      return <Redirect to={`/auth?redirect=${encodeURIComponent(path + search)}${sessionJustExpired() ? '&expired=1' : ''}`} />;
    return <AppShell path={path} />;
  }
  if (path === '/demo' || path.startsWith('/demo/')) return <DemoApp />;
  if (path === '/' || path === '') return <Landing />;
  if (path === '/vi-va-momo') return <HowItWorks />;
  return <NotFound />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
