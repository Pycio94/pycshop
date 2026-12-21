const ENVELOPE_FORMAT = 'PYCSHOP-BACKUP-V1';

interface BackupEnvelope {
  format: typeof ENVELOPE_FORMAT;
  alg: 'RSA-OAEP-256+AES-256-GCM';
  wrappedKey: string;
  iv: string;
  ciphertext: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/**
 * Generates an RSA-OAEP-256 keypair (exported as base64 DER) for zero-dependency backup encryption.
 */
export async function generateBackupKeyPair(): Promise<{
  publicKeySpkiB64: string;
  privateKeyPkcs8B64: string;
}> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['wrapKey', 'unwrapKey'],
  );

  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  return {
    publicKeySpkiB64: bytesToBase64(new Uint8Array(spki)),
    privateKeyPkcs8B64: bytesToBase64(new Uint8Array(pkcs8)),
  };
}

/**
 * Encrypts arbitrary backup bytes with an ephemeral AES-256-GCM key wrapped by RSA-OAEP-256.
 * Never leaks plaintext in the returned envelope bytes.
 */
export async function encryptBackupBytes(
  plaintext: Uint8Array,
  publicKeySpkiB64: string,
): Promise<Uint8Array> {
  const publicKey = await crypto.subtle.importKey(
    'spki',
    base64ToBytes(publicKeySpkiB64),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['wrapKey'],
  );

  const dataKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
  ]);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    dataKey,
    toArrayBuffer(plaintext),
  );
  const wrappedKey = await crypto.subtle.wrapKey('raw', dataKey, publicKey, { name: 'RSA-OAEP' });

  const envelope: BackupEnvelope = {
    format: ENVELOPE_FORMAT,
    alg: 'RSA-OAEP-256+AES-256-GCM',
    wrappedKey: bytesToBase64(new Uint8Array(wrappedKey)),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
  return textEncoder.encode(JSON.stringify(envelope));
}

/**
 * Decrypts and authenticates a `PYCSHOP-BACKUP-V1` envelope using the matching RSA private key.
 * Throws on invalid format, wrong key, or tampered ciphertext/IV/auth tag.
 */
export async function decryptBackupBytes(
  envelopeBytes: Uint8Array,
  privateKeyPkcs8B64: string,
): Promise<Uint8Array> {
  const parsed = JSON.parse(textDecoder.decode(envelopeBytes)) as Partial<BackupEnvelope>;
  if (
    parsed.format !== ENVELOPE_FORMAT ||
    parsed.alg !== 'RSA-OAEP-256+AES-256-GCM' ||
    typeof parsed.wrappedKey !== 'string' ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ciphertext !== 'string'
  ) {
    throw new Error('Invalid backup envelope format.');
  }

  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    base64ToBytes(privateKeyPkcs8B64),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['unwrapKey'],
  );

  const dataKey = await crypto.subtle.unwrapKey(
    'raw',
    base64ToBytes(parsed.wrappedKey),
    privateKey,
    { name: 'RSA-OAEP' },
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );

  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(parsed.iv) },
    dataKey,
    base64ToBytes(parsed.ciphertext),
  );
  return new Uint8Array(plaintext);
}
