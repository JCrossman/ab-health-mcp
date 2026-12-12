/**
 * Copy cookies captured from the sign-in browser into a tough-cookie jar.
 *
 * Chrome (via Puppeteer/CDP) reports a cookie that was set with a Domain
 * attribute as ".example.com", and a host-only cookie as "example.com".
 * tough-cookie does not canonicalize a domain passed to the Cookie
 * constructor: a leading-dot domain is stored but never matches a request,
 * and a __Host- cookie without hostOnly=true is silently discarded. Either
 * way the Node-side session loses the cookie while the browser still has it.
 *
 * This module is pure (no Puppeteer import) so it can be unit tested.
 */

import { Cookie, CookieJar } from 'tough-cookie';

/** The subset of a Puppeteer/CDP cookie this module needs. */
export interface BrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  secure: boolean;
  httpOnly?: boolean;
  sameSite?: string;
}

function toSameSite(value: string | undefined): 'strict' | 'lax' | 'none' | undefined {
  switch (value?.toLowerCase()) {
    case 'strict': return 'strict';
    case 'lax': return 'lax';
    case 'none': return 'none';
    default: return undefined;
  }
}

export function toToughCookie(bc: BrowserCookie): Cookie {
  const hostOnly = !bc.domain.startsWith('.');
  return new Cookie({
    key: bc.name,
    value: bc.value,
    domain: bc.domain.replace(/^\./, '').toLowerCase(),
    hostOnly,
    path: bc.path || '/',
    secure: bc.secure,
    httpOnly: bc.httpOnly ?? false,
    expires: bc.expires > 0 ? new Date(bc.expires * 1000) : 'Infinity',
    sameSite: toSameSite(bc.sameSite),
  });
}

export interface CopiedCookies {
  jar: CookieJar;
  /** Names of cookies the jar refused. Names only — never values. */
  dropped: string[];
}

export async function browserCookiesToJar(cookies: readonly BrowserCookie[]): Promise<CopiedCookies> {
  const jar = new CookieJar();
  const dropped: string[] = [];
  for (const bc of cookies) {
    const cookie = toToughCookie(bc);
    const cookieUrl = `https://${cookie.domain}${cookie.path}`;
    try {
      // setCookie resolves undefined when a prefix rule silently rejects a cookie.
      const stored = await jar.setCookie(cookie, cookieUrl);
      if (!stored) dropped.push(bc.name);
    } catch {
      dropped.push(bc.name);
    }
  }
  return { jar, dropped };
}

/**
 * Describe cookie attributes for diagnostics without exposing values.
 * Cookie names and flags are not secret; values are session credentials.
 */
export function describeCookies(cookies: readonly BrowserCookie[]): string {
  return cookies.map(bc => [
    bc.name,
    bc.domain.startsWith('.') ? 'domain' : 'host-only',
    `path=${bc.path}`,
    bc.secure ? 'secure' : 'insecure',
    bc.httpOnly ? 'httponly' : '',
    bc.sameSite ? `samesite=${bc.sameSite}` : '',
    bc.expires > 0 ? 'persistent' : 'session',
  ].filter(Boolean).join(' ')).join('; ');
}
