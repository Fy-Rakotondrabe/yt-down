#!/usr/bin/env node

import { input } from '@inquirer/prompts'
import chalk from 'chalk'
import ora from 'ora'
import { getVideoInfo, download } from './downloader.js'
import { askDownloadOptions, askPlaylistOptions } from './cli-prompts.js'
import {
  createProgressBar,
  updateProgressBar,
  printInfo,
  printPlaylistInfo,
  error,
  success,
} from './progress.js'
import type { VideoInfo, PlaylistInfo } from './types.js'

async function main(): Promise<void> {
  console.log(chalk.bold.cyan('\n  yt-down') + chalk.dim('  youtube downloader\n'))

  let url: string = process.argv[2] ?? ''
  if (!url) {
    url = await input({
      message: 'Paste a YouTube URL:',
      validate: v => v.startsWith('http') || 'Enter a valid URL',
    })
  }

  const spinner = ora('Fetching video info…').start()
  let info: Awaited<ReturnType<typeof getVideoInfo>>

  try {
    info = await getVideoInfo(url)
    spinner.stop()
  } catch (err_) {
    spinner.fail('Failed to fetch info')
    error((err_ as Error).message)
    process.exit(1)
  }

  let playlistItems: string | null = null

  if (info.isPlaylist) {
    printPlaylistInfo(info as PlaylistInfo)
    const playlistOpts = await askPlaylistOptions(info as PlaylistInfo)
    playlistItems = playlistOpts.playlistItems
  } else {
    printInfo(info as VideoInfo)
  }

  const opts = await askDownloadOptions(info as VideoInfo)

  console.log('')
  const bar = createProgressBar(info.title ?? 'Downloading…')

  try {
    await download(url, {
      outputDir: opts.outputDir,
      quality: opts.quality,
      videoFormat: opts.videoFormat,
      audioOnly: opts.isAudioOnly,
      audioFormat: opts.audioFormat,
      splitChapters: opts.splitChapters,
      playlistItems,
      onProgress(progress) {
        updateProgressBar(bar, progress)
      },
    })

    bar.update(100)
    bar.stop()
    success(`Done! Saved to: ${opts.outputDir}`)
  } catch (err_) {
    bar.stop()
    error((err_ as Error).message)
    process.exit(1)
  }
}

main()
