import { authorizeDownloadWorker, requestDownloadWorker, usesRemoteWorker } from "@/lib/download-worker";
import { errorResponse } from "@/lib/errors";
import { jsonBody } from "@/lib/request";
import { getVideo, youtubeId, youtubeUrl } from "@/lib/youtube";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    authorizeDownloadWorker(request.headers.get("authorization"));
    const { url } = await jsonBody(request);
    const id = youtubeId(url);
    if (usesRemoteWorker()) return await requestDownloadWorker("/api/videos", { url: youtubeUrl(id) });
    const video = await getVideo(id, true);
    return Response.json(video, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
