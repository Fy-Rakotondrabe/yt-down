export interface Chapter {
  title: string
  start_time: number
  end_time: number
}

export interface VideoFormat {
  format_id: string
  ext: string
  height?: number
  width?: number
  tbr?: number
  vcodec?: string
  acodec?: string
}

export interface VideoInfo {
  isPlaylist: false
  title: string
  id: string
  uploader?: string
  duration?: number
  durationStr?: string
  thumbnail?: string
  chapters: Chapter[]
  formats: VideoFormat[]
  webpage_url: string
}

export interface PlaylistEntry {
  id: string
  title?: string
  url?: string
  duration?: number
}

export interface PlaylistInfo {
  isPlaylist: true
  title: string
  id: string
  uploader?: string
  count: number | null
  entries: PlaylistEntry[]
}

export type MediaInfo = VideoInfo | PlaylistInfo

export interface ProgressInfo {
  percent: number | null
  speed: string | null
  eta: string | null
  total: string | null
  raw: string
}

export interface DownloadOptions {
  outputDir?: string
  quality?: string
  videoFormat?: string
  audioOnly?: boolean
  audioFormat?: string
  splitChapters?: boolean
  playlistItems?: string | null
  maxRetries?: number
  retryDelay?: number
  onProgress?: (progress: ProgressInfo) => void
  onLog?: (line: string) => void
}

export interface CliOptions {
  isAudioOnly: boolean
  quality: string
  videoFormat: string
  audioFormat: string
  splitChapters: boolean
  outputDir: string
}
