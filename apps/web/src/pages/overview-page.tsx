import { ArrowDown, Check, Layers3 } from 'lucide-react';
import { ConnectionPanel } from '../features/system/connection-panel';

export function OverviewPage() {
  return (
    <>
      <div className="page-heading">
        <p className="eyebrow">YOUR WORKSPACE</p>
        <h1>
          Workspace overview<span className="title-dot">.</span>
        </h1>
        <p>A strong foundation for the people you’ll bring together.</p>
      </div>
      <section className="welcome-panel" aria-labelledby="welcome-title">
        <div className="welcome-copy">
          <span className="welcome-kicker">
            <span className="small-rule" />
            THE START OF SOMETHING CONSIDERED
          </span>
          <h2 id="welcome-title">
            Better hiring.
            <br />
            Built from the ground up.
          </h2>
          <p>
            Your recruitment workspace begins here. The application shell and live service
            connections are in place, with recruitment workflows planned for future phases.
          </p>
          <a className="text-link" href="#connection">
            Check your connections <ArrowDown size={16} aria-hidden="true" />
          </a>
        </div>
        <div className="foundation-note">
          <div className="foundation-icon">
            <Layers3 size={29} strokeWidth={1.3} aria-hidden="true" />
          </div>
          <p className="eyebrow">CURRENT SCOPE</p>
          <h3>The essentials, in place.</h3>
          <ul>
            <li>
              <Check size={16} aria-hidden="true" />
              Responsive application shell
            </li>
            <li>
              <Check size={16} aria-hidden="true" />
              Live API and database checks
            </li>
            <li>
              <Check size={16} aria-hidden="true" />
              Shared response contracts
            </li>
          </ul>
          <p className="scope-footnote">Recruitment features are not available in Phase 1.</p>
        </div>
      </section>
      <ConnectionPanel />
    </>
  );
}
