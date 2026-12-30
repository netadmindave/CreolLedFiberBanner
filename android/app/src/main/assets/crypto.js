'use strict';
/*
  CRYPTO.JS
  The mathematics behind the password. Password.h in the firmware does the same calculations, and
  explains the idea: we prove that we know the password without ever sending it.

  You do not need to understand this file to change the rest of the program.
*/

// ---------- SHA-256: a fingerprint of any text ----------
// Mixes the input so thoroughly that changing a single letter changes the whole result, and
// nobody can work backward from the result to the input. The recipe is a public standard.

function rotateRight(value, places) {
  return (value >>> places) | (value << (32 - places));
}

// The recipe needs 64 "random" numbers that nobody can have chosen for a sneaky reason. So it uses
// the digits after the decimal point of the cube roots of the first 64 prime numbers.
function firstPrimes(count) {
  const primes = [];
  for (let number = 2; primes.length < count; number++) {
    const isPrime = primes.every(function (prime) { return number % prime !== 0; });
    if (isPrime) primes.push(number);
  }
  return primes;
}

function fractionBits(value) {
  return ((value - Math.floor(value)) * 4294967296) | 0;           // 4294967296 is 2 to the power of 32
}

const PRIMES = firstPrimes(64);
const SHA_CONSTANTS = PRIMES.map(function (prime) { return fractionBits(Math.cbrt(prime)); });
const SHA_START = PRIMES.slice(0, 8).map(function (prime) { return fractionBits(Math.sqrt(prime)); });

function sha256(message) {
  // 1. Add a mark and the length at the end, and fill up to a multiple of 64 bytes
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(message);
  padded[message.length] = 128;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, message.length * 8);

  // 2. Mix in one block of 64 bytes after another
  const state = SHA_START.slice();
  const words = new Int32Array(64);
  for (let block = 0; block < paddedLength; block += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getInt32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const w15 = words[i - 15];
      const w2 = words[i - 2];
      const mixed15 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3);
      const mixed2 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10);
      words[i] = (words[i - 16] + mixed15 + words[i - 7] + mixed2) | 0;
    }

    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      const mixedE = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = (e & f) ^ (~e & g);
      const sum1 = (h + mixedE + choice + SHA_CONSTANTS[i] + words[i]) | 0;
      const mixedA = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const sum2 = (mixedA + majority) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + sum1) | 0;
      d = c;
      c = b;
      b = a;
      a = (sum1 + sum2) | 0;
    }
    const results = [a, b, c, d, e, f, g, h];
    for (let i = 0; i < 8; i++) state[i] = (state[i] + results[i]) | 0;
  }

  // 3. Write the 8 numbers as 32 bytes
  const output = new Uint8Array(32);
  const outputView = new DataView(output.buffer);
  for (let i = 0; i < 8; i++) outputView.setInt32(i * 4, state[i]);
  return output;
}

// ---------- HMAC: a fingerprint that needs a secret key ----------

function joinBytes(first, second) {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
}

function hmac(key, message) {
  if (typeof key === 'string') key = textToBytes(key);
  if (typeof message === 'string') message = textToBytes(message);
  if (key.length > 64) key = sha256(key);

  // The standard asks for two versions of the key, each mixed with a fixed number
  const innerKey = new Uint8Array(64).fill(0x36);
  const outerKey = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < key.length; i++) {
    innerKey[i] ^= key[i];
    outerKey[i] ^= key[i];
  }
  const inside = sha256(joinBytes(innerKey, message));
  return sha256(joinBytes(outerKey, inside));
}

// ---------- Encrypting a short secret ----------
// See "Unlocking secrets" in Password.h. Each byte is mixed (^) with a mask that only we and
// the ESP32 can calculate. Mixing it with the same mask again gives the original back.

function encryptSecret(key, secret) {
  const randomText = bytesToHex(crypto.getRandomValues(new Uint8Array(4)));     // 8 characters
  const bytes = textToBytes(secret);
  const encrypted = new Uint8Array(bytes.length);
  let mask;
  for (let i = 0; i < bytes.length; i++) {
    if (i % 32 === 0) {                              // each mask is good for 32 bytes
      const blockNumber = new Uint8Array([i / 32]);
      mask = hmac(key, joinBytes(textToBytes('seal' + randomText), blockNumber));
    }
    encrypted[i] = bytes[i] ^ mask[i % 32];
  }
  return randomText + bytesToHex(encrypted);
}
