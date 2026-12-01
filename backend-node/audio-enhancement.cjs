const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function enhanceAudio(inputPath) {
    const outputPath = path.join(
        path.dirname(inputPath),
        crypto.randomUUID() + '.enhanced.wav'
    );

    try {
        execFileSync('ffmpeg', [
            '-nostdin',
            '-hide_banner',
            '-loglevel', 'error',
            '-y',
            '-i', inputPath,

            '-af',
            [
                'highpass=f=80',
                'lowpass=f=7600',
                'afftdn=nr=12:nf=-40:tn=1',
                'dynaudnorm=f=150:g=7:p=0.85'
            ].join(','),

            '-ac', '1',
            '-ar', '16000',
            '-c:a', 'pcm_s16le',

            outputPath
        ], {
            timeout: 15000,
            stdio: ['ignore', 'ignore', 'pipe']
        });

        fs.chmodSync(outputPath, 0o600);

        if (
            !fs.existsSync(outputPath) ||
            fs.statSync(outputPath).size <= 44
        ) {
            throw new Error('Invalid enhanced audio');
        }

        return outputPath;

    } catch {
        try {
            fs.unlinkSync(outputPath);
        } catch {}

        throw new Error('Audio enhancement failed');
    }
}

module.exports = { enhanceAudio };
