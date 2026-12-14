import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const { APP_USERNAME: username, APP_PASSWORD: password } = process.env;
  if (!username && !password) return NextResponse.next();
  if (!username || !password) return new NextResponse("Configure both APP_USERNAME and APP_PASSWORD.", { status: 503 });

  const authorization = request.headers.get("authorization") ?? "";
  const provided = authorization.match(/^Basic ([A-Za-z0-9+/=]+)$/i)?.[1] ?? "";
  const expected = Buffer.from(`${username}:${password}`).toString("base64");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (timingSafeEqual(digest(provided), digest(expected))) return NextResponse.next();

  return new NextResponse("Sign in to Video Transfer.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Video Transfer", charset="UTF-8"', "Cache-Control": "no-store" },
  });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
