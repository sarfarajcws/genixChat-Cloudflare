import { LIMITS } from "../constants";

/**
 * Identifies PNG / JPEG / WebP images from their actual bytes (not the declared type) and
 * reads their dimensions. Anything else — including SVG, which can carry script — is rejected.
 */
export interface ImageInfo {
  mime: string;
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

export function inspectImage(buf: Uint8Array): ImageInfo | null {
  if (buf.length < 32) return null;
  return inspectPng(buf) ?? inspectJpeg(buf) ?? inspectWebp(buf);
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function inspectPng(buf: Uint8Array): ImageInfo | null {
  if (!PNG_SIG.every((v, i) => buf[i] === v) || ascii(buf, 12, 16) !== "IHDR") return null;
  return { mime: "image/png", width: u32be(buf, 16), height: u32be(buf, 20) };
}

function inspectJpeg(buf: Uint8Array): ImageInfo | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xd9 || marker === 0xda) return null; // end / start of scan before a frame header
    const len = u16be(buf, i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof) return { mime: "image/jpeg", height: u16be(buf, i + 5), width: u16be(buf, i + 7) };
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

function inspectWebp(buf: Uint8Array): ImageInfo | null {
  if (ascii(buf, 0, 4) !== "RIFF" || ascii(buf, 8, 12) !== "WEBP") return null;
  const chunk = ascii(buf, 12, 16);
  if (chunk === "VP8 ") {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return { mime: "image/webp", width: u16le(buf, 26) & 0x3fff, height: u16le(buf, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (buf[20] !== 0x2f) return null;
    const b = buf.subarray(21, 25);
    return {
      mime: "image/webp",
      width: 1 + (((b[1] & 0x3f) << 8) | b[0]),
      height: 1 + (((b[3] & 0x0f) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)),
    };
  }
  if (chunk === "VP8X") {
    return { mime: "image/webp", width: 1 + u24le(buf, 24), height: 1 + u24le(buf, 27) };
  }
  return null;
}

export const ALLOWED_AVATAR_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Returns `{ error }` with a human-readable reason (or "too_large"), or `{ info }` for an acceptable image. */
export function validateAvatar(buf: Uint8Array, declaredType: string | undefined): { error: string; info?: undefined } | { info: ImageInfo; error?: undefined } {
  if (!declaredType || !ALLOWED_AVATAR_TYPES.has(declaredType)) return { error: "Use a PNG, JPEG or WebP image" };
  if (buf.length > LIMITS.AVATAR_MAX_BYTES) return { error: "too_large" };
  const info = inspectImage(buf);
  if (!info) return { error: "That file isn't a valid PNG, JPEG or WebP image" };
  if (info.mime !== declaredType) return { error: "The file type doesn't match its contents" };
  const max = LIMITS.AVATAR_MAX_DIMENSION;
  if (!info.width || !info.height || info.width > max || info.height > max) {
    return { error: `Images must be at most ${max}×${max} pixels` };
  }
  return { info };
}
