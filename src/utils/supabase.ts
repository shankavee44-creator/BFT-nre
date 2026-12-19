/**
 * Legacy Supabase client has been disconnected.
 * All application persistence (user_profiles, kyc_verifications, funded_accounts,
 * self_funded_accounts, demo_accounts, deposits, withdrawals, trade_history,
 * transaction_history) runs through server-side Neon PostgreSQL API routes (`/api/*`).
 *
 * This module provides a zero-network typed compatibility stub so legacy utility imports
 * never issue external requests to Supabase.
 */

export const SUPABASE_URL = '';
export const SUPABASE_ANON_KEY = '';
export const getSupabaseUrl = (): string => '';
export const getSupabaseAnonKey = (): string => '';

export interface NoopQueryResult<T = any> {
  data: T;
  error: any;
  count?: number | null;
}

export interface NoopQueryBuilder {
  select: (...args: any[]) => NoopQueryBuilder;
  insert: (...args: any[]) => NoopQueryBuilder;
  update: (...args: any[]) => NoopQueryBuilder;
  upsert: (...args: any[]) => NoopQueryBuilder;
  delete: (...args: any[]) => NoopQueryBuilder;
  eq: (...args: any[]) => NoopQueryBuilder;
  neq: (...args: any[]) => NoopQueryBuilder;
  gt: (...args: any[]) => NoopQueryBuilder;
  gte: (...args: any[]) => NoopQueryBuilder;
  lt: (...args: any[]) => NoopQueryBuilder;
  lte: (...args: any[]) => NoopQueryBuilder;
  like: (...args: any[]) => NoopQueryBuilder;
  ilike: (...args: any[]) => NoopQueryBuilder;
  is: (...args: any[]) => NoopQueryBuilder;
  in: (...args: any[]) => NoopQueryBuilder;
  contains: (...args: any[]) => NoopQueryBuilder;
  or: (...args: any[]) => NoopQueryBuilder;
  not: (...args: any[]) => NoopQueryBuilder;
  filter: (...args: any[]) => NoopQueryBuilder;
  order: (...args: any[]) => NoopQueryBuilder;
  limit: (...args: any[]) => NoopQueryBuilder;
  range: (...args: any[]) => NoopQueryBuilder;
  single: () => Promise<NoopQueryResult<any>>;
  maybeSingle: () => Promise<NoopQueryResult<any>>;
  then: <TResult1 = NoopQueryResult<any[]>, TResult2 = never>(
    onFulfilled?: ((value: NoopQueryResult<any[]>) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ) => Promise<TResult1 | TResult2>;
  catch: <TResult = never>(
    onRejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null
  ) => Promise<NoopQueryResult<any[]> | TResult>;
}

export interface NoopRealtimeChannel {
  on: (event: string, filter: any, callback: (payload: any) => void) => NoopRealtimeChannel;
  subscribe: (callback?: (status: string, err?: any) => void) => NoopRealtimeChannel;
  unsubscribe: () => Promise<string>;
}

function createNoopQueryBuilder(): NoopQueryBuilder {
  const singleResult: NoopQueryResult<any> = { data: null, error: null, count: 0 };
  const listResult: NoopQueryResult<any[]> = { data: [], error: null, count: 0 };
  const builder: NoopQueryBuilder = {
    select: () => builder,
    insert: () => builder,
    update: () => builder,
    upsert: () => builder,
    delete: () => builder,
    eq: () => builder,
    neq: () => builder,
    gt: () => builder,
    gte: () => builder,
    lt: () => builder,
    lte: () => builder,
    like: () => builder,
    ilike: () => builder,
    is: () => builder,
    in: () => builder,
    contains: () => builder,
    or: () => builder,
    not: () => builder,
    filter: () => builder,
    order: () => builder,
    limit: () => builder,
    range: () => builder,
    single: () => Promise.resolve(singleResult),
    maybeSingle: () => Promise.resolve(singleResult),
    then: (onFulfilled, onRejected) => Promise.resolve(listResult).then(onFulfilled, onRejected),
    catch: (onRejected) => Promise.resolve(listResult).catch(onRejected),
  };
  return builder;
}

function createNoopChannel(): NoopRealtimeChannel {
  const channel: NoopRealtimeChannel = {
    on: (_event, _filter, _callback) => channel,
    subscribe: () => channel,
    unsubscribe: () => Promise.resolve('ok'),
  };
  return channel;
}

export interface NoopSupabaseClient {
  from: (table: string) => NoopQueryBuilder;
  rpc: (fn: string, params?: Record<string, any>) => Promise<NoopQueryResult<any>>;
  functions: {
    invoke: (name: string, options?: any) => Promise<NoopQueryResult<any>>;
  };
  channel: (name: string, opts?: any) => NoopRealtimeChannel;
  removeChannel: (channel: any) => Promise<string>;
  realtime: {
    setAuth: (token?: string | null) => void;
  };
  storage: {
    from: (bucket: string) => {
      upload: (...args: any[]) => Promise<NoopQueryResult<any>>;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
    };
  };
  auth: {
    getSession: () => Promise<{ data: { session: any }; error: any }>;
    getUser: () => Promise<{ data: { user: any }; error: any }>;
    signOut: () => Promise<{ error: any }>;
    updateUser: (attrs: any) => Promise<{ data: { user: any }; error: any }>;
    onAuthStateChange: (
      callback: (event: string, session: any) => void
    ) => { data: { subscription: { unsubscribe: () => void } } };
    signInWithPassword: (creds: any) => Promise<{ data: { user: any; session: any }; error: any }>;
    signUp: (creds: any) => Promise<{ data: { user: any; session: any }; error: any }>;
  };
}

export const supabase: NoopSupabaseClient = {
  from: () => createNoopQueryBuilder(),
  rpc: () => Promise.resolve({ data: null, error: null }),
  functions: {
    invoke: () => Promise.resolve({ data: null, error: null }),
  },
  channel: () => createNoopChannel(),
  removeChannel: () => Promise.resolve('ok'),
  realtime: {
    setAuth: () => {},
  },
  storage: {
    from: () => ({
      upload: () => Promise.resolve({ data: null, error: null }),
      getPublicUrl: (path: string) => ({ data: { publicUrl: path || '' } }),
    }),
  },
  auth: {
    getSession: () => Promise.resolve({ data: { session: null }, error: null }),
    getUser: () => Promise.resolve({ data: { user: null }, error: null }),
    signOut: () => Promise.resolve({ error: null }),
    updateUser: () => Promise.resolve({ data: { user: null }, error: null }),
    onAuthStateChange: () => ({
      data: {
        subscription: {
          unsubscribe: () => {},
        },
      },
    }),
    signInWithPassword: () =>
      Promise.resolve({
        data: { user: null, session: null },
        error: { message: 'Use /api/auth/login (Neon PostgreSQL).' },
      }),
    signUp: () =>
      Promise.resolve({
        data: { user: null, session: null },
        error: { message: 'Use /api/auth/register (Neon PostgreSQL).' },
      }),
  },
};

export async function ensureSupabaseProfileAndDemoAccount(_params: {
  userId: string;
  email: string;
  fullName?: string;
  referralCode?: string;
  sponsorCode?: string | null;
  numericId?: string;
}): Promise<{ ok: boolean; profile?: any; error?: string }> {
  return { ok: true };
}
