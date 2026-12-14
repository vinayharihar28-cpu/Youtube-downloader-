import { authorizeDownloadWorker, requestDownloadWorker, usesRemoteWorker } from "@/lib/download-worker";
import { createDownload } from "@/lib/downloads";
import { AppError, errorResponse } from "@/lib/errors";
import { jsonBody } from "@/lib/request";
import { getVideo, isVideoId } from "@/lib/youtube";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    authorizeDownloadWorker(request.headers.get("authorization"));
    const { videoId, formatId, audioId } = await jsonBody(request);
    if (!isVideoId(videoId)) throw new AppError("Load a valid YouTube video first.", 400);
    if (usesRemoteWorker()) return await requestDownloadWorker("/api/downloads", { videoId, formatId, audioId });
    const status = createDownload(await getVideo(videoId), formatId, audioId);
    return Response.json(status, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
