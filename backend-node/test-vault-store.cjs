const admin = require('firebase-admin');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createVaultStore } = require('./vault-store.cjs');

admin.initializeApp({
    credential: admin.credential.cert(
        require('./serviceAccountKey.json')
    )
});

const db = admin.firestore();
const store = createVaultStore(db);

const user = 'test-' + crypto.randomUUID();
const other = 'test-' + crypto.randomUUID();

async function main() {
    try {
        assert.equal(
            (await store.status(user)).configured,
            false
        );
        console.log('PASS: New vault status');

        await store.setup(
            user, 'ocean tiger lemon silver'
        );

        assert.equal(
            (await store.status(user)).configured,
            true
        );
        console.log('PASS: Vault setup');

        assert.equal(
            await store.reveal(user),
            'ocean tiger lemon silver'
        );
        console.log('PASS: Passphrase recovery');

        await assert.rejects(() =>
            store.setup(user, 'forest rocket ocean tiger')
        );
        console.log('PASS: Duplicate setup rejected');

        const before = await store.getVaultKey(user);

        await store.change(
            user, 'forest rocket ocean tiger'
        );

        assert.equal(
            await store.verify(
                user, 'ocean tiger lemon silver'
            ),
            false
        );
        console.log('PASS: Old passphrase rejected');

        assert.equal(
            await store.verify(
                user, 'forest rocket ocean tiger'
            ),
            true
        );
        console.log('PASS: New passphrase accepted');

        const after = await store.getVaultKey(user);

        assert.deepEqual(before, after);
        before.fill(0);
        after.fill(0);
        console.log('PASS: Vault key preserved');

        await store.setup(
            other, 'diamond winter garden planet'
        );

        assert.equal(
            await store.verify(
                other, 'forest rocket ocean tiger'
            ),
            false
        );
        console.log('PASS: Independent user accounts');

        const snapshot = await db
            .collection('vaultSettings')
            .doc(user).get();

        assert.equal(
            JSON.stringify(snapshot.data())
                .includes('forest rocket ocean tiger'),
            false
        );
        console.log('PASS: No plaintext passphrase');

        console.log('\nAll 9 storage tests passed.');

    } finally {
        await Promise.all([
            db.collection('vaultSettings').doc(user).delete(),
            db.collection('vaultSettings').doc(other).delete()
        ]);

        console.log('Temporary test records removed.');
    }
}

main()
    .catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(() => admin.app().delete());
