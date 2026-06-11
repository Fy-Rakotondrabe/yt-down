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

export function download(url: string, opts: DownloadOptions = {}): Promise<void> {
  const {
    outputDir = DEFAULT_OUTPUT_DIR,
    quality = 'best',
    videoFormat = 'mp4',
    audioOnly = false,
    audioFormat = 'mp3',
    splitChapters = false,
    playlistItems = null,
    onProgress,
    onLog,
  } = opts

  const flags = {
    noMtime: true,
    newline: true,
    // Continue past individual video failures (unavailable, geo-blocked, etc.)
    // so the rest of the playlist still downloads.
    ignoreErrors: true,
    output: path.join(
      outputDir,
      '%(playlist_index)s%(playlist_index& - |)s%(title)s.%(ext)s',
    ),
    // Per-directory archive: yt-dlp records each downloaded video ID and
    // skips it on any subsequent attempt — prevents re-downloads within a run
    // and across future runs of the same playlist.
    downloadArchive: path.join(outputDir, '.yt-dlp-archive'),
  } as import('yt-dlp-exec').YtFlags & Record<string, unknown>

  if (audioOnly) {
    flags.extractAudio = true
    flags.audioFormat = audioFormat
    flags.audioQuality = 0
  } else {
    flags.format = QUALITY_MAP[quality as Quality] ?? QUALITY_MAP['best']
    flags.mergeOutputFormat = videoFormat
  }

  if (splitChapters) {
    ;(flags as Record<string, unknown>)['splitChapters'] = true
  }

  if (playlistItems) {
    flags.playlistItems = playlistItems
  }

  return new Promise<void>((resolve, reject) => {
    // Track the original file so we can delete it after chapter splitting.
    // yt-dlp prints "[download] Destination: <file>" for the main download
    // and "[Merger] Merging formats into "<file>"" when muxing streams.
    // Chapter files are announced under "[SplitChapters]", not "[download]".
    let originalFile: string | null = null

    const proc = (ytDlpExec as unknown as YtDlpWithExec).exec(url, flags)

    proc.stdout?.on('data', (chunk: Buffer) => {
      const lines = chunk.toString().split('\n').filter(Boolean)
      for (const line of lines) {
        onLog?.(line)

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
      onLog?.('[err] ' + chunk.toString().trim())
    })

    proc.on('error', reject)
    proc.on('close', (code: number | null) => {
      // code 0  → full success
      // code 1  → completed with some skipped/failed items (--ignore-errors mode)
      // code 101→ nothing to download (all already in archive)
      // anything else → hard failure
      const isHardFailure = code !== null && code !== 0 && code !== 1 && code !== 101
      if (isHardFailure) {
        reject(new Error(`yt-dlp exited with code ${code}`))
        return
      }

      if (splitChapters && originalFile && fs.existsSync(originalFile)) {
        try {
          fs.unlinkSync(originalFile)
          onLog?.(`[yt-down] Deleted original: ${path.basename(originalFile)}`)
        } catch {
          // non-fatal — chapter files are already saved
        }
      }

      resolve()
    })
  })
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
