import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const { search } = vi.hoisted(() => ({ search: { value: '' } }));
vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<unknown>('next/navigation');
  return {
    ...(actual as Record<string, unknown>),
    usePathname: () => '/en/forms',
    useSearchParams: () => new URLSearchParams(search.value),
  };
});

import { FORMS_LIST_QUERY, recallListQuery } from '@/src/shared/list/listQueryMemory';
import { SEARCH_PAUSE_MS, useListQuery } from '@/src/shared/list/useListQuery';

/** The query string the hook last wrote to the URL. */
const writtenQuery = (replaceState: ReturnType<typeof vi.spyOn>) => {
  const url = replaceState.mock.calls.at(-1)?.[2];
  return typeof url === 'string' ? (url.split('?')[1] ?? '') : '';
};

describe('useListQuery', () => {
  beforeEach(() => {
    sessionStorage.clear();
    search.value = '';
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('starts on the first page with the list default sort', () => {
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));
    expect(result.current).toMatchObject({
      page: 1,
      pageSize: 10,
      offset: 0,
      q: '',
      sort: FORMS_LIST_QUERY.defaultSort,
    });
  });

  it('turns the page and page size in the URL into an offset', () => {
    search.value = 'forms.page=4&forms.pageSize=25';
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));
    expect(result.current.offset).toBe(75);
    expect(result.current.pageSize).toBe(25);
  });

  // A size the API would reject leaves the table empty with no way back, so it never leaves here.
  it('refuses a page size that is not one of the offered options', () => {
    search.value = 'forms.pageSize=999';
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));
    expect(result.current.pageSize).toBe(10);
  });

  it('refuses a sort the list does not declare', () => {
    search.value = 'forms.sort=secrets:asc';
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));
    expect(result.current.sort).toBe(FORMS_LIST_QUERY.defaultSort);
  });

  it('refuses a page number that is not a positive integer', () => {
    search.value = 'forms.page=-2';
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));
    expect(result.current.page).toBe(1);
  });

  // Page 4 of one sort is not page 4 of another, so a changed query starts again from the top.
  it('drops the page when the sort changes', async () => {
    search.value = 'forms.page=4';
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSort('name:asc'));

    const written = new URLSearchParams(writtenQuery(replaceState));
    expect(written.get('forms.sort')).toBe('name:asc');
    expect(written.has('forms.page')).toBe(false);
  });

  it('keeps the rest of the query when only the page changes', () => {
    search.value = 'forms.workspace=ws1&forms.sort=name:asc';
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setPage(3));

    const written = new URLSearchParams(writtenQuery(replaceState));
    expect(written.get('forms.page')).toBe('3');
    expect(written.get('forms.workspace')).toBe('ws1');
    expect(written.get('forms.sort')).toBe('name:asc');
  });

  it('keeps the base path in the URL it writes', () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/chefs');
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setPage(2));

    expect(replaceState.mock.calls.at(-1)?.[2]).toBe('/chefs/en/forms?forms.page=2');
  });

  // Each keystroke would otherwise be a request; only a pause in typing is a search.
  it('leaves the URL alone until typing pauses, then searches', () => {
    vi.useFakeTimers();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('pay'));
    act(() => {
      vi.advanceTimersByTime(SEARCH_PAUSE_MS - 1);
    });
    expect(replaceState).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(new URLSearchParams(writtenQuery(replaceState)).get('forms.q')).toBe('pay');
    vi.useRealTimers();
  });

  it('does not search again when the pause follows Enter', () => {
    vi.useFakeTimers();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('pay'));
    act(() => result.current.commitSearch());
    act(() => {
      vi.advanceTimersByTime(SEARCH_PAUSE_MS);
    });

    expect(replaceState).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  // Back to the same search on another page must keep that page, not apply the term being typed.
  it('drops a pending term when the URL changes from elsewhere with the same search', () => {
    vi.useFakeTimers();
    search.value = 'forms.q=pay';
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result, rerender } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('payroll'));
    search.value = 'forms.q=pay&forms.page=2';
    rerender();
    act(() => {
      vi.advanceTimersByTime(SEARCH_PAUSE_MS);
    });

    expect(replaceState).not.toHaveBeenCalled();
    expect(result.current.searchInput).toBe('pay');
    expect(result.current.page).toBe(2);
    vi.useRealTimers();
  });

  // A new search drops the page, so an added space must not count as one.
  it('does not search again for a trailing space', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('pay'));
    act(() => result.current.commitSearch());
    act(() => result.current.setSearchInput('pay '));
    act(() => result.current.commitSearch());

    expect(replaceState).toHaveBeenCalledTimes(1);
  });

  it('searches the typed term when the search is submitted', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('pay'));
    act(() => result.current.commitSearch());

    expect(new URLSearchParams(writtenQuery(replaceState)).get('forms.q')).toBe('pay');
  });

  // The API trims then rejects an empty term, so sending a space would 400 the list.
  it('treats a whitespace-only term as a cleared search', async () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('   '));
    act(() => result.current.commitSearch());

    expect(new URLSearchParams(writtenQuery(replaceState)).has('forms.q')).toBe(false);
  });

  it('trims a term that has content', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setSearchInput('  pay  '));
    act(() => result.current.commitSearch());

    expect(new URLSearchParams(writtenQuery(replaceState)).get('forms.q')).toBe('pay');
  });

  // The offset the page implies has to stay inside what the API accepts.
  it('holds the page inside the API offset cap', () => {
    search.value = 'forms.page=100000&forms.pageSize=50';
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));
    expect(result.current.offset).toBeLessThanOrEqual(100_000);
  });

  // Remembering the raw params would restore the rejected value on every later nav arrival.
  it('remembers the validated query, not what the URL claimed', () => {
    search.value = 'forms.workspace=ws1&forms.sort=secrets:asc&forms.pageSize=999';
    renderHook(() => useListQuery(FORMS_LIST_QUERY));

    expect(recallListQuery(FORMS_LIST_QUERY)).toEqual({ workspace: 'ws1' });
  });

  it('remembers only the values it wrote, not the ones it cleared', () => {
    search.value = 'forms.workspace=ws1&forms.page=2';
    const { result } = renderHook(() => useListQuery(FORMS_LIST_QUERY));

    act(() => result.current.setFilters({}));

    expect(recallListQuery(FORMS_LIST_QUERY)).toEqual({});
  });
});
