import jsQR from "jsqr"

export const QR_MAX_BYTES = 10 * 1024 * 1024
export const QR_ACCEPT = "image/png,image/jpeg,image/webp"

// A filename or MIME type alone is insufficient. Only hand a confirmed
// raster format to the image decoder, even when a file has no MIME type.
async function rasterType(file) {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const startsWith = (...bytes) => bytes.every((byte, i) => head[i] === byte)
  if (startsWith(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png"
  if (startsWith(255, 216, 255)) return "image/jpeg"
  if (
    startsWith(82, 73, 70, 70) &&
    String.fromCharCode(...head.slice(8)) === "WEBP"
  )
    return "image/webp"
  return ""
}

// Leave a quiet zone around tightly cropped screenshots. Cap the canvas
// dimensions so a phone photo does not turn into several huge pixel arrays.
function scan(image, longestSide) {
  const scale = Math.min(
    1,
    longestSide / Math.max(image.naturalWidth, image.naturalHeight)
  )
  const w = Math.max(1, Math.round(image.naturalWidth * scale))
  const h = Math.max(1, Math.round(image.naturalHeight * scale))
  const padding = Math.max(24, Math.round(Math.max(w, h) * 0.08))
  const canvas = document.createElement("canvas")
  canvas.width = w + 2 * padding
  canvas.height = h + 2 * padding
  const context = canvas.getContext("2d")
  if (!context) return ""
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, padding, padding, w, h)
  const { data, width, height } = context.getImageData(
    0,
    0,
    canvas.width,
    canvas.height
  )
  return jsQR(data, width, height)?.data.trim() ?? ""
}

export async function decodeQr(file) {
  if (file.size > QR_MAX_BYTES) {
    throw new Error("Choose a QR image up to 10 MB.")
  }
  const type = await rasterType(file).catch(() => "")
  if (!type) throw new Error("Choose a PNG, JPEG or WebP image of one QR code.")
  const url = URL.createObjectURL(file.slice(0, file.size, type))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth * image.naturalHeight <= 40_000_000) {
      const text = scan(image, 1600)
      if (text) return text
      if (Math.max(image.naturalWidth, image.naturalHeight) > 900) {
        const small = scan(image, 800)
        if (small) return small
      }
    }
  } catch {
    // Decoding errors can include the object URL. Never echo image data.
  } finally {
    URL.revokeObjectURL(url)
  }
  throw new Error(
    "Couldn’t read a QR code. Crop to one clear code with a little space around it, or paste the link."
  )
}
