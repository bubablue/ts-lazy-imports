# Security policy

## Supported versions

Fixes are released on top of the latest version published to npm. Older versions don't get backports.

## Reporting a vulnerability

Report vulnerabilities privately through [GitHub's private vulnerability reporting](https://github.com/bubablue/ts-lazy-imports/security/advisories/new). Please don't open a public issue, pull request or discussion for them.

Include the plugin version, the TypeScript version, the editor, and the smallest project that reproduces the problem. Confirmed issues are fixed in a new release and disclosed in a GitHub security advisory, with credit to the reporter unless you'd rather stay anonymous.

## Scope

The plugin runs inside tsserver, in your editor, with the editor's permissions. It only works with the source files TypeScript has already loaded for the project. It doesn't read other files, make network requests or run project code, and it has no runtime dependencies.

Releases are published from GitHub Actions with npm trusted publishing, so every version on npm carries a provenance attestation that links it to the commit and workflow run that built it. Check it with `npm audit signatures` in a project that depends on `ts-lazy-imports`.
