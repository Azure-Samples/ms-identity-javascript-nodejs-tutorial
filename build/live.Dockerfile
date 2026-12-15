ARG NODE_MAJOR
FROM node:${NODE_MAJOR}-bookworm-slim
WORKDIR /sample
COPY --chown=node:node Common/msal-node-wrapper Common/msal-node-wrapper
COPY --chown=node:node 1-Authentication/1-sign-in/App 1-Authentication/1-sign-in/App
COPY --chown=node:node 2-Authorization/1-call-graph/App 2-Authorization/1-call-graph/App
COPY --chown=node:node 4-AccessControl/1-app-roles/App 4-AccessControl/1-app-roles/App
COPY --chown=node:node 4-AccessControl/2-security-groups/App 4-AccessControl/2-security-groups/App
COPY --chown=node:node 5-AdvancedScenarios/1-call-graph-bff/App 5-AdvancedScenarios/1-call-graph-bff/App
USER node
RUN set -eu; for p in Common/msal-node-wrapper \
    1-Authentication/1-sign-in/App 2-Authorization/1-call-graph/App \
    4-AccessControl/1-app-roles/App 4-AccessControl/2-security-groups/App \
    5-AdvancedScenarios/1-call-graph-bff/App 5-AdvancedScenarios/1-call-graph-bff/App/client; do \
    npm ci --no-audit --prefix "$p"; done; \
    npm run build --prefix 5-AdvancedScenarios/1-call-graph-bff/App/client
# Public fixture IDs and a fresh per-process session key; no values are baked into the image.
RUN sed -i "s/\"Enter_the_ObjectId_of_GroupAdmin\"/process.env.LAB_ADMIN_GROUP/g; s/\"Enter_the_ObjectId_of_GroupMember\"/process.env.LAB_MEMBER_GROUP/g" \
    4-AccessControl/2-security-groups/App/app.js && \
    sed -i "s/'ENTER_YOUR_SECRET_HERE'/require('node:crypto').randomBytes(32).toString('hex')/g" \
    */*/App/app.js
