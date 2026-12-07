/**
 * KYC files are encrypted at rest with AES-256-GCM. The key is derived from the app secret with its own
 * salt, so it is never the same key as provider secrets. An encrypted file starts with "IKYC1".
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";
import { requireAuthSecret } from "@/lib/app-secret";

const MAGIC = Buffer.from("IKYC1");
let cachedMaterial: string | null = null;
let cachedKey: Buffer | null = null;

function fileKey() {
  const material = requireAuthSecret("provider");
  if (cachedKey && cachedMaterial === material) return cachedKey;
  cachedKey = scryptSync(material, "influrios-kyc-files", 32);
  cachedMaterial = material;
  return cachedKey;
}

export function isEncryptedKycFile(bytes: Buffer) {
  return bytes.length > MAGIC.length + 28 && bytes.subarray(0, MAGIC.length).equals(MAGIC);
}

export function encryptKycFile(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", fileKey(), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), data]);
}

/** The original bytes. A file stored before encryption was added is returned as it is. */
export function decryptKycFile(stored: Buffer): Buffer {
  if (!isEncryptedKycFile(stored)) return stored;
  const iv = stored.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = stored.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const decipher = createDecipheriv("aes-256-gcm", fileKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(stored.subarray(MAGIC.length + 28)), decipher.final()]);
}
