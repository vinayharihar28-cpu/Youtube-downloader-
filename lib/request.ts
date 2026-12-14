import { AppError } from "@/lib/errors";

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new AppError("Send this request as JSON.", 415);
  const value = await request.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("The request was not valid JSON.", 400);
  }
  return value;
}
