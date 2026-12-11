# Fork maintenance

- Preserve published history: integrate `flatwhiteflow/flatwhite-ha:main` into `tszulc/flatwhite-ha:main` with a merge commit through a pull request.
- Before integrating upstream, compare the fork's `main` with its latest release. If it contains unreleased changes, run the release checks and publish a release with `dist/flatwhite-home.js` attached before starting the upstream merge.
- Fork versions use `<major>.<minor>.<patch>-fork` in `package.json` and matching `v<version>` tags. Increment the numeric version for each release; keep existing tags unchanged.
- Keep fork versioning when resolving upstream conflicts. Publish fork releases as normal GitHub releases so HACS can offer them without its beta toggle. npm publishing remains exclusive to upstream.
- Keep the upstream integration on a separate branch and open a PR targeting the fork's `main`. Include the upstream commit, conflict decisions, and validation results. In the PR description and handoff, explicitly flag GitHub's **Create a merge commit** option; squash and rebase merges lose upstream ancestry. After merging, verify that the upstream commit is an ancestor of the fork's `main`.

# Commits and pull requests

- Use Conventional Commits 1.0.0 (`feat:`, `fix:`, `docs:`, `chore:`, and so on); mark breaking changes with `!` or a `BREAKING CHANGE:` footer.
- Commit distinct logical changes separately, with their relevant tests and documentation.
- Use `[Category] <message>` PR titles, with a capitalized category such as `Feature`, `Bugfix`, `Chore`, or `Documentation`.
