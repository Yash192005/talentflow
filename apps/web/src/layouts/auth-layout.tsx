import type { ReactNode } from 'react';
import { FileText, UsersRound, CheckCheck } from 'lucide-react';
import { Brand } from '../components/auth-controls';

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-layout">
      <div className="auth-workspace">
        <header>
          <Brand href="/login" />
        </header>
        <main className="auth-main" id="auth-main">
          {children}
        </main>
        <footer>
          TalentFlow AI <span>Recruitment workspace</span>
        </footer>
      </div>
      <aside className="auth-brand-panel" aria-hidden="true">
        <div className="brand-grid" />
        <div className="brand-art">
          <div className="brand-track track-one">
            <FileText />
            <i />
            <i />
          </div>
          <div className="brand-track track-two">
            <UsersRound />
            <i />
            <i />
          </div>
          <div className="brand-track track-three">
            <CheckCheck />
            <i />
            <i />
          </div>
        </div>
        <div className="brand-panel-copy">
          <span>THE RECRUITMENT WORKSPACE</span>
          <p>
            People first.
            <br />
            Process in order.
          </p>
        </div>
      </aside>
    </div>
  );
}
