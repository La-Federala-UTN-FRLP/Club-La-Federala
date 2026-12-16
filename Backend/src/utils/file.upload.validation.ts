/** Validación inicial de formato para archivos multipart. */
export const MAX_FILE_SIZE = 20 * 1024 * 1024;

const FORMATS = {
  "application/pdf": { extensions: [".pdf"], matches: startsWith(Buffer.from("%PDF-")) },
  "image/jpeg": { extensions: [".jpg", ".jpeg"], matches: startsWith(Buffer.from([0xff, 0xd8, 0xff])) },
  "image/png": {
    extensions: [".png"],
    matches: startsWith(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  "image/webp": { extensions: [".webp"], matches: isWebp },
} satisfies Record<string, { extensions: string[]; matches: (buffer: Buffer) => boolean }>;

const EXTENSIONS = Object.values(FORMATS).flatMap(({ extensions }) => extensions);

export type UploadFile = Pick<Express.Multer.File, "originalname" | "mimetype" | "buffer" | "size">;

function startsWith(signature: Buffer) {
  return (buffer: Buffer) => buffer.subarray(0, signature.length).equals(signature);
}

function isWebp(buffer: Buffer): boolean {
  if (buffer.length < 20 || buffer.toString("latin1", 0, 4) !== "RIFF"
      || buffer.toString("latin1", 8, 12) !== "WEBP") return false;

  const containerEnd = 8 + buffer.readUInt32LE(4);
  const chunkId = buffer.toString("latin1", 12, 16);
  const chunkSize = buffer.readUInt32LE(16);
  // Cabecera del primer chunk, bytes mínimos de identificación y padding RIFF.
  const validChunk = (chunkId === "VP8 " && chunkSize >= 10)
    || (chunkId === "VP8L" && chunkSize >= 5)
    || (chunkId === "VP8X" && chunkSize === 10);
  return validChunk && containerEnd <= buffer.length && containerEnd % 2 === 0
    && 20 + chunkSize + chunkSize % 2 <= containerEnd;
}

function invalidFile(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

export function validateUploadFile(file: UploadFile | undefined): asserts file is UploadFile {
  if (!file) invalidFile("No se subió ningún archivo");

  const mime = (file.mimetype || "").toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(FORMATS, mime)) {
    invalidFile(`Formato no permitido. Solo se aceptan: PDF, JPG, JPEG, PNG, WebP. Recibido: ${mime || "desconocido"}`);
  }

  const filename = file.originalname || "";
  const index = filename.lastIndexOf(".");
  const ext = index < 0 ? "" : filename.slice(index).toLowerCase();
  if (!EXTENSIONS.includes(ext)) {
    invalidFile(`Extensión no permitida. Solo se aceptan: .pdf, .jpg, .jpeg, .png, .webp. Recibido: ${ext || "sin extensión"}`);
  }

  if (file.size > MAX_FILE_SIZE || file.buffer?.length > MAX_FILE_SIZE) {
    invalidFile("Archivo demasiado grande. El tamaño máximo es 20 MB.");
  }

  const format = FORMATS[mime as keyof typeof FORMATS];
  if (!format.extensions.includes(ext) || !file.buffer || !format.matches(file.buffer)) {
    invalidFile("La extensión, el tipo MIME y el contenido del archivo deben corresponder al mismo formato.");
  }
}
