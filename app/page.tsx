"use client";

import {
  ArrowRight, Check, ChevronDown, CircleAlert, ClipboardPaste,
  Download, ExternalLink, Film, Link2, LoaderCircle, Music2,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  defaultAudio, formatBytes, outputExtension, readableCodec, resolution, resolutionLabel,
  type DownloadStatus, type MediaFormat, type Video,
} from "@/lib/media";

class RequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function requestJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new RequestError(data?.error ?? "The server could not complete this request. Try again.", response.status);
  }
  return data as T;
}

function postJson<T>(path: string, body: object) {
  return requestJson<T>(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

function durationLabel(seconds: number) {
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  if (!parts[0]) parts.shift();
  return parts.map((part, index) => index ? String(part).padStart(2, "0") : String(part)).join(":");
}

function audioLabel(format: MediaFormat) {
  return [readableCodec(format.audioCodec), format.audioBitrate && `${Math.round(format.audioBitrate)} kbps`, format.language]
    .filter(Boolean).join(" · ");
}

function sizeLabel(size?: MediaFormat["size"]) {
  if (!size) return "Size varies";
  return `${size.estimated ? "≈ " : ""}${formatBytes(size.bytes)}`;
}

function ErrorNotice({ message }: { message: string }) {
  return <p className="notice error" role="alert"><CircleAlert size={17} aria-hidden="true" />{message}</p>;
}

function FormatRow({ format, checked, disabled, onSelect }: {
  format: MediaFormat; checked: boolean; disabled: boolean; onSelect: () => void;
}) {
  const label = format.kind === "audio" ? audioLabel(format) : resolutionLabel(resolution(format));
  const details = format.kind === "audio" ? format.note : [
    format.width && format.height && `${format.width} × ${format.height}`,
    format.fps && `${format.fps} fps`,
    readableCodec(format.videoCodec),
    format.videoBitrate && `${Math.round(format.videoBitrate).toLocaleString("en")} kbps`,
    format.dynamicRange && format.dynamicRange !== "SDR" && format.dynamicRange,
    format.kind === "muxed" && `${readableCodec(format.audioCodec)} audio`,
  ].filter(Boolean).join(" · ");

  return (
    <label className={`format-row${checked ? " selected" : ""}`}>
      <input type="radio" name="format" checked={checked} disabled={disabled} onChange={onSelect} />
      <span className="format-description" title={[
        format.videoCodec, format.audioCodec, format.note, `Format ${format.id}`,
      ].filter(Boolean).join(" · ")}>
        <strong>{label || "Audio"}</strong>
        {details && <span>{details}</span>}
      </span>
      <span className="extension">{format.extension.toUpperCase()}</span>
      <span className="file-size">{sizeLabel(format.size)}</span>
    </label>
  );
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [video, setVideo] = useState<Video | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [mode, setMode] = useState<"video" | "audio">("video");
  const [quality, setQuality] = useState("");
  const [formatId, setFormatId] = useState("");
  const [audioId, setAudioId] = useState("");
  const [starting, setStarting] = useState(false);
  const [download, setDownload] = useState<DownloadStatus | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const guide = useRef<HTMLDetailsElement>(null);
  const startedFile = useRef<string | null>(null);

  const running = download !== null && ["preparing", "downloading", "merging"].includes(download.state);
  const activeId = running ? download.id : null;
  const busy = starting || running;
  const formats = video?.formats ?? [];
  const videoFormats = formats.filter((format) => format.kind !== "audio");
  const audioFormats = formats.filter((format) => format.kind === "audio");
  const qualities = [...new Set(videoFormats.map(resolution).filter(Boolean))];
  const visibleFormats = mode === "audio" ? audioFormats :
    videoFormats.filter((format) => !quality || resolution(format) === Number(quality));
  const selected = formats.find((format) => format.id === formatId);
  const selectedAudio = selected?.kind === "video" ? audioFormats.find((format) => format.id === audioId) : undefined;
  const extension = selected && outputExtension(selected, selectedAudio).toUpperCase();
  const outputSize = selectedAudio && selected?.size && selectedAudio.size
    ? { bytes: selected.size.bytes + selectedAudio.size.bytes, estimated: true }
    : selectedAudio ? undefined : selected?.size;

  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let errors = 0;

    async function poll() {
      try {
        const status = await requestJson<DownloadStatus>(`/api/downloads/${activeId}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        errors = 0;
        setDownload(status);
        if (status.state !== "failed" && status.state !== "ready") timer = setTimeout(poll, 1000);
      } catch (error) {
        if (controller.signal.aborted) return;
        errors++;
        if ((error instanceof RequestError && error.status === 404) || errors >= 4) {
          setDownloadError(error instanceof Error ? error.message : "Could not check the download. Try again.");
          setDownload(null);
        } else {
          timer = setTimeout(poll, 1500 * errors);
        }
      }
    }

    timer = setTimeout(poll, 600);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [activeId]);

  useEffect(() => {
    if (download?.state !== "ready" || startedFile.current === download.id) return;
    startedFile.current = download.id;
    const link = document.createElement("a");
    link.href = `/api/downloads/${download.id}/file`;
    link.download = download.filename;
    document.body.append(link);
    link.click();
    link.remove();
  }, [download]);

  function selectFormat(format: MediaFormat | undefined, available = formats) {
    setFormatId(format?.id ?? "");
    setAudioId(format?.kind === "video" ? defaultAudio(available, format)?.id ?? "" : "");
    setDownload(null);
    setDownloadError("");
  }

  async function pasteLink() {
    input.current?.focus();
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setUrl(text.trim());
      setLookupError("");
    } catch {
      setLookupError("Use Ctrl+V or Cmd+V to paste the link into the field.");
    }
  }

  async function loadVideo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || lookingUp) return;
    setLookingUp(true);
    setLookupError("");
    setVideo(null);
    selectFormat(undefined);
    try {
      const result = await postJson<Video>("/api/videos", { url });
      const first = result.formats.find((format) => format.kind !== "audio") ?? result.formats[0];
      setVideo(result);
      setMode(first?.kind === "audio" ? "audio" : "video");
      setQuality("");
      selectFormat(first, result.formats);
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : "Could not load this video. Try again.");
    } finally {
      setLookingUp(false);
    }
  }

  async function startDownload() {
    if (!video || !selected || busy) return;
    setStarting(true);
    setDownload(null);
    setDownloadError("");
    try {
      setDownload(await postJson<DownloadStatus>("/api/downloads", {
        videoId: video.id, formatId: selected.id, audioId: selectedAudio?.id,
      }));
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Could not start the download. Try again.");
    } finally {
      setStarting(false);
    }
  }

  const downloadMessage = download?.state === "downloading" ? "Fetching the selected tracks" :
    download?.state === "merging" ? "Finalizing the file" : "Preparing the download";
  const progress = download?.state === "downloading" ? download : undefined;

  return (
    <>
      <header className="site-header">
        <div className="shell header-inner">
          <a className="brand" href="/" aria-label="Video Transfer home">
            <span className="brand-mark"><Download size={19} strokeWidth={2.4} aria-hidden="true" /></span>
            <span>Video Transfer</span>
          </a>
          <a className="guide-link" href="#download-guide" onClick={() => { if (guide.current) guide.current.open = true; }}>
            Download guide <ArrowRight size={15} aria-hidden="true" />
          </a>
        </div>
      </header>

      <main className="shell workspace">
        <div className="intro">
          <h1>Download a YouTube video</h1>
          <p>Choose the exact video or audio stream, including 4K when available.</p>
        </div>

        <form className="surface search" onSubmit={loadVideo} aria-busy={lookingUp}>
          <label htmlFor="video-url">YouTube link</label>
          <div className="search-controls">
            <div className="url-field">
              <Link2 size={19} aria-hidden="true" />
              <input id="video-url" ref={input} type="text" inputMode="url" autoComplete="url" spellCheck={false}
                placeholder="https://www.youtube.com/watch?v=…" value={url} required maxLength={2048}
                aria-describedby="link-help" onChange={(event) => setUrl(event.target.value)} />
              <button className="paste" type="button" onClick={pasteLink}>
                <ClipboardPaste size={16} aria-hidden="true" /> Paste
              </button>
            </div>
            <button className="button primary" type="submit" disabled={lookingUp || busy || !url.trim()}>
              {lookingUp ? "Finding formats" : "Find formats"}
              {lookingUp ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <ArrowRight size={17} aria-hidden="true" />}
            </button>
          </div>
          <p id="link-help" className="hint">Supports watch links, Shorts, and youtu.be links.</p>
          {lookupError && <ErrorNotice message={lookupError} />}
          {lookingUp && <p className="notice" role="status">Checking the formats available for this video…</p>}
        </form>

        {video && (
          <section className="surface result" aria-labelledby="video-title">
            <div className="video-summary">
              <div className="thumbnail">
                <Film size={26} aria-hidden="true" />
                <Image src={`https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`} width={320} height={180}
                  loading="eager" sizes="(max-width: 620px) 115px, 178px" alt=""
                  onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} />
              </div>
              <div className="video-info">
                <h2 id="video-title">{video.title}</h2>
                <p>{[video.channel, video.duration && durationLabel(video.duration)].filter(Boolean).join(" · ")}</p>
                <a href={`https://www.youtube.com/watch?v=${video.id}`} target="_blank" rel="noreferrer">
                  View on YouTube <ExternalLink size={13} aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="format-controls">
              <div className="switcher" role="group" aria-label="Media type">
                {([
                  { value: "video", label: "Video", icon: Film, list: videoFormats },
                  { value: "audio", label: "Audio only", icon: Music2, list: audioFormats },
                ] as const).map(({ value, label, icon: Icon, list }) => (
                  <button type="button" key={value} aria-pressed={mode === value} disabled={busy || !list.length}
                    onClick={() => {
                      if (value === mode) return;
                      setMode(value);
                      setQuality("");
                      selectFormat(list[0]);
                    }}>
                    <Icon size={16} aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
              {mode === "video" && qualities.length > 1 && (
                <label className="select-wrap">
                  <span className="sr-only">Filter by resolution</span>
                  <select value={quality} disabled={busy} onChange={(event) => {
                    const value = event.target.value;
                    setQuality(value);
                    if (value && selected && resolution(selected) !== Number(value)) {
                      selectFormat(videoFormats.find((format) => resolution(format) === Number(value)));
                    }
                  }}>
                    <option value="">All resolutions</option>
                    {qualities.map((value) => <option key={value} value={value}>{resolutionLabel(value)}</option>)}
                  </select>
                  <ChevronDown size={15} aria-hidden="true" />
                </label>
              )}
            </div>

            <fieldset className="formats">
              <legend className="sr-only">Available {mode} formats</legend>
              {visibleFormats.map((format) => (
                <FormatRow key={format.id} format={format} checked={selected?.id === format.id}
                  disabled={busy} onSelect={() => selectFormat(format)} />
              ))}
            </fieldset>

            {selected?.kind === "video" && audioFormats.length > 0 && (
              <div className="audio-setting">
                <div>
                  <label htmlFor="audio-track">Audio track</label>
                  <p className="hint">The selected video and audio are joined without re-encoding.</p>
                </div>
                <div className="select-wrap">
                  <select id="audio-track" value={audioId} disabled={busy} onChange={(event) => {
                    setAudioId(event.target.value);
                    setDownload(null);
                    setDownloadError("");
                  }}>
                    <option value="">Video only</option>
                    {audioFormats.map((format) => (
                      <option key={format.id} value={format.id}>
                        {audioLabel(format)} · {format.extension.toUpperCase()}{format.note ? ` · ${format.note}` : ""}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={15} aria-hidden="true" />
                </div>
              </div>
            )}

            <div className="download-controls">
              <div>
                <strong>{extension} download</strong>
                <p className="hint">
                  {selected?.kind === "audio" ? "Audio only" : selectedAudio || selected?.kind === "muxed" ? "Video and audio" : "Video only"}
                  {outputSize ? ` · ${sizeLabel(outputSize)}` : ""}
                </p>
              </div>
              {download?.state === "ready" ? (
                <a className="button primary" href={`/api/downloads/${download.id}/file`} download={download.filename}>
                  <Download size={17} aria-hidden="true" /> Save file again
                </a>
              ) : (
                <button className="button primary" type="button" onClick={startDownload} disabled={!selected || busy}>
                  {busy ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
                  {busy ? "Preparing" : "Download"}
                </button>
              )}
            </div>

            {busy && (
              <div className="notice transfer-progress" role="status">
                <div><strong>{downloadMessage}</strong>{progress?.speed && <span>{formatBytes(progress.speed)}/s</span>}</div>
                <progress aria-label={selectedAudio ? "Current track download progress" : "Download progress"}
                  max={100} value={progress?.percent} />
                {progress?.percent !== undefined && <small>{selectedAudio ? "Current track · " : ""}{progress.percent}%</small>}
              </div>
            )}
            {download?.state === "ready" && (
              <p className="notice success" role="status"><Check size={17} aria-hidden="true" />
                File ready · {formatBytes(download.bytes)}. Use Save file again if your browser didn’t start it.
              </p>
            )}
            {(downloadError || download?.state === "failed") && (
              <ErrorNotice message={downloadError || (download?.state === "failed" ? download.error : "")} />
            )}
          </section>
        )}

        <details className="download-guide" id="download-guide" ref={guide}>
          <summary>How downloads work <ChevronDown size={17} aria-hidden="true" /></summary>
          <p>The format list comes from the video. A 4K upload can take time to finish processing on YouTube.</p>
          <p>Some formats have separate video and audio tracks. Pick an audio track for a playable file with sound, or choose Video only to keep the native video stream on its own.</p>
        </details>
      </main>
    </>
  );
}
