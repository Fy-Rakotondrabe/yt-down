import fs from 'fs'
import { select, confirm, input } from '@inquirer/prompts'
import { QUALITY_MAP, VIDEO_FORMATS, AUDIO_FORMATS, DEFAULT_OUTPUT_DIR } from './downloader.js'
import type { VideoInfo, PlaylistInfo, CliOptions } from './types.js'

async function askOutputDir(): Promise<string> {
  while (true) {
    const dir = await input({
      message: 'Output directory:',
      default: DEFAULT_OUTPUT_DIR,
    })

    if (fs.existsSync(dir)) return dir

    const create = await confirm({
      message: `"${dir}" does not exist. Create it?`,
      default: true,
    })

    if (create) {
      fs.mkdirSync(dir, { recursive: true })
      return dir
    }
    // loop — ask again
  }
}

export async function askDownloadOptions(info: VideoInfo): Promise<CliOptions> {
  const isAudioOnly = await confirm({
    message: 'Audio only?',
    default: false,
  })

  let quality = 'best'
  let videoFormat = 'mp4'
  let audioFormat = 'mp3'

  if (isAudioOnly) {
    audioFormat = await select({
      message: 'Audio format:',
      choices: AUDIO_FORMATS.map(f => ({ value: f, name: f.toUpperCase() })),
      default: 'mp3',
    })
  } else {
    quality = await select({
      message: 'Video quality:',
      choices: (Object.keys(QUALITY_MAP) as Array<keyof typeof QUALITY_MAP>).map(q => ({
        value: q,
        name: q,
      })),
      default: '1080p',
    })

    videoFormat = await select({
      message: 'Video format:',
      choices: VIDEO_FORMATS.map(f => ({ value: f, name: f.toUpperCase() })),
      default: 'mp4',
    })
  }

  let splitChapters = false
  if (!isAudioOnly && (info.chapters?.length ?? 0) > 0) {
    splitChapters = await confirm({
      message: `Video has ${info.chapters.length} chapter(s). Split by chapters?`,
      default: false,
    })
  }

  const outputDir = await askOutputDir()

  return { isAudioOnly, quality, videoFormat, audioFormat, splitChapters, outputDir }
}

export async function askPlaylistOptions(
  info: PlaylistInfo,
): Promise<{ playlistItems: string | null }> {
  const downloadAll = await confirm({
    message: `Playlist: "${info.title}" (${info.count ?? '?'} videos). Download all?`,
    default: true,
  })

  if (downloadAll) return { playlistItems: null }

  const range = await input({
    message: 'Which videos? (e.g. 1-5 or 1,3,7):',
    validate: v =>
      /^[\d,\-\s]+$/.test(v) || 'Enter numbers, ranges (1-5), or comma-separated (1,3,7)',
  })

  return { playlistItems: range.replace(/\s/g, '') }
}
