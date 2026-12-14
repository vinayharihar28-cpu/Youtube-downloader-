import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

if (process.platform !== "win32") {
  console.log("Install yt-dlp, FFmpeg, and ffprobe on PATH, or run the Docker image.");
  process.exit(0);
}

const toolsDir = resolve(fileURLToPath(new URL("../.tools/", import.meta.url)));
const binDir = join(toolsDir, "bin");
const release = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const ffmpegArchive = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.7z";
const ytDlpAsset = process.arch === "arm64" ? "yt-dlp_arm64.exe" : "yt-dlp.exe";
const update = process.argv.includes("--update");
const run = promisify(execFile);

async function download(url, destination) {
  await run("curl.exe", [
    "--fail", "--location", "--silent", "--show-error", "--retry", "2",
    "--connect-timeout", "20", "--max-time", "360", "--output", destination, url,
  ], { windowsHide: true });
}

async function verify(file, expected) {
  if (!expected) throw new Error(`No SHA-256 checksum was published for ${file}.`);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== expected.toLowerCase()) throw new Error(`SHA-256 mismatch for ${file}.`);
}

async function installed(file) {
  try {
    await access(join(binDir, file));
    return true;
  } catch {
    return false;
  }
}

async function installYtDlp(staging) {
  if (!update && await installed("yt-dlp.exe")) return;
  console.log("Downloading yt-dlp…");
  const executable = join(staging, "yt-dlp.exe");
  const checksumFile = join(staging, "SHA2-256SUMS");
  await download(`${release}/SHA2-256SUMS`, checksumFile);
  const checksumRows = (await readFile(checksumFile, "utf8")).trim().split(/\r?\n/);
  const checksum = checksumRows.map((row) => row.trim().split(/\s+/))
    .find(([, asset]) => asset?.replace(/^\*/, "") === ytDlpAsset)?.[0];
  await download(`${release}/${ytDlpAsset}`, executable);
  await verify(executable, checksum);
  await copyFile(executable, join(binDir, "yt-dlp.exe"));
}

async function installFfmpeg(staging) {
  if (await installed("ffmpeg.exe") && await installed("ffprobe.exe")) return;
  console.log("Downloading FFmpeg and ffprobe…");
  const archive = join(staging, "ffmpeg.7z");
  const checksumFile = join(staging, "ffmpeg.sha256");
  await download(`${ffmpegArchive}.sha256`, checksumFile);
  const checksum = (await readFile(checksumFile, "utf8")).match(/\b[a-fA-F0-9]{64}\b/)?.[0];
  await download(ffmpegArchive, archive);
  await verify(archive, checksum);

  const result = spawnSync("tar.exe", ["-xf", archive, "-C", staging], { windowsHide: true });
  if (result.status !== 0) throw new Error("Could not open the FFmpeg archive with tar.exe.");
  const folders = await readdir(staging, { withFileTypes: true });
  const extracted = folders.find((entry) => entry.isDirectory() && entry.name.startsWith("ffmpeg-"));
  if (!extracted) throw new Error("The FFmpeg archive did not contain a build directory.");
  for (const binary of ["ffmpeg.exe", "ffprobe.exe"]) {
    await copyFile(join(staging, extracted.name, "bin", binary), join(binDir, binary));
  }
}

await mkdir(binDir, { recursive: true });
const staging = await mkdtemp(join(toolsDir, "install-"));
try {
  const results = await Promise.allSettled([installYtDlp(staging), installFfmpeg(staging)]);
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
  console.log("Media tools are ready in .tools/bin.");
} finally {
  if (dirname(resolve(staging)) === toolsDir) {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}
