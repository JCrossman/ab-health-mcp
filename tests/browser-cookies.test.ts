import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cookie, CookieJar } from 'tough-cookie';
import { browserCookiesToJar, describeCookies, type BrowserCookie } from '../src/api/browser-cookies.js';
import { fetchMyChartToken, MYCHART_HOME } from '../src/api/mychart-session.js';
import { homePage } from './fixtures.js';

afterEach(() => vi.unstubAllGlobals());

const HOST = 'myahsconnect.albertahealthservices.ca';
const API_URL = `https://${HOST}/MyChartPRD/api/test-results/GetList`;

function browserCookie(overrides: Partial<BrowserCookie> & Pick<BrowserCookie, 'name'>): BrowserCookie {
  return {
    value: 'synthetic',
    domain: HOST,
    path: '/',
    expires: -1,
    secure: true,
    httpOnly: true,
    ...overrides,
  };
}

describe('copying sign-in browser cookies into the Node session', () => {
  it('sends cookies that Chrome reports with a leading-dot domain', async () => {
    const { jar, dropped } = await browserCookiesToJar([
      browserCookie({ name: 'parent', domain: '.albertahealthservices.ca' }),
      browserCookie({ name: 'self', domain: `.${HOST}` }),
    ]);
    expect(dropped).toEqual([]);
    const sent = await jar.getCookieString(API_URL);
    expect(sent).toContain('parent=synthetic');
    expect(sent).toContain('self=synthetic');
  });

  it('keeps __Host- and __Secure- prefixed cookies', async () => {
    const { jar, dropped } = await browserCookiesToJar([
      browserCookie({ name: '__Host-session' }),
      browserCookie({ name: '__Secure-session', domain: '.albertahealthservices.ca' }),
    ]);
    expect(dropped).toEqual([]);
    const sent = await jar.getCookieString(API_URL);
    expect(sent).toContain('__Host-session=synthetic');
    expect(sent).toContain('__Secure-session=synthetic');
  });

  it('keeps host-only cookies on their own host', async () => {
    const { jar } = await browserCookiesToJar([browserCookie({ name: 'hostonly', path: '/MyChartPRD/' })]);
    expect(await jar.getCookieString(API_URL)).toContain('hostonly=synthetic');
    expect(await jar.getCookieString('https://other.albertahealthservices.ca/MyChartPRD/')).toBe('');
  });

  it('carries SameSite, expiry and path through', async () => {
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const { jar } = await browserCookiesToJar([
      browserCookie({ name: 'strict', sameSite: 'Strict', expires, path: '/MyChartPRD' }),
    ]);
    const [stored] = await jar.getCookies(API_URL);
    expect(stored).toBeInstanceOf(Cookie);
    expect(stored?.sameSite).toBe('strict');
    expect(stored?.path).toBe('/MyChartPRD');
    expect((stored?.expires as Date).getTime()).toBe(expires * 1000);
    expect(await jar.getCookieString(`https://${HOST}/other`)).toBe('');
  });

  it('reports cookies the jar refuses by name only', async () => {
    const { dropped } = await browserCookiesToJar([
      browserCookie({ name: '__Host-bad', path: '/MyChartPRD/' }),
    ]);
    expect(dropped).toEqual(['__Host-bad']);
  });

  it('describes cookies without exposing their values', () => {
    const text = describeCookies([
      browserCookie({ name: 'a', domain: '.albertahealthservices.ca', value: 'SECRET', sameSite: 'Lax' }),
    ]);
    expect(text).toBe('a domain path=/ secure httponly samesite=Lax session');
    expect(text).not.toContain('SECRET');
  });

  it('lets a copied dotted-domain session cookie authenticate the MyChart Home check', async () => {
    const { jar } = await browserCookiesToJar([
      browserCookie({ name: 'MyChartSession', domain: `.${HOST}` }),
    ]);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const cookie = new Headers(init?.headers).get('Cookie') ?? '';
      return cookie.includes('MyChartSession=synthetic')
        ? homePage()
        : new Response(null, { status: 302, headers: { Location: '/MyChartPRD/Authentication/Login' } });
    }));
    await expect(fetchMyChartToken(jar)).resolves.toBe('synthetic-token');
  });

  it('shows the old copy behaviour failed the same check', async () => {
    const jar = new CookieJar();
    await jar.setCookie(new Cookie({ key: 'MyChartSession', value: 'synthetic', domain: `.${HOST}`, path: '/', secure: true }), MYCHART_HOME);
    expect(await jar.getCookieString(MYCHART_HOME)).toBe('');
  });
});
