const PASSWORD_ITERATIONS = 600_000;

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string) {
  const buffer = new ArrayBuffer(value.length / 2);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return buffer;
}

async function derivePasswordHash(password: string, salt: ArrayBuffer) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string) {
  const salt = new ArrayBuffer(16);
  crypto.getRandomValues(new Uint8Array(salt));
  return { salt: toHex(new Uint8Array(salt)), hash: toHex(await derivePasswordHash(password, salt)) };
}

export async function verifyPassword(password: string, saltHex: string, expectedHex: string) {
  if (!/^[a-f0-9]{32}$/.test(saltHex) || !/^[a-f0-9]{64}$/.test(expectedHex)) return false;
  const actual = new Uint8Array(await derivePasswordHash(password, fromHex(saltHex)));
  const expected = new Uint8Array(fromHex(expectedHex));
  if (actual.byteLength !== expected.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index++) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

export async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}

export function newSecureToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}
