## Changes:

<!-- Add your changes here -->

- [ ] For a version change, stage the root README notes in every shipped language **before** running `npm --no-git-tag-version version <target>`. This intentionally makes neither a release commit nor a tag. Review and commit both npm manifests and the staged docs together. `npm run test:readme-gate` exercises the real lifecycle in disposable repositories.
- [ ] If package.json changes the project version (including dev, prerelease and patch), both root READMEs list the same version and release state, explain what changed and any install/upgrade impact. CHANGELOG and Release notes do not replace this. Before tagging, run the same README gate against the previous release commit.

---

- [ ] I have read and am familiar with [CONTRIBUTING.md](CONTRIBUTING.md)
