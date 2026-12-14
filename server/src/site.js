// The website at quake.viosarcade.xyz: the repository's GitHub Pages site (SITE_ORIGIN, e.g.
// https://agitationskeleton.github.io/sharequake), served through this Worker on its own custom
// domain. (A Worker custom domain makes its own DNS record; the site itself stays on Pages, built
// by .github/workflows/pages.yml. Every address in the site is relative, so it works under both.)
//
// GitHub sends a project site on to the account's own domain when it has one, so redirects are
// followed here; only a folder's trailing-slash redirect goes back to the browser, so that relative
// addresses resolve. The Pages site must not be given a custom domain of its own: GitHub would
// then redirect to quake.viosarcade.xyz, which is this Worker.

export async function handleSite(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
  const origin = String(env.SITE_ORIGIN || '').replace(/\/$/, '');
  if (!origin) return new Response('no site', { status: 404 });
  const up = await fetch(origin + url.pathname + url.search, {
    method: request.method, headers: { 'User-Agent': 'ShareQuake site' }, redirect: 'follow',
    cf: { cacheEverything: true, cacheTtl: 300 },
  });
  const final = new URL(up.url || origin + url.pathname);
  if (!url.pathname.endsWith('/') && final.pathname.endsWith(url.pathname + '/')) {
    return Response.redirect(new URL(url.pathname + '/' + url.search, url).href, 301);
  }
  const headers = new Headers(up.headers);
  for (const h of ['set-cookie', 'x-github-request-id', 'x-proxy-cache', 'x-fastly-request-id']) headers.delete(h);
  return new Response(up.body, { status: up.status, headers });
}
