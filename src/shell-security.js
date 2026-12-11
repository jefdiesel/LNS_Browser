// The localhost browser's own page and API: what a site or another website must not reach.
import { createHash } from "node:crypto";
/** The shell's own page: only its own inline script runs, it talks only to this server, and the
 * site frame can only show this server's pages (a site can't navigate its frame elsewhere). */
export function shellCsp(html) {
  const text = html.toString("utf8");
  const hashes = [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`,
  );
  return [
    "default-src 'self'",
    `script-src ${hashes.join(" ") || "'none'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** A request from this browser's own page, or from a tool that sends no Origin (curl): a
 * website's request always carries its own Origin, or Sec-Fetch-Site: cross-site. */
export function sameOriginRequest(req, port) {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}
