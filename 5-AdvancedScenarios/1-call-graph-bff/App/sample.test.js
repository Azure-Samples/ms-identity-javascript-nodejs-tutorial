const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const AuthProvider = require('./auth/AuthProvider');
const router = require('./routes/mainRoutes');

test('[functional] BFF profile requires a session and returns Graph data, not its delegated token', async (t) => {
    const account = { username: 'reader@example.invalid' };
    const profile = { id: 'offline-id', displayName: 'Offline Reader' };
    const app = express();
    let session = {};
    app.use((req, res, next) => { req.session = session; next(); });
    app.use(router);
    const server = app.listen(0, '127.0.0.1');
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}/auth/profile`;

    const msal = t.mock.method(AuthProvider.prototype, 'getMsalInstance', () => ({
        getTokenCache: () => ({ deserialize() {}, serialize: () => '{}' }),
        acquireTokenSilent: async (request) => {
            assert.deepEqual(request.scopes, ['User.Read']);
            assert.equal(request.account, account);
            return { account, accessToken: 'offline-server-only-token' };
        }
    }));
    const localFetch = globalThis.fetch;
    const graph = t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
        assert.equal(String(endpoint), 'https://graph.microsoft.com/v1.0/me');
        assert.equal(new Headers(options.headers).get('authorization'), 'Bearer offline-server-only-token');
        return Response.json(profile);
    });

    assert.equal((await localFetch(url)).status, 401);
    assert.equal(msal.mock.callCount(), 0);
    assert.equal(graph.mock.callCount(), 0);
    session = { isAuthenticated: true, account, tokenCache: '{}' };
    const response = await localFetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), profile);
    assert.equal(msal.mock.callCount(), 1);
    assert.equal(graph.mock.callCount(), 1);
});
