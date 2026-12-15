# Sign in with Mock Entra ID

This additive chapter runs the MSAL Node web app against [Mockatoo](https://mockatoo.globalunderdog.com), a hosted Microsoft identity platform test double. It uses `knownAuthorities` and `authorityMetadata` so MSAL Node does not perform real instance discovery.

## Run the sample

```bash
cd App
npm install
npm start
```

Open http://localhost:4000 and select **Sign-in**. The sample uses the fixed Mockatoo client credentials; no Entra app registration is needed.
