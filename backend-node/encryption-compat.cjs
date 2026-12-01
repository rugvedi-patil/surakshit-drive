const crypto = require('node:crypto');
const { promisify } = require('node:util');
const gcm = require('./encryption.cjs');

const pbkdf2 = promisify(crypto.pbkdf2);

async function decryptLegacy(buffer, passphrase) {
  if (
    buffer.length < 48 ||
    (buffer.length - 32) % 16 !== 0
  ) {
    throw new Error('Invalid legacy file');
  }

  const normalized = passphrase
    .trim()
    .toLowerCase()
    .replace(/[^\w\s]/gi, '');

  const salt = buffer.subarray(0, 16);
  const iv = buffer.subarray(16, 32);
  const ciphertext = buffer.subarray(32);

  const key = await pbkdf2(
    normalized, salt, 150000, 32, 'sha256'
  );

  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-cbc', key, iv
    );

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]);
  } finally {
    key.fill(0);
  }
}

async function decrypt(buffer, passphrase, version) {
  if (version === 'SDG1') {
    return gcm.decrypt(buffer, passphrase);
  }

  if (version === 'CBC1' || version == null) {
    return decryptLegacy(buffer, passphrase);
  }

  throw new Error('Unsupported encryption version');
}

module.exports = {
  encrypt: gcm.encrypt,
  decrypt
};
