// HTTPS front door: https://<name>.<account>.workers.dev -> the HTTP ALB.
// UPSTREAM is passed at deploy time by `infra/farm.sh https`.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const upstream = new URL(env.UPSTREAM);
    const own = url.origin;
    if (url.protocol === 'http:' && url.hostname.endsWith('.workers.dev')) {
      url.protocol = 'https:';
      return Response.redirect(url.href, 308);
    }
    // Set the parts one by one: resolving the path against UPSTREAM would let "//host" pick the target.
    url.protocol = upstream.protocol;
    url.hostname = upstream.hostname;
    url.port = upstream.port;
    const headers = new Headers(request.headers);
    // nginx only accepts writes whose Origin is its own site. Translate ours; leave any other
    // Origin alone so cross-site writes are still rejected.
    if (headers.get('Origin') === own) headers.set('Origin', upstream.origin);
    // The body is streamed both ways, so the live event stream is not buffered.
    return fetch(url, { method: request.method, headers, body: request.body, redirect: 'manual' });
  },
};
