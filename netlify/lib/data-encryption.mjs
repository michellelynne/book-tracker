// Encrypts what the site saves in Netlify Blobs, so stored records can't be read without the site's key.
//
// Netlify already encrypts its storage disks. This adds a second layer the site controls: records are sealed with
// AES-256-GCM before they leave the function, so raw blobs, exports or a leaked access token show only ciphertext.
//
// Setup (once):
//   1. Make a key:   openssl rand -base64 32
//   2. In Netlify, add it as the environment variable DATA_ENCRYPTION_KEY (scope: Functions, all deploy contexts).
//      Keep a copy in your password manager. Lose the key and the encrypted records can't be read.
//   3. Deploy. New and updated records are encrypted from then on; older plain records still read normally and are
//      encrypted the next time they're saved.
//
// Changing the key: move the current value to DATA_ENCRYPTION_KEY_PREVIOUS, put the new one in DATA_ENCRYPTION_KEY,
// and deploy. Records sealed with the previous key still open, and are re-sealed with the new key when next saved.
//
// Without DATA_ENCRYPTION_KEY (local `netlify dev`, the tests), records are saved as plain JSON.

export const ENCRYPTION_FORMAT = "aes-256-gcm-v1";
const KEY_VARIABLE = "DATA_ENCRYPTION_KEY";
const PREVIOUS_KEY_VARIABLE = "DATA_ENCRYPTION_KEY_PREVIOUS";
const KEY_LENGTH_BYTES = 32;
const IV_LENGTH_BYTES = 12;

const loadedKeys = {};

function readEnvironmentValue(variableName) {
  const netlifyGlobal = globalThis.Netlify;
  if (netlifyGlobal && netlifyGlobal.env) {
    const netlifyValue = netlifyGlobal.env.get(variableName);
    if (netlifyValue !== undefined) {
      return netlifyValue;
    }
  }
  if (globalThis.process && globalThis.process.env) {
    return globalThis.process.env[variableName];
  }
  return undefined;
}

function bytesToBase64(byteArray) {
  let binaryText = "";
  for (const byteValue of byteArray) {
    binaryText = binaryText + String.fromCharCode(byteValue);
  }
  return btoa(binaryText);
}

function base64ToBytes(base64Text) {
  const binaryText = atob(base64Text);
  const byteArray = new Uint8Array(binaryText.length);
  for (let byteIndex = 0; byteIndex < binaryText.length; byteIndex = byteIndex + 1) {
    byteArray[byteIndex] = binaryText.charCodeAt(byteIndex);
  }
  return byteArray;
}

async function importKey(rawKeyText) {
  const rawKeyBytes = base64ToBytes(rawKeyText.trim());
  if (rawKeyBytes.length !== KEY_LENGTH_BYTES) {
    throw new Error(`The data encryption key must be ${KEY_LENGTH_BYTES} bytes, base64 encoded (openssl rand -base64 32).`);
  }
  const digest = await crypto.subtle.digest("SHA-256", rawKeyBytes);
  const cryptoKey = await crypto.subtle.importKey("raw", rawKeyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return { keyId: bytesToBase64(new Uint8Array(digest)).slice(0, 8), cryptoKey };
}

function loadKey(variableName) {
  const rawKeyText = readEnvironmentValue(variableName);
  if (!rawKeyText || rawKeyText.trim() === "") {
    return Promise.resolve(null);
  }
  const cacheKey = variableName + "|" + rawKeyText;
  if (!loadedKeys[cacheKey]) {
    loadedKeys[cacheKey] = importKey(rawKeyText);
  }
  return loadedKeys[cacheKey];
}

export function isEncryptedRecord(savedValue) {
  return Boolean(
    savedValue &&
      typeof savedValue === "object" &&
      savedValue.encrypted === ENCRYPTION_FORMAT &&
      typeof savedValue.iv === "string" &&
      typeof savedValue.data === "string",
  );
}

// Seals a value for saving. Without a key it returns the value unchanged.
export async function sealValue(plainValue) {
  const currentKey = await loadKey(KEY_VARIABLE);
  if (!currentKey) {
    return plainValue;
  }
  const initializationVector = crypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES));
  const plainBytes = new TextEncoder().encode(JSON.stringify(plainValue));
  const cipherBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv: initializationVector }, currentKey.cryptoKey, plainBytes);
  return {
    encrypted: ENCRYPTION_FORMAT,
    keyId: currentKey.keyId,
    iv: bytesToBase64(initializationVector),
    data: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

// Opens a saved value. Plain values (saved before encryption was on) come back as they are.
export async function openValue(savedValue) {
  if (!isEncryptedRecord(savedValue)) {
    return savedValue;
  }
  const candidateKeys = [await loadKey(KEY_VARIABLE), await loadKey(PREVIOUS_KEY_VARIABLE)].filter((candidateKey) => candidateKey !== null);
  const matchingKeys = candidateKeys.filter((candidateKey) => candidateKey.keyId === savedValue.keyId);
  const keysToTry = matchingKeys.length > 0 ? matchingKeys : candidateKeys;
  if (keysToTry.length === 0) {
    throw new Error(`A saved record is encrypted but ${KEY_VARIABLE} is not set.`);
  }
  for (const candidateKey of keysToTry) {
    try {
      const plainBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(savedValue.iv) }, candidateKey.cryptoKey, base64ToBytes(savedValue.data));
      return JSON.parse(new TextDecoder().decode(plainBuffer));
    } catch (_decryptError) {
      // Try the next key.
    }
  }
  throw new Error("A saved record could not be decrypted with the configured keys.");
}

// Tests only: forget cached keys after changing the environment.
export function resetEncryptionKeysForTests() {
  for (const cacheKey of Object.keys(loadedKeys)) {
    delete loadedKeys[cacheKey];
  }
}
