import { Buffer } from 'node:buffer'
import { png } from '@stacksjs/ts-png'
import { decode as webp, getWebpInfo, parseRiff } from '@stacksjs/ts-webp'
import { decode as jpeg } from 'jpeg-js'

const MAX_PIXELS = 4_000_000

function checkSize(width: number, height: number) {
  if (!width || !height || width * height > MAX_PIXELS) throw new Error('Photo dimensions exceed the print limit')
}

/** Orientation in the first TIFF directory of an EXIF payload. */
function orientation(exif?: Uint8Array): number {
  if (!exif || exif.length < 8) return 1
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength)
  const order = view.getUint16(0), little = order === 0x4949
  if ((!little && order !== 0x4d4d) || view.getUint16(2, little) !== 42) return 1
  const start = view.getUint32(4, little)
  if (start + 2 > view.byteLength) return 1
  const end = start + 2 + view.getUint16(start, little) * 12
  for (let i = start + 2; i < end && i + 12 <= view.byteLength; i += 12) {
    if (view.getUint16(i, little) === 0x0112 && view.getUint16(i + 2, little) === 3 && view.getUint32(i + 4, little) === 1) {
      const value = view.getUint16(i + 8, little)
      return value >= 1 && value <= 8 ? value : 1
    }
  }
  return 1
}

function pngOrientation(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder()
  let turn = 1
  // Signature, then chunks framed by length, type, payload and CRC.
  for (let start = 8; start + 12 <= bytes.length;) {
    const length = view.getUint32(start)
    const end = start + 12 + length
    if (end > bytes.length) break
    const type = decoder.decode(bytes.subarray(start + 4, start + 8))
    if (type === 'IEND') break
    if (type === 'acTL') throw new Error('Expected a still PNG photo')
    if (type === 'eXIf') turn = orientation(bytes.subarray(start + 8, end - 4))
    start = end
  }
  return turn
}

export function decodeExercisePhoto(url: string) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)
  if (!match) throw new Error('Expected a raster image')
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.length > 1_048_576) throw new Error('Photo exceeds the file size limit')
  if (match[1] === 'png') {
    checkSize(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
    const turn = pngOrientation(bytes)
    return { ...png.sync.read(bytes, { maxDecodedBytes: 36_000_000 }), orientation: turn }
  }
  if (match[1] === 'webp') {
    const chunks = parseRiff(bytes)
    const frame = chunks.find(chunk => chunk.fourCC === 'VP8L') ?? chunks.find(chunk => chunk.fourCC === 'VP8 ')
    if (!frame || getWebpInfo(chunks).hasAnimation) throw new Error('Expected a still WebP photo')
    const info = getWebpInfo([frame])
    checkSize(info.width, info.height)
    return { ...webp(bytes), orientation: 1 }
  }
  // Full-chroma JPEGs use more working memory than subsampled camera photos.
  const image = jpeg(bytes, { useTArray: true, tolerantDecoding: false, maxResolutionInMP: MAX_PIXELS / 1_000_000, maxMemoryUsageInMB: 96 })
  // jpeg-js strips five bytes of the six-byte Exif prefix.
  const exif = (image as typeof image & { exifBuffer?: Uint8Array }).exifBuffer?.subarray(1)
  return { ...image, orientation: orientation(exif) }
}

/** Resize to a printable resolution and composite transparency onto paper white. */
export async function printableExercisePhoto(url: string) {
  const photo = decodeExercisePhoto(url)
  const { width: sourceWidth, height: sourceHeight, orientation: turn, data } = photo
  const [wide, tall] = turn >= 5 ? [sourceHeight, sourceWidth] : [sourceWidth, sourceHeight]
  const flipX = [2, 3, 7, 8].includes(turn), flipY = [3, 4, 6, 7].includes(turn)
  const scale = Math.min(1, 720 / Math.max(wide, tall))
  const width = Math.max(1, Math.round(wide * scale)), height = Math.max(1, Math.round(tall * scale))
  const rgb = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = Math.floor((x + 0.5) * wide / width), v = Math.floor((y + 0.5) * tall / height)
      let sx = turn >= 5 ? v : u, sy = turn >= 5 ? u : v
      if (flipX) sx = sourceWidth - 1 - sx
      if (flipY) sy = sourceHeight - 1 - sy
      const src = 4 * (sy * sourceWidth + sx), dst = 3 * (y * width + x)
      const alpha = data[src + 3] / 255
      for (let c = 0; c < 3; c++) rgb[dst + c] = Math.round(data[src + c] * alpha + 255 * (1 - alpha))
    }
  }
  const compressed = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))
  return { width, height, hex: Buffer.from(await new Response(compressed).arrayBuffer()).toString('hex') }
}
