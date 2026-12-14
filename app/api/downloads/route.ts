import { createDownload } from "@/lib/downloads";
import { jsonBody } from "@/lib/request";
import { getVideo, isVideoId } from "@/lib/youtube";
import { AppError, errorResponse } from "@/lib/yt-dlp";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { videoId, formatId, audioId } = await jsonBody(request);
    if (!isVideoId(videoId)) throw new AppError("Load a valid YouTube video first.", 400);
    const status = createDownload(await getVideo(videoId), formatId, audioId);
    return Response.json(status, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
