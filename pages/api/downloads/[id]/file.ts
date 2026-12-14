import type { NextApiRequest, NextApiResponse } from "next";
import { sendDownload } from "@/lib/downloads";
import { AppError, errorResponse } from "@/lib/yt-dlp";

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
    if (typeof id !== "string") throw new AppError("Choose a download first.", 400);
    await sendDownload(id, request, response);
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) {
      response.destroy();
      return;
    }
    const result = errorResponse(error);
    response.status(result.status).json(await result.json());
  }
}
