export type MediaFormat = {
  id: string;
  kind: "muxed" | "video" | "audio";
  extension: string;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  videoBitrate?: number;
  audioCodec?: string;
  dynamicRange?: string;
  audioBitrate?: number;
  language?: string;
  note?: string;
  size?: { bytes: number; estimated: boolean };
};

export type Video = {
  id: string;
  title: string;
  channel?: string;
  duration?: number;
  formats: MediaFormat[];
};

export type DownloadStatus = { id: string } & (
  | { state: "preparing" | "merging" }
  | { state: "downloading"; percent?: number; speed?: number }
  | { state: "ready"; filename: string; bytes: number }
  | { state: "failed"; error: string }
);

export function resolution(format: MediaFormat) {
  const declared = format.note?.match(/^(\d{2,4})p(?:\d{2,3})?(?:\s|,|$)/)?.[1];
  if (format.kind !== "audio" && declared) return Number(declared);
  if (format.width && format.height) return Math.min(format.width, format.height);
  return format.height ?? 0;
}

export function resolutionLabel(pixels: number) {
  if (pixels === 2160) return "4K (2160p)";
  if (pixels === 4320) return "8K (4320p)";
  return pixels > 0 ? `${pixels}p` : "Unknown resolution";
}

export function outputExtension(format: MediaFormat, audio?: MediaFormat) {
  if (!audio) return format.extension;
  if (format.extension === "mp4" && ["m4a", "mp4"].includes(audio.extension)) return "mp4";
  if (format.extension === "webm" && audio.extension === "webm") return "webm";
  return "mkv";
}

export function defaultAudio(formats: MediaFormat[], video: MediaFormat) {
  const audio = formats.filter((format) => format.kind === "audio");
  return audio.find((format) => outputExtension(video, format) === video.extension) ?? audio[0];
}

export function readableCodec(codec?: string) {
  if (!codec) return undefined;
  if (codec.startsWith("av01")) return "AV1";
  if (codec.startsWith("vp09") || codec.startsWith("vp9")) return "VP9";
  if (codec.startsWith("vp08") || codec.startsWith("vp8")) return "VP8";
  if (codec.startsWith("avc")) return "H.264";
  if (codec.startsWith("hvc") || codec.startsWith("hev")) return "HEVC";
  if (codec.startsWith("mp4a")) return "AAC";
  if (codec === "opus") return "Opus";
  return codec;
}

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1));
  return `${(bytes / 1024 ** index).toLocaleString("en", { maximumFractionDigits: index ? 1 : 0 })} ${units[index]}`;
}
