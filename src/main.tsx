import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, readConfig } from './app/app';
import { installTestApi } from './testing/testApi';
import { Root } from './ui/Root';

const config = readConfig();
const app = new App(config);
if (config.e2e || config.dev) installTestApi(app);

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root missing');
createRoot(rootEl).render(
  <StrictMode>
    <Root app={app} />
  </StrictMode>,
);

void app.boot().catch((err: unknown) => {
  app.reportError('runtime', `Startup problem: ${err instanceof Error ? err.message : String(err)}`);
});
