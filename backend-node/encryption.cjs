const crypto = require('node:crypto');
const { promisify } = require('node:util');

const pbkdf2 = promisify(crypto.pbkdf2);

const MAGIC = Buffer.from('SDG1');
const ITERATIONS = 600000;
const SALT_SIZE = 16;
const IV_SIZE = 12;
const TAG_SIZE = 16;

async function deriveKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || !passphrase.length) {
    throw new Error('Invalid passphrase');
  }

  return pbkdf2(
    passphrase,
    salt,
    ITERATIONS,
    32,
    'sha256'
  );
}

async function encrypt(buffer, passphrase) {
  const salt = crypto.randomBytes(SALT_SIZE);
  const iv = crypto.randomBytes(IV_SIZE);
  const key = await deriveKey(passphrase, salt);

  try {
    const header = Buffer.concat([MAGIC, salt, iv]);

    const cipher = crypto.createCipheriv(
      'aes-256-gcm', key, iv
    );

    cipher.setAAD(header);

    const ciphertext = Buffer.concat([
      cipher.update(buffer),
      cipher.final()
    ]);

    return Buffer.concat([
      header,
      cipher.getAuthTag(),
      ciphertext
    ]);
  } finally {
    key.fill(0);
  }
}

async function decrypt(buffer, passphrase) {
  if (
    buffer.length < 48 ||
    !buffer.subarray(0, 4).equals(MAGIC)
  ) {
    throw new Error('Invalid encrypted file format');
  }

  const salt = buffer.subarray(4, 20);
  const iv = buffer.subarray(20, 32);
  const tag = buffer.subarray(32, 48);
  const ciphertext = buffer.subarray(48);

  const key = await deriveKey(passphrase, salt);

  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm', key, iv
    );

    decipher.setAAD(buffer.subarray(0, 32));
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]);
  } finally {
    key.fill(0);
  }
}

module.exports = { encrypt, decrypt };
