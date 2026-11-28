/**
 * Normaliza un ángulo en grados al múltiplo de 90° más cercano dentro de {0, 90, 180, 270}.
 *
 * @param {number} degrees
 * @returns {0 | 90 | 180 | 270}
 */
export function normalizeRotationDeg(degrees) {
  const numeric = Number(degrees)
  if (!Number.isFinite(numeric)) {
    return 0
  }
  const snapped = Math.round(numeric / 90) * 90
  const normalized = ((snapped % 360) + 360) % 360
  return normalized === 0 ? 0 : normalized
}

function canvasToJpegFile(canvas, fileName, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo generar la imagen JPEG desde el lienzo.'))
          return
        }
        resolve(new File([blob], fileName, { type: 'image/jpeg' }))
      },
      'image/jpeg',
      quality
    )
  })
}

function loadImageFromBlob(sourceFile) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(sourceFile)
    const img = new Image()

    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      if (!img.naturalWidth || !img.naturalHeight) {
        reject(new Error('La imagen cargada no tiene dimensiones válidas.'))
        return
      }
      resolve(img)
    }

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('No se pudo decodificar la imagen para rotarla.'))
    }

    img.src = objectUrl
  })
}

function buildRotatedFileName(originalName, angle) {
  if (typeof originalName !== 'string' || !originalName.trim()) {
    return `receta_rot${angle}.jpg`
  }
  const trimmed = originalName.trim()
  const dotIndex = trimmed.lastIndexOf('.')
  const baseName = dotIndex > 0 ? trimmed.slice(0, dotIndex) : trimmed
  return `${baseName || 'receta'}_rot${angle}.jpg`
}

/**
 * Captura el frame actual de un elemento <video> a resolución nativa sin espejo horizontal
 * y lo devuelve como archivo JPEG listo para OCR.
 *
 * @param {HTMLVideoElement} videoEl
 * @param {{ quality?: number, fileNamePrefix?: string }} [options]
 * @returns {Promise<{ file: File, width: number, height: number }>}
 */
export async function captureVideoFrameToFile(videoEl, options = {}) {
  if (!videoEl || !(videoEl.videoWidth > 0) || !(videoEl.videoHeight > 0)) {
    throw new Error('La vista previa de la cámara todavía no está lista para capturar una foto.')
  }

  const { quality = 0.92, fileNamePrefix = 'receta_camara' } = options || {}
  const width = videoEl.videoWidth
  const height = videoEl.videoHeight

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo para capturar la foto de la cámara.')
  }

  ctx.drawImage(videoEl, 0, 0, width, height)

  const safePrefix = String(fileNamePrefix || 'receta_camara').trim() || 'receta_camara'
  const fileName = `${safePrefix}_${Date.now()}.jpg`
  const file = await canvasToJpegFile(canvas, fileName, quality)

  return { file, width, height }
}

/**
 * Rota un archivo de imagen en incrementos de 90° sobre fondo blanco.
 * Si el ángulo normalizado es 0°, devuelve el archivo original sin re-codificar.
 *
 * @param {File | Blob} sourceFile
 * @param {number} degrees
 * @param {{ quality?: number }} [options]
 * @returns {Promise<File | Blob>}
 */
export async function rotateImageFile(sourceFile, degrees, options = {}) {
  if (!sourceFile || !(sourceFile instanceof Blob)) {
    throw new Error('No se proporcionó un archivo de imagen válido para rotar.')
  }

  const angle = normalizeRotationDeg(degrees)
  if (angle === 0) {
    return sourceFile
  }

  const { quality = 0.92 } = options || {}
  const img = await loadImageFromBlob(sourceFile)
  const { naturalWidth, naturalHeight } = img

  const swapsDimensions = angle === 90 || angle === 270
  const canvas = document.createElement('canvas')
  canvas.width = swapsDimensions ? naturalHeight : naturalWidth
  canvas.height = swapsDimensions ? naturalWidth : naturalHeight

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo para rotar la imagen.')
  }

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((angle * Math.PI) / 180)
  ctx.drawImage(img, -naturalWidth / 2, -naturalHeight / 2)

  const fileName = buildRotatedFileName(sourceFile.name, angle)
  return canvasToJpegFile(canvas, fileName, quality)
}
