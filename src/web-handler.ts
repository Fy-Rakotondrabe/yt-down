/**
 * Express / Node HTTP integration.
 *
 * Express usage:
 *   import { createExpressHandler, createInfoHandler } from 'yt-down'
 *   app.get('/info', createInfoHandler())
 *   app.post('/download', createExpressHandler())
 *
 * POST /download body: { url, quality, videoFormat, audioOnly, audioFormat, playlistItems }
 * GET  /info?url=...
 */

import os from 'os'
import path from 'path'
import fs from 'fs'
import type { IncomingMessage, ServerResponse } from 'http'
import { getVideoInfo, getPlaylistInfo, download } from './downloader.js'
import type { AudioFormat, VideoFormat, Quality } from './downloader.js'

interface DownloadRequestBody {
  url?: string
  quality?: Quality
  videoFormat?: VideoFormat
  audioOnly?: boolean
  audioFormat?: AudioFormat
  playlistItems?: string
}

type Req = IncomingMessage & { body?: DownloadRequestBody; query?: Record<string, string> }
type Res = ServerResponse & {
  status?: (code: number) => Res
  json?: (body: unknown) => void
  setHeader: (name: string, value: string) => Res
}

// Unified helper that works with both plain Node HTTP and Express-style res objects
function sendJson(res: Res, statusCode: number, body: unknown): void {
  const asExpress = res as { status?: (c: number) => { json: (b: unknown) => void } }
  if (typeof asExpress.status === 'function') {
    asExpress.status(statusCode).json(body)
  } else {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
}

export interface HandlerOptions {
  tmpDir?: string
}

export function createInfoHandler() {
  return async (req: Req, res: Res): Promise<void> => {
    const url = req.query?.['url'] ?? new URL(req.url ?? '', 'http://x').searchParams.get('url')
    if (!url) return void sendJson(res, 400, { error: 'url query param required' })

    try {
      const info = await getVideoInfo(url)
      if (info.isPlaylist) {
        const playlist = await getPlaylistInfo(url)
        return void sendJson(res, 200, { type: 'playlist', ...playlist })
      }
      sendJson(res, 200, { type: 'video', ...info })
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message })
    }
  }
}

export function createExpressHandler(handlerOpts: HandlerOptions = {}) {
  const { tmpDir = os.tmpdir() } = handlerOpts

  return async (req: Req, res: Res): Promise<void> => {
    const body: DownloadRequestBody = req.body ?? {}
    const { url, quality = 'best', videoFormat = 'mp4', audioOnly = false, audioFormat = 'mp3', playlistItems } = body

    if (!url) return void sendJson(res, 400, { error: 'url required in request body' })

    const outputDir = fs.mkdtempSync(path.join(tmpDir, 'yt-down-'))
    const cleanup = (): void => fs.rmSync(outputDir, { recursive: true, force: true })

    try {
      await download(url, {
        outputDir,
        quality,
        videoFormat,
        audioOnly,
        audioFormat,
        splitChapters: false,
        playlistItems,
      })

      const files = fs.readdirSync(outputDir)
      if (files.length === 0) {
        cleanup()
        return void sendJson(res, 500, { error: 'no files produced' })
      }

      if (files.length > 1) {
        cleanup()
        return void sendJson(res, 400, {
          error: 'Multiple files produced (playlist). Use a single video URL for streaming.',
          files,
        })
      }

      const filePath = path.join(outputDir, files[0])
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(files[0])}"`)
      res.setHeader('Content-Type', mimeFor(files[0]))

      const stream = fs.createReadStream(filePath)
      stream.on('end', cleanup)
      stream.on('error', cleanup)
      stream.pipe(res as unknown as NodeJS.WritableStream)
    } catch (err) {
      cleanup()
      sendJson(res, 500, { error: (err as Error).message })
    }
  }
}

function mimeFor(filename: string): string {
  const ext = path.extname(filename).slice(1).toLowerCase()
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    aac: 'audio/aac',
    flac: 'audio/x-flac',
    wav: 'audio/wav',
    opus: 'audio/ogg',
    m4a: 'audio/mp4',
  }
  return map[ext] ?? 'application/octet-stream'
}
