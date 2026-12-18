# Maintaining the Node samples

The manual [updater](../.github/workflows/maintenance-update.yml) proposes changes; it does not approve, repair or merge them. It is separate from Dependabot's GitHub Actions updates. Ordinary contributors need no Entra tenant or publisher credentials.

## Inventory

Baseline: upstream `main` at `a3443f63ab8701ce3fa0f10b49f969e159c8a3e9`. Design references inspected at [6d7240e](https://github.com/Azure-Samples/active-directory-aspnetcore-webapp-openidconnect-v2/tree/6d7240ee0aebf52c260a26e65c6d212d643468f1): the maintenance guide, publisher workflow and Azure sample pipeline. This repository has eight npm projects with v3 lockfiles, no baseline updater agent or Azure sample pipeline, and existing build, CodeQL, documentation and issue workflows. Keep their checks. `npm ci` (not a fresh floating install) is the PR install contract.

All rows build on Ubuntu with Node **20.x, 22.x and 24.x**. Manifests require `>=20`, except the Vite client (`^20.19.0 || >=22.12.0`). Use current patch releases in each CI major. Run commands from the indicated project after `npm ci`; build the shared wrapper before its linked apps. "Live" below describes the intended protected check, **not** a passed run.

| Project | Direct identity dependency / feed | Command | Expected result | Resource / coverage |
|---|---|---|---|---|
| Common/msal-node-wrapper | `@azure/msal-node`, `@azure/msal-common` / npm public registry | `npm run build`, `npm test` | Rollup bundle and wrapper unit tests pass | Build/unit; no cloud |
| 1-Authentication/1-sign-in/App | local `file:` wrapper | `npm test` | Sign-in starts; protected identity page requires a session | Functional mock; live: lab web registration and user |
| 2-Authorization/1-call-graph/App | local wrapper | `npm test` | Authenticated request uses a delegated token for Graph | Functional mock; live: delegated Graph consent |
| 4-AccessControl/1-app-roles/App | local wrapper | `npm test` | User lacking required role denied | Functional mock; live: role fixture |
| 4-AccessControl/2-security-groups/App | local wrapper | `npm test` | User lacking required membership denied | Functional mock; live: group fixture |
| 5-AdvancedScenarios/1-call-graph-bff/App | `@azure/msal-node` / npm public registry | `npm test` | Authenticated server obtains token and calls Graph on behalf of session | Functional mock; live: confidential web client and delegated permission |
| 5-AdvancedScenarios/1-call-graph-bff/App/client | none | `npm run build` | Vite browser bundle builds without a confidential credential | Build only; no browser-side MSAL bump |
| 3-Deployment/App | vendored wrapper tarball; Azure Identity/Key Vault | `npm test` | Existing deployment sample smoke checks pass | Baseline build/test only; App Service, managed identity and vault integration deferred |

The four local-wrapper consumers do not acquire a new direct MSAL dependency. Their lockfiles do record linked wrapper metadata. The baseline wrapper lock resolves MSAL through the `1es-public/npm-public` mirror; candidate release evidence and new tarballs come from npm's public registry. Do not rewrite unrelated lock URLs or substitute a credentialed feed when evidence is unavailable. Do not replace the deployment tarball or independently upgrade Graph, Azure Identity, Express, React or Vite here. B2C is archived on a separate branch; tenant-specific policies and deployment are outside the lab.

## Trusted operation

1. Review and land the harness through normal human review before enabling it in a repository. A draft upstream implementation PR alone does not establish a trusted fork baseline. Restrict changes to workflows, maintenance scripts and protected checks to reviewed branches.
2. In GitHub Settings, the owner verifies installation of `id4s-sample-maintenance-automation` on the intended **upstream** repository. Grant only metadata read, contents write and PR write. In the `maintenance-publisher` environment restrict deployments to protected `main`, require independent reviewer approval, disallow self-approval/bypass, and configure `MAINTENANCE_APP_CLIENT_ID` and `MAINTENANCE_APP_PRIVATE_KEY` through approved storage. Do not put either in a patch, sample, artifact or command line. Do not grant the App Actions or administration rights.
3. Use **Actions > MSAL dependency maintenance > Run workflow**, `main`, `upstream`. Only the allowlisted upstream name/ID can run that mode. The planner uses read access and release evidence; missing evidence blocks. A skipped plan produces no candidate. Overlap is checked again after runtime validation. Review new SDK requirements: a dropped supported target blocks automation; a maintainer must cite the release and explicitly approve a separate migration across samples, tests, docs and CI.
4. The candidate patch is exported before builds. Fresh runners apply it only to tracked, allowlisted data files, and build/test all affected consumers across the matrix. The protected publisher re-plans against `main` and revalidates the data-only patch without installing or running it. Only then can it mint a short-lived repository-scoped App token, verify App identity and push/open a same-repository PR. There is no PAT, personal-token fallback, `pull_request_target`, auto-approval or automatic merge. A push followed by a failed PR creation is a visible failure; review any leftover branch manually.
5. Require the GitHub build matrix and protected lab status in branch protection. Test status delivery on both a passing and deliberately failing **reviewed fork** candidate; pending, skipped, missing, cancelled or different-SHA results are not success. See the [protected lab runbook](maintenance-lab.md).

## Fork acceptance procedure

Only `hossnrabbit/ms-identity-javascript-nodejs-tutorial` (repository ID `1498175422`), `main`, mode `fork-test`, is eligible. All push/PR targets derive from the current repository, never a dispatch URL or upstream remote. Configure a **different fork-only App**, install it only on the fork, set `FORK_MAINTENANCE_APP_SLUG` and supply the fork App's own environment variable/key under the same publisher input names. Never reuse an upstream private key. Require review of fork `main` and protect the publisher and lab independently. Use a separate lab tenant/registration and service connections, not upstream resources.

After opening the upstream **draft**:

1. Record draft head, reviewed fork default-branch SHA, and how they relate (`git merge-base --is-ancestor`, or reviewed cherry-pick comparison). Never dispatch a credentialed job from the draft head merely because the same person authored it.
2. On reviewed fork `main`, use current eligible stable packages to demonstrate `skip`, with no new branch/PR. If current releases are incompatible, record `BLOCKED`, not a no-op. Through a separately reviewed fork-only baseline change, lower an eligible dependency and update only matching lock entries. Do not weaken compatibility, release evidence, duplicate detection or repository guards.
3. Dispatch `fork-test`. Record plan/artifact/run URLs, base and candidate SHAs, App author and same-fork base/head of the **second PR**. Keep it open; dispatch again to verify overlap skips without creating another PR. Compare expected build/mock/live scenario counts and final statuses for the exact generated head. Record a terminal negative control using a reviewed fork failure, not production credentials.
4. Update the upstream draft with PASS/FAIL/BLOCKED/NOT RUN for each leg, links, SHAs, and fork-only differences. Do not describe a mock, a build or a missing lab as a live pass. Close only disposable test PRs and remove only test-owned branches/fixtures once evidence is recorded. Do not merge either PR to validate it.
