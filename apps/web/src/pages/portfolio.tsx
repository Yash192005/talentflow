import { useEffect } from 'react';
import { ArrowDown, ArrowRight, CalendarDays, Code, Layers3, ScanText } from 'lucide-react';
import { Brand } from '../components/auth-controls';
import '../portfolio.css';

const repository = import.meta.env.VITE_GITHUB_URL as string | undefined;
const github =
  repository && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repository)
    ? repository
    : undefined;

const views = [
  {
    title: 'Recruitment pipeline',
    label: 'Pipeline',
    icon: Layers3,
    image: 'pipeline-desktop.png',
    alt: 'TalentFlow recruitment board with stage columns and fictional candidate cards',
    description: 'Track applicants through eight stages with a record of every transition.',
  },
  {
    title: 'Resume evidence',
    label: 'Resume analysis',
    icon: ScanText,
    image: 'results-desktop.png',
    alt: 'TalentFlow resume analysis showing extracted evidence with page references',
    description:
      'Review extracted qualifications alongside the pages that support them. Hiring decisions stay with the team.',
  },
  {
    title: 'Interview workspace',
    label: 'Interviews',
    icon: CalendarDays,
    image: 'calendar-desktop.png',
    alt: 'TalentFlow weekly calendar with fictional interview appointments',
    description: 'Schedule rounds, check for interviewer conflicts and record structured feedback.',
  },
];

export function Portfolio({ access = false }: { access?: boolean }) {
  useEffect(() => {
    document.title = (access ? 'Demo access' : 'Recruitment workspace') + ' · TalentFlow AI';
  }, [access]);

  return (
    <div className="portfolio">
      <a className="portfolio-skip" href="#main">
        Skip to content
      </a>
      <header className="portfolio-header">
        <div className="portfolio-wrap portfolio-nav">
          <Brand href="/welcome" />
          <nav aria-label="Portfolio">
            <a className="portfolio-product-link" href="/welcome#product">
              Product
            </a>
            {github && (
              <a href={github}>
                <Code size={17} aria-hidden /> GitHub
              </a>
            )}
            {!access && (
              <a className="portfolio-nav-demo" href="/demo">
                Demo access <ArrowRight size={17} aria-hidden />
              </a>
            )}
          </nav>
        </div>
      </header>
      {access ? (
        <main id="main" className="portfolio-wrap portfolio-access">
          <p className="portfolio-kicker">Reviewer preview</p>
          <h1>Explore a synthetic workspace.</h1>
          <p>
            Use the access details provided by the portfolio owner. The demo is read-only, uses
            fictional records, and runs resume analysis offline.
          </p>
          <div className="portfolio-actions">
            <a className="portfolio-primary" href="/login">
              Sign in to demo <ArrowRight size={18} aria-hidden />
            </a>
            <a className="portfolio-secondary" href="/welcome#product">
              Browse screenshots
            </a>
          </div>
          <p className="portfolio-access-note">
            The sign-in link requires a running demo instance. Please keep reviewer access details
            private.
          </p>
        </main>
      ) : (
        <main id="main">
          <section className="portfolio-hero">
            <div className="portfolio-wrap portfolio-hero-grid">
              <div className="portfolio-intro">
                <p className="portfolio-kicker">TalentFlow AI · Recruitment workspace</p>
                <h1>Keep hiring decisions in view.</h1>
                <p>
                  Manage jobs, applicants and interviews in one workspace. Review resume evidence
                  and see how candidates move through the pipeline.
                </p>
                <div className="portfolio-actions">
                  <a className="portfolio-primary" href="/demo">
                    Open demo <ArrowRight size={18} aria-hidden />
                  </a>
                  <a className="portfolio-secondary" href="#product">
                    See the product <ArrowDown size={18} aria-hidden />
                  </a>
                </div>
                <p className="portfolio-access-note">
                  Reviewer access · Read-only · Synthetic data
                </p>
              </div>
              <figure className="portfolio-hero-shot">
                <img
                  src="/portfolio/dashboard-desktop.png"
                  alt="TalentFlow analytics overview with recruitment trends and funnel charts from synthetic records"
                  fetchPriority="high"
                />
                <figcaption>Recruitment overview · Synthetic workspace</figcaption>
              </figure>
            </div>
          </section>
          <section
            id="product"
            className="portfolio-wrap portfolio-product"
            aria-labelledby="product-title"
          >
            <div className="portfolio-section-head">
              <p className="portfolio-kicker">Product walkthrough</p>
              <h2 id="product-title">Follow the work from application to interview.</h2>
            </div>
            <div className="portfolio-cards">
              {views.map(({ title, label, icon: Icon, image, alt, description }) => (
                <article key={title} className="portfolio-card">
                  <div className="portfolio-card-copy">
                    <span className="portfolio-kicker">
                      <Icon size={17} aria-hidden /> {label}
                    </span>
                    <h3>{title}</h3>
                    <p>{description}</p>
                  </div>
                  <a
                    href={'/portfolio/' + image}
                    aria-label={'Open full-size ' + title.toLowerCase() + ' screenshot'}
                  >
                    <img src={'/portfolio/' + image} alt={alt} loading="lazy" />
                  </a>
                </article>
              ))}
            </div>
          </section>
        </main>
      )}
      <footer className="portfolio-wrap portfolio-footer">
        <Brand href="/welcome" />
        <p>TalentFlow AI · Portfolio project</p>
        {github ? (
          <a href={github}>
            <Code size={17} aria-hidden /> GitHub
          </a>
        ) : (
          <span>GitHub link pending publication</span>
        )}
      </footer>
    </div>
  );
}
