export class AppError extends Error {
  constructor(message: string, public readonly status = 500, public readonly retryAfter?: number) {
    super(message);
  }
}

export function errorResponse(error: unknown) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (error instanceof AppError) {
    if (error.retryAfter !== undefined) headers.set("Retry-After", String(error.retryAfter));
    return Response.json({ error: error.message }, { status: error.status, headers });
  }
  console.error(error);
  return Response.json({ error: "The server could not complete this request. Please try again." }, { status: 500, headers });
}
