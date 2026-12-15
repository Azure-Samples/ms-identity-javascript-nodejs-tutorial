const authorityMetadata = {
    token_endpoint: "https://app.mockatoo.globalunderdog.com/login.microsoftonline.com/common/oauth2/v2.0/token",
    jwks_uri: "https://app.mockatoo.globalunderdog.com/login.microsoftonline.com/common/discovery/v2.0/keys",
    issuer: "https://app.mockatoo.globalunderdog.com/login.microsoftonline.com/{tenantid}/v2.0",
    authorization_endpoint: "https://app.mockatoo.globalunderdog.com/login.microsoftonline.com/common/oauth2/v2.0/authorize",
    end_session_endpoint: "https://app.mockatoo.globalunderdog.com/login.microsoftonline.com/common/oauth2/v2.0/logout",
};

module.exports = {
    auth: {
        authority: "https://app.mockatoo.globalunderdog.com/login.microsoftonline.com/common",
        knownAuthorities: ["app.mockatoo.globalunderdog.com"],
        authorityMetadata: JSON.stringify(authorityMetadata),
        clientId: "mockatoo",
        clientSecret: "mockatoo-secret",
        redirectUri: "/redirect",
    },
    system: {
        loggerOptions: {
            loggerCallback: (logLevel, message, containsPii) => {
                if (!containsPii) console.log(message);
            },
            piiLoggingEnabled: false,
            logLevel: 3,
        },
    },
};
