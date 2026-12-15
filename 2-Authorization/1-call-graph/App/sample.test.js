const request = require('supertest');
const { startSample, signIn } = require('../../../Common/test/offlineIdentity');

jest.setTimeout(15000);

describe('Sanitize configuration object', () => {
    let authConfig;

    beforeAll(() => {
        authConfig = require('./authConfig.js');
    });

    it('should define the config object', () => {
        expect(authConfig).toBeDefined();
    });

    it('should not contain client Id', () => {
        const regexGuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        expect(regexGuid.test(authConfig.auth.clientId)).toBe(false);
    });

    it('should not contain tenant Id', () => {
        const regexGuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        expect(regexGuid.test(authConfig.auth.tenantId)).toBe(false);
    });

    it('should not contain client secret', () => {
        const regexSecret = /^(?=.*?[A-Z])(?=.*?[a-z])(?=.*?[0-9])(?=.*?[#?!@$%^&*-]).{34,}$/;
        expect(regexSecret.test(authConfig.auth.clientSecret)).toBe(false);
    });
});

describe('Ensure pages served', () => {
    let app, account, client;

    beforeAll(async () => {
        ({ app, account, client } = await startSample(require));
    })

    it('should serve home page', async () => {
        const res = await request(app)
            .get('/');

        expect(res.statusCode).toEqual(302);
    });

    it('should protect id page', async () => {
        const res = await request(app)
            .get('/id');

        expect(res.statusCode).toEqual(302);
    });

    it('[functional] uses the signed-in account and User.Read to render the Graph /me response', async () => {
        const graph = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
            Response.json({ displayName: 'Offline Graph Reader' })
        );
        const agent = request.agent(app);
        await signIn(agent, '/profile');
        await agent.get('/profile').expect(200).expect(/Offline Graph Reader/);
        expect(client.acquireTokenSilent).toHaveBeenCalledWith(expect.objectContaining({ scopes: ['User.Read'], account }));
        expect(graph).toHaveBeenCalledTimes(1);
        const [endpoint, options] = graph.mock.calls[0];
        expect(String(endpoint)).toBe('https://graph.microsoft.com/v1.0/me');
        expect(new Headers(options.headers).get('authorization')).toBe('Bearer offline-graph-token');
    });
});