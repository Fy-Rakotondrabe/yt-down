import chalk from 'chalk'
import cliProgress from 'cli-progress'
import type { VideoInfo, PlaylistInfo, ProgressInfo } from './types.js'

export function createProgressBar(title: string): cliProgress.SingleBar {
  const bar = new cliProgress.SingleBar(
    {
      format: `${chalk.cyan('{bar}')} {percentage}% | {speed} | ETA {eta_formatted} | {title}`,
      barCompleteChar: '█',
      barIncompleteChar: '░',
      hideCursor: true,
      clearOnComplete: false,
    },
    cliProgress.Presets.shades_classic,
  )

  bar.start(100, 0, { speed: '?', title: truncate(title, 40), eta_formatted: '?' })
  return bar
}

export function updateProgressBar(bar: cliProgress.SingleBar, progress: ProgressInfo): void {
  if (progress.percent !== null) {
    bar.update(progress.percent, {
      speed: progress.speed ?? '?',
      eta_formatted: progress.eta ?? '?',
    })
  }
}

export function printInfo(info: VideoInfo): void {
  console.log('')
  console.log(chalk.bold('  ' + info.title))
  if (info.uploader) console.log(chalk.dim('  by ' + info.uploader))
  if (info.durationStr) console.log(chalk.dim('  duration: ' + info.durationStr))
  if (info.chapters.length > 0)
    console.log(chalk.dim(`  chapters: ${info.chapters.length}`))
  console.log('')
}

export function printPlaylistInfo(info: PlaylistInfo): void {
  console.log('')
  console.log(chalk.bold('  Playlist: ' + info.title))
  console.log(chalk.dim(`  ${info.count ?? info.entries?.length ?? '?'} videos`))
  console.log('')
}

export function success(msg: string): void {
  console.log(chalk.green('\n  ✓ ' + msg))
}

export function warn(msg: string): void {
  console.log(chalk.yellow('\n  ⚠ ' + msg))
}

export function error(msg: string): void {
  console.log(chalk.red('\n  ✗ ' + msg))
}

function truncate(str: string, max: number): string {
  return str.length > max ? str.slice(0, max - 1) + '…' : str
}
