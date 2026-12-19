/**
 * The host admission policy of the `/session-trash` routes.
 *
 * This file exists because of a concrete failure: the weekly session prune (a
 * plain local script, run by a scheduled task) could never talk to the route.
 * The host admits every registered route before the handler sees it, and a
 * route that declares no `auth` rule needs a host credential — the desktop
 * session cookie or a signed token cookie. Both live inside processes a script
 * cannot reach, so the script was answered with a bare `401 unauthorized`
 * before the plugin ran at all, and every prune silently cleaned nothing.
 *
 * The rule under test is therefore: a loopback caller with the browser fences
 * satisfied is admitted anonymously; everything else keeps the credential
 * requirement.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { isLoopbackPeer, isTrustedCaller, trashAuthPolicy } from "../../lib/host/access.js";

/**
 * @param {object} headers - request headers.
 * @returns {object} a host-shaped auth request.
 */
const request = (headers) => ({ headers });

/**
 * @param {string} remoteAddress - the socket's peer address.
 * @returns {object} a request whose socket came from that address.
 */
const fromPeer = (remoteAddress, headers = { host: "127.0.0.1:61063" }) => ({ headers, socket: { remoteAddress } });

test("a loopback caller without browser fences is admitted anonymously", () => {
  assert.equal(trashAuthPolicy(request({ host: "127.0.0.1:61063" })), "anonymous");
  assert.equal(trashAuthPolicy(request({ host: "localhost:61063" })), "anonymous");
  assert.equal(trashAuthPolicy(request({ host: "[::1]:61063" })), "anonymous");
  // A 127.0.0.0/8 sibling is loopback under the shipped rule too.
  assert.equal(trashAuthPolicy(request({ host: "127.9.9.9:61063" })), "anonymous");
});

test("a cross-site or cross-origin loopback caller still needs a credential", () => {
  assert.equal(trashAuthPolicy(request({ host: "127.0.0.1:61063", "sec-fetch-site": "cross-site" })), "required");
  assert.equal(trashAuthPolicy(request({ host: "127.0.0.1:61063", origin: "http://evil.example" })), "required");
  // Same-origin is fine.
  assert.equal(trashAuthPolicy(request({ host: "127.0.0.1:61063", origin: "http://127.0.0.1:61063" })), "anonymous");
});

test("a non-loopback authority always needs a credential", () => {
  // The rebinding name: it reaches loopback but is not loopback.
  assert.equal(trashAuthPolicy(request({ host: "evil.example:61063" })), "required");
  // A LAN host that hosts the browser UI still has to prove it is a session.
  assert.equal(trashAuthPolicy(request({ host: "dsh.lan:61063" })), "required");
  // No Host header at all: nothing to trust.
  assert.equal(trashAuthPolicy(request({})), "required");
  assert.equal(trashAuthPolicy({}), "required");
});

test("a malformed Origin is treated as a foreign origin", () => {
  assert.equal(trashAuthPolicy(request({ host: "127.0.0.1:61063", origin: "not-a-url" })), "required");
});

test("the socket's peer address is read, not the Host header", () => {
  assert.equal(isLoopbackPeer(fromPeer("127.0.0.1")), true);
  assert.equal(isLoopbackPeer(fromPeer("::1")), true);
  // An IPv4 listener on a dual-stack socket reports the mapped form.
  assert.equal(isLoopbackPeer(fromPeer("::ffff:127.0.0.1")), true);
  assert.equal(isLoopbackPeer(fromPeer("192.168.1.20")), false);
  // No socket, no address, no claim.
  assert.equal(isLoopbackPeer({ headers: {} }), false);
  assert.equal(isLoopbackPeer(fromPeer("")), false);
});

test("an anonymous caller must have connected from this machine", () => {
  // The scenario the Host header alone cannot catch: a remote client that
  // claims a loopback authority. Without the peer check it would be admitted.
  assert.equal(isTrustedCaller(fromPeer("192.168.1.20"), []), false);
  assert.equal(isTrustedCaller(fromPeer("127.0.0.1"), []), true);
  // A caller the host authenticated already proved itself with a credential.
  assert.equal(isTrustedCaller(fromPeer("192.168.1.20"), [], { peer: { principal: { kind: "owner" } } }), true);
});

test("an authenticated caller still has to pass the browser fences", () => {
  const peer = { principal: { kind: "owner" } };
  assert.equal(isTrustedCaller(fromPeer("127.0.0.1", { host: "127.0.0.1:1", "sec-fetch-site": "cross-site" }), [], { peer }), false);
  assert.equal(isTrustedCaller(fromPeer("127.0.0.1", { host: "127.0.0.1:1", origin: "http://evil.example" }), [], { peer }), false);
});
