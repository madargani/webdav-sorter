---
status: accepted
---

# Pinned WebDAV host via WEBDAV_BASE_URL, narrowing ADR 0001

ADR 0001 framed the tool as working against **any** WebDAV server the user
points it at. For a pinned deployment we deliberately narrow that premise:
the operator sets the host once via the `WEBDAV_BASE_URL` environment
variable, and end users enter only credentials and the path — the
Connect screen shows no host input.

We decided: when `WEBDAV_BASE_URL` is set, the proxy **enforces** it —
incoming requests carrying a different `x-webdav-base` (or `?base=`) are
rejected, so the frontend hiding the input is a convenience, not the
security boundary. When the variable is unset, the tool keeps the
original behavior unchanged: the user chooses the host on the Connect
screen, and existing stored connections keep working. Enforcement lives
server-side because a frontend-only pin would leave the proxy an open
relay to arbitrary hosts.

## Consequences

- The proxy is no longer host-agnostic in pinned deployments; it is a
  forwarder to exactly one configured origin.
- Pinned deployments gain SSRF protection relative to the unpinned mode;
  unpinned mode retains the trust model of ADR 0001.
- ADR 0001's rationale (proxy for CORS, thumbnails, HEIC) is unaffected;
  only its "any server, user-chosen" premise is scoped.
