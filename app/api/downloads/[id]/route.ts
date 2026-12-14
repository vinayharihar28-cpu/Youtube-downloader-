import { authorizeDownloadWorker, isDownloadId, requestDownloadWorker, usesRemoteWorker } from "@/lib/download-worker";
import { downloadStatus } from "@/lib/downloads";
import { AppError, errorResponse } from "@/lib/errors";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    authorizeDownloadWorker(request.headers.get("authorization"));
    const { id } = await params;
    if (!isDownloadId(id)) throw new AppError("Choose a download first.", 400);
    if (usesRemoteWorker()) return await requestDownloadWorker(`/api/downloads/${id}`);
    return Response.json(downloadStatus(id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
