'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useSWRConfig } from 'swr';
import { getFormVersionSchema } from '@/src/shared/api/sobaApi';
import { useAuthedSWR } from '@/src/shared/api/useAuthedSWR';
import { sessionReadConfig } from '@/src/shared/api/swrConfig';
import { classifyDataError } from '@/src/shared/api/dataError';
import type { Resource } from '@/src/shared/api/dataContracts';
import type { SobaFormVersionSchema } from '@/src/types/forms';

const SCHEMA_KEY = 'form-version-schema';

export const formVersionSchemaKey = (versionId: string) => [SCHEMA_KEY, versionId];

/**
 * Forgets the cached schemas when the caller unmounts, so the next visit reads what is saved. For
 * the designer page alone: the tabs and drawers inside it read the same keys and close before it.
 */
export function useForgetSchemasOnUnmount(): void {
  const { mutate } = useSWRConfig();
  useEffect(
    () => () => {
      mutate((key) => Array.isArray(key) && key[0] === SCHEMA_KEY, undefined).catch(
        () => undefined,
      );
    },
    [mutate],
  );
}

/**
 * Writes to the schema cache. A request can answer after its caller has unmounted, when the next
 * visit must read the schema again: from then on `store` forgets it instead.
 */
export function useSchemaCache() {
  const { mutate } = useSWRConfig();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** A schema that is on screen is read again at once. */
  const forget = useCallback(
    (versionId: string) => {
      mutate(formVersionSchemaKey(versionId), undefined).catch(() => undefined);
    },
    [mutate],
  );
  const store = useCallback(
    async (versionId: string, schema: SobaFormVersionSchema | null) => {
      if (mounted.current) {
        await mutate(formVersionSchemaKey(versionId), schema, { revalidate: false });
      } else {
        forget(versionId);
      }
    },
    [mutate, forget],
  );
  return { store, forget };
}

/**
 * The schema of one form version, cached with the revision number it was read at. A session read: it
 * does not revalidate on its own.
 */
export function useFormVersionSchema(
  versionId: string | undefined,
): Resource<SobaFormVersionSchema> {
  const { data, isLoading, error, mutate } = useAuthedSWR<SobaFormVersionSchema | null>(
    versionId ? formVersionSchemaKey(versionId) : null,
    (token) => getFormVersionSchema(token, versionId as string),
    sessionReadConfig,
  );

  const refresh = useCallback(async () => {
    await mutate();
  }, [mutate]);

  return {
    data: data ?? null,
    // SWR reports a forgotten key as not loading on its first render. Taken as an answer, that is a
    // version with no schema, which the designer opens as the default form.
    isLoading: isLoading || (!!versionId && data === undefined && !error),
    error: error ? classifyDataError(error) : null,
    refresh,
  };
}
