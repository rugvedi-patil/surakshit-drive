(() => {
    let active = false;

    async function api(url, body) {
        const options = body === undefined
            ? {}
            : body instanceof FormData
                ? { method: 'POST', body }
                : {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(body)
                };

        const response = await fetch(url, options);
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            const error = new Error(
                data.error || 'Voice request failed.'
            );

            error.code = data.code;
            throw error;
        }

        return data;
    }

    async function toWav(blob, context) {
        const decoded = await context.decodeAudioData(
            await blob.arrayBuffer()
        );

        const offline = new OfflineAudioContext(
            1,
            Math.ceil(decoded.duration * 16000),
            16000
        );

        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();

        const rendered = await offline.startRendering();
        const pcm = rendered.getChannelData(0);

        const buffer = new ArrayBuffer(44 + pcm.length * 2);
        const view = new DataView(buffer);

        function text(offset, value) {
            for (let i = 0; i < value.length; i++) {
                view.setUint8(offset + i, value.charCodeAt(i));
            }
        }

        text(0, 'RIFF');
        view.setUint32(4, 36 + pcm.length * 2, true);
        text(8, 'WAVE');
        text(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, 16000, true);
        view.setUint32(28, 32000, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        text(36, 'data');
        view.setUint32(40, pcm.length * 2, true);

        for (let i = 0; i < pcm.length; i++) {
            const s = Math.max(-1, Math.min(1, pcm[i]));

            view.setInt16(
                44 + i * 2,
                s < 0 ? s * 32768 : s * 32767,
                true
            );
        }

        return new Blob([buffer], { type: 'audio/wav' });
    }

    function record(title, prompt, step, consent = false) {
        return new Promise((resolve, reject) => {
            const modal = document.createElement('dialog');
            modal.className = 'voice-modal';

            modal.innerHTML = `
                <p class="voice-kicker">SURAKSHIT / VOICE SECURITY</p>
                <progress max="100" value="${step}"></progress>
                <h2></h2>
                <div class="voice-orb">
                    <svg viewBox="0 0 24 24" fill="none"
                         stroke="currentColor" stroke-width="1.5">
                        <rect x="9" y="3" width="6" height="12" rx="3"/>
                        <path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8"/>
                    </svg>
                </div>
                <div class="voice-wave"></div>
                <div class="voice-prompt"></div>
                <p class="voice-status" role="status">
                    Ready to record.
                </p>
                ${consent ? `
                    <label class="voice-consent">
                        <input type="checkbox">
                        I consent to processing my voice and storing
                        a biometric template for authentication.
                    </label>
                ` : ''}
                <button class="primary-button voice-start">
                    Start recording
                </button>
                <div class="voice-recording-time">00:00 / 00:12</div>
    <button class="voice-cancel voice-retry" hidden>
        Record again
    </button>
    <button class="voice-cancel voice-exit">Cancel</button>
            `;


modal.querySelector('h2').textContent = title;

const explanation = document.createElement('p');
explanation.className = 'voice-explanation';

if (title.startsWith('Set up your voice identity')) {
    explanation.textContent =
        'We are learning your unique voice characteristics. ' +
        'This is a one-time setup to help ensure only you can access your files.';
} else if (title === 'Verify your voice identity.') {
    explanation.textContent =
        'We are checking your voice against your enrolled voice identity. ' +
        'The security code is not your file password.';
} else {
    explanation.textContent =
        'Your custom spoken passphrase protects this file. ' +
        'You must remember it to access the file later.';
}

modal.querySelector('h2').after(explanation);

            modal.querySelector('.voice-prompt').textContent = prompt;

            const wave = modal.querySelector('.voice-wave');

            for (let i = 0; i < 48; i++) {
                wave.append(document.createElement('i'));
            }

            const bars = [...wave.children];
            const start = modal.querySelector('.voice-start');
            const status = modal.querySelector('.voice-status');
            const checkbox = modal.querySelector('input');

            let stream, context, recorder, animation, timer;
            let finished = false;
            let chunks = [];
            let startedAt = 0;
    let retrying = false;
    let clock;

    const retry = modal.querySelector('.voice-retry');
    const time = modal.querySelector('.voice-recording-time');

    retry.onclick = () => {
        if (recorder?.state === 'recording') {
            retrying = true;
            recorder.stop();
        }
    };

            function cleanup() {
        clearInterval(clock);
                clearTimeout(timer);
                cancelAnimationFrame(animation);

                if (recorder?.state === 'recording') {
                    recorder.stop();
                }

                stream?.getTracks().forEach(t => t.stop());

                if (context && context.state !== 'closed') {
                    context.close().catch(() => {});
                }

                modal.close();
                modal.remove();
            }

            function finish(error, result) {
                if (finished) return;
                finished = true;
                cleanup();

                if (error) reject(error);
                else resolve(result);
            }

            modal.querySelector('.voice-exit').onclick =
                () => finish(new Error('Voice verification cancelled.'));

            modal.addEventListener('cancel', event => {
                event.preventDefault();
                finish(new Error('Voice verification cancelled.'));
            });

            start.onclick = async () => {
                if (recorder?.state === 'recording') {
                    if (Date.now() - startedAt < 3000) {
                        status.textContent =
                            'Record for at least three seconds.';
                        return;
                    }

                    recorder.stop();
                    return;
                }

                if (checkbox && !checkbox.checked) {
                    status.textContent = 'Please provide consent first.';
                    return;
                }

                start.disabled = true;

                try {
                    stream = await navigator.mediaDevices.getUserMedia({
                        audio: {
                            echoCancellation: false,
                            noiseSuppression: false,
                            autoGainControl: false,
                            channelCount: 1
                        }
                    });

                    if (finished) {
                        stream.getTracks().forEach(t => t.stop());
                        return;
                    }

                    context = new AudioContext();
                    await context.resume();

                    const analyser = context.createAnalyser();
                    analyser.fftSize = 256;

                    context.createMediaStreamSource(stream)
                        .connect(analyser);

                    const values = new Uint8Array(256);

                    function animate() {
                        analyser.getByteTimeDomainData(values);

                        bars.forEach((bar, i) => {
                            const amplitude = Math.abs(
                                values[i * 5] - 128
                            );

                            bar.style.height =
                                Math.min(52, 5 + amplitude * 2) + 'px';
                        });

                        animation = requestAnimationFrame(animate);
                    }

                    animate();

                    recorder = new MediaRecorder(stream);

                    recorder.ondataavailable = event => {
                        if (event.data.size) chunks.push(event.data);
                    };

                    recorder.onerror = () => {
                        finish(new Error('Microphone recording failed.'));
                    };

                    recorder.onstop = async () => {
                        if (finished) return;

                        clearInterval(clock);
                        retry.hidden = true;

                        if (retrying) {
                            retrying = false;
                            clearTimeout(timer);
                            cancelAnimationFrame(animation);

                            stream.getTracks().forEach(t => t.stop());

                            await context.close().catch(() => {});

                            recorder = null;
                            chunks = [];

                            bars.forEach(bar => {
                                bar.style.height = '5px';
                            });

                            time.textContent = '00:00 / 00:12';
                            start.disabled = false;
                            start.textContent = 'Start recording';
                            status.textContent = 'Ready to record again.';
                            return;
                        }

                        clearTimeout(timer);
                        cancelAnimationFrame(animation);

                        stream.getTracks().forEach(t => t.stop());

                        start.disabled = true;
                        status.textContent = 'Processing recording…';

                        try {
                            const blob = new Blob(chunks, {
                                type: recorder.mimeType
                            });

                            const wav = await toWav(blob, context);
                            finish(null, wav);

                        } catch {
                            finish(new Error('Unable to process audio.'));
                        }
                    };

                    recorder.start();
                    startedAt = Date.now();

                    start.disabled = false;
                    start.textContent = 'Stop & continue';
    retry.hidden = false;

    clearInterval(clock);

    clock = setInterval(() => {
        const seconds = Math.min(
            12,
            Math.floor((Date.now() - startedAt) / 1000)
        );

        time.textContent =
            '00:' + String(seconds).padStart(2, '0') +
            ' / 00:12';
    }, 100);

                    status.textContent = 'Recording — speak clearly.';

                    timer = setTimeout(() => {
                        if (recorder.state === 'recording') {
                            recorder.stop();
                        }
                    }, 12000);

                } catch {
                    finish(new Error(
                        'Microphone unavailable or permission denied.'
                    ));
                }
            };

            document.body.append(modal);
            modal.showModal();
        });
    }

    function confirmPhrase(phrase) {
        return new Promise((resolve, reject) => {
            const modal = document.createElement('dialog');
            modal.className = 'voice-modal';

            modal.innerHTML = `
                <p class="voice-kicker">SURAKSHIT / CONFIRMATION</p>
                <h2>Confirm your passphrase.</h2>
                <p>Check that the recognized phrase is exactly
                   what you intended. It cannot be edited.</p>
                <div class="voice-prompt"></div>
                <button class="voice-cancel reveal">Reveal passphrase</button>
                <button class="primary-button accept">
                    Confirm passphrase
                </button>
                <button class="voice-cancel retry">Record again</button>
            `;

            const output = modal.querySelector('.voice-prompt');
            output.textContent = '••••••••••••••••';

            let revealed = false;

            modal.querySelector('.reveal').onclick = () => {
                revealed = !revealed;
                output.textContent = revealed
                    ? phrase : '••••••••••••••••';
            };

            function close(accepted) {
                output.textContent = '';
                modal.close();
                modal.remove();

                if (accepted) resolve();
                else reject(new Error('Passphrase not confirmed.'));
            }

            modal.querySelector('.accept').onclick =
                () => close(true);

            modal.querySelector('.retry').onclick =
                () => close(false);

            modal.addEventListener('cancel', event => {
                event.preventDefault();
                close(false);
            });

            document.body.append(modal);
            modal.showModal();
        });
    }

    async function enroll() {
        const phrases = [
            'My voice is my identity and this is my secure digital vault.',
            'Surakshit Drive protects my personal files and private information.',
            'Only authorized users should have access to confidential documents.'
        ];

        const body = new FormData();
        body.append('consent', 'true');

        for (let i = 0; i < phrases.length; i++) {
            const audio = await record(
                `Set up your voice identity (${i + 1}/3)`,
                phrases[i],
                (i + 1) * 33,
                i === 0
            );

            body.append('samples', audio, `sample-${i}.wav`);
        }

        await api('/api/voice/enroll', body);
    }


    function retryDialog(message) {
        return new Promise(resolve => {
            const modal = document.createElement('dialog');
            modal.className = 'voice-modal';

            modal.innerHTML = `
                <p class="voice-kicker">
                    SURAKSHIT / VOICE SECURITY
                </p>

                <div class="voice-orb voice-warning">!</div>

                <h2>Let's try that again.</h2>

                <p class="retry-message"></p>

                <div class="voice-prompt">
                    Speak naturally, keep your microphone
                    close and record for at least 3 seconds.
                </div>

                <button class="primary-button retry-accept">
                    Record again
                </button>

                <button class="voice-cancel retry-cancel">
                    Cancel verification
                </button>
            `;

            modal.querySelector('.retry-message')
                .textContent = message;

            function finish(value) {
                modal.close();
                modal.remove();
                resolve(value);
            }

            modal.querySelector('.retry-accept').onclick =
                () => finish(true);

            modal.querySelector('.retry-cancel').onclick =
                () => finish(false);

            modal.addEventListener('cancel', event => {
                event.preventDefault();
                finish(false);
            });

            document.body.append(modal);
            modal.showModal();
        });
    }

    async function authorize(operation, fileId = null) {
        if (operation === 'download') {
            console.trace('[Legacy download blocked]');
            throw new Error(
                'Legacy download blocked. Check file encryption version.'
            );
        }

        if (active) {
            throw new Error('Voice verification already in progress.');
        }

        active = true;

        try {
            const state = await api('/api/voice/status');

            if (!state.enrolled) await enroll();

            for (let attempt = 0; attempt < 3; attempt++) {
            try {
            const challenge = await api('/api/voice-auth/challenge', {
                operation,
                fileId
            });

            const challengeAudio = await record(
                'Verify your voice identity.',
                'My security code is ' +
                    challenge.digits.split('').join(' '),
                33
            );

            const passphraseAudio = await record(
                operation === 'upload'
                    ? 'Create your secret passphrase.'
                    : 'Speak your secret passphrase.',
                operation === 'upload'
                    ? 'Choose your own secret phrase. This will be your file’s encryption password.'
                    : 'Speak the original secret phrase you chose when encrypting this file.',
                66
            );

            const body = new FormData();

            body.append('operation', operation);
            body.append('challengeId', challenge.id);

            if (fileId) body.append('fileId', fileId);

            body.append(
                'challengeAudio',
                challengeAudio,
                'challenge.wav'
            );

            body.append(
                'passphraseAudio',
                passphraseAudio,
                'passphrase.wav'
            );

            const result = await api('/api/voice-auth/verify', body);

            await confirmPhrase(result.recognizedPassphrase);

            return result.token;

            } catch (error) {
                const retryable = [
                    'SPEAKER_MISMATCH',
                    'CHALLENGE_MISMATCH',
                   'INSUFFICIENT_SPEECH',
                   'PASSPHRASE_MISMATCH'
                ].includes(error.code);

                if (!retryable || attempt === 2) {
                    throw error;
                }

                const retry = await retryDialog(error.message);

                if (!retry) throw error;
            }
        }

        throw new Error('Voice verification failed.');

        } finally {
            active = false;
        }
    }


    async function recordMasterPassphrase() {
        if (active) {
            throw new Error('Voice verification already active.');
        }

        active = true;

        try {
            const state = await api('/api/voice/status');



            return await record(
                'Verify your master passphrase.',
                'Speak your selected words in their exact order.',
                1
            );

        } finally {
            active = false;
        }
    }

    async function enrollMasterPhrase(
        phrase, validateSample
    ) {
        if (active) {
            throw new Error('Voice verification already active.');
        }

        active = true;

        try {
            let completed = 0;
            let feedback = '';

            while (completed < 3) {
                const sample = await record(
                    feedback
                        ? 'Retry recording ' + (completed + 1)
                        : 'Register your passphrase (' +
                          (completed + 1) + '/3)',
                    feedback
                        ? feedback + ' Speak: ' + phrase
                        : phrase,
                    Math.round(completed / 3 * 100)
                );

                const result = await validateSample(sample);

                if (!result.accepted) {
                    feedback = result.reason ||
                        'Recording validation failed.';
                    continue;
                }

                completed = result.completed;
                feedback = '';

                if (result.saved && completed === 3) {
                    return true;
                }
            }

            throw new Error('Enrollment was not saved.');

        } finally {
            active = false;
        }
    }

    window.VaultVoice = {
        enrollMasterPhrase,
        authorize,
        recordMasterPassphrase
    };

})();
