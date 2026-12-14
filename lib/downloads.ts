import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { outputExtension, type DownloadStatus, type MediaFormat, type Video } from "@/lib/media";
import { invalidateVideoFormats, youtubeUrl } from "@/lib/youtube";
import { AppError } from "@/lib/errors";
import { runYtDlp } from "@/lib/yt-dlp";

type DownloadFile = {
  path: string;
  filename: string;
  bytes: number;
  contentType: string;
};

type Job = {
  key: string;
  status: DownloadStatus;
  directory?: string;
  file?: DownloadFile;
  expires: number;
  readers: number;
};

const tempRoot = join(tmpdir(), "video-transfer");
const fileLifetime = 60 * 60 * 1000;
const failureLifetime = 5 * 60 * 1000;
const maxDownloads = 2;
const runtime = globalThis as typeof globalThis & { videoTransferJobs?: Map<string, Job> };

function jobs() {
  if (runtime.videoTransferJobs) return runtime.videoTransferJobs;
  const store = new Map<string, Job>();
  runtime.videoTransferJobs = store;
  setInterval(() => {
    for (const [id, job] of store) {
      if (job.expires > Date.now() || job.readers > 0) continue;
      store.delete(id);
      void cleanJob(job);
    }
  }, 60_000).unref();
  return store;
}

async function cleanJob(job: Job) {
  const directory = job.directory;
  if (directory && dirname(resolve(directory)) === resolve(tempRoot) &&
      basename(directory).startsWith(`${job.status.id}-`)) {
    try {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
      job.directory = undefined;
    } catch {
      console.warn(`Could not remove download files for job ${job.status.id}.`);
    }
  }
}

export function createDownload(video: Video, formatId: unknown, audioId: unknown) {
  const format = video.formats.find((entry) => entry.id === formatId);
  const audio = video.formats.find((entry) => entry.id === audioId && entry.kind === "audio");
  if (!format || (audioId != null && (!audio || format.kind !== "video"))) {
    throw new AppError("Choose a video or audio format from the available options.", 400);
  }

  const key = `${video.id}:${format.id}:${audio?.id ?? ""}`;
  const store = jobs();
  const existing = [...store.values()].find((job) =>
    job.key === key && job.status.state !== "failed" && (job.expires > Date.now() || job.readers > 0));
  if (existing) return existing.status;

  const active = [...store.values()].filter((job) => job.expires === Infinity).length;
  if (active >= maxDownloads) throw new AppError("The server is preparing two downloads. Try again shortly.", 429);

  const id = randomUUID();
  const job: Job = { key, status: { id, state: "preparing" }, expires: Infinity, readers: 0 };
  store.set(id, job);
  void prepareDownload(job, video, format, audio);
  return job.status;
}

function fileType(extension: string, audioOnly: boolean) {
  switch (extension) {
    case "mp4": return audioOnly ? "audio/mp4" : "video/mp4";
    case "m4a": return "audio/mp4";
    case "webm": return audioOnly ? "audio/webm" : "video/webm";
    case "mkv": return "video/x-matroska";
    case "3gp": return "video/3gpp";
    case "ogg": return "audio/ogg";
    default: return "application/octet-stream";
  }
}

async function prepareDownload(job: Job, video: Video, format: MediaFormat, audio?: MediaFormat) {
  const { id } = job.status;
  try {
    await mkdir(tempRoot, { recursive: true });
    const directory = await mkdtemp(join(tempRoot, `${id}-`));
    job.directory = directory;
    let outputPath: string | undefined;

    await runYtDlp([
      "--no-simulate", "--no-mtime", "--retries", "3", "--fragment-retries", "3",
      "--abort-on-unavailable-fragments", "--no-hls-use-mpegts", "--no-keep-video",
      "--format", audio ? `${format.id}+${audio.id}` : format.id,
      ...(audio ? ["--merge-output-format", outputExtension(format, audio)] : []),
      "--paths", directory, "--output", "media.%(ext)s",
      "--progress", "--newline", "--progress-delta", "0.5",
      "--progress-template", "download:transfer-progress:%(progress)j",
      "--progress-template", "postprocess:transfer-processing:%(progress.status)s",
      "--print", "after_move:transfer-file:%(filepath)j",
      "--", youtubeUrl(video.id),
    ], {
      timeoutMs: 3 * 60 * 60 * 1000,
      onLine(line) {
        if (line.startsWith("transfer-processing:")) {
          job.status = { id, state: "merging" };
          return;
        }
        try {
          if (line.startsWith("transfer-file:")) {
            outputPath = JSON.parse(line.slice("transfer-file:".length));
          } else if (line.startsWith("transfer-progress:")) {
            const progress = JSON.parse(line.slice("transfer-progress:".length));
            const total = progress.total_bytes || progress.total_bytes_estimate;
            const percent = total > 0 && progress.downloaded_bytes >= 0
              ? Math.min(100, Math.round(progress.downloaded_bytes * 100 / total)) : undefined;
            job.status = {
              id, state: "downloading", percent,
              speed: typeof progress.speed === "number" && progress.speed > 0 ? progress.speed : undefined,
            };
          }
        } catch {
          // Progress lines are optional. The final file is validated after the process closes.
        }
      },
    });

    const path = typeof outputPath === "string" ? resolve(directory, outputPath) : "";
    if (!path || dirname(path) !== resolve(directory) || !/^media\.[a-z0-9]{1,8}$/i.test(basename(path))) {
      throw new AppError("The downloader did not produce a usable file. Please try again.", 502);
    }
    const file = await stat(path);
    if (!file.isFile() || file.size === 0) throw new AppError("The downloaded file was empty. Please try again.", 502);

    const extension = extname(path).slice(1).toLowerCase();
    const title = video.title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120).toWellFormed() || "YouTube video";
    const filename = `${title} [${video.id}].${extension}`;
    job.file = { path, filename, bytes: file.size, contentType: fileType(extension, format.kind === "audio") };
    job.status = { id, state: "ready", filename, bytes: file.size };
    job.expires = Date.now() + fileLifetime;
  } catch (error) {
    if (!(error instanceof AppError)) console.error(error);
    if (error instanceof AppError && error.status === 409) invalidateVideoFormats(video.id);
    job.status = {
      id, state: "failed",
      error: error instanceof AppError ? error.message : "The server could not prepare the file. Please try again.",
    };
    job.expires = Date.now() + failureLifetime;
    await cleanJob(job);
  }
}

function getJob(id: string) {
  const job = jobs().get(id);
  if (!job || (job.expires <= Date.now() && job.readers === 0)) {
    throw new AppError("This download has expired. Prepare the video again to get a new file.", 404);
  }
  return job;
}

export function downloadStatus(id: string) {
  return getJob(id).status;
}

function byteRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return undefined;
  return { start, end };
}

export async function sendDownload(id: string, request: IncomingMessage, response: ServerResponse) {
  const job = getJob(id);
  const file = job.file;
  if (!file) throw new AppError("The file is still being prepared or failed to download.", 409);

  const etag = `"${id}-${file.bytes}"`;
  const filename = encodeURIComponent(file.filename).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const headers: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename="youtube-${id}${extname(file.path)}"; filename*=UTF-8''${filename}`,
    "Content-Type": file.contentType,
    "ETag": etag,
    "X-Content-Type-Options": "nosniff",
  };

  const range = request.headers.range;
  const ifRange = request.headers["if-range"];
  const partial = Boolean(range && (!ifRange || ifRange === etag));
  const bounds = partial && range ? byteRange(range, file.bytes) : { start: 0, end: file.bytes - 1 };
  if (!bounds) {
    response.writeHead(416, { ...headers, "Content-Range": `bytes */${file.bytes}`, "Content-Length": "0" });
    response.end();
    return;
  }

  headers["Content-Length"] = String(bounds.end - bounds.start + 1);
  if (partial) headers["Content-Range"] = `bytes ${bounds.start}-${bounds.end}/${file.bytes}`;
  const status = partial ? 206 : 200;
  job.expires = Date.now() + fileLifetime;
  response.writeHead(status, headers);
  if (request.method === "HEAD") {
    response.end();
    return;
  }

  job.readers++;
  try {
    await pipeline(createReadStream(file.path, bounds), response);
  } finally {
    job.readers--;
    job.expires = Date.now() + fileLifetime;
  }
}
