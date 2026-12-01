const requestedOperation =
    new URLSearchParams(location.search).get('operation');

const vaultOperation = [
    'vault-setup',
    'vault-reveal',
    'vault-change'
].includes(requestedOperation)
    ? requestedOperation
    : null;

sessionStorage.removeItem('vault-face-result');

const video = document.getElementById('video');
const scanner = document.getElementById('scanner');
const statusText = document.getElementById('status');
const button = document.getElementById('actionButton');
const progress = document.getElementById('progressBar');
const indicator = document.getElementById('cameraIndicator');

let stream = null;
let busy = false;

function setStatus(message, type = '') {
    statusText.textContent = message;
    statusText.className = 'status ' + type;
}

function stopCamera() {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
}

async function enableCamera() {
    button.disabled = true;

    try {
        stream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 640 },
                height: { ideal: 480 },
                facingMode: 'user'
            },
            audio: false
        });

        video.srcObject = stream;
        await video.play();

        document.getElementById('placeholder').hidden = true;
        document.getElementById('placeholder').style.display = 'none';

        indicator.textContent = '● LIVE';
        indicator.style.color = '#34D399';

        button.textContent = 'Verify identity →';
        setStatus('Position your face inside the guide.');

    } catch {
        stopCamera();
        setStatus('Camera unavailable or permission denied.', 'error');
    } finally {
        button.disabled = false;
    }
}

function captureFrame() {
    const canvas = document.createElement('canvas');

    const scale = Math.min(
        1, 480 / Math.max(video.videoWidth, video.videoHeight)
    );

    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);

    canvas.getContext('2d').drawImage(
        video, 0, 0, canvas.width, canvas.height
    );

    let image = canvas.toDataURL('image/jpeg', 0.65);

    if (image.length > 95000) {
        image = canvas.toDataURL('image/jpeg', 0.40);
    }

    return image;
}

async function postJSON(url, body) {
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(result.message || 'Verification failed.');
    }

    return result;
}

async function runLiveness() {
    const challenge = await postJSON('/liveness/start', {});
    const deadline = Date.now() + challenge.expiresIn * 1000;

    button.textContent = 'Liveness check in progress…';

    setStatus('Look straight ahead and keep your head centered.');

    await new Promise(resolve => setTimeout(resolve, 1200));

    let instruction = 'Position your face inside the guide.';

    while (Date.now() < deadline) {
        const result = await postJSON('/liveness/frame', {
            id: challenge.id,
            image: captureFrame()
        });

        if (result.completed) {
            progress.style.width = '65%';
            setStatus('Liveness verified. Look straight ahead.');
            await new Promise(resolve => setTimeout(resolve, 500));
            return challenge.id;
        }

        instruction = result.message || instruction;

        const remaining = Math.max(
            0, Math.ceil((deadline - Date.now()) / 1000)
        );

        setStatus(`${instruction} · ${remaining}s`);

        progress.style.width =
            `${15 + (1 - remaining / 30) * 40}%`;

        await new Promise(resolve => setTimeout(resolve, 250));
    }

    throw new Error('Challenge expired. Please try again.');
}

async function verifyIdentity() {
    if (busy) return;

    if (!video.videoWidth || !video.videoHeight) {
        setStatus('Camera is not ready.', 'error');
        return;
    }

    busy = true;
    button.disabled = true;
    button.textContent = 'Verifying identity…';

    scanner.classList.add('scanning');
    progress.style.width = '35%';

    setStatus('Analyzing facial features…');

    try {
        const challengeId = await runLiveness();
        const image = captureFrame();

        progress.style.width = '80%';
        setStatus('Comparing with enrolled identity…');

        const response = await fetch('/verify-face', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                image,
                challengeId,
                operation: vaultOperation
            })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.message || 'Verification failed.'
            );
        }

        scanner.classList.remove('scanning');
        scanner.classList.add('verified');

        progress.style.width = '100%';
        progress.style.background = '#34D399';

        setStatus('Identity verified. Unlocking vault…', 'success');

        document.getElementById('identityStep').className =
            'step complete';

        document.getElementById('vaultStep').className =
            'step complete';

        document.getElementById('vaultStatus').textContent =
            'Access granted';

        button.textContent = 'Vault unlocked ✓';

        stopCamera();

        if (vaultOperation) {
            if (!result.faceToken) {
                throw new Error(
                    'Vault authorization unavailable.'
                );
            }

            sessionStorage.setItem(
                'vault-face-result',
                JSON.stringify({
                    operation: vaultOperation,
                    token: result.faceToken
                })
            );

            setStatus(
                'Identity verified. Returning to vault…',
                'success'
            );
        }

        setTimeout(() => {
            location.replace('/dashboard');
        }, 1000);

    } catch (error) {
        scanner.classList.remove('scanning');
        progress.style.width = '0%';

        setStatus(error.message, 'error');

        button.disabled = false;
        button.textContent = 'Try again →';
        busy = false;
    }
}

button.addEventListener('click', () => {
    if (!stream) enableCamera();
    else verifyIdentity();
});

window.addEventListener('pagehide', stopCamera);

// Return to the vault when cancelling a sensitive operation.
if (vaultOperation) {
    const cancel = document.createElement('button');

    cancel.type = 'button';
    cancel.className = 'vault-face-cancel';
    cancel.textContent = '← Return to secure vault';

    cancel.onclick = () => {
        sessionStorage.removeItem('vault-face-result');
        location.replace('/dashboard');
    };

    document.body.appendChild(cancel);
}
