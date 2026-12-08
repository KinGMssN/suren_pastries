(() => {
  const nativeFetch = window.fetch.bind(window);
  let tokenPromise;
  async function csrfToken() {
    if (!tokenPromise) {
      tokenPromise = nativeFetch('/api/csrf-token', { credentials: 'include' })
        .then(response => {
          if (!response.ok) throw new Error('Could not obtain a request token.');
          return response.json();
        })
        .then(data => data.csrf_token)
        .catch(error => { tokenPromise = null; throw error; });
    }
    return tokenPromise;
  }

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, window.location.href);
    const method = (init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/') ||
        !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return nativeFetch(input, init);
    }
    const token = await csrfToken();
    const headers = new Headers(typeof input !== 'string' ? input.headers : undefined);
    new Headers(init.headers || {}).forEach((value, key) => headers.set(key, value));
    headers.set('X-CSRFToken', token);
    return nativeFetch(input, { ...init, headers });
  };
})();
