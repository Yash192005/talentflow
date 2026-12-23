import { ArrowLeft } from 'lucide-react';

export function NotFoundPage() {
  return (
    <section className="not-found">
      <p className="eyebrow">404 · PAGE NOT FOUND</p>
      <h1>This page isn’t here.</h1>
      <p>The address may be incorrect. Head back to your workspace to continue.</p>
      <a className="button button-primary" href="/">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to overview
      </a>
    </section>
  );
}
