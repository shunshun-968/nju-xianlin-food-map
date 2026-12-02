import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { readLoginError } from './services/community';
import './styles.css';
import './interface.css';
import './floating-shell.css';
import './campus.css';
import './desktop-shell.css';
import './desktop-sidebar.css';
import './interface-theme.css';
import './interface-shapes.css';
import './night-campus.css';
const OsmPreview = lazy(() => import('./components/OsmPreview'));
const osmPreview = new URLSearchParams(window.location.search).get('basemap') === 'osm';
const loginError = osmPreview ? '' : readLoginError();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<p role="status">正在加载地图…</p>}>
      {osmPreview ? <OsmPreview /> : <App initialLoginError={loginError} />}
    </Suspense>
  </StrictMode>,
);
