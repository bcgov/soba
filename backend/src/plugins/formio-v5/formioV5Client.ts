/**
 * Form.io CE v5 API client for the formio-v5 form-engine plugin.
 * Uses plugin config (PluginConfigReader), not process.env. No URL logging.
 */

import type { PluginConfigReader } from '../../core/config/pluginConfig';
import { resolveTimeoutMs } from '../../core/http/httpClient';
import { findInOrder } from '../../core/inOrder';
import { withoutTrailingSlashes } from '../../core/url';

const TIMEOUT_LABEL = 'PLUGIN_FORMIO_V5_TIMEOUT_MS';

/** Form.io lists 10 documents when no limit is given. */
const LIST_LIMIT = 100;

/** Tried in order, stopping at the first that logs in. */
const LOGIN_PATHS = ['/admin/login', '/user/login'];

export class FormioApiError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;

  constructor(status: number, body: string, url: string) {
    super(`Formio API ${status}: ${body}`);
    this.name = 'FormioApiError';
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

/** SOBA's Form.io admin session failed: a login did, or Form.io refused the token a login gave. */
export class FormioAuthError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'FormioAuthError';
  }
}

/** Form.io answered a list request with something other than the documents asked for. */
class FormioListError extends Error {
  constructor() {
    super('Formio did not answer with the documents asked for');
    this.name = 'FormioListError';
  }
}

/** The whole body, as a validation error's body repeats the answers. */
const NOT_FOUND_BODY = /^"?(?:Error: )?(?:Resource|Submission) not found"?$/i;

/**
 * Form.io's own answer for a missing form or submission: 400 "Resource not found" or "Submission not
 * found".
 */
export const saysFormioNotFound = (err: unknown): boolean =>
  err instanceof FormioApiError && err.status === 400 && NOT_FOUND_BODY.test(err.body.trim());

/** As `saysFormioNotFound`, or any 404. A 404 can also come from a proxy or a wrong address. */
export const isFormioNotFound = (err: unknown): boolean =>
  saysFormioNotFound(err) || (err instanceof FormioApiError && err.status === 404);

interface FormioResponse {
  ok: boolean;
  status: number;
  text: string;
  /** The token the request was sent with. */
  token: string | null;
}

/**
 * Form.io refuses an expired token with 440, one it finds no user for with 401, and one signed with
 * another secret with 400 "Bad Token".
 */
const isTokenRefusal = ({ status, text }: FormioResponse): boolean =>
  status === 440 || status === 401 || (status === 400 && text.trim() === 'Bad Token');

export type FormioQuery =
  | { params?: Record<string, string | number | boolean | null | undefined> }
  | undefined;

function buildQueryString(query?: FormioQuery): string {
  if (!query?.params || typeof query.params !== 'object') return '';
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query.params)) {
    if (v !== undefined && v !== null) search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

/** An id as one URL path segment: encoded, and refused when empty or a dot segment. */
function idSegment(id: unknown): string {
  const segment = encodeURIComponent(String(id));
  if (segment === '' || segment === '.' || segment === '..') {
    throw new Error('Formio id is not a valid path segment');
  }
  return segment;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FormioForm = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FormioSubmission = Record<string, any>;

export interface FormioCommunityEditionAPIv5Options {
  baseUrl: string;
  username: string;
  password: string;
  actor?: string;
  /**
   * Budget for one call, its wait for a login and its retry. A login has its own of the same
   * length. Unset falls back to HTTP_OUTBOUND_TIMEOUT_MS.
   */
  timeoutMs?: number;
}

const timedOut = (what: string): Error => new Error(`Formio ${what} timed out`);

export class FormioCommunityEditionAPIv5Client {
  private readonly _baseUrl: string;
  private readonly username: string;
  private readonly password: string;
  private readonly actor: string | undefined;
  private readonly timeoutMs: number;
  private token: string | null = null;
  private loginInFlight: Promise<void> | null = null;
  /** Why each path of the latest login failed. */
  private loginFailures: Error[] = [];

  constructor(options: FormioCommunityEditionAPIv5Options) {
    this._baseUrl = withoutTrailingSlashes(options.baseUrl);
    this.username = options.username;
    this.password = options.password;
    this.actor = options.actor;
    this.timeoutMs = resolveTimeoutMs(options.timeoutMs, TIMEOUT_LABEL);
  }

  /** The call's own budget, cut short by the caller's signal when one is given. */
  private budget(signal?: AbortSignal): AbortSignal {
    const own = AbortSignal.timeout(this.timeoutMs);
    return signal ? AbortSignal.any([own, signal]) : own;
  }

  /**
   * Logs in, or joins the login already running. A login has its own budget, so a caller that gives
   * up does not end it for the others. The token changes only when a login succeeds.
   */
  login(): Promise<void> {
    this.loginInFlight ??= this.requestToken(this.budget())
      .then((jwt) => {
        this.token = jwt;
      })
      .finally(() => {
        this.loginInFlight = null;
      });
    return this.loginInFlight;
  }

  private async requestToken(budget: AbortSignal): Promise<string> {
    const failures: Error[] = [];
    this.loginFailures = failures;
    const jwt = await findInOrder(LOGIN_PATHS, async (path) => {
      try {
        return await this.loginAt(path, budget);
      } catch (err) {
        if (budget.aborted) {
          throw new FormioAuthError('Formio login timed out', { cause: failures[0] ?? err });
        }
        const message = err instanceof Error ? err.message : String(err);
        failures.push(new Error(`${path} ${message}`, { cause: err }));
        return undefined;
      }
    });
    if (jwt !== undefined) return jwt;
    const reasons = failures.map((failure) => failure.message).join('; ');
    throw new FormioAuthError(`Formio login failed: ${reasons}`, { cause: failures[0] });
  }

  /** The JWT one login path answers with. */
  private async loginAt(path: string, budget: AbortSignal): Promise<string> {
    const res = await fetch(`${this._baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { email: this.username, password: this.password } }),
      signal: budget,
    });
    const text = await res.text();
    if (!res.ok) {
      // Other bodies can repeat the submitted login; a 401's is the login action's own message.
      throw new Error(res.status === 401 ? `answered 401: ${text}` : `answered ${res.status}`);
    }
    const jwt = res.headers.get('x-jwt-token');
    if (!jwt) throw new Error('answered without an x-jwt-token header');
    return jwt;
  }

  /**
   * Waits for a login within the call's budget. The budget can end before the login's own, so a
   * login that hangs ends here; that is an auth failure unless the caller's signal ended the wait.
   */
  private joinLogin(budget: AbortSignal, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const giveUp = () =>
        reject(
          signal?.aborted
            ? timedOut('login')
            : new FormioAuthError('Formio login did not finish within the budget of the call', {
                cause: this.loginFailures[0],
              }),
        );
      // An aborted signal does not fire again.
      if (budget.aborted) {
        giveUp();
        return;
      }
      budget.addEventListener('abort', giveUp, { once: true });
      this.login()
        .then(resolve, reject)
        .finally(() => budget.removeEventListener('abort', giveUp));
    });
  }

  /** Logs in when there is no token yet. */
  async ensureLoggedIn(signal?: AbortSignal): Promise<void> {
    if (this.token === null) await this.joinLogin(this.budget(signal), signal);
  }

  private async performFetch(
    url: string,
    method: string,
    body: string | undefined,
    budget: AbortSignal,
  ): Promise<FormioResponse> {
    const { token } = this;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (token) headers['x-jwt-token'] = token;
    try {
      const res = await fetch(url, { method, headers, body, signal: budget });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text, token };
    } catch (err) {
      if (budget.aborted) throw timedOut(`${method} request`);
      throw err;
    }
  }

  /**
   * Sends the admin JWT as `x-jwt-token`. When Form.io refuses it, logs in and sends the request
   * once more; a second refusal is a FormioAuthError. Form.io checks the token before it handles
   * the request, so a refused write has written nothing.
   *
   * The call, the wait for a login and the retry share one budget; `signal` cuts it short.
   */
  private async request<T>(
    path: string,
    method: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const url = `${this._baseUrl}${path}`;
    const serializedBody = body !== undefined ? JSON.stringify(body) : undefined;
    const budget = this.budget(signal);

    let response = await this.performFetch(url, method, serializedBody, budget);
    if (isTokenRefusal(response)) {
      // A changed token means another request has logged in since this one was sent. A login still
      // running means that token was refused too.
      if (this.loginInFlight || this.token === response.token) await this.joinLogin(budget, signal);
      response = await this.performFetch(url, method, serializedBody, budget);
      if (isTokenRefusal(response)) {
        throw new FormioAuthError('Formio refused the token of a new login', {
          cause: new FormioApiError(response.status, response.text, url),
        });
      }
    }
    const { ok, status, text } = response;
    if (!ok) throw new FormioApiError(status, text, url);
    if (status === 204 || !text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return undefined as T;
    }
  }

  async loadForms(query?: FormioQuery, signal?: AbortSignal): Promise<FormioForm[]> {
    const qs = buildQueryString(query);
    const result = await this.request<FormioForm[] | FormioForm>(
      `/form${qs}`,
      'GET',
      undefined,
      signal,
    );
    return Array.isArray(result) ? result : [];
  }

  /** The ids of the forms with a name. */
  listFormIds(name: string, signal?: AbortSignal): Promise<string[]> {
    const query = buildQueryString({ params: { name, select: '_id,name', limit: LIST_LIMIT } });
    return this.listIds(`/form${query}`, (form) => form.name === name, signal);
  }

  /** The ids of a form's submissions with a metadata value. */
  async listSubmissionIds(
    formId: string,
    field: string,
    value: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const path = `metadata.${field}`;
    const query = buildQueryString({
      params: { [path]: value, select: `_id,${path}`, limit: LIST_LIMIT },
    });
    return this.listIds(
      `/form/${idSegment(formId)}/submission${query}`,
      (submission) => submission.metadata?.[field] === value,
      signal,
    );
  }

  /**
   * Fails unless the answer is a list of documents that all match. The caller deletes by these ids,
   * so an ignored filter must not pass for a match, nor an unreadable answer for none.
   */
  private async listIds(
    path: string,
    matches: (doc: FormioForm | FormioSubmission) => boolean,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const found = await this.request<unknown>(path, 'GET', undefined, signal);
    if (!Array.isArray(found)) throw new FormioListError();
    return found.map((doc) => {
      if (typeof doc?._id !== 'string' || !matches(doc)) throw new FormioListError();
      return doc._id;
    });
  }

  async loadForm(formId: string, query?: FormioQuery): Promise<FormioForm | null> {
    const qs = buildQueryString(query);
    return this.request<FormioForm | null>(`/form/${idSegment(formId)}${qs}`, 'GET');
  }

  async saveForm(data: FormioForm, signal?: AbortSignal): Promise<FormioForm> {
    if (data._id) {
      return this.request<FormioForm>(`/form/${idSegment(data._id)}`, 'PUT', data, signal);
    }
    return this.request<FormioForm>('/form', 'POST', data, signal);
  }

  async deleteForm(formId: string, signal?: AbortSignal): Promise<void> {
    await this.request(`/form/${idSegment(formId)}`, 'DELETE', undefined, signal);
  }

  async loadSubmissions(
    formId: string,
    query?: FormioQuery,
    signal?: AbortSignal,
  ): Promise<FormioSubmission[]> {
    const qs = buildQueryString(query);
    const result = await this.request<FormioSubmission[] | FormioSubmission>(
      `/form/${idSegment(formId)}/submission${qs}`,
      'GET',
      undefined,
      signal,
    );
    return Array.isArray(result) ? result : [];
  }

  async loadSubmission(
    formId: string,
    submissionId: string,
    query?: FormioQuery,
  ): Promise<FormioSubmission | null> {
    const qs = buildQueryString(query);
    return this.request<FormioSubmission | null>(
      `/form/${idSegment(formId)}/submission/${idSegment(submissionId)}${qs}`,
      'GET',
    );
  }

  async saveSubmission(
    formId: string,
    data: FormioSubmission,
    query?: FormioQuery,
  ): Promise<FormioSubmission> {
    const qs = buildQueryString(query);
    if (data._id) {
      return this.request<FormioSubmission>(
        `/form/${idSegment(formId)}/submission/${idSegment(data._id)}${qs}`,
        'PUT',
        data,
      );
    }
    return this.request<FormioSubmission>(
      `/form/${idSegment(formId)}/submission${qs}`,
      'POST',
      data,
    );
  }

  async deleteSubmission(
    formId: string,
    submissionId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.request(
      `/form/${idSegment(formId)}/submission/${idSegment(submissionId)}`,
      'DELETE',
      undefined,
      signal,
    );
  }

  async loadRoles(query?: FormioQuery): Promise<{ _id: string; title?: string; name?: string }[]> {
    const qs = buildQueryString(query);
    const result = await this.request<{ _id: string; title?: string; name?: string }[]>(
      `/role${qs}`,
      'GET',
    );
    return Array.isArray(result) ? result : [];
  }

  async loadProject(): Promise<Record<string, unknown> & { access?: unknown[] }> {
    const project = await this.request<Record<string, unknown>>('', 'GET');
    if (project && typeof project === 'object' && !Array.isArray(project)) {
      return project as Record<string, unknown> & { access?: unknown[] };
    }
    const accessInfo = await this.loadAccessInfo().catch(() => ({}));
    return {
      access: [],
      ...(accessInfo && typeof accessInfo === 'object' && !Array.isArray(accessInfo)
        ? accessInfo
        : {}),
    } as Record<string, unknown> & { access?: unknown[] };
  }

  async currentUser(): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>('/current', 'GET');
  }

  async loadAccessInfo(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/access', 'GET');
  }

  async logout(): Promise<unknown> {
    return this.request('/logout', 'GET');
  }

  /**
   * GET /health — whitelisted, no auth. CE returns 200 when healthy (DB + schema OK).
   * 400 = unhealthy or "Invalid alias" if the server does not reserve "health" in
   * config.reservedForms. At deployment, add "health" to reservedForms in NODE_CONFIG.
   */
  async healthCheck(): Promise<{ ok: boolean; message?: string }> {
    try {
      await this.request<unknown>('/health', 'GET');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

function getClientOptions(config: PluginConfigReader): FormioCommunityEditionAPIv5Options {
  return {
    baseUrl: config.getRequired('ADMIN_API_URL'),
    username: config.getRequired('ADMIN_USERNAME'),
    password: config.getRequired('ADMIN_PASSWORD'),
    timeoutMs: config.getOptionalNumber('TIMEOUT_MS'),
  };
}

let shared: { key: string; client: FormioCommunityEditionAPIv5Client } | null = null;

/**
 * The process's Form.io client, logged in; null when the admin config is missing. Throws
 * FormioAuthError when the first login fails, and the next call tries again. `signal` cuts short
 * the wait for that login.
 */
export async function getAuthenticatedFormioClient(
  config: PluginConfigReader,
  signal?: AbortSignal,
): Promise<FormioCommunityEditionAPIv5Client | null> {
  const baseUrl = config.getOptional('ADMIN_API_URL');
  const username = config.getOptional('ADMIN_USERNAME');
  const password = config.getOptional('ADMIN_PASSWORD');
  if (!baseUrl || !username || !password) return null;
  const key = `${baseUrl}:${username}`;
  if (shared?.key !== key) {
    shared = { key, client: new FormioCommunityEditionAPIv5Client(getClientOptions(config)) };
  }
  const { client } = shared;
  await client.ensureLoggedIn(signal);
  return client;
}
