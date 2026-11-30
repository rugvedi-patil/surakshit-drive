const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');
const bcrypt = require('bcryptjs');
const admin = require('firebase-admin');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
const PORT = 3000;
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
    throw new Error('Set SESSION_SECRET before starting the vault.');
}
for (const directory of ['uploads', 'uploads_encrypted']) {
    fs.mkdirSync(path.join(__dirname, directory), { recursive: true });
}

// ---------------- Firebase Setup ----------------
const serviceAccount = require('./serviceAccountKey.json');
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});
const db = admin.firestore();

// ---------------- Middleware ----------------
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

app.use(express.static(path.join(__dirname, '../public')));

app.use(session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: true
}));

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
        await userRef.add({
            username,
            email,
            password: hashedPassword
        });

        // 🔥 Save face image
        const base64Data = faceData.replace(/^data:image\/jpeg;base64,/, "");
        const facesDir = path.join(__dirname, "faces");

        if (!fs.existsSync(facesDir)) {
            fs.mkdirSync(facesDir);
        }

        const filePath = path.join(facesDir, `${email}.jpg`);
        fs.writeFileSync(filePath, base64Data, 'base64');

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

        if (snapshot.empty) return res.send('Invalid email or password');

        const doc = snapshot.docs[0];
        const userData = { id: doc.id, ...doc.data() };

        const match = await bcrypt.compare(password, userData.password);
        if (!match) return res.send('Invalid email or password');

        req.session.userId = userData.id;
        req.session.username = userData.username;
        req.session.faceVerified = false;

        return res.redirect('/face-auth');

    } catch (err) {
        console.error(err);
        res.send('Error logging in');
    }
});

// ---------------- FACE AUTH ----------------
app.get('/face-auth', (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    res.sendFile(path.join(__dirname, '../public/face-auth.html'));
});

// Face verify (demo)
app.post('/verify-face', (req, res) => {
    if (!req.session.userId) {
        return res.json({ success: false });
    }

    const { image } = req.body;

    if (image) {
        req.session.faceVerified = true;
        return res.json({ success: true });
    }

    res.json({ success: false });
});

// ---------------- DASHBOARD ----------------
app.get('/dashboard', (req, res) => {
    if (!req.session.userId || !req.session.faceVerified) {
        return res.redirect('/face-auth');
    }
    res.sendFile(path.join(__dirname, '../public/dashboard.html'));
});

// ---------------- USER DATA ----------------
app.get('/get-user-data', async (req, res) => {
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
    req.session.destroy(() => res.redirect('/login'));
});


// ---------------- UPLOAD ----------------
app.post('/upload', upload.single('file'), async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });

    const passphrase = req.body.passphrase
        .trim()
        .toLowerCase()
        .replace(/[^\w\s]/gi, '');

    const fileBuffer = fs.readFileSync(req.file.path);
    const encryptedBuffer = encryptBuffer(fileBuffer, passphrase);

    const encryptedName = Date.now() + '_' + req.file.originalname;
    const savePath = path.join(__dirname, 'uploads_encrypted', encryptedName);

    fs.writeFileSync(savePath, encryptedBuffer);

    await db.collection('files').add({
        userId: req.session.userId,
        originalName: req.file.originalname,
        storagePath: savePath
    });

    fs.unlinkSync(req.file.path);

    res.json({ success: true });
});

// ---------------- FILES ----------------
app.get('/files', async (req, res) => {
    if (!req.session.userId) return res.json([]);

    const snapshot = await db.collection('files')
        .where('userId', '==', req.session.userId).get();

    const files = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    res.json(files);
});

// ---------------- DOWNLOAD ----------------
app.post('/download', async (req, res) => {
    const { fileId, passphrase } = req.body;

    const cleanPass = passphrase
        .trim()
        .toLowerCase()
        .replace(/[^\w\s]/gi, '');

    const fileDoc = await db.collection('files').doc(fileId).get();
    const fileData = fileDoc.data();

    const encBuffer = fs.readFileSync(fileData.storagePath);

    try {
        const decrypted = decryptBuffer(encBuffer, cleanPass); // ✅ FIX

        res.setHeader('Content-Disposition', `attachment; filename="${fileData.originalName}"`);
        res.send(decrypted);
    } catch {
        res.status(403).json({ error: 'Wrong passphrase' });
    }
});

// ---------------- DELETE FILE ----------------
app.post('/delete-file', async (req, res) => {
    const { fileId } = req.body;

    try {
        const fileDoc = await db.collection('files').doc(fileId).get();
        const fileData = fileDoc.data();

        // 🔥 Delete from storage
        if (fs.existsSync(fileData.storagePath)) {
            fs.unlinkSync(fileData.storagePath);
        }

        // 🔥 Delete from Firestore
        await db.collection('files').doc(fileId).delete();

        res.json({ success: true });

    } catch (err) {
        console.error(err);
        res.json({ success: false });
    }
});

// ---------------- SHARE LINK ----------------

app.post('/share', async (req, res) => {
    const { fileId, expiryMinutes } = req.body;

    try {
        const token = Math.random().toString(36).substring(2, 10);

        const minutes = expiryMinutes || 10; // default 10 min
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
        const decrypted = decryptBuffer(encBuffer, cleanPass); // ✅ FIX

        res.setHeader('Content-Disposition', `attachment; filename="${fileData.originalName}"`);
        res.send(decrypted);

    } catch {
        res.json({ error: "Wrong passphrase ❌" });
    }
});

// ---------------- START ----------------
app.listen(PORT, () => console.log(`🚀 Running at http://localhost:${PORT}`));