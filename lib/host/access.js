/**
 * Who may call this plugin's host routes.
 *
 * The routes can move and erase session logs, so they are restricted the same way
 * DSH already restricts its own `/api` bridge: the request's authority must be a
 * loopback address or an authority this deployment declares as trusted, and the
 * browser fences (`Sec-Fetch-Site`, `Origin`) must not name another site.
 *
 * The rule deliberately mirrors the shipped `isTrustedApiRequest` in
 * `@deepseek-ai/dsh-client-connection` rather than inventing a narrower one:
 * accepting only `127.0.0.1` would break an ordinary LAN deployment, and
 * accepting more than loopback without the browser fences would open the
 * DNS-rebinding and cross-site paths those fences exist to close.
 *
 * Note on pairing: earlier revisions of this plugin also accepted a "paired
 * device" cookie through a `remoteWebUiPairing` service. No such service exists
 * in DSH 0.2.0-rc.2 (the identifier appears nowhere in the shipped application),
 * so that branch was dead code and has been removed rather than documented as if
 * it worked. Trusted non-loopback deployments are supported through
 * `trustedHosts`, which is real and readable from the connection service.
 *
 * @module dsh-session-trash/host/access
 */

/**
 * Whether a hostname is a loopback address in any of the spellings a browser or
 * a proxy may produce: `localhost`, `::1`, or any `127.0.0.0/8` literal.
 *
 * @param {string|undefined} hostname - hostname from a parsed authority.
 * @returns {boolean} true for loopback spellings.
 */
export function isLoopbackHostname(hostname) {
  if (typeof hostname !== "string") return false;
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const parts = hostname.split(".");
  return parts.length === 4 && parts[0] === "127" && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/**
 * Parse an authority (`host`, `host:port`, `[::1]:port`) into its parts.
 *
 * @param {string} authority - the `Host` header or a `trustedHosts` entry.
 * @returns {{hostname: string, host: string, port: string}|undefined} the parts, or undefined when unparseable.
 */
export function parseAuthority(authority) {
  if (typeof authority !== "string" || authority === "") return undefined;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    if (end === -1) return undefined;
    const hostname = authority.slice(0, end + 1);
    const rest = authority.slice(end + 1);
    if (rest === "") return { hostname, host: authority, port: "" };
    if (!rest.startsWith(":")) return undefined;
    return { hostname, host: authority, port: rest.slice(1) };
  }
  const separator = authority.lastIndexOf(":");
  if (separator === -1) return { hostname: authority, host: authority, port: "" };
  const hostname = authority.slice(0, separator);
  const port = authority.slice(separator + 1);
  if (hostname === "" || !/^\d+$/.test(port)) return { hostname: authority, host: authority, port: "" };
  return { hostname, host: authority, port };
}

/**
 * Whether a request authority matches one configured trusted host.
 *
 * A port-less entry matches any port for that host; an entry with a port must
 * match the whole authority.
 *
 * @param {{hostname: string, host: string}} hostUrl - parsed request authority.
 * @param {string[]} trustedHosts - configured authorities.
 * @returns {boolean} true when the authority is trusted.
 */
export function isTrustedAuthority(hostUrl, trustedHosts) {
  return (Array.isArray(trustedHosts) ? trustedHosts : []).some((entry) => {
    const entryUrl = parseAuthority(entry);
    if (entryUrl === undefined) return false;
    return entryUrl.port === "" ? entryUrl.hostname === hostUrl.hostname : entryUrl.host === hostUrl.host;
  });
}

/**
 * Whether the request authority passes the host fence.
 *
 * @param {import("node:http").IncomingMessage} request - incoming request.
 * @param {string[]} trustedHosts - authorities this deployment serves.
 * @returns {boolean} true when the authority is loopback or trusted.
 */
export function isTrustedAuthorityRequest(request, trustedHosts) {
  const host = request.headers.host;
  if (typeof host !== "string") return false;
  const hostUrl = parseAuthority(host);
  if (hostUrl === undefined) return false;
  return isLoopbackHostname(hostUrl.hostname) || isTrustedAuthority(hostUrl, trustedHosts);
}

/**
 * Whether the TCP peer of a request is this machine.
 *
 * The `Host` header is a claim, not a fact: a remote client can send
 * `Host: 127.0.0.1:61063` while connecting to the LAN address. Every
 * authority check in this file reads the header, so a header-only fence would
 * hand that client everything a local script gets.
 *
 * The socket's own peer address is the one fact the client cannot forge, so it
 * is what separates "a process on this machine" from "a process somewhere
 * else". IPv4-mapped IPv6 (`::ffff:127.0.0.1`) is loopback too, because Node
 * reports it that way for an IPv4 listener on a dual-stack socket.
 *
 * @param {import("node:http").IncomingMessage} request - incoming request.
 * @returns {boolean} true when the peer is a loopback address.
 */
export function isLoopbackPeer(request) {
  const address = request?.socket?.remoteAddress;
  if (typeof address !== "string" || address === "") return false;
  // Node reports the IPv4 peer of a dual-stack socket in its mapped form, and
  // the IPv6 loopback without the brackets an authority would carry.
  const host = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (host === "::1") return true;
  return isLoopbackHostname(host);
}

/**
 * Whether this request may enter the routes.
 *
 * Three fences, all required: a loopback or trusted authority (so a DNS-rebinding
 * name fails), no cross-site `Sec-Fetch-Site` (so another site's page fails), and
 * an absent or same-authority `Origin` (so a request forged from another origin
 * fails even when it reaches loopback).
 *
 * When the caller was admitted ANONYMOUSLY (the host passed no peer, because
 * the route's `auth` rule answered `anonymous`), the authority it presented is
 * only a claim, and a remote client can make that claim. The socket's peer
 * address is the one fact it cannot forge, so an anonymous caller must also
 * have connected from this machine. A caller the host authenticated (a peer
 * was passed) already proved itself with a credential, so it only has to pass
 * the fences above.
 *
 * @param {import("node:http").IncomingMessage} request - incoming request.
 * @param {string[]} trustedHosts - authorities this deployment serves.
 * @param {object} [options] - admission facts.
 * @param {object|null} [options.peer] - the peer the host admitted, or null/undefined for an anonymous admission.
 * @returns {boolean} true when the caller is trusted.
 */
export function isTrustedCaller(request, trustedHosts, { peer } = {}) {
  if (!isTrustedAuthorityRequest(request, trustedHosts)) return false;
  if (request.headers["sec-fetch-site"] === "cross-site") return false;
  const origin = request.headers.origin;
  if (origin !== undefined) {
    try {
      const hostUrl = parseAuthority(request.headers.host);
      if (new URL(origin).host !== hostUrl.host) return false;
    } catch {
      return false;
    }
  }
  // No peer means the host admitted this request anonymously: the caller
  // presented no credential, so it has to be this machine itself.
  if (peer === undefined || peer === null) return isLoopbackPeer(request);
  return true;
}

/**
 * The host admission policy for the `/session-trash` routes.
 *
 * The host runs every registered route through its own admission before the
 * handler sees it, and a route that does not declare an `auth` rule is admitted
 * only with a HOST CREDENTIAL (the desktop session cookie, or a signed token
 * cookie). Those credentials live inside the desktop main process and inside
 * the connection service's own launch token — a local script, a cron job or a
 * scheduled task has no way to present them, so such a caller is answered with
 * a bare `401 unauthorized` before the plugin ever runs.
 *
 * That made this plugin's HTTP surface unusable from exactly the places that
 * need it most: the weekly maintenance scripts that prune old sessions, and
 * the scheduled tasks that report on them.
 *
 * So the policy grants an anonymous admission to a caller that presents a
 * loopback authority and satisfies the browser fences:
 *
 *   - loopback authority + no cross-site `Sec-Fetch-Site` + absent or
 *     same-authority `Origin` → `anonymous`.
 *   - anything else → `required`. A request that arrives on a non-loopback
 *     authority keeps the host's credential requirement, so a LAN deployment
 *     still needs a real session.
 *
 * The rule deliberately does NOT extend the anonymous grant to a configured
 * `trustedHosts` entry: a trusted LAN host may host the browser UI, but a
 * process on that host must still prove it is a session.
 *
 * This policy can only read the request's HEADERS — the host's auth callback
 * receives the request with a `socket` that exposes nothing but `destroyed` —
 * so the authority it reads is the caller's own claim. The handler closes that
 * gap with the socket's peer address: an anonymous admission is only honoured
 * when the connection physically came from this machine.
 *
 * @param {{headers?: Record<string, unknown>}} request - the host's auth request.
 * @returns {"anonymous"|"required"} the admission policy for this request.
 */
export function trashAuthPolicy(request) {
  const headers = request?.headers ?? {};
  const host = headers.host;
  if (typeof host !== "string") return "required";
  const hostUrl = parseAuthority(host);
  if (hostUrl === undefined || !isLoopbackHostname(hostUrl.hostname)) return "required";
  if (headers["sec-fetch-site"] === "cross-site") return "required";
  const origin = headers.origin;
  if (origin !== undefined) {
    try {
      if (new URL(origin).host !== hostUrl.host) return "required";
    } catch {
      return "required";
    }
  }
  return "anonymous";
}
