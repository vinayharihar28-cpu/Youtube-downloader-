import type { NextApiRequest, NextApiResponse } from "next";
import { authorizeDownloadWorker, isDownloadId, signedDownloadUrl, usesRemoteWorker } from "@/lib/download-worker";
import { sendDownload } from "@/lib/downloads";
import { AppError, errorResponse } from "@/lib/errors";

// App Router responses discard Content-Length. The Node response preserves it for resuming files.
export const config = { api: { bodyParser: false, responseLimit: false } };

export default async function file(request: NextApiRequest, response: NextApiResponse) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    response.status(405).end();
    return;
  }

  try {
    const { id } = request.query;
    if (!isDownloadId(id)) throw new AppError("Choose a download first.", 400);
    if (usesRemoteWorker()) {
      const url = signedDownloadUrl(id);
      response.setHeader("Cache-Control", "private, no-store");
      response.redirect(307, url);
      return;
    }
    const query = new URL(request.url ?? "/", "http://localhost").searchParams;
    authorizeDownloadWorker(request.headers.authorization, { id, query });
    await sendDownload(id, request, response);
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) {
      response.destroy();
      return;
    }
    const result = errorResponse(error);
    response.setHeader("Cache-Control", "no-store");
    response.status(result.status).json(await result.json());
  }
}
