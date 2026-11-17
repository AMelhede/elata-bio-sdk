# Publishing @elata-biosciences/rppg-web

This branch (`release/0.15.0`) publishes `@elata-biosciences/rppg-web` 0.15.0 to npm under the default
`latest` tag. Source: https://github.com/Elata-Biosciences/elata-bio-sdk. A release branch is cut from
`main`, published from, then merged back to `main`.

## Before you start

- Node 22 or newer, pnpm, and a Rust toolchain with `wasm-pack` (the WASM in `pkg/` is built from the Rust source).
- An npm account with publish rights on the `@elata-biosciences` scope and two-factor authentication on.

## Release steps

```sh
git fetch origin
git checkout -B release/0.15.0 origin/release/0.15.0
cd packages/rppg-web
pnpm install
pnpm run build:wasm
pnpm run build
pnpm test
```

1. Set the version in `package.json` (semver: patch for fixes, minor for new options, major for
   breaking changes). Change `RPPG_WEB_BUILD_VERSION` in `src/buildInfo.ts`, the README's version and
   install lines and the pin below to the same number; the unit tests check they match.
2. Add the release to `CHANGELOG.md`.
3. Rebuild and retest as above, then commit the version and changelog.
4. Check the version about to be published:

   ```sh
   node -p "require('./package.json').version"
   ```

5. Publish with the default tag:

   ```sh
   npm login
   npm publish --access public
   ```

6. Confirm it: `npm view @elata-biosciences/rppg-web version` prints the version just published.
7. Tag it (`git tag v0.15.0 && git push origin v0.15.0`) and merge the release branch to `main`.

## Pinning the version in an app

Pin the exact version in the app's `package.json` so a new release never changes behaviour unseen:

```json
"@elata-biosciences/rppg-web": "0.15.0"
```

Move the pin deliberately, after reading the changelog for the release.

## Notes

- A version number can never be reused. A published version can be unpublished only within 72 hours,
  so a mistake costs a new number, not a rewrite.
- Pre-release versions (`-rc.N`) must be published with an explicit tag, for example
  `npm publish --tag next`, so they never become `latest`.
