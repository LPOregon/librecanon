# Contributing to LibreCanon

Thanks for your interest. Issues, bug reports and pull requests are welcome.

## Before you open a pull request

- **Open or comment on an issue first** for anything bigger than a small fix, so we can agree on the approach before you write it.
- **Read `SPEC.md`** before you change behaviour. Security- or privacy-relevant changes must also respect `SPEC.md` §20.
- **Read `docs/design/DESIGN.md`** before you touch a screen, component or CSS.
- Keep the engine free of organization-specific values.

## AI-assisted contributions

AI-assisted pull requests are fine. Use whatever tools help you. You don't need to be able to write every
line yourself, but **you** are responsible for the change, not the model.

That means you should be able to:

- explain what your change does and why, and what it could break, in your own words;
- show how you checked that it works (tests you ran or added, what you tried in the app);
- respond to review and steer the follow-up changes, rather than pasting comments into a chat window;
- recognise when the model is confidently wrong, and stop or ask instead of shipping it.

If you have no software development experience (you've never worked on or alongside a codebase, and you
can't judge whether generated code is right), please don't contribute code. Reviewing generated code that its submitter can't explain
costs maintainers far more time than it saves, and those pull requests will be closed. You are still very
welcome to contribute in other ways: **open an issue** describing the bug you hit or the feature you need,
with steps to reproduce, or suggest fixes to documentation and wording. Good issues are valuable contributions.

## Checks

Run these before you submit; CI runs them too:

```sh
npm --prefix app install
npm --prefix app test             # unit tests and Worker tests on a local SQLite stand-in for D1
npm --prefix app run typecheck
npm --prefix app run format:check
npm --prefix app run knip
npm --prefix app run build
npm --prefix app exec -- playwright install chromium webkit   # once
npm --prefix app run e2e          # Playwright tests against the built app
uv run tools/test_bylaws2md.py
uv run tools/test_check_release.py
```

CI also runs the Worker tests against a local D1 (`test:workerd`), the end-to-end tests against a real local Worker (`e2e:backend`, `e2e:lived-in`), the project website's tests (`e2e:site`) and a release build. Run those yourself only when your change touches that code.

Never regenerate the golden fixtures just to make a test pass. After a rule change, review the fixture diff line by line (see `SPEC.md` §13).

## Pull requests

- One focused change per pull request, with a clear description and a link to the issue.
- Add or update tests alongside the change.
- Contributions are licensed under the project's [0BSD license](LICENSE).
