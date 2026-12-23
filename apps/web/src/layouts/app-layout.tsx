import { useState, type ReactNode } from 'react';
import { Activity, Building2, LayoutDashboard, Menu, X, Settings, LogOut } from 'lucide-react';
import { Brand, Feedback } from '../components/auth-controls';
import type { Identity } from '../features/auth/client';
import { WorkspaceLink } from '../features/workspace/navigation';

export function AppLayout({
  children,
  path = window.location.pathname,
  identity,
  signOut,
  signingOut,
  signOutError,
  workspace,
}: {
  children: ReactNode;
  path?: string;
  identity?: Identity;
  signOut?: () => void;
  signingOut?: boolean;
  signOutError?: string;
  workspace?: { name: string; label: string; sidebar: ReactNode } | undefined;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const initials = identity?.user.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => [...part][0])
    .join('')
    .toUpperCase();
  const close = () => setMenuOpen(false);
  const links = identity
    ? [
        { href: '/organizations', label: 'Your workspaces', Icon: Building2 },
        { href: '/settings/account', label: 'Account settings', Icon: Settings },
        { href: '/system', label: 'System status', Icon: Activity },
      ]
    : [
        { href: '/', label: 'Overview', Icon: LayoutDashboard },
        { href: '/#connection', label: 'System status', Icon: Activity },
      ];
  const title =
    workspace?.label ??
    (path === '/'
      ? 'Overview'
      : (links.find((link) => link.href === path)?.label ??
        (path === '/onboarding'
          ? 'Workspace setup'
          : path === '/invitations/accept'
            ? 'Invitation'
            : 'Workspaces')));
  const accountNav = (
    <nav aria-label={workspace ? 'Account navigation' : 'Workspace navigation'}>
      {links.map(({ href, label, Icon }) => (
        <WorkspaceLink
          key={href}
          href={href}
          onClick={close}
          className={'nav-link' + (path === href ? ' active' : '')}
          aria-current={path === href ? 'page' : undefined}
        >
          <Icon size={18} aria-hidden="true" />
          {label}
        </WorkspaceLink>
      ))}
    </nav>
  );
  return (
    <div className={'app-layout' + (identity ? ' signed-workspace tenant-app' : '')}>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <aside className="sidebar">
        <div className="brand-row">
          <Brand />
          <button
            className="mobile-menu button"
            type="button"
            aria-controls="workspace-navigation"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
        <div
          id="workspace-navigation"
          className={'sidebar-content ' + (menuOpen ? 'menu-open' : '')}
        >
          {workspace ? (
            <>
              <div className="workspace-sidebar-main">{workspace.sidebar}</div>
              <div className="workspace-sidebar-account">{accountNav}</div>
            </>
          ) : identity ? (
            <div className="workspace-sidebar-main">{accountNav}</div>
          ) : (
            <>
              <p className="nav-label">WORKSPACE</p>
              {accountNav}
            </>
          )}
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div className="workspace-crumb">
            <span>{workspace?.name ?? (identity ? 'TalentFlow' : 'Workspace')}</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{title}</strong>
          </div>
          {identity && (
            <div className="workspace-identity">
              <span className="avatar" aria-hidden="true">
                {initials}
              </span>
              <span className="identity-name">{identity.user.fullName}</span>
              <button
                type="button"
                className="action secondary signout"
                onClick={signOut}
                disabled={signingOut}
              >
                <LogOut size={16} aria-hidden="true" />
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          )}
        </header>
        <main id="main" tabIndex={-1}>
          <Feedback>{signOutError}</Feedback>
          {children}
        </main>
      </div>
    </div>
  );
}
