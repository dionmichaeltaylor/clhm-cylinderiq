import { createHash, randomBytes } from 'node:crypto';

const issuer = 'https://auth.monday.com';
const scope = 'boards:read';
const callbackPath = '/v1/monday/oauth/callback';
const nonce = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('base64url');
const oauthError = code => Object.assign(new Error(code), { code });

/*
 * The caller supplies an authenticated, stable CLHM subject to begin() and
 * accessToken(). The host supplies an encrypted durable store:
 * - createState(key, record, ttlMs) and takeState(key); take is atomic and single-use.
 * - withGrant(subject, fn); exclusive across replicas, with tx.get() and tx.save().
 * - tx.save() commits durably before resolving and cannot be rolled back by fn.
 * verifyIdentity(subject, accessToken) must confirm the approved Monday account and user
 * against the CLHM subject using trusted provider identity, not the app-supplied redirect.
 * No routes are enabled by importing this module.
 */
export function createMondayOAuth({clientId, clientSecret, redirectUri, subdomain, store, verifyIdentity, fetcher = globalThis.fetch, now = Date.now}) {
  const redirect = new URL(redirectUri);
  if (redirect.protocol !== 'https:' || redirect.pathname !== callbackPath ||
      redirect.username || redirect.password || redirect.hash || redirect.search ||
      !clientId || !clientSecret || typeof verifyIdentity !== 'function' || !/^[a-z0-9][a-z0-9-]*$/.test(subdomain ?? '') ||
      !['createState','takeState','withGrant'].every(key => typeof store?.[key] === 'function'))
    throw new Error('Invalid Monday OAuth configuration');

  async function exchange(params, previous) {
    let response, data;
    try {
      response = await fetcher(issuer + '/oauth_ms/oauth/token', {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/json','Accept':'application/json'},
        body:JSON.stringify({...params,client_id:clientId,client_secret:clientSecret})
      });
      data = await response.json();
    } catch {
      throw oauthError('monday_exchange_unconfirmed');
    }
    if (!response.ok) throw oauthError(data?.error === 'invalid_grant' ? 'monday_reauthorize' : 'monday_exchange_unconfirmed');
    const scopes = (typeof data?.scope === 'string' ? data.scope : previous?.scope ?? '').trim().split(/\s+/);
    if (scopes.length !== 1 || scopes[0] !== scope ||
        data.token_type?.toLowerCase() !== 'bearer' ||
        typeof data.access_token !== 'string' || !data.access_token ||
        typeof data.refresh_token !== 'string' || !data.refresh_token ||
        data.refresh_token === previous?.refreshToken ||
        !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0 ||
        !Number.isSafeInteger(now() + data.expires_in * 1000))
      throw oauthError('monday_token_response_rejected');
    return {accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:now()+data.expires_in*1000,scope};
  }

  return {
    async begin(subject) {
      if (typeof subject !== 'string' || !subject) throw oauthError('monday_staff_sign_in_required');
      const state = nonce(), verifier = nonce(), ttlMs = 10*60*1000;
      await store.createState(digest(state), {subject,verifier,expiresAt:now()+ttlMs}, ttlMs);
      const url = new URL(issuer + '/oauth2/authorize');
      url.search = new URLSearchParams({client_id:clientId,redirect_uri:redirect.href,
        scope,state,subdomain,code_challenge:digest(verifier),code_challenge_method:'S256'}).toString();
      return url.href;
    },
    async callback(query) {
      for (const key of ['state','iss','code','status','error'])
        if (query.getAll(key).length > 1) throw oauthError('monday_callback_rejected');
      const state = query.get('state'), code = query.get('code');
      if (!/^[A-Za-z0-9_-]{43}$/.test(state ?? '') || query.get('iss') !== issuer)
        throw oauthError('monday_callback_rejected');
      const grant = await store.takeState(digest(state));
      if (!grant || grant.expiresAt <= now() || !grant.subject)
        throw oauthError('monday_callback_rejected');
      if (query.get('error') || query.get('status') !== 'success' ||
          !code || code.length > 8192 || /[\s\x00-\x1f]/.test(code))
        throw oauthError('monday_callback_rejected');
      await store.withGrant(grant.subject, async tx => {
        const pair = await exchange({grant_type:'authorization_code',code,code_verifier:grant.verifier,redirect_uri:redirect.href});
        if (await verifyIdentity(grant.subject,pair.accessToken) !== true)
          throw oauthError('monday_identity_mismatch');
        await tx.save(pair);
      });
    },
    async accessToken(subject, rejectedToken) {
      if (typeof subject !== 'string' || !subject) throw oauthError('monday_staff_sign_in_required');
      return store.withGrant(subject, async tx => {
        const pair = await tx.get();
        if (!pair || pair.refreshInProgress || pair.scope !== scope)
          throw oauthError('monday_reauthorize');
        if (pair.accessToken !== rejectedToken && pair.expiresAt > now()+60000) return pair.accessToken;
        // Persist a fail-closed marker before calling the provider. After a crash
        // or lost response, require reauthorization rather than replaying a rotated token.
        await tx.save({...pair,refreshInProgress:true});
        const updated = await exchange({grant_type:'refresh_token',refresh_token:pair.refreshToken},pair);
        await tx.save(updated);
        return updated.accessToken;
      });
    }
  };
}
