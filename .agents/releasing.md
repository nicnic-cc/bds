# Releasing

How to cut a release today, and the decisions behind it.

## Cut a release

On `main`, after its checks pass:

1. Bump `version` in `package.json` to `X.Y.Z` and commit it. Nothing in the app reads it, but the tag and the file must agree.
2. Tag the bumped commit and publish:

```shell
git tag vX.Y.Z
git push <public-mirror> vX.Y.Z
gh release create vX.Y.Z --notes-file <notes>
```

Write the release notes by hand, plain and short, then run them through the ste80-humanizer skill. Do not use `--generate-notes`.

The public mirror is the GitHub fork. Both commands need an account that can write to it.

Pushing the tag does not build anything. When the release is published, `.github/workflows/release.yml` on the mirror builds the image from the tagged commit and publishes `ghcr.io/nicnic-cc/bds:X.Y.Z` and `:latest`.

## Decisions

- Tags are plain `vX.Y.Z`.
- `package.json` `version` matches the latest tag. Bump it in the release commit, before the tag.
- A release is built from a tag, never from `main`.
- The image is published when a release is published, not on a tag push.
- The image tags are the version without the `v`, plus `latest`.
