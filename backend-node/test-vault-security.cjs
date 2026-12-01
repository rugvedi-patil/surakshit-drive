const assert = require('node:assert/strict');
const vault = require('./vault-security.cjs');

const user = 'test-user-a';
const other = 'test-user-b';
const phrase = 'ocean tiger lemon silver';

const record = vault.protectPassphrase(phrase, user);

assert.equal(
    vault.revealPassphrase(record, user),
    phrase
);
console.log('PASS: Encrypted passphrase recovery');

assert.equal(
    vault.verifyPassphrase(phrase, record, user),
    true
);
console.log('PASS: Correct passphrase');

assert.equal(
    vault.verifyPassphrase(
        'tiger ocean lemon silver', record, user
    ),
    false
);
console.log('PASS: Incorrect word order rejected');

assert.throws(() =>
    vault.revealPassphrase(record, other)
);
console.log('PASS: Cross-account access rejected');

assert.throws(() =>
    vault.protectPassphrase('ocean tiger', user)
);
console.log('PASS: Minimum word count enforced');

const second = vault.protectPassphrase(phrase, user);

assert.notEqual(record.iv, second.iv);
assert.notEqual(record.ciphertext, second.ciphertext);
console.log('PASS: Randomized encryption');

const tampered = {
    ...record,
    tag: Buffer.alloc(16).toString('base64')
};

assert.throws(() =>
    vault.revealPassphrase(tampered, user)
);
console.log('PASS: Tampered data rejected');

const wrappedKey = vault.createVaultKey(user);
const key = vault.unlockVaultKey(wrappedKey, user);

assert.equal(key.length, 32);
key.fill(0);
console.log('PASS: Independent 256-bit vault key');

assert.throws(() =>
    vault.unlockVaultKey(wrappedKey, other)
);
console.log('PASS: Cross-account key isolation');

assert.throws(() =>
    vault.unlockVaultKey(record, user)
);
console.log('PASS: Encryption purpose isolation');

console.log('\nAll 10 vault security tests passed.');
