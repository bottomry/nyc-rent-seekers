const PREFIX = "/nyc-rent-seekers";

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy":
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Permitted-Cross-Domain-Policies": "none",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Ensure trailing slash so relative ./assets/ and ./data/ URLs resolve under /nyc-rent-seekers/.
    if (url.pathname === PREFIX) {
      url.pathname = PREFIX + "/";
      return Response.redirect(url.toString(), 301);
    }

    const strippedPath = url.pathname.startsWith(PREFIX)
      ? url.pathname.slice(PREFIX.length) || "/"
      : url.pathname;
    const assetUrl = new URL(url.toString());
    assetUrl.pathname = strippedPath;

    const upstream = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    const headers = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      headers.set(k, v);
    }
    if (strippedPath.startsWith("/assets/")) {
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
    } else if (strippedPath.endsWith(".json") || strippedPath.endsWith(".geojson")) {
      headers.set("Cache-Control", "public, max-age=300, must-revalidate");
    } else if (strippedPath === "/" || strippedPath.endsWith(".html")) {
      headers.set("Cache-Control", "public, max-age=300, must-revalidate");
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  },
};
