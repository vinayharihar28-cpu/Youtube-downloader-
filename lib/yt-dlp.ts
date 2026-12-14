import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { AppError } from "@/lib/errors";

const suffix = process.platform === "win32" ? ".exe" : "";
const rateLimitPauseSeconds = 60;
const runtime = globalThis as typeof globalThis & { videoTransferRetryAt?: number };

function rateLimitError(seconds: number) {
  const unit = seconds === 1 ? "second" : "seconds";
  return new AppError(`YouTube is rate limiting this server. Try again in ${seconds} ${unit}.`, 429, seconds);
}

function downloaderError(stderr: string) {
  if (/not a bot/i.test(stderr)) {
    return new AppError("YouTube requires verification for this download server.", 403);
  }
  if (/too many requests|http error 429|rate.?limit/i.test(stderr)) {
    runtime.videoTransferRetryAt = Date.now() + rateLimitPauseSeconds * 1000;
    return rateLimitError(rateLimitPauseSeconds);
  }
  if (/requested format is not available|no video formats found/i.test(stderr)) {
    return new AppError("The selected format is no longer available. Load the video's formats again.", 409);
  }
  if (/private video|video unavailable|members.only|sign in to confirm your age|not available in your country|drm protected/i.test(stderr)) {
    return new AppError("YouTube did not make this video available to the server. Check its visibility and availability.", 422);
  }
  if (/ffmpeg.*not (found|installed)|ffprobe.*not (found|installed)/i.test(stderr)) {
    return new AppError("FFmpeg and ffprobe are required for this download. Run the media tools setup on the server.", 503);
  }
  if (/no space left|not enough space|disk full/i.test(stderr)) {
    return new AppError("The server ran out of storage while preparing the file.", 507);
  }
  if (/timed out|failed to resolve|certificate verify failed|connection (refused|reset)/i.test(stderr)) {
    return new AppError("The server could not connect to YouTube. Try again shortly.", 502);
  }
  const detail = stderr.split(/\r?\n/).findLast((line) => line.startsWith("ERROR:"));
  if (detail) console.warn("yt-dlp", detail.replace(/https?:\/\/\S+/g, "[URL]").slice(0, 500));
  return new AppError("YouTube did not return a usable file. Reload the formats and try again.", 502);
}

export function runYtDlp(
  args: string[],
  options: { timeoutMs: number; onLine?: (line: string) => void },
) {
  const retryAfter = Math.ceil(((runtime.videoTransferRetryAt ?? 0) - Date.now()) / 1000);
  if (retryAfter > 0) return Promise.reject(rateLimitError(retryAfter));

  const bundledDirectory = join(process.cwd(), ".tools", "bin");
  const bundledDownloader = join(bundledDirectory, `yt-dlp${suffix}`);
  const executable = process.env.YTDLP_PATH?.trim() ||
    (existsSync(bundledDownloader) ? bundledDownloader : `yt-dlp${suffix}`);
  const ffmpegDirectory = process.env.FFMPEG_DIR?.trim() ||
    (existsSync(join(bundledDirectory, `ffmpeg${suffix}`)) ? bundledDirectory : undefined);

  const child = spawn(executable, [
    "--ignore-config", "--no-plugin-dirs", "--no-playlist", "--no-cache-dir", "--color", "never",
    "--no-js-runtimes", "--js-runtimes", `node:${process.execPath}`,
    "--socket-timeout", "15", "--extractor-retries", "2",
    ...(ffmpegDirectory ? ["--ffmpeg-location", ffmpegDirectory] : []),
    ...args,
  ], { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });

  return new Promise<string>((resolve, reject) => {
    let output = "";
    let stderr = "";
    let stopped: AppError | undefined;
    const stop = (error: AppError) => {
      stopped ??= error;
      child.kill();
    };
    const timeout = setTimeout(() => {
      stop(new AppError("The video request took too long. Please try again.", 504));
    }, options.timeoutMs).unref();

    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-16_384);
    });
    if (options.onLine) {
      createInterface({ input: child.stdout }).on("line", options.onLine);
      createInterface({ input: child.stderr }).on("line", options.onLine);
    } else {
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        if (stopped) return;
        output += chunk;
        if (output.length > 16 * 1024 * 1024) {
          stop(new AppError("The format list exceeded the server's response limit.", 502));
        }
      });
    }

    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      reject(error.code === "ENOENT"
        ? new AppError("yt-dlp is missing. Run the media tools setup on the server.", 503)
        : new AppError("The server could not start the media downloader.", 503));
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (stopped) reject(stopped);
      else if (code !== 0) reject(downloaderError(stderr));
      else resolve(output);
    });
  });
}
