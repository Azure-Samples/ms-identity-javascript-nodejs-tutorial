// Use the sample's own installed wrapper. Only its external MSAL client is
// replaced; requests still traverse its login, callback, session and guards.
async function startSample(load, idTokenClaims = {}) {
    const { WebAppAuthProvider } = load('msal-node-wrapper');
    const config = load('./authConfig');
    const account = { username: 'reader@example.invalid', idTokenClaims };
    const client = {
        getAuthCodeUrl: jest.fn(async ({ state }) =>
            `https://identity.invalid/authorize?${new URLSearchParams({ state })}`),
        acquireTokenByCode: jest.fn(async () => ({ account })),
        acquireTokenSilent: jest.fn(async () => ({
            account, accessToken: 'offline-graph-token', expiresOn: new Date(Date.now() + 3600000)
        })),
        getTokenCache: () => ({ serialize: () => '{}', deserialize: () => {} })
    };
    // Supplying metadata keeps wrapper initialization offline as well.
    config.auth.cloudDiscoveryMetadata = '{}';
    config.auth.authorityMetadata = '{}';
    jest.spyOn(WebAppAuthProvider.prototype, 'getMsalClient').mockReturnValue(client);
    const app = await load('./app')();
    return { app, account, client };
}

async function signIn(agent, path) {
    const login = await agent.get(path).expect(302);
    const location = new URL(login.headers.location);
    expect(location.origin).toBe('https://identity.invalid');
    const state = location.searchParams.get('state');
    expect(state).toBeTruthy();
    return agent.post('/redirect').type('form').send({ state, code: 'offline-code' }).expect(302);
}

module.exports = { startSample, signIn };
