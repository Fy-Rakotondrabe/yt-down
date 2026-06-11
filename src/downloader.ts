import os from 'os'
import path from 'path'
import fs from 'fs'
import type { ChildProcess } from 'child_process'
import ytDlpExec from 'yt-dlp-exec'

type YtDlpWithExec = typeof ytDlpExec & {
  exec: (url: string, flags: unknown) => ChildProcess
}
import type {
  VideoInfo,
  PlaylistInfo,
  MediaInfo,
  ProgressInfo,
  DownloadOptions,
} from './types.js'

// yt-dlp returns more fields than the package types declare
interface RawInfo {
  _type?: string
  id: string
  title: string
  uploader?: string
  duration?: number
  duration_string?: string
  thumbnail?: string
  webpage_url?: string
  chapters?: Array<{ title: string; start_time: number; end_time: number }>
  formats?: VideoInfo['formats']
  playlist_count?: number
  entries?: unknown[]
  [key: string]: unknown
}

export const QUALITY_MAP = {
  best:    'bestvideo+bestaudio/best',
  '4K':    'bestvideo[height<=2160]+bestaudio/best[height<=2160]',
  '1080p': 'bestvideo[height<=1080]+bestaudio/best[height<=1080]',
  '720p':  'bestvideo[height<=720]+bestaudio/best[height<=720]',
  '480p':  'bestvideo[height<=480]+bestaudio/best[height<=480]',
  '360p':  'bestvideo[height<=360]+bestaudio/best[height<=360]',
} as const

export type Quality = keyof typeof QUALITY_MAP

export const VIDEO_FORMATS = ['mp4', 'mkv', 'webm'] as const
export type VideoFormat = (typeof VIDEO_FORMATS)[number]

export const AUDIO_FORMATS = ['mp3', 'aac', 'flac', 'wav', 'opus', 'm4a'] as const
export type AudioFormat = (typeof AUDIO_FORMATS)[number]

export const DEFAULT_OUTPUT_DIR = path.join(os.homedir(), 'Downloads')

export async function getVideoInfo(url: string): Promise<MediaInfo> {
  const raw = (await ytDlpExec(url, {
    dumpSingleJson: true,
    flatPlaylist: true,
  })) as unknown as RawInfo

  if (raw._type === 'playlist') {
    return {
      isPlaylist: true,
      title: raw.title,
      id: raw.id,
      uploader: raw.uploader,
      count: raw.playlist_count ?? (raw.entries?.length ?? null),
      entries: (raw.entries ?? []) as PlaylistInfo['entries'],
    }
  }

  return {
    isPlaylist: false,
    title: raw.title,
    id: raw.id,
    uploader: raw.uploader,
    duration: raw.duration,
    durationStr: raw.duration_string,
    thumbnail: raw.thumbnail,
    chapters: (raw.chapters ?? []) as VideoInfo['chapters'],
    formats: (raw.formats ?? []) as VideoInfo['formats'],
    webpage_url: raw.webpage_url ?? url,
  }
}

export async function getPlaylistInfo(url: string): Promise<PlaylistInfo> {
  const raw = (await ytDlpExec(url, {
    dumpSingleJson: true,
    flatPlaylist: true,
    yesPlaylist: true,
  })) as unknown as RawInfo

  return {
    isPlaylist: true,
    title: raw.title,
    id: raw.id,
    uploader: raw.uploader,
    count: raw.playlist_count ?? (raw.entries?.length ?? null),
    entries: (raw.entries ?? []) as PlaylistInfo['entries'],
  }
}

class NetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

const NETWORK_ERROR_PATTERNS = [
  /timed? ?out/i,
  /connection reset/i,
  /network (is )?unreachable/i,
  /connection refused/i,
  /unable to connect/i,
  /failed to establish/i,
  /remotedisconnected/i,
  /incompleteread/i,
  /max retries exceeded/i,
  /ssl.*error/i,
  /read timed? ?out/i,
  /got server http error.*5\d\d/i,
  /http error 5\d\d/i,
  /http error 429/i,
  /no route to host/i,
  /temporary failure in name resolution/i,
]

function isNetworkErrorLine(line: string): boolean {
  return NETWORK_ERROR_PATTERNS.some(re => re.test(line))
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function buildFlags(
  url: string,
  opts: DownloadOptions,
): import('yt-dlp-exec').YtFlags & Record<string, unknown> {
  const {
    outputDir = DEFAULT_OUTPUT_DIR,
    quality = 'best',
    videoFormat = 'mp4',
    audioOnly = false,
    audioFormat = 'mp3',
    splitChapters = false,
    playlistItems = null,
  } = opts

  const flags = {
    noMtime: true,
    newline: true,
    ignoreErrors: true,
    // yt-dlp internal retry flags for per-request and per-fragment failures
    retries: 10,
    fragmentRetries: 10,
    socketTimeout: 30,
    output: path.join(
      outputDir,
      '%(playlist_index)s%(playlist_index& - |)s%(title)s.%(ext)s',
    ),
    downloadArchive: path.join(outputDir, '.yt-dlp-archive'),
  } as import('yt-dlp-exec').YtFlags & Record<string, unknown>

  // resume partial file instead of restarting on retry
  flags['continue'] = true

  if (audioOnly) {
    flags.extractAudio = true
    flags.audioFormat = audioFormat
    flags.audioQuality = 0
  } else {
    flags.format = QUALITY_MAP[quality as Quality] ?? QUALITY_MAP['best']
    flags.mergeOutputFormat = videoFormat
  }

  if (splitChapters) flags['splitChapters'] = true
  if (playlistItems) flags.playlistItems = playlistItems

  return flags
}

function downloadOnce(url: string, opts: DownloadOptions): Promise<void> {
  const { outputDir = DEFAULT_OUTPUT_DIR, splitChapters = false, onProgress, onLog } = opts
  const flags = buildFlags(url, opts)

  return new Promise<void>((resolve, reject) => {
    let originalFile: string | null = null
    let sawNetworkError = false

    const proc = (ytDlpExec as unknown as YtDlpWithExec).exec(url, flags)

    proc.stdout?.on('data', (chunk: Buffer) => {
      const lines = chunk.toString().split('\n').filter(Boolean)
      for (const line of lines) {
        onLog?.(line)

        // track original file for chapter-split cleanup
        if (splitChapters) {
          const dlDest = line.match(/^\[download\] Destination: (.+)$/)
          if (dlDest) originalFile = dlDest[1].trim()

          const mergerDest = line.match(/^\[Merger\] Merging formats into "(.+)"$/)
          if (mergerDest) originalFile = mergerDest[1].trim()
        }

        if (onProgress && line.includes('%')) {
          onProgress(parseProgress(line))
        }
      }
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      onLog?.('[err] ' + text)
      if (isNetworkErrorLine(text)) sawNetworkError = true
    })

    proc.on('error', err => {
      if (isNetworkErrorLine(err.message)) reject(new NetworkError(err.message))
      else reject(err)
    })

    proc.on('close', (code: number | null) => {
      // code 0   → full success
      // code 1   → completed with some skipped/failed items (--ignore-errors)
      // code 101 → nothing to download (all already in archive)
      const isHardFailure = code !== null && code !== 0 && code !== 1 && code !== 101
      if (isHardFailure) {
        const msg = `yt-dlp exited with code ${code}`
        reject(sawNetworkError ? new NetworkError(msg) : new Error(msg))
        return
      }

      if (splitChapters && originalFile && fs.existsSync(originalFile)) {
        try {
          fs.unlinkSync(originalFile)
          onLog?.(`[yt-down] Deleted original: ${path.basename(originalFile)}`)
        } catch {
          // non-fatal — chapter files already saved
        }
      }

      resolve()
    })
  })
}

export async function download(url: string, opts: DownloadOptions = {}): Promise<void> {
  const { maxRetries = 3, retryDelay = 3000, onLog } = opts

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      await downloadOnce(url, opts)
      return
    } catch (err) {
      const isLast = attempt > maxRetries
      const isNetwork = err instanceof NetworkError

      if (isLast || !isNetwork) throw err

      const wait = retryDelay * Math.pow(2, attempt - 1)
      onLog?.(
        `[yt-down] Network error — retry ${attempt}/${maxRetries} in ${Math.round(wait / 1000)}s…`,
      )
      await sleep(wait)
    }
  }
}

function parseProgress(line: string): ProgressInfo {
  const percentMatch = line.match(/([\d.]+)%/)
  const speedMatch = line.match(/at\s+([\d.]+\s*\w+\/s)/)
  const etaMatch = line.match(/ETA\s+([\d:]+)/)
  const sizeMatch = line.match(/of\s+~?\s*([\d.]+\s*\w+)/)

  return {
    percent: percentMatch ? parseFloat(percentMatch[1]) : null,
    speed: speedMatch ? speedMatch[1].trim() : null,
    eta: etaMatch ? etaMatch[1] : null,
    total: sizeMatch ? sizeMatch[1].trim() : null,
    raw: line,
  }
}
