(() => {
    const get = id => document.getElementById(id);

    let configured = false;
    let hideTimer;
    let vocabulary = null;

    async function api(path, body, token) {
        const options = {
            cache: 'no-store'
        };

        if (body !== undefined) {
            options.method = 'POST';
            options.headers = {
                'Content-Type': 'application/json',
                'X-Face-Authorization': token || ''
            };
            if (body instanceof FormData) {
                delete options.headers['Content-Type'];
                options.body = body;
            } else {
                options.body = JSON.stringify(body);
            }
        }

        const response = await fetch(
            '/api/vault/' + path, options
        );

        if (response.status === 401) {
            location.href = '/login';
            throw new Error('Session expired.');
        }

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(
                data.error || 'Vault operation failed.'
            );
        }

        return data;
    }

    function message(text, error = false) {
        get('vsStatus').textContent = text;
        get('vsStatus').style.color =
            error ? '#f87171' : '#9c98ad';
    }

    function hideSecret() {
        clearTimeout(hideTimer);
        get('vsSecret').textContent = '•••• •••• •••• ••••';
        get('vsReveal').innerHTML =
            '<span data-icon="eye"></span> Reveal';

        hydrateIcons(get('vsReveal'));
        get('vsReveal').onclick =
            () => authenticate('vault-reveal');
    }

    function authenticate(operation) {
        hideSecret();

        const titles = {
            'vault-reveal': 'Reveal your passphrase?',
            'vault-change': 'Change your passphrase?',
            'vault-setup': 'Set up your passphrase'
        };

        openDialog(titles[operation], `
            <div class="dialog-stack">
                <div class="vs-confirm-icon">
                    <span data-icon="shield"></span>
                </div>

                <p class="dialog-description">
                    Verify your identity using facial recognition
                    to continue securely.
                </p>

                <button class="primary-button" id="vsContinue">
                    Continue to face verification
                </button>

                <button class="secondary-button" id="vsCancel">
                    Cancel
                </button>
            </div>
        `);

        get('vsCancel').onclick = closeDialog;

        get('vsContinue').onclick = () => {
            sessionStorage.removeItem('vault-face-result');

            location.href = '/face-auth?operation=' +
                encodeURIComponent(operation);
        };
    }

    async function refresh() {
        const result = await api('status');

        configured = result.configured;

        get('vsBadge').textContent =
            configured ? 'Protected' : 'Setup required';

        get('vsBadge').classList.toggle(
            'ready', configured
        );

        get('vsSetup').hidden = configured;
        get('vsReveal').hidden = !configured;
        get('vsChange').hidden = !configured;

        message(configured
            ? 'Facial verification required to reveal or change.'
            : 'Choose your personal master passphrase.'
        );
    }

    async function openSelector(operation, token) {
        if (!vocabulary) {
            vocabulary = await api('vocabulary');
        }

        const selected = [];

        openDialog(
            operation === 'vault-change'
                ? 'Change master passphrase'
                : 'Create master passphrase',
            `
            <div class="dialog-stack">
                <p class="dialog-description">
                    Select 4–12 words in your preferred order.
                    Remember the exact sequence.
                </p>

                <div class="vs-selection"
                     id="vsSelection"></div>

                <div class="vs-selection-meta">
                    <span id="vsCount"></span>
                    <button class="vs-clear"
                            id="vsClear">Clear</button>
                </div>

                <div class="vs-word-grid"
                     id="vsWordGrid"></div>

                <button class="primary-button"
                        id="vsSave" disabled>
                    Continue to voice enrollment
                </button>

                <p class="form-status"
                   id="vsModalStatus"></p>
            </div>
            `
        );

        function render() {
            const container = get('vsSelection');

            container.replaceChildren();

            if (!selected.length) {
                container.textContent = 'Your selected words';
            }

            selected.forEach((word, index) => {
                const chip = document.createElement('button');

                chip.type = 'button';
                chip.className = 'vs-chip';
                chip.textContent = word + ' ×';

                chip.onclick = () => {
                    selected.splice(index, 1);
                    render();
                };

                container.append(chip);
            });

            get('vsCount').textContent =
                selected.length + '/' +
                vocabulary.maxWords + ' words';

            get('vsSave').disabled =
                selected.length < vocabulary.minWords;

            get('vsWordGrid')
                .querySelectorAll('button')
                .forEach(button => {
                    button.disabled =
                        selected.length >= vocabulary.maxWords;
                });
        }

        vocabulary.words.forEach(word => {
            const button = document.createElement('button');

            button.type = 'button';
            button.className = 'vs-word';
            button.textContent = word;

            button.onclick = () => {
                if (selected.length < vocabulary.maxWords) {
                    selected.push(word);
                    render();
                }
            };

            get('vsWordGrid').append(button);
        });

        get('vsClear').onclick = () => {
            selected.length = 0;
            render();
        };

        get('vsSave').onclick = async () => {
            const button = get('vsSave');
            button.disabled = true;

            try {
                const phrase = selected.join(' ');

                const enrollment = await api(
                    'enrollment/' +
                    (operation === 'vault-change'
                        ? 'change' : 'setup'),
                    { passphrase: phrase },
                    token
                );

                const enrollmentId =
                    enrollment.enrollmentId;

                try {
                    await VaultVoice.enrollMasterPhrase(
                        phrase,
                        async sample => {
                            const body = new FormData();

                            body.append(
                                'enrollmentId',
                                enrollmentId
                            );

                            body.append(
                                'audio',
                                sample,
                                'sample.wav'
                            );

                            return await api(
                                'enrollment/sample',
                                body
                            );
                        }
                    );
                } catch (error) {
                    await api(
                        'enrollment/cancel',
                        { enrollmentId }
                    ).catch(() => {});

                    throw error;
                }

                selected.length = 0;
                token = null;

                closeDialog();
                await refresh();

                openDialog(
                    'Master passphrase updated.',
                    `
                    <div class="dialog-stack">
                        <div style="
                            width:72px;
                            height:72px;
                            border-radius:50%;
                            margin:8px auto;
                            display:grid;
                            place-items:center;
                            background:#34d39912;
                            border:1px solid #34d39955;
                            color:#34d399;
                            font-size:32px;
                        ">✓</div>

                        <p class="dialog-description"
                           style="text-align:center">
                            Your master passphrase and voice
                            identity have been saved successfully.
                        </p>

                        <div id="savedPhrase"
                             class="dialog-input"
                             style="
                                text-align:center;
                                overflow-wrap:anywhere;
                                letter-spacing:2px;
                                padding:20px;
                             ">
                            •••• •••• •••• ••••
                        </div>

                        <button type="button"
                                class="secondary-button"
                                id="revealSavedPhrase">
                            Reveal passphrase
                        </button>

                        <button type="button"
                                class="primary-button"
                                id="finishPhrase">
                            Done
                        </button>

                        <p class="dialog-description"
                           style="text-align:center">
                            Your existing SDV2 files remain accessible
                            using your new master passphrase.
                        </p>
                    </div>
                    `
                );

                let revealed = false;
                let revealTimer;

                const mask = () => {
                    revealed = false;

                    if (get('savedPhrase')) {
                        get('savedPhrase').textContent =
                            '•••• •••• •••• ••••';
                    }

                    if (get('revealSavedPhrase')) {
                        get('revealSavedPhrase').textContent =
                            'Reveal passphrase';
                    }
                };

                get('revealSavedPhrase').onclick = () => {
                    clearTimeout(revealTimer);

                    if (revealed) {
                        mask();
                        return;
                    }

                    revealed = true;
                    get('savedPhrase').textContent = phrase;

                    get('revealSavedPhrase').textContent =
                        'Hide passphrase';

                    revealTimer = setTimeout(mask, 15000);
                };

                get('finishPhrase').onclick = closeDialog;

                get('actionDialog').addEventListener(
                    'close',
                    () => {
                        clearTimeout(revealTimer);
                        mask();
                    },
                    { once: true }
                );

                toast('Master passphrase saved securely.');

            } catch (error) {
                selected.length = 0;
                token = null;

                closeDialog();

                message(
                    error.message +
                    ' Please verify your face and try again.',
                    true
                );
            }
        };

        document.getElementById('actionDialog')
            .addEventListener('close', () => {
                selected.length = 0;
                token = null;
            }, { once: true });

        render();
    }

    async function initialize() {
        get('vsSetup').onclick =
            () => authenticate('vault-setup');

        get('vsChange').onclick =
            () => authenticate('vault-change');

        hideSecret();

        const saved = sessionStorage.getItem(
            'vault-face-result'
        );

        sessionStorage.removeItem('vault-face-result');

        try {
            await refresh();

            if (!saved) return;

            const { operation, token } = JSON.parse(saved);

            if (!token) return;

            if (operation === 'vault-reveal') {
                const result = await api(
                    'reveal', {}, token
                );

                get('vsSecret').textContent =
                    result.passphrase;

                get('vsReveal').textContent = 'Hide';
                get('vsReveal').onclick = hideSecret;

                hideTimer = setTimeout(hideSecret, 15000);

            } else if (
                operation === 'vault-setup' ||
                operation === 'vault-change'
            ) {
                await openSelector(operation, token);
            }

        } catch (error) {
            message(error.message, true);
        }
    }

    window.addEventListener('pagehide', hideSecret);

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) hideSecret();
    });

    initialize();
})();
