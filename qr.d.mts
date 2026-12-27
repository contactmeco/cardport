export const QR_MAX_BYTES: number
export const QR_ACCEPT: string

/** Decode the first QR code on-device. Throws a safe, user-facing error on failure. */
export function decodeQr(file: Blob): Promise<string>
