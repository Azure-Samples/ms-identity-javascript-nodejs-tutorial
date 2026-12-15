// Loaded by the server process only, after npm ci and the BFF browser build.
const config = require(`${process.cwd()}/authConfig.js`);
const options = config.msalConfig || config;
Object.assign(options.auth, {
    clientId: process.env.LAB_CLIENT_ID,
    authority: `https://login.microsoftonline.com/${process.env.LAB_TENANT_ID}`,
    clientSecret: process.env.LAB_CLIENT_SECRET,
});
options.system.loggerOptions = { piiLoggingEnabled: false, loggerCallback() {} };
