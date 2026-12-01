const cloudStorage = require('./cloud-storage.cjs');
const biometricEncryption = require('./biometric-encryption.cjs');

const vaultFaceAuthorization = require('./face-authorization.cjs');
const { createVaultRoutes } = require('./vault-routes.cjs');
const vaultEncryption = require('./encryption-compat.cjs');
const faceEngine = require('./face-engine');

const {
    requireAuth,
    requireVerified,
    requireVaultPage,
    requireFileOwner
} = require('./security');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');
const bcrypt = require('bcryptjs');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');

const app = express();

if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}
const PORT = Number(process.env.PORT || 3000);

// ---------------- Firebase Setup ----------------
const serviceAccount = require(
    process.env.NODE_ENV === 'production'
        ? '/etc/secrets/serviceAccountKey.json'
        : './serviceAccountKey.json'
);
const firebaseApp = initializeApp({
    credential: cert(serviceAccount)
});
const db = getFirestore(firebaseApp);

// ---------------- Middleware ----------------
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

app.disable('x-powered-by');

if (!process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 64) {
    throw new Error('A secure SESSION_SECRET is required.');
}

app.use(session({
    name: 'surakshit.sid',
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 30 * 60 * 1000
    }
}));

app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
});

// Protect private HTML before static middleware.
app.use((req, res, next) => {
    let requestedPath;

    try {
        requestedPath = decodeURIComponent(req.path);
    } catch {
        return res.sendStatus(400);
    }

    const normalized = path.posix.normalize(
        requestedPath
    ).toLowerCase();

    if (normalized === '/dashboard.html' ||
        normalized === '/dashboard.html/') {
        return requireVaultPage(req, res, next);
    }

    if (normalized === '/face-auth.html') {
        res.setHeader('Cache-Control', 'no-store');

        if (!req.session.userId) {
            return res.redirect('/login');
        }
    }

    next();
});

app.use(express.static(
    path.join(__dirname, '../public'),
    { dotfiles: 'deny' }
));

const checkFileOwner = requireFileOwner(db);

// ---------------- Multer Setup ----------------
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, 'uploads')),
    filename: (req, file, cb) => cb(null, Date.now() + '_' + file.originalname)
});
const upload = multer({ storage });

// ---------------- Encryption ----------------
function encryptBuffer(buffer, passphrase) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(16);
    const key = crypto.pbkdf2Sync(passphrase, salt, 150000, 32, 'sha256');
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
    return Buffer.concat([salt, iv, encrypted]);
}

function decryptBuffer(buffer, passphrase) {
    const salt = buffer.slice(0, 16);
    const iv = buffer.slice(16, 32);
    const encrypted = buffer.slice(32);
    const key = crypto.pbkdf2Sync(passphrase, salt, 150000, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

// ---------------- ROUTES ----------------

// Landing
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));

// ---------------- REGISTER ----------------
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, '../public/register.html')));

app.post('/register', async (req, res) => {
    if (process.env.NODE_ENV === 'production' &&
        process.env.BETA_REGISTRATION_ENABLED !== 'true') {
        return res.status(503).send(
            'Beta registration is temporarily closed.'
        );
    }

    const { username, email, password, faceData } = req.body;

    if (!faceData) {
        return res.send("Please capture your face ❌");
    }

    try {
        const userRef = db.collection('users');
        const snapshot = await userRef.where('email', '==', email).get();

        if (!snapshot.empty) return res.send('Email already exists');

        const hashedPassword = await bcrypt.hash(password, 10);

        // Save user
        const account = userRef.doc();

        if (typeof faceData !== 'string' ||
            faceData.length > 95000 ||
            !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(faceData)) {
            return res.status(400).send('Invalid facial capture.');
        }

        const face = Buffer.from(faceData.split(',')[1], 'base64');

        await faceEngine.getDescriptor(face);

        const objectKey = 'faces/' + account.id + '.enc';

        await cloudStorage.upload(
            objectKey,
            biometricEncryption.encrypt(face, account.id)
        );

        try {
            await account.create({
                username,
                email,
                password: hashedPassword
            });
        } catch (error) {
            await cloudStorage.remove(objectKey).catch(() => {});
            throw error;
        } finally {
            face.fill(0);
        }

        res.redirect('/login');

    } catch (err) {
        console.error(err);
        res.send('Error creating account');
    }
});

// ---------------- LOGIN ----------------
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, '../public/login.html')));

app.post('/login', async (req, res) => {
    const { email, password } = req.body;

    try {
        const userRef = db.collection('users');
        const snapshot = await userRef.where('email', '==', email).get();

        if (snapshot.empty) return res.redirect('/login?error=credentials');

        const doc = snapshot.docs[0];
        const userData = { id: doc.id, ...doc.data() };

        const match = await bcrypt.compare(password, userData.password);
        if (!match) return res.redirect('/login?error=credentials');

        await new Promise((resolve, reject) => {
            req.session.regenerate(error =>
                error ? reject(error) : resolve()
            );
        });

        req.session.userId = userData.id;
        req.session.username = userData.username;
        req.session.faceVerified = false;

        await new Promise((resolve, reject) => {
            req.session.save(error =>
                error ? reject(error) : resolve()
            );
        });

        return res.redirect('/face-auth');

    } catch (err) {
        console.error(err);
        res.redirect('/login?error=server');
    }
});

// ---------------- FACE AUTH ----------------
app.get('/face-auth', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (!req.session?.userId) {
        return res.redirect('/login');
    }

    res.sendFile(
        path.join(__dirname, '../public/face-auth.html')
    );
});


// Server-side facial identity verification
const livenessRoutes = require('./liveness-routes');
const livenessEngine = require('./liveness-engine');

livenessRoutes.register(app);

app.use(
    '/api/vault-files',
    require('./vault-files.cjs')(db)
);

console.log('[Vault] File routes registered.');


const faceAttempts = new Map();

app.use(
    '/api/vault',
    createVaultRoutes(
        db,
        vaultFaceAuthorization.requireFreshFace
    )
);

app.post('/verify-face', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({
            success: false,
            message: 'Please log in again.'
        });
    }

    const userId = req.session.userId;
    const now = Date.now();

    for (const [id, entry] of faceAttempts) {
        if (now >= entry.until && !entry.busy) {
            faceAttempts.delete(id);
        }
    }

    let attempt = faceAttempts.get(userId);

    if (attempt?.busy) {
        return res.status(429).json({
            success: false,
            message: 'Verification already in progress.'
        });
    }

    if (!attempt || now >= attempt.until) {
        attempt = {
            count: 0,
            until: now + 60000,
            busy: false
        };
        faceAttempts.set(userId, attempt);
    }

    if (attempt.count >= 5) {
        return res.status(429).json({
            success: false,
            message: 'Too many attempts. Wait one minute.'
        });
    }

    attempt.count++;
    attempt.busy = true;

    try {
        req.session.faceVerified = false;

        const challenge = livenessRoutes.consume(req);

        if (!challenge) {
            return res.status(403).json({
                success: false,
                message: 'Complete the liveness challenge first.'
            });
        }

        const { image } = req.body;

        if (typeof image !== 'string' ||
            image.length > 95000 ||
            !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid camera capture.'
            });
        }

        const user = await db.collection('users')
            .doc(userId).get();

        if (!user.exists) {
            return res.status(401).json({
                success: false,
                message: 'Account not found.'
            });
        }

        const email = user.data().email;

        if (typeof email !== 'string' ||
            /[\/\\]/.test(email)) {
            throw new Error('Invalid enrollment identifier');
        }

        const enrolled = biometricEncryption.decrypt(
            await cloudStorage.download('faces/' + userId + '.enc'),
            userId
        );

        const captured = Buffer.from(
            image.split(',')[1], 'base64'
        );

        const finalDescriptor =
            await faceEngine.getDescriptor(captured);

        const consistency = livenessEngine.descriptorDistance(
            challenge.descriptor, finalDescriptor
        );

        if (consistency > 0.38) {
            return res.status(403).json({
                success: false,
                message: 'Face changed after liveness verification.'
            });
        }

        const result = await faceEngine.compareFaces(
            enrolled, captured
        );


        console.log('[FACE MATCH DEBUG]', {
            distance: result.distance,
            threshold: 0.38,
            accepted: result.match
        });

        if (!result.match) {
            return res.status(403).json({
                success: false,
                message: 'Identity did not match. Try again.'
            });
        }

        req.session.faceVerified = true;

        await new Promise((resolve, reject) => {
            req.session.save(error =>
                error ? reject(error) : resolve()
            );
        });

        const operation = req.body.operation;

        const allowedOperations = [
            'vault-setup',
            'vault-reveal',
            'vault-change'
        ];

        if (allowedOperations.includes(operation)) {
            const faceToken = vaultFaceAuthorization.issue(
                req, operation
            );

            return res.json({
                success: true,
                message: 'Identity verified.',
                faceToken
            });
        }

        return res.json({
            success: true,
            message: 'Identity verified.'
        });

    } catch (error) {
        req.session.faceVerified = false;
        console.error('[FACE VERIFY]', error.message);

        const message = [
            'No face detected',
            'Multiple faces detected'
        ].includes(error.message)
            ? error.message
            : 'Verification unavailable. Please try again.';

        return res.status(400).json({
            success: false,
            message
        });
    } finally {
        attempt.busy = false;
    }
});

// ---------------- DASHBOARD ----------------
app.get('/dashboard', requireVaultPage, (req, res) => {
    res.sendFile(path.join(__dirname, '../public/dashboard.html'));
});

// ---------------- USER DATA ----------------
app.get('/get-user-data', requireVerified, async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ username: 'Guest' });

    const userDoc = await db.collection('users').doc(req.session.userId).get();
    const userData = userDoc.data();

    res.json({
        username: userData.username,
        email: userData.email
    });
});

// ---------------- LOGOUT ----------------
app.get('/logout', (req, res) => {
    req.session.destroy(error => {
        if (error) return res.sendStatus(500);

        res.clearCookie('surakshit.sid');
        res.redirect('/login');
    });
});


// ---------------- UPLOAD ----------------
const { requireVoice } = require('./voice-authorization.cjs');



app.post('/upload', requireVerified, (req, res) => {
    res.status(410).json({
        error: 'Refresh the dashboard to use automatic vault encryption.'
    });
});

// ---------------- FILES ----------------
app.get('/files', requireVerified, async (req, res) => {
    if (!req.session.userId) return res.json([]);

    const snapshot = await db.collection('files')
        .where('userId', '==', req.session.userId).get();

    const files = snapshot.docs.map(doc => ({
        id: doc.id,
        originalName: doc.data().originalName,
        encryptionVersion: doc.data().encryptionVersion || 'CBC1'
    }));

    res.json(files);
});

// ---------------- DOWNLOAD ----------------
app.post('/download', requireVerified, checkFileOwner, requireVoice('download'), async (req, res) => {
    const { fileId } = req.body;
    const passphrase = req.voicePassphrase;

    const cleanPass = passphrase
        .trim()
        .toLowerCase()
        .replace(/[^\w\s]/gi, '');

    const fileData = req.ownedFile;

    const encBuffer = fs.readFileSync(fileData.storagePath);

    try {
        const decrypted = await vaultEncryption.decrypt(
            encBuffer,
            passphrase,
            fileData.encryptionVersion
        ); // ✅ FIX

        res.attachment(fileData.originalName);
        res.send(decrypted);
    } catch {
        res.status(403).json({ error: 'Wrong passphrase' });
    }
});

// ---------------- DELETE FILE ----------------
app.post('/delete-file', requireVerified, checkFileOwner, async (req, res) => {
    const { fileId } = req.body;

    try {
        const fileData = req.ownedFile;

        // 🔥 Delete from storage
        await cloudStorage.remove(fileData.storagePath);

        // 🔥 Delete from Firestore
        await req.ownedFileRef.delete();

        res.json({ success: true });

    } catch (err) {
        console.error(err);
        res.json({ success: false });
    }
});

// ---------------- SHARE LINK ----------------

app.post('/share', requireVerified, checkFileOwner, requireVoice('share'), async (req, res) => {
    const { fileId, expiryMinutes } = req.body;

    try {
        await vaultEncryption.decrypt(
            fs.readFileSync(req.ownedFile.storagePath),
            req.voicePassphrase,
            req.ownedFile.encryptionVersion
        );
    } catch {
        return res.status(403).json({
            error: 'Wrong spoken passphrase.'
        });
    }

    try {
        const token = crypto.randomBytes(32).toString('hex');

        const minutes = Number(expiryMinutes ?? 10);

        if (!Number.isInteger(minutes) ||
            minutes < 1 || minutes > 10080) {
            return res.status(400).json({
                error: 'Invalid sharing expiration.'
            });
        } // default 10 min
        const expiry = Date.now() + (minutes * 60 * 1000);

        await db.collection('shares').add({
            fileId,
            token,
            expiry
        });

        res.json({ link: `http://localhost:3000/share/${token}` });

    } catch (err) {
        console.error(err);
        res.json({ error: "Share failed" });
    }
});

// ---------------- SHARE PAGE ----------------
app.use(
    '/shared-v2',
    require('./secure-sharing.cjs').publicRoutes(db)
);

app.get('/share/:token', async (req, res) => {

    const token = req.params.token;

    const snapshot = await db.collection('shares')
        .where('token', '==', token).get();

    if (snapshot.empty) return res.send("Invalid link ❌");

    const shareData = snapshot.docs[0].data();

    if (Date.now() > shareData.expiry) {
        return res.send("Link expired ⏳");
    }

    res.sendFile(path.join(__dirname, '../public/share.html'));
});

// ---------------- SHARE DOWNLOAD ----------------
// ---------------- SHARE DOWNLOAD ----------------
app.post('/share-download', async (req, res) => {

    const { token, passphrase } = req.body;

    const cleanPass = passphrase
        .trim()
        .toLowerCase()
        .replace(/[^\w\s]/gi, '');

    const snapshot = await db.collection('shares')
        .where('token', '==', token).get();

    if (snapshot.empty) return res.json({ error: "Invalid link ❌" });

    const shareData = snapshot.docs[0].data();

    if (Date.now() > shareData.expiry) {
        return res.json({ error: "Link expired ⏳" });
    }

    const fileDoc = await db.collection('files').doc(shareData.fileId).get();
    const fileData = fileDoc.data();

    const encBuffer = fs.readFileSync(fileData.storagePath);

    try {
        const decrypted = await vaultEncryption.decrypt(
            encBuffer,
            passphrase,
            fileData.encryptionVersion
        ); // ✅ FIX

        res.attachment(fileData.originalName);
        res.send(decrypted);

    } catch {
        res.json({ error: "Wrong passphrase ❌" });
    }
});

// ---------------- START ----------------

// Voice biometric enrollment API
app.use(
    '/api/voice',
    require('./voice-routes.cjs')(db)
);


app.use(
    '/api/voice-auth',
    require('./voice-verification.cjs')(db)
);

app.listen(PORT, () => console.log(`🚀 Running at http://localhost:${PORT}`));
