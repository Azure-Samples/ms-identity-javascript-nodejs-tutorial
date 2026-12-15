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
    let app, client;

    beforeAll(async () => {
        ({ app, client } = await startSample(require, { name: 'Offline Reader' }));
    })

    it('should serve home page', async () => {
        const res = await request(app)
            .get('/');

        expect(res.statusCode).toEqual(200);
    });

    it('should protect id page', async () => {
        const res = await request(app)
            .get('/id');

        expect(res.statusCode).toEqual(302);
        expect(new URL(res.headers.location).origin).toBe('https://identity.invalid');
    });

    it('[functional] redeems the sign-in callback and renders claims for the same session', async () => {
        const agent = request.agent(app);
        const callback = await signIn(agent, '/signin');
        expect(callback.headers.location).toBe('/');
        expect(client.acquireTokenByCode).toHaveBeenCalledWith(expect.objectContaining({ code: 'offline-code' }));
        await agent.get('/id').expect(200).expect(/Offline Reader/);
    });
});