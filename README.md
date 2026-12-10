# Surakshit Drive — V2.0 Beta

A biometric-secured encrypted file vault combining
facial verification, speaker recognition, authenticated
encryption and time-limited file sharing.

> Development beta — intended for research, demonstration
> and cybersecurity portfolio purposes.

## Research preprint

**Beyond Password-Based Authentication: A Defense-in-Depth Architecture and Comparative Security Evaluation for Encrypted File Storage Systems**

Rugvedi Milindkumar Patil (2026), Zenodo, v1.0. [DOI: 10.5281/zenodo.25058912](https://doi.org/10.5281/zenodo.25058912) (reserved; public registration not independently verified).

The comparative evaluation comprises 18 studies, 3,392 security, regression and integration observations, and 10,720 performance measurements. Results are limited to the evaluated conditions; biometric accuracy, production deployment and independent replication remain open. This is a preprint, not peer-reviewed research or security certification.

Original project contributors: Sahil Pandey, Lavkush Pandey, Prithvi Prasad and Rugvedi Patil; supervisor: Dr. Vaishali Ramtekkar. V2 and the comparative study were independently undertaken by Rugvedi Patil with AI assistance.

## Features

- Facial identity verification
- Randomized head-turn liveness challenges
- Voice-based master passphrase enrollment
- Speaker embedding verification using CAM++
- Local speech recognition using Whisper
- AES-256-GCM authenticated file encryption
- Server-managed 256-bit vault keys
- Master passphrase rotation
- Time-limited file sharing
- Cryptographically generated recipient passwords
- File ownership and session-based access controls
- Custom Obsidian Violet interface

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Node.js, Express.js |
| Database | Firebase Firestore |
| Authentication | bcrypt, Express Session |
| Face Recognition | Face API, TensorFlow.js, WASM |
| Speaker Recognition | CAM++, Sherpa-ONNX |
| Speech Recognition | Whisper Tiny |
| Voice Activity Detection | Silero VAD |
| Encryption | AES-256-GCM |
| Key Derivation | PBKDF2, scrypt |

## Architecture

    Browser
        |
    Express API
        |
        +-- Authentication and session controls
        +-- Facial verification and liveness
        +-- Speaker verification and speech recognition
        +-- Vault key management
        +-- Authenticated file encryption
        +-- Time-limited sharing
        |
    Firestore + Encrypted File Storage

## Security Workflow

1. Authenticate using account credentials.
2. Complete facial verification.
3. Configure a master passphrase using approved words.
4. Enroll three voice samples.
5. Upload files into the encrypted vault.
6. Verify the master passphrase through voice for
   protected downloads and link generation.
7. Share files using expiring links and separate
   recipient passwords.

## Development Setup

Requirements:

- Node.js 22
- Firebase project with Firestore
- Firebase Admin SDK credentials
- Compatible face, speaker, speech and VAD models

Install backend dependencies:

    cd backend-node
    npm ci

Configure environment variables and Firebase credentials.
Required biometric models must be provisioned separately.

Start the application:

    node --env-file=.env app.js

Open http://localhost:3000

## Security Limitations

This project is not production-certified.

- Biometric thresholds require broader validation.
- Voice replay resistance requires further development.
- Shared-file encryption key isolation is pending.
- Persistent sessions and cloud object storage are planned.
- Recipient download testing remains incomplete.
- The server manages vault encryption keys; this is not
  a zero-knowledge storage architecture.

Do not use this beta to store sensitive production data.

## Project Background

Surakshit Drive originated as a collaborative final-year
engineering project.

V2 introduces an independently developed redesign and
expanded biometric verification, encryption and secure
sharing workflows.

Original project:
https://github.com/sahil14567/Surakshit-Drive

Original team contributions are acknowledged and retained.

## Roadmap

- [x] Interface redesign
- [x] Facial verification
- [x] Head-turn liveness challenges
- [x] Speaker verification
- [x] Master passphrase management
- [x] Authenticated file encryption
- [x] Secure link generation
- [ ] Shared-file key isolation
- [ ] Sharing link revocation
- [ ] Cloud storage integration
- [ ] Persistent sessions
- [ ] Production deployment
- [ ] Mobile optimization
- [ ] Comprehensive security evaluation
