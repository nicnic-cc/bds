# Releasing

How to cut a release today, and the decisions behind it.

## Cut a release

On `main`, after its checks pass:

```shell
git tag vX.Y.Z-bds.N
git push <public-mirror> vX.Y.Z-bds.N
gh release create vX.Y.Z-bds.N --generate-notes
```

The public mirror is the GitHub fork. Both commands need an account that can write to it.

The `bds-release-on-tag` epic will build and publish the image in CI. Until it lands, build the image from the tag by hand.

## Decisions

- Tags carry the `-bds.N` suffix, so they never collide with the source project's version numbers.
- A release is built from a tag, never from `main`.
