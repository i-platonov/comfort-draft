import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../i18n';
import { UFH_STORE_STORAGE_KEY } from '../state/projectStorage';
import SharedProjectGate from './SharedProjectGate';

const ID = 'LDQrraP0AZbfs6rsRgy2fg';
const PROJECT = { zones: [], walls: [{ id: 'w1' }] };

function serve(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  // The gate calls window.fetch.
  vi.spyOn(window, 'fetch').mockImplementation(fetchMock as unknown as typeof fetch);
  return fetchMock;
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/app/');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SharedProjectGate', () => {
  it('shows the app at once when the address has no project link, without asking the server', () => {
    const fetchMock = serve(200, PROJECT);
    render(<SharedProjectGate><p>the app</p></SharedProjectGate>);
    expect(screen.getByText('the app')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the app away while the project is opened, saves it, drops the link and reloads', async () => {
    window.history.replaceState(null, '', `/app/#p=${ID}`);
    serve(200, PROJECT);
    const reload = vi.fn();
    render(<SharedProjectGate reload={reload}><p>the app</p></SharedProjectGate>);
    expect(screen.queryByText('the app')).toBeNull();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('the app')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(UFH_STORE_STORAGE_KEY)!).state).toEqual(PROJECT);
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/app/');
  });

  it('opens a link pasted while the designer is already showing, by loading the page again', () => {
    const reload = vi.fn();
    render(<SharedProjectGate reload={reload}><p>the app</p></SharedProjectGate>);
    expect(screen.getByText('the app')).toBeTruthy();
    window.history.replaceState(null, '', '/app/#something-else');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(reload).not.toHaveBeenCalled();
    window.history.replaceState(null, '', `/app/#p=${ID}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says so when the link leads nowhere, and lets the user go on to the designer', async () => {
    window.history.replaceState(null, '', `/app/#p=${ID}`);
    serve(404, 'Not found.');
    render(<SharedProjectGate><p>the app</p></SharedProjectGate>);
    expect((await screen.findByRole('alert')).textContent).toContain("That link doesn't lead to a project");
    expect(screen.queryByText('the app')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(window.localStorage.getItem(UFH_STORE_STORAGE_KEY)).toBeNull();
    fireEvent.click(screen.getByText('Open the designer'));
    expect(screen.getByText('the app')).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('offers another try when the server does not answer, and opens the project once it does', async () => {
    window.history.replaceState(null, '', `/app/#p=${ID}`);
    const fetchMock = serve(500, 'down');
    const reload = vi.fn();
    render(<SharedProjectGate reload={reload}><p>the app</p></SharedProjectGate>);
    fireEvent.click(await screen.findByText('Try again'));
    // Still down: the failure comes back.
    await screen.findByText('Try again');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe(`#p=${ID}`);
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(PROJECT), { status: 200 }));
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});
