import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/errors";

const downloadLinkLifetime = 60 * 60 * 1000;
const downloadId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function isDownloadId(value: unknown): value is string {
  return typeof value === "string" && downloadId.test(value);
}

export function secureEqual(first: string, second: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(first), digest(second));
}

export function usesRemoteWorker() {
  return process.env.VERCEL === "1" || Boolean(process.env.DOWNLOAD_WORKER_URL?.trim());
}

function downloadWorkerSecret() {
  return process.env.DOWNLOAD_WORKER_SECRET?.trim();
}

function remoteWorkerConfig() {
  const origin = process.env.DOWNLOAD_WORKER_URL?.trim();
  const secret = downloadWorkerSecret();
  if (!origin || !secret) {
    throw new AppError("This site needs a download server. Set the server URL and shared secret in the deployment settings.", 503);
  }

  const url = URL.canParse(origin) ? new URL(origin) : undefined;
  const loopback = url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new AppError("The download server URL must be an HTTPS origin, such as https://my-worker.onrender.com.", 503);
  }
  return { url, secret };
}

export async function requestDownloadWorker(path: string, body?: object) {
  const { url, secret } = remoteWorkerConfig();
  const headers = new Headers({ Authorization: `Bearer ${secret}`, Accept: "application/json" });
  if (body) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(new URL(path, url), {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(body ? 125_000 : 20_000),
    });
  } catch {
    throw new AppError("The download server did not respond. If it is starting up, try again in a moment.", 503);
  }

  const contentType = response.headers.get("content-type");
  if (response.status === 401 || !contentType?.startsWith("application/json")) {
    await response.body?.cancel();
    throw new AppError("The download server could not be reached with the configured URL and shared secret.", 503);
  }

  const replyHeaders = new Headers({ "Content-Type": contentType, "Cache-Control": "no-store" });
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) replyHeaders.set("Retry-After", retryAfter);
  return new Response(response.body, { status: response.status, headers: replyHeaders });
}

function fileSignature(id: string, expires: string, secret: string) {
  return createHmac("sha256", secret).update(`download-file:${id}:${expires}`).digest("base64url");
}

export function signedDownloadUrl(id: string) {
  const { url, secret } = remoteWorkerConfig();
  const file = new URL(`/api/downloads/${id}/file`, url);
  const expires = String(Date.now() + downloadLinkLifetime);
  file.searchParams.set("expires", expires);
  file.searchParams.set("signature", fileSignature(id, expires, secret));
  return file.href;
}

function hasFileSignature(id: string, query: URLSearchParams, secret: string) {
  const expires = query.get("expires");
  const signature = query.get("signature");
  if (!expires || !signature) return false;

  const expiry = Number(expires);
  if (!Number.isSafeInteger(expiry) || expiry <= Date.now()) return false;
  return secureEqual(signature, fileSignature(id, expires, secret));
}

export function authorizeDownloadWorker(authorization: string | null | undefined, file?: { id: string; query: URLSearchParams }) {
  const secret = downloadWorkerSecret();
  if (!secret || usesRemoteWorker()) return;
  if (secureEqual(authorization ?? "", `Bearer ${secret}`) || (file && hasFileSignature(file.id, file.query, secret))) return;
  throw new AppError("Open this download from the connected web app.", 401);
}
