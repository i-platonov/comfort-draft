import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { prepareSharedProject, projectHasContent, sharedProjectId } from '../state/sharedProject';
import type { SharedProjectDeps, SharedProjectOutcome } from '../state/sharedProject';
import { partializeStoreState, useStore } from '../state/store';

/** Where the project server is, when it isn't the page's own origin (development against another port). */
const API_BASE = (import.meta.env.VITE_PROJECT_API as string | undefined) ?? '';

const reloadPage = () => window.location.reload();

const clearHash = () => window.history.replaceState(null, '', window.location.pathname + window.location.search);

interface Props {
  children: ReactNode;
  /** Takes the app through the project the link brought; the browser's own reload, unless a test says otherwise. */
  reload?: () => void;
}

/**
 * Wraps the app. If the page's address carries a project link, opens that project first: while it
 * is fetched nothing of the app shows, a project that replaces work is asked about, and a link that
 * doesn't work says so instead of silently showing the old project. Without a link it does nothing.
 */
export default function SharedProjectGate({ children, reload = reloadPage }: Props) {
  const { t } = useTranslation();
  const [tries, setTries] = useState(0);
  // Each attempt runs once however often React runs the effect: StrictMode runs it twice, keeping refs between.
  const attempts = useRef(new Map<number, Promise<SharedProjectOutcome>>());
  const [outcome, setOutcome] = useState<SharedProjectOutcome | null>(() => (sharedProjectId(window.location.hash) ? null : { kind: 'none' }));

  useEffect(() => {
    if (!sharedProjectId(window.location.hash)) return undefined;
    let live = true;
    let run = attempts.current.get(tries);
    if (!run) {
      const deps: SharedProjectDeps = {
        hash: window.location.hash,
        storage: window.localStorage,
        fetchImpl: (input, init) => window.fetch(input, init),
        apiBase: API_BASE,
        hasWork: () => projectHasContent(partializeStoreState(useStore.getState())),
        confirmReplace: () => window.confirm(t('sharedProject.confirmReplace')),
        clearHash,
      };
      run = prepareSharedProject(deps);
      attempts.current.set(tries, run);
    }
    void run.then((result) => {
      if (!live) return;
      if (result.kind === 'imported') reload();
      else setOutcome(result);
    });
    return () => {
      live = false;
    };
    // `t` is stable per language; the attempt itself is what must not repeat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tries]);

  // A link pasted into a tab that already shows the designer only changes the address's hash: the
  // page is not loaded again, so load it again, and the link is opened as on any first visit.
  useEffect(() => {
    const onHashChange = () => {
      if (sharedProjectId(window.location.hash)) reload();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [reload]);

  if (outcome === null || outcome.kind === 'imported') {
    return <div className="boot-spinner" role="status" aria-label={t('sharedProject.opening')} />;
  }
  if (outcome.kind !== 'failed') return <>{children}</>;

  return (
    <main role="alert" style={{ maxWidth: '32rem', margin: '18vh auto 0', padding: '0 1.5rem', font: '15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif', color: '#334155' }}>
      <h1 style={{ fontSize: '1.4rem', margin: '0 0 0.5rem', color: '#0f172a' }}>{t('sharedProject.failedTitle')}</h1>
      <p>{t(`sharedProject.${outcome.reason}`)}</p>
      <p style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '1.25rem' }}>
        {outcome.reason === 'unavailable' && (
          <button type="button" className="btn" onClick={() => { setOutcome(null); setTries((n) => n + 1); }}>
            {t('sharedProject.retry')}
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => {
            clearHash();
            setOutcome({ kind: 'none' });
          }}
        >
          {t('sharedProject.continue')}
        </button>
      </p>
    </main>
  );
}
