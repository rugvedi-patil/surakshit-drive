const assert = require('node:assert/strict');
const { encrypt, decrypt } = require('./encryption.cjs');
const crypto = require('node:crypto');

async function main() {
  const password = 'Example test passphrase only';
  const original = crypto.randomBytes(4096);

  const encrypted = await encrypt(original, password);
  const decrypted = await decrypt(encrypted, password);

  assert.deepEqual(decrypted, original);
  console.log('PASS: Encryption and decryption');

  await assert.rejects(
    () => decrypt(encrypted, 'incorrect password')
  );
  console.log('PASS: Incorrect password rejected');

  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 1;

  await assert.rejects(
    () => decrypt(tampered, password)
  );
  console.log('PASS: Modified ciphertext rejected');

  const modifiedTag = Buffer.from(encrypted);
  modifiedTag[32] ^= 1;

  await assert.rejects(
    () => decrypt(modifiedTag, password)
  );
  console.log('PASS: Modified authentication tag rejected');

  const second = await encrypt(original, password);

  assert.notDeepEqual(encrypted, second);
  console.log('PASS: Randomized encryption');

  await assert.rejects(
    () => decrypt(encrypted.subarray(0, 30), password)
  );
  console.log('PASS: Truncated file rejected');

  const empty = await encrypt(Buffer.alloc(0), password);

  assert.deepEqual(
    await decrypt(empty, password),
    Buffer.alloc(0)
  );
  console.log('PASS: Empty file round trip');

  console.log('\n7/7 encryption tests passed.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
