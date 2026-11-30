# Surakshit Drive

An encrypted file vault built as a final-year team project at Lokmanya Tilak College of Engineering. It demonstrates password and face verification, passphrase-based file encryption, and time-limited file sharing.

**Recognition:** Second Prize, Project-Based Research Paper Competition.

## Features

- Password hashing with bcrypt and session-based login.
- Face verification using face-api.js.
- A browser voice-to-text option for entering a file passphrase.
- AES-256-CBC file encryption with PBKDF2-SHA256 key derivation.
- Share links with expiry, backed by Cloud Firestore.

Voice input transcribes a passphrase. It does not authenticate the speaker. This academic prototype uses CBC without authenticated encryption and requires further review before deployment with real data.

## Tech stack

Node.js, Express, Firebase Admin and Cloud Firestore, HTML, CSS, JavaScript, face-api.js, and the Web Speech API. The repository also includes a separate Python voice experiment.

## Local setup

1. Set up a test Firebase project with Firestore and place its service-account JSON in `backend-node/serviceAccountKey.json`. Keep it outside version control.
2. From the project root, run:

   ```sh
   cd backend-node
   npm ci
   SESSION_SECRET="$(openssl rand -hex 32)" node app.js
   ```

3. Open http://localhost:3000. Use fictional data and a browser that supports the required camera and speech APIs.

The source archive excludes local databases, face images and stored uploads.
