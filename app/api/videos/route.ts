import { jsonBody } from "@/lib/request";
import { getVideo, youtubeId } from "@/lib/youtube";
import { errorResponse } from "@/lib/yt-dlp";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { url } = await jsonBody(request);
    const video = await getVideo(youtubeId(url), true);
    return Response.json(video, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
