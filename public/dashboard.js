const $ = id => document.getElementById(id);

const icons = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    logout: '<path d="M10 4H4v16h6m4-13 5 5-5 5m5-5H9"/>',
    shield: '<path d="m12 3 8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6Z"/><path d="m8 12 3 3 5-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-4 4 3 3m-6 0 3 3"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5 8a8 8 0 0 1 14-1M19 16a8 8 0 0 1-14 1"/>',
    file: '<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v5h4M9 13h6m-6 4h6"/>',
    more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
    download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 10 6-4m-6 8 6 4"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>'
};

function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none"
        stroke="currentColor" stroke-width="1.65"
        stroke-linecap="round" stroke-linejoin="round"
        aria-hidden="true">${icons[name] || ''}</svg>`;
}

function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach(el => {
        el.innerHTML = icon(el.dataset.icon);
    });
}

hydrateIcons();

let files = [];
let selectedFile = null;

let profile = {};
let toastTimer;
let recognition = null;
let uploading = false;

const dialog = $('actionDialog');

function toast(message, error = false) {
    $('toast').textContent = message;
    $('toast').className = 'toast ' + (error ? 'error' : '');
    $('toast').hidden = false;

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        $('toast').hidden = true;
    }, 4000);
}

function status(id, message, type = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = message;
    el.className = 'form-status ' + type;
}

async function request(url, options = {}) {
    const response = await fetch(url, options);

    if (response.status === 401) {
        location.href = '/login';
        throw new Error('Session expired.');
    }

    if (response.status === 403) {
        const data = await response.clone().json().catch(() => ({}));

        if (data.error === 'Biometric verification required.') {
            location.href = '/face-auth';
            throw new Error('Verification required.');
        }
    }

    return response;
}

async function jsonRequest(url, body, extraHeaders = {}) {
    const response = await request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...extraHeaders },
        body: JSON.stringify(body)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.error || data.success === false) {
        throw new Error(data.error || 'Operation failed.');
    }

    return data;
}

async function loadProfile() {
    try {
        const response = await request('/get-user-data');
        if (!response.ok) throw new Error('Unable to load profile.');

        profile = await response.json();

        const name = profile.username || 'User';

        $('username').textContent = name.split(' ')[0];
        $('accountButton').textContent = name.charAt(0).toUpperCase();

    } catch (error) {
        toast(error.message, true);
    }
}

function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
}

function chooseFile(file) {
    if (!file || uploading) return;

    selectedFile = file;
    $('selectedFile').textContent = file.name;
    $('fileHint').textContent = formatSize(file.size) + ' · Ready to encrypt';
    status('uploadStatus', '');
}

$('dropzone').onclick = () => $('fileInput').click();

$('fileInput').onchange = event => {
    chooseFile(event.target.files[0]);
};

['dragenter', 'dragover'].forEach(event => {
    $('dropzone').addEventListener(event, e => {
        e.preventDefault();
        $('dropzone').classList.add('dragging');
    });
});

['dragleave', 'drop'].forEach(event => {
    $('dropzone').addEventListener(event, e => {
        e.preventDefault();
        $('dropzone').classList.remove('dragging');
    });
});

$('dropzone').addEventListener('drop', event => {
    chooseFile(event.dataTransfer.files[0]);
});

function stopVoice() {
    if (recognition) {
        try { recognition.abort(); } catch {}
        recognition = null;
    }
}

$('uploadForm').onsubmit = async event => {
    event.preventDefault();
    if (uploading) return;



    if (!selectedFile) {
        return status('uploadStatus', 'Choose a file first.', 'error');
    }



    stopVoice();
    uploading = true;
    $('uploadButton').disabled = true;
    $('dropzone').disabled = true;

    status('uploadStatus', 'Encrypting and uploading…');

    try {
        const body = new FormData();

        body.append('file', selectedFile);
        body.set('displayName', document.getElementById('documentName').value.trim());


        const response = await request('/api/vault-files/upload', {
            method: 'POST',

            body
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.success) {
            throw new Error(
                data.error ||
                `Upload failed (HTTP ${response.status}).`
            );
        }

        selectedFile = null;
        document.getElementById('documentName').value = '';

        $('fileInput').value = '';
        $('uploadPass').value = '';


        $('selectedFile').textContent = 'Drop your file here';
        $('fileHint').textContent = 'or browse files';

        status('uploadStatus', '');
        closeUpload();
        toast('File encrypted and added to your vault.');

        await loadFiles();

    } catch (error) {
        status('uploadStatus', error.message, 'error');

    } finally {
        uploading = false;
        $('uploadButton').disabled = false;
        $('dropzone').disabled = false;
    }
};

function renderEmpty(title, description) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';

    const symbol = document.createElement('span');
    symbol.innerHTML = icon('folder');

    const heading = document.createElement('strong');
    heading.textContent = title;

    const text = document.createElement('p');
    text.textContent = description;

    empty.append(symbol, heading, text);
    $('fileList').append(empty);
}

function renderFiles() {
    const query = $('fileSearch').value.toLowerCase().trim();

    const filtered = files.filter(file =>
        String(file.originalName).toLowerCase().includes(query)
    );

    $('fileList').replaceChildren();

    $('visibleCount').textContent =
        `${filtered.length} of ${files.length}`;

    if (!filtered.length) {
        renderEmpty(
            query ? 'No matching files' : 'Your vault is empty',
            query
                ? 'Try searching for a different filename.'
                : 'Encrypt your first file using the upload panel.'
        );
        return;
    }

    filtered.forEach(file => {
        const row = document.createElement('div');
        row.className = 'file-row';

        const symbol = document.createElement('span');
        symbol.className = 'file-icon';
        symbol.innerHTML = icon('file');

        const info = document.createElement('div');
        info.className = 'file-info';

        const name = document.createElement('div');
        name.className = 'file-name';
        name.textContent = file.originalName;
        name.title = file.originalName;

        const meta = document.createElement('div');
        meta.className = 'file-meta';
        meta.textContent = 'Encrypted';

        info.append(name, meta);

        const action = document.createElement('button');
        action.className = 'icon-button';
        action.setAttribute('aria-label', 'Actions for ' + file.originalName);
        action.innerHTML = icon('more');
        action.onclick = () => openFileActions(file);

        row.append(symbol, info, action);
        $('fileList').append(row);
    });
}

async function loadFiles() {
    try {
        const response = await request('/files');

        if (!response.ok) {
            throw new Error('Unable to load your vault.');
        }

        const result = await response.json();

        if (!Array.isArray(result)) {
            throw new Error('Unexpected file response.');
        }

        files = result;

        $('fileCount').textContent =
            String(files.length).padStart(2, '0');

        $('fileSummary').textContent =
            `${files.length} encrypted ${files.length === 1 ? 'file' : 'files'}`;

        renderFiles();

    } catch (error) {
        $('fileList').replaceChildren();
        $('fileCount').textContent = '—';
        $('fileSummary').textContent = 'Unable to load files';

        renderEmpty('Unable to load vault', 'Refresh to try again.');
        toast(error.message, true);
    }
}

$('fileSearch').oninput = renderFiles;
$('refreshFiles').onclick = loadFiles;

function openDialog(title, markup) {
    restoreMobileVaultSecurity();

    stopVoice();

    $('dialogTitle').textContent = title;
    $('dialogContent').innerHTML = markup;

    hydrateIcons($('dialogContent'));

    if (!dialog.open) dialog.showModal();
}

function closeDialog() {
    stopVoice();
    dialog.close();
}

$('closeDialog').onclick = closeDialog;

dialog.addEventListener('close', () => {
    stopVoice();
    $('dialogContent').replaceChildren();
});

dialog.addEventListener('click', event => {
    if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();

        if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
        ) closeDialog();
    }
});

function openFileActions(file) {
    openDialog('File actions', `
        <div class="dialog-stack">
            <p class="dialog-description" id="actionFilename"></p>

            <button class="menu-action" id="downloadAction">
                <span data-icon="download"></span> Download file
            </button>

            <button class="menu-action" id="shareAction">
                <span data-icon="share"></span> Create sharing link
            </button>

            <button class="menu-action error" id="deleteAction">
                <span data-icon="trash"></span> Delete file
            </button>
        </div>
    `);

    $('actionFilename').textContent = file.originalName;

    $('downloadAction').onclick = () => openDownload(file);
    $('shareAction').onclick = () => openShare(file);
    $('deleteAction').onclick = () => openDelete(file);
}

function openDownload(file) {
    const storedFile = files.find(
        item => item.id === file.id
    );

    if (!storedFile) {
        toast('File not found. Refresh your vault.', true);
        return;
    }

    file = storedFile;

    if (!['SDV2', 'SDG1', 'CBC1'].includes(
        file.encryptionVersion
    )) {
        toast(
            'Unknown encryption version. Refresh your vault.',
            true
        );
        return;
    }

    console.info(
        '[Vault download] Encryption version:',
        file.encryptionVersion
    );

    openDialog('Decrypt & download', `
        <form id="downloadForm" class="dialog-stack">
            <p class="dialog-description" id="downloadFilename"></p>


    <div class="voice-required-label">
        ${file.encryptionVersion === 'SDV2'
        ? 'Speak your master passphrase once to decrypt this file.'
        : 'Speak the original passphrase used to encrypt this file.'}
        Voice identity verification is mandatory.
    </div>
<button class="primary-button" id="downloadButton">
                <span data-icon="download"></span> Decrypt & download
            </button>

            <p class="form-status" id="downloadStatus" role="status"></p>
        </form>
    `);

    $('downloadFilename').textContent = file.originalName;

    $('downloadForm').onsubmit = async event => {
        event.preventDefault();

        const button = $('downloadButton');
        button.disabled = true;
        stopVoice();

        status('downloadStatus', 'Decrypting file…');

        try {

            if (file.encryptionVersion !== 'SDV2') {
                throw new Error(
                    'This legacy file requires its original encryption password.'
                );
            }

            console.info('[Vault] Single-passphrase download');

            const audio =
                await VaultVoice.recordMasterPassphrase();

            const body = new FormData();
            body.append('fileId', file.id);
            body.append('audio', audio, 'passphrase.wav');

            const response = await request(
                '/api/vault-files/download',
                {
                    method: 'POST',
                    body
                }
            );

            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || 'Download failed.');
            }

            const blob = await response.blob();
            const url = URL.createObjectURL(blob);

            const a = document.createElement('a');
            a.href = url;
            a.download = file.originalName;

            document.body.append(a);
            a.click();
            a.remove();

            setTimeout(() => URL.revokeObjectURL(url), 30000);

            closeDialog();
            toast('File decrypted successfully.');

        } catch (error) {
            status('downloadStatus', error.message, 'error');
        } finally {
            button.disabled = false;
        }
    };
}

function openShare(file) {
    openDialog('Share securely', `
        <form id="shareForm" class="dialog-stack">
            <p class="dialog-description" id="shareFilename"></p>

            <div class="field">
                <label for="expiry">Link expires after</label>
                <select class="dialog-input" id="expiry">
                    <option value="5">5 minutes</option>
                    <option value="10" selected>10 minutes</option>
                    <option value="30">30 minutes</option>
                    <option value="60">1 hour</option>
                    <option value="1440">24 hours</option>
                    <option value="10080">7 days</option>
                </select>
            </div>

            <p class="dialog-description">
                Verify your voice to generate a secure link.
                A unique recipient password will be created
                automatically.
            </p>

            <button class="primary-button" id="shareButton">
                <span data-icon="share"></span> Generate link
            </button>

            <div id="shareResult" class="dialog-stack" hidden>
                <input class="dialog-input" id="shareLink"
                       aria-label="Sharing link" readonly>
                <button type="button" class="secondary-button"
                        id="copyLink">Copy sharing link</button>

                <label for="generatedPassword">
                    Recipient password
                </label>

                <input class="dialog-input"
                       id="generatedPassword"
                       type="password"
                       readonly>

                <button type="button"
                        class="secondary-button"
                        id="revealRecipientPassword">
                    Reveal password
                </button>

                <button type="button"
                        class="secondary-button"
                        id="copyRecipientPassword">
                    Copy recipient password
                </button>
<button type="button"
        class="primary-button"
        id="copySharingDetails">
    Copy link + password
</button>


                <p class="dialog-description">
                    Send the password separately from the link.
                    Your master passphrase remains private.
                </p>
            </div>

            <p class="form-status" id="shareStatus" role="status"></p>
        </form>
    `);

    $('shareFilename').textContent = file.originalName;

    $('shareForm').onsubmit = async event => {
        event.preventDefault();

        const button = $('shareButton');
        button.disabled = true;

        try {
            const current = files.find(
                item => item.id === file.id
            );

            if (!current ||
                current.encryptionVersion !== 'SDV2') {
                throw new Error(
                    'Secure sharing requires an SDV2 file.'
                );
            }

            const expiryMinutes =
                $('expiry').value;

            const audio =
                await VaultVoice.recordMasterPassphrase();

            const body = new FormData();

            body.append('fileId', file.id);
            body.append('expiryMinutes', expiryMinutes);
            body.append('audio', audio, 'master.wav');

            const response = await fetch(
                '/api/vault-files/share',
                {
                    method: 'POST',
                    body,
                    cache: 'no-store'
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.error || 'Sharing failed.'
                );
            }

            $('shareLink').value =
                new URL(data.link, location.origin).href;

            $('generatedPassword').value =
                data.recipientPassword;

            $('shareResult').hidden = false;

            status('shareStatus', 'Sharing link created.', 'success');

        } catch (error) {
            status('shareStatus', error.message, 'error');
        } finally {
            button.disabled = false;
        }
    };

    $('revealRecipientPassword').onclick = () => {
        const input = $('generatedPassword');

        const reveal = input.type === 'password';

        input.type = reveal ? 'text' : 'password';

        $('revealRecipientPassword').textContent =
            reveal ? 'Hide password' : 'Reveal password';
    };

    $('copyRecipientPassword').onclick = async () => {
        try {
            await navigator.clipboard.writeText(
                $('generatedPassword').value
            );

            toast('Recipient password copied.');
        } catch {
            toast('Reveal and copy the password manually.');
        }
    };

    $('copySharingDetails').onclick = async () => {
        const details = [
            'Surakshit Drive — Secure File',
            '',
            'File: ' + file.originalName,
            'Link: ' + $('shareLink').value,
            'Password: ' + $('generatedPassword').value
        ].join('\n');

        try {
            await navigator.clipboard.writeText(details);
            toast('Link and password copied.');
        } catch {
            toast('Unable to copy sharing details.');
        }
    };

    $('copyLink').onclick = async () => {
        try {
            await navigator.clipboard.writeText($('shareLink').value);
            toast('Sharing link copied.');
        } catch {
            $('shareLink').select();
            toast('Select and copy the link manually.');
        }
    };
}

function openDelete(file) {
    openDialog('Delete this file?', `
        <div class="dialog-stack">
            <p class="dialog-description" id="deleteFilename"></p>
            <p class="dialog-description">
                This removes the file from your vault.
                This action cannot be undone.
            </p>

            <button class="danger-button" id="confirmDelete">
                <span data-icon="trash"></span> Permanently delete
            </button>

            <button class="secondary-button" id="cancelDelete">
                Cancel
            </button>

            <p class="form-status" id="deleteStatus" role="status"></p>
        </div>
    `);

    $('deleteFilename').textContent = file.originalName;

    $('cancelDelete').onclick = closeDialog;

    $('confirmDelete').onclick = async () => {
        const button = $('confirmDelete');
        button.disabled = true;

        try {
            await jsonRequest('/delete-file', { fileId: file.id });

            closeDialog();
            toast('File deleted.');
            await loadFiles();

        } catch (error) {
            status('deleteStatus', error.message, 'error');
        } finally {
            button.disabled = false;
        }
    };
}


const vaultSecurityPanel = $('vaultSecurityPanel');
const vaultSecurityAnchor = document.createComment(
    'Vault security desktop position'
);

vaultSecurityPanel.before(vaultSecurityAnchor);

function restoreMobileVaultSecurity() {
    vaultSecurityAnchor.after(vaultSecurityPanel);
}

dialog.addEventListener('close', restoreMobileVaultSecurity);

function openAccount() {
    restoreMobileVaultSecurity();

    openDialog('Your account', `
        <div class="dialog-stack">
            <div class="field">
                <label>Full name</label>
                <p class="dialog-description" id="profileName"></p>
            </div>

            <div class="field">
                <label>Email address</label>
                <p class="dialog-description" id="profileEmail"></p>
            </div>

            <p class="success">Biometric session verified</p>

            <a class="secondary-button" href="/logout">
                <span data-icon="logout"></span> Log out
            </a>
        </div>
    `);

    $('profileName').textContent = profile.username || 'Unavailable';
    $('profileEmail').textContent = profile.email || 'Unavailable';

    if (window.matchMedia('(max-width: 900px)').matches) {
        const stack = $('dialogContent').querySelector('.dialog-stack');
        const logout = stack.querySelector('a[href="/logout"]');

        stack.insertBefore(vaultSecurityPanel, logout);
    }

}

function openUpload() {
    if (window.matchMedia('(max-width: 900px)').matches) {
        $('uploadPanel').classList.add('open');
        $('uploadBackdrop').hidden = false;
        $('closeUpload').focus();
    } else {
        $('dropzone').focus();
    }
}

function closeUpload() {
    stopVoice();

    $('uploadPanel').classList.remove('open');
    $('uploadBackdrop').hidden = true;
}

$('mobileUpload').onclick = openUpload;
$('closeUpload').onclick = closeUpload;
$('uploadBackdrop').onclick = closeUpload;
$('accountButton').onclick = openAccount;

document.querySelectorAll('[data-action]').forEach(button => {
    button.onclick = () => {
        const action = button.dataset.action;

        if (action === 'upload') openUpload();
        if (action === 'account') openAccount();

        if (action === 'files') {
            closeUpload();
            $('fileSearch').focus();
        }

        if (action === 'vault') {
            closeUpload();
            $('fileSearch').value = '';
            renderFiles();
        }
    };
});

window.addEventListener('resize', () => {
    if (window.innerWidth > 900) closeUpload();
});

window.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeUpload();
});

window.addEventListener('pagehide', () => {
    stopVoice();
    $('uploadPass').value = '';
});

loadProfile();
loadFiles();
