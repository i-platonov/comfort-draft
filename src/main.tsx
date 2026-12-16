import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import './i18n';
import App from './App.tsx';
import SharedProjectGate from './components/SharedProjectGate';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SharedProjectGate>
      <App />
    </SharedProjectGate>
  </StrictMode>,
);
