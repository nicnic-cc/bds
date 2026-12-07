# Releasing

How to cut a release today, and the decisions behind it.

## Cut a release

On `main`, after its checks pass:

```shell
git tag vX.Y.Z
git push <public-mirror> vX.Y.Z
gh release create vX.Y.Z --generate-notes
```

The public mirror is the GitHub fork. Both commands need an account that can write to it.

Pushing the tag does not build anything. When the release is published, `.github/workflows/release.yml` on the mirror builds the image from the tagged commit and publishes `ghcr.io/nicnic-cc/bds:X.Y.Z` and `:latest`.

## Decisions

- Tags are plain `vX.Y.Z`.
- A release is built from a tag, never from `main`.
- The image is published when a release is published, not on a tag push.
- The image tags are the version without the `v`, plus `latest`.
