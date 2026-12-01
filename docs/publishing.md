# Publishing and deploying

| | |
|---|---|
| For | Marc-Antoine. Every step that sends something outside this machine is his |
| Status | The script, the local builds and a local deploy were tested on 2026-12-02. **Not run yet:** CI on GitHub, GitHub Pages, the homelab deploy, and every GitHub step below |

## 1. ⚠ Before making anything public: the old boot ROM

Until M6, the repository contained the RP2040-B1 boot ROM image, whose floating-point library has a
restrictive license (`docs/third-party.md`). The current files no longer contain it, but **the git
history does**, including the commits already pushed to the private GitHub repository. Making
that repository public would publish it. This is a precaution, not legal advice.

- **Do not** make the current GitHub repository public. Keep it private, as an archive.
- **Do not** rewrite the history there with a force-push and then make it public. GitHub can keep
  old commits reachable by their hash.
- **Do** publish a rewritten copy in a **new, empty** repository, as below.

### 1.1 Make the copy

Merge M5, then M6, into `main` first. In this repository:

```sh
python3 tools/publishing/make_public_copy.py main ../vleo-abep-sim-public.git
```

The script only reads this repository, and pushes nothing. It copies **only** the branch you name
(not other branches or tags) to a new bare repository:

- The old file is replaced by our stub in every commit that had it. The stub is exported under
  the old name there, so old commits still build.
- The copy is made from the changed export, so the old file is never in it. The script then
  searches **every object** in the copy for parts of the old image, as raw bytes or as numbers. It
  first checks that the search finds the old image in the old file.
- Authors, dates and messages stay the same. **Commit hashes change.** `commit-map.txt`, in the new
  directory, lists the old and new hashes. It is not part of the git history, so it is not pushed.
- It lists any old commit hash found in the current Markdown files. There were none on
  2026-12-02. If it finds some, correct them on `main`, then make a new copy in another directory.

It stops with an error if anything is wrong. **Do not push the copy unless the script finishes without
an error.** As a last check, build a fresh clone:

```sh
git clone ../vleo-abep-sim-public.git ../public-check
cd ../public-check && make check
```

### 1.2 Create the public repository

**⚠ Do step 1 before step 2.** If the new repository takes the old one's name, this clone's `origin`
points to the **public** repository. A normal `git push` from here could then publish the old image.

1. On GitHub, rename the current private repository (for example `vleo-abep-sim-private`). Then, in
   **every** existing clone, point `origin` to its new name, and check the result:

   ```sh
   git remote set-url origin git@github.com:<you>/vleo-abep-sim-private.git
   git remote -v
   ```

2. Create a new repository: **empty** (no README, license or `.gitignore`) and, for now, **private**.
3. Push `main` from the copy, and from nowhere else:

   ```sh
   git -C ../vleo-abep-sim-public.git push git@github.com:<you>/vleo-abep-sim.git main
   ```

4. Check that **CI passes** there (§2), and look through the files and the history.
5. When you are happy with it, make the new repository public.
6. **From now on, work in a fresh clone of the new repository.** Never push from an old clone to
   the new repository, or merge an old branch into it: either could bring the old image back. Keep the
   old clones only as a private archive.

## 2. CI

`.github/workflows/ci.yml` runs `make check` on every push and pull request, in the same Docker image
as on a developer's machine. It can only read the repository. The image is about 2.4 GB and
is built each time. If that is too slow, a cache can be added later.

Locally, all the steps of `make check` pass as user 1001, with no account in the image. This is the usual
user of GitHub's hosted runners. It suggests that CI will pass, but only a real run can confirm it.

## 3. GitHub Pages

Pages publishes the site, so it is off by default. Only turn it on in the **new** repository (§1).
Depending on the GitHub plan, the repository may have to be public first.

1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Secrets and variables → Actions → Variables: add `PAGES_ENABLED` with the value `true`.
3. Push to `main`, or run the **Pages** workflow by hand on `main`.

The workflow runs `make check`, then publishes `web/dist`. The site uses relative paths, so it
works from a sub-folder. Chrome also passes the browser check there:

```sh
make browser-check BROWSERS=chrome APP_BASE=/vleo-abep-sim/
```

To stop later updates, delete the variable or change its value. This does not remove the site that is
already online. To do that, use Settings → Pages.

## 4. Homelab

The target must not be in the repository. Put it in `deploy.mk`, at the root of the repository (git
ignores this file):

```make
DEPLOY_TARGET = user@server:/path/to/site/
```

```sh
make deploy-dry-run   # shows what would be copied from the current web/dist
make deploy           # runs make check, then copies web/dist
```

- It uses `rsync` over SSH, so `rsync` must be installed on both machines.
- **It never deletes anything on the server,** so a wrong path cannot erase other files, but files with the
  same name are overwritten. Check the path with the dry run first. Old scripts and style sheets stay
  there, because their names contain a hash.
- The site is static files only. The server must send `.js` files as JavaScript, or browsers will
  refuse to run them.
- Deploying does not need the public repository: `web/dist` does not contain the old image, and
  `make check` verifies that. If the server can be reached from the Internet, this makes the site public.

## 5. Afterwards

- Add the site's address, the source code link and the CI badge to `README.md` and `README.es.md`, and
  the source code link to the About panel. They were left out until the real addresses are known.
- Update the status table above and the DEVLOG. **M6 is only finished** when CI has passed on GitHub, and
  both the homelab and Pages sites work.
