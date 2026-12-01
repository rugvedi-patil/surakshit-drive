function requireAuth(req, res, next) {
    if (!req.session?.userId) {
        return res.status(401).json({
            error: 'Authentication required.'
        });
    }

    next();
}

function requireVerified(req, res, next) {
    if (!req.session?.userId) {
        return res.status(401).json({
            error: 'Authentication required.'
        });
    }

    if (req.session.faceVerified !== true) {
        return res.status(403).json({
            error: 'Biometric verification required.'
        });
    }

    res.setHeader('Cache-Control', 'no-store');

    next();
}

function requireVaultPage(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');

    if (!req.session?.userId) {
        return res.redirect('/login');
    }

    if (req.session.faceVerified !== true) {
        return res.redirect('/face-auth');
    }

    next();
}

function requireFileOwner(db) {
    return async (req, res, next) => {
        const fileId = req.body?.fileId;

        if (
            typeof fileId !== 'string' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(fileId)
        ) {
            return res.status(400).json({
                error: 'Invalid file identifier.'
            });
        }

        try {
            const doc = await db.collection('files')
                .doc(fileId).get();

            if (
                !doc.exists ||
                doc.data().userId !== req.session.userId
            ) {
                return res.status(404).json({
                    error: 'File not found.'
                });
            }

            req.ownedFile = doc.data();
            req.ownedFileRef = doc.ref;

            next();

        } catch (error) {
            console.error('[FILE AUTHORIZATION]', error.message);

            return res.status(500).json({
                error: 'Unable to authorize file access.'
            });
        }
    };
}

module.exports = {
    requireAuth,
    requireVerified,
    requireVaultPage,
    requireFileOwner
};
