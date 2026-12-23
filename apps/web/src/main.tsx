import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app';
import './styles.css';
import './auth.css';
import './workspace.css';
import './jobs.css';
import './recruitment.css';
import './pipeline.css';
import './resume-analysis.css';
import './candidate-match.css';
import './interviews.css';
import './analytics.css';

const root = document.getElementById('root');
if (!root) throw new Error('Application root element is missing.');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
