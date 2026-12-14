export class AppError extends Error {
  constructor(message: string, public readonly status = 500) {
    super(message);
  }
}

export function errorResponse(error: unknown) {
  const headers = { "Cache-Control": "no-store" };
  if (error instanceof AppError) {
    return Response.json({ error: error.message }, { status: error.status, headers });
  }
  console.error(error);
  return Response.json({ error: "The server could not complete this request. Please try again." }, { status: 500, headers });
}
