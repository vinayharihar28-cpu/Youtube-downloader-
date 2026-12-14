# Video Transfer

Video Transfer is an MIT-licensed Next.js app for downloading available streams from authorized YouTube videos. Paste a video link, select a format, and download it. The format list includes 4K when YouTube exposes a downloadable 2160p stream for that upload.

## Run on Windows

Install Node.js 22 or later, then run these commands in the project folder from PowerShell.

```powershell
npm.cmd ci
npm.cmd run setup:tools
npm.cmd run dev
```

Open [Video Transfer](http://127.0.0.1:3000). The setup script downloads and verifies the official yt-dlp executable and FFmpeg's linked Windows build in `.tools/bin`.

On macOS or Linux, put current versions of `yt-dlp`, `ffmpeg`, and `ffprobe` on `PATH`, then run `npm ci` and `npm run dev`. When installing yt-dlp through pip, use `pip install -U 'yt-dlp[default]'` to include its JavaScript challenge components. The app uses the Node.js runtime already running the server.

## Pick a format

1. Paste a YouTube watch, Shorts, or `youtu.be` link and select **Find formats**.
2. Choose a video resolution, frame rate, codec, and container, or switch to **Audio only**. The app selects the highest available video resolution by default.
3. If the chosen format has separate video and audio tracks, choose an audio track or select **Video only**. A compatible pair stays in MP4 or WebM. A mixed pair uses MKV. FFmpeg joins the tracks without re-encoding them.
4. Select **Download**. The browser saves the file once the server finishes preparing it. The prepared file supports resumable requests for one hour after its last access. Select **Save file again** to reuse it during that time.

Selecting a standalone format downloads that YouTube stream. Combining tracks produces a new container holding the selected encoded streams. The app lists formats for completed uploads and finished replays once YouTube makes them available.

## Self-host for your team

For a standard Node.js deployment, run `npm run build` and `npm run start`. These commands serve the app on the host's loopback interface. You can also build and start a Docker container locally.

```sh
docker build --pull -t video-transfer .
docker run --rm -p 127.0.0.1:3000:3000 --env-file .env.local video-transfer
```

Copy `.env.example` to `.env.local` before starting the container. To share the app across offices, put the server behind your company's authenticated HTTPS reverse proxy or private network. Set `APP_USERNAME` and `APP_PASSWORD` for the built-in username and password prompt. Keep the environment file on the server.

| Setting | Purpose |
| --- | --- |
| `YOUTUBE_CHANNEL_IDS` | Comma-separated YouTube channel IDs that the server may download from. An empty value accepts any supported video URL you supply. |
| `APP_USERNAME`, `APP_PASSWORD` | Set both values to enable HTTP Basic authentication over HTTPS. |
| `YTDLP_PATH` | Optional path to the yt-dlp executable. |
| `FFMPEG_DIR` | Optional directory containing both FFmpeg and ffprobe. |

Run a single Node.js instance. Job status lives in that instance and prepared files use its temporary disk. The server prepares up to two files concurrently and deletes each file after its retention period. Allow room for the original video, the audio, and the merged output during preparation. Restarting the process clears job status. After an unclean shutdown, the operator can remove stale job folders under the system temporary directory's `video-transfer` folder once the app is stopped.

## Troubleshooting

- When 4K is absent, check whether YouTube has finished processing it, then select **Find formats** again.
- If a previously available format fails, refresh the list. Availability depends on the upload and the server's access to YouTube.
- If extraction stops working after a YouTube change, stop the app and run `npm run setup:tools -- --update` on Windows. With Docker, rebuild the runtime image using `docker build --no-cache --pull -t video-transfer .`.
- Use `npm run typecheck` and `npm run build` to check the app before deployment.
