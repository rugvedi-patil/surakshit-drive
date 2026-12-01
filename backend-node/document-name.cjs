const path = require('node:path');

function documentName(originalName, customName) {
    function clean(value) {
        return String(value || '')
            .normalize('NFC')
            .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
            .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
            .trim()
            .replace(/[. ]+$/g, '');
    }

    const original = clean(originalName) || 'document';
    const extension = path.extname(original);

    let name = clean(customName);

    if (!name) return original;

    if (
        extension &&
        name.toLowerCase().endsWith(extension.toLowerCase())
    ) {
        name = name.slice(0, -extension.length);
    }

    name = name.trim().slice(0, 120) || 'document';

    return name + extension;
}

module.exports = { documentName };
