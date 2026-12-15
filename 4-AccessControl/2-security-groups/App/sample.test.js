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
    let app;

    beforeAll(async () => {
        ({ app } = await startSample(require, { groups: ['Enter_the_ObjectId_of_GroupMember'] }));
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

    it('[functional] allows the member group to view its list but denies the admin dashboard', async () => {
        const agent = request.agent(app);
        await signIn(agent, '/todolist');
        await agent.get('/todolist').expect(200);
        await agent.get('/dashboard').expect(403);
    });
});