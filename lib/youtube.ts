import { resolution, type MediaFormat, type Video } from "@/lib/media";
import { AppError } from "@/lib/errors";
import { runYtDlp } from "@/lib/yt-dlp";

const cacheDuration = 3 * 60 * 1000;
const maxCachedVideos = 64;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const formatIdPattern = /^[A-Za-z0-9._-]{1,64}$/;

type FormatInfo = {
  format_id?: string;
  ext?: string;
  url?: string;
  has_drm?: boolean | string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
  fps?: number;
  dynamic_range?: string;
  vbr?: number;
  tbr?: number;
  abr?: number;
  language?: string;
  format_note?: string;
  filesize?: number;
  filesize_approx?: number;
};

type VideoInfo = {
  id?: string;
  title?: string;
  channel?: string;
  channel_id?: string;
  uploader?: string;
  duration?: number;
  live_status?: string;
  formats?: FormatInfo[];
};

type LookupState = {
  inspections: Map<string, Promise<Video>>;
  cache: Map<string, { video: Video; expires: number }>;
};

const runtime = globalThis as typeof globalThis & { videoTransferLookups?: LookupState };
const state = runtime.videoTransferLookups ??= { inspections: new Map(), cache: new Map() };

export function isVideoId(value: unknown): value is string {
  return typeof value === "string" && videoIdPattern.test(value);
}

export function youtubeUrl(id: string) {
  return `https://www.youtube.com/watch?v=${id}`;
}

export function youtubeId(value: unknown) {
  const invalidLink = new AppError("Paste a YouTube watch, Shorts, or youtu.be link for a single video.", 400);
  if (typeof value !== "string" || !value.trim() || value.length > 2048) throw invalidLink;

  let url: URL;
  try {
    const input = value.trim();
    url = new URL(input.includes("://") ? input : `https://${input}`);
  } catch {
    throw invalidLink;
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) {
    throw invalidLink;
  }

  let id: string | null | undefined;
  if (["youtu.be", "www.youtu.be"].includes(url.hostname)) {
    id = url.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
  } else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)) {
    id = url.pathname === "/watch" ? url.searchParams.get("v") :
      url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
  }
  if (!isVideoId(id)) throw invalidLink;
  return id;
}

function numberField(value?: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function normalizeFormat(format: FormatInfo): MediaFormat | undefined {
  if (!format.url || format.has_drm === true || !format.format_id || !formatIdPattern.test(format.format_id) ||
      !format.ext || !/^[a-z0-9]{1,8}$/.test(format.ext)) return undefined;

  const videoCodec = format.vcodec === "none" ? undefined : format.vcodec;
  const audioCodec = format.acodec === "none" ? undefined : format.acodec;
  if (!videoCodec && !audioCodec) return undefined;

  const exactSize = numberField(format.filesize);
  const size = exactSize ?? numberField(format.filesize_approx);
  return {
    id: format.format_id,
    kind: videoCodec ? (audioCodec ? "muxed" : "video") : "audio",
    extension: format.ext,
    width: numberField(format.width),
    height: numberField(format.height),
    fps: numberField(format.fps),
    videoCodec,
    videoBitrate: numberField(format.vbr ?? (videoCodec && !audioCodec ? format.tbr : undefined)),
    audioCodec,
    dynamicRange: format.dynamic_range,
    audioBitrate: numberField(format.abr),
    language: format.language,
    note: format.format_note,
    size: size ? { bytes: size, estimated: !exactSize } : undefined,
  };
}

async function inspectVideo(id: string): Promise<Video> {
  const output = await runYtDlp(["--dump-single-json", "--skip-download", "--", youtubeUrl(id)], { timeoutMs: 60_000 });
  let info: VideoInfo;
  try {
    info = JSON.parse(output);
  } catch {
    throw new AppError("YouTube returned an unreadable format list. Please try again.", 502);
  }
  if (info.id !== id) throw new AppError("The link did not resolve to the requested YouTube video.", 422);
  if (["is_live", "is_upcoming", "post_live"].includes(info.live_status ?? "")) {
    throw new AppError("This video is live, upcoming, or still processing. Try again after YouTube publishes the replay.", 422);
  }
  const allowedChannels = (process.env.YOUTUBE_CHANNEL_IDS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (allowedChannels.length && !allowedChannels.includes(info.channel_id ?? "")) {
    throw new AppError("This video is outside the channels configured for this app.", 403);
  }

  // yt-dlp orders formats from least to most preferred. Keep that order as a tie-breaker.
  const formats = new Map<string, MediaFormat>();
  for (const entry of [...(info.formats ?? [])].reverse()) {
    const format = normalizeFormat(entry);
    if (format && !formats.has(format.id)) formats.set(format.id, format);
  }
  if (!formats.size) throw new AppError("No downloadable media formats were returned for this video.", 422);

  return {
    id,
    title: info.title || "YouTube video",
    channel: info.channel || info.uploader,
    duration: numberField(info.duration),
    formats: [...formats.values()].sort((first, second) =>
      resolution(second) - resolution(first) || (second.fps ?? 0) - (first.fps ?? 0)),
  };
}

export function invalidateVideoFormats(id: string) {
  state.cache.delete(id);
}

export async function getVideo(id: string) {
  const active = state.inspections.get(id);
  if (active) return active;
  const cached = state.cache.get(id);
  if (cached && cached.expires > Date.now()) return cached.video;
  if (state.inspections.size >= 4) throw new AppError("The server is checking several videos. Try again shortly.", 429);

  const inspection = inspectVideo(id).then((video) => {
    state.cache.delete(id);
    if (state.cache.size >= maxCachedVideos) {
      const oldest = state.cache.keys().next().value;
      if (oldest) state.cache.delete(oldest);
    }
    state.cache.set(id, { video, expires: Date.now() + cacheDuration });
    return video;
  }).finally(() => state.inspections.delete(id));
  state.inspections.set(id, inspection);
  return inspection;
}
