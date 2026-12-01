(() => {
    const KEY = 'vault-transition';
    const pages = [
        '/', '/index.html',
        '/login', '/login.html',
        '/register', '/register.html'
    ];

    let navigating = false;

    function reducedMotion() {
        return matchMedia(
            '(prefers-reduced-motion: reduce)'
        ).matches;
    }

    document.addEventListener('click', event => {
        const link = event.target.closest('a[href]');

        if (!link || event.defaultPrevented ||
            event.metaKey || event.ctrlKey ||
            event.shiftKey || event.altKey ||
            event.button !== 0 ||
            reducedMotion()) return;

        const url = new URL(link.href);

        if (url.origin !== location.origin ||
            !pages.includes(url.pathname) ||
            !pages.includes(location.pathname) ||
            url.pathname === location.pathname ||
            (link.target && link.target !== '_self')) return;

        const art = document.querySelector('.vault-art');
        if (!art) return;

        event.preventDefault();
        if (navigating) return;
        navigating = true;

        const rect = art.getBoundingClientRect();

        sessionStorage.setItem(KEY, JSON.stringify({
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
            destination: url.pathname,
            time: Date.now()
        }));

        document.documentElement.classList.add('vault-leaving');

        setTimeout(() => {
            location.assign(url.href);
        }, 30);
    });

    function enterPage() {
        const raw = sessionStorage.getItem(KEY);
        if (!raw) return;

        sessionStorage.removeItem(KEY);

        let previous;
        try {
            previous = JSON.parse(raw);
        } catch {
            return;
        }

        if (Date.now() - previous.time > 5000 ||
            previous.destination !== location.pathname ||
            reducedMotion()) return;

        const art = document.querySelector('.vault-art');
        if (!art) return;

        const rect = art.getBoundingClientRect();

        if (!rect.width || !rect.height) return;

        const dx = previous.x - rect.left;
        const dy = previous.y - rect.top;
        const sx = previous.width / rect.width;
        const sy = previous.height / rect.height;

        document.documentElement.classList.add('vault-entering');

        const movement = art.animate([
            {
                transformOrigin: 'top left',
                transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
            },
            {
                transformOrigin: 'top left',
                transform: 'translate(0, 0) scale(1, 1)'
            }
        ], {
            duration: 850,
            easing: 'cubic-bezier(.65, 0, .18, 1)',
            fill: 'both'
        });

        movement.onfinish = () => {
            movement.cancel();
            document.documentElement.classList.remove('vault-entering');
        };
    }

    enterPage();
    document.documentElement.classList.remove('vault-preparing');

    window.addEventListener('pageshow', () => {
        navigating = false;
        document.documentElement.classList.remove('vault-leaving');
    });
})();
