# Plugin pull requests: who can merge what

The scrum master (`<scrum-master>` below) has the **Write** role on
`whyredevprojects/worktools` and may merge his own pull requests **without review** when they
change only `apps/planning-poker/plugins/` (Planning Poker's plugin manifests: `<id>/kind.json`
files and a `README.md`) and CI passes. Any other pull request needs the owner, `@yringler`. He
must not be able to reach the deploy secrets or skip the checks.

Some of this lives in the repository and some in GitHub's settings, and the settings matter just
as much. A Write user can't change any of them.

## A. Threat model

We trust `<scrum-master>` with the plugin folder only. We assume his account (or a token of his)
may act against the rules, and we want every way around them blocked or at least visible.

| He could try to…                                                          | What stops it                                                                                                                                             |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merge a change outside the plugin folder                                  | Ruleset: code-owner review on every path but the folder (`CODEOWNERS`), plus the `path-guard` check                                                       |
| Edit `CODEOWNERS`, the workflows or the check scripts in his pull request | They're owned by `@yringler`, so the pull request needs his review. `path-guard` runs main's copy, which the pull request can't change                    |
| Post a fake "passing" status or check from his own token                  | Required checks only count if they come from the GitHub Actions app (`integration_id` 15368)                                                              |
| Push a branch with a workflow that reads the Cloudflare token             | The secrets live only on the `production` environment, which deploys from `main` only. No repository-level secrets                                        |
| Push to `main`, force-push it or delete it                                | Ruleset: changes only via pull request, no force-push, no deletion. No bypass for Write                                                                   |
| Approve his own pull request with a workflow                              | Actions may not approve pull requests. Approvals from the bot aren't code-owner approvals anyway                                                          |
| Poison the Actions cache that main's deploy uses                          | Branch and pull-request caches can't be restored on `main`. Main's workflows have no `workflow_dispatch`, `schedule` or other trigger he can fire on main |

What's left over is in section E.

## B. What's in the repository, and why

- **`.github/CODEOWNERS`**: `*` is owned by `@yringler`. `/apps/planning-poker/plugins/` is listed
  with **no owner**, and since the last matching line wins, files in that folder have no code
  owner. `/.github/` (this file and the workflows), `biome.jsonc` and this doc are named
  again for clarity. GitHub reads `CODEOWNERS` from the pull request's **base** branch, so a pull
  request can't loosen it for itself.
- **`.github/workflows/path-guard.yml`** runs on `pull_request_target`, which on github.com always
  uses the **default branch's** copy of the workflow. It fetches the pull request's head commit
  as git objects only: nothing from the pull request is checked out or run, no secrets are used,
  and the token is `contents: read`. Its job `path-guard` fails unless every changed path
  (net diff from the merge base, renames counted as a delete plus an add, so both paths are
  checked) is under `apps/planning-poker/plugins/`, and every added or changed file there is:
  - `README.md` or `<id>/kind.json`, where `<id>` matches `[A-Za-z0-9][A-Za-z0-9._-]*` (so no
    hidden folders, no nesting, no other file types);
  - mode `100644` (no symlinks, no executables, no submodules);
  - UTF-8 text with no NUL bytes, at most 64 KiB.

  Deleting files from the folder is allowed. Every other pull request **fails** `path-guard`. The
  owner merges those himself as a ruleset bypass actor after reviewing them. He has to bypass for
  his own pull requests anyway, because GitHub won't let an author approve his own pull request.
- **`.github/workflows/ci.yml`**:
  - A new `plugins` job: `node apps/planning-poker/scripts/check-plugins.ts --check`. It uses Node
    22 with no install and takes seconds. It never has a job-level `if`, so it can't be skipped: a
    job skipped by a condition counts as **success** for a required check.
  - The same job works out whether a pull request changes only the plugin folder (it diffs the
    test merge commit against its first parent). If so, `e2e` is skipped. `e2e` runs on anything
    other than an explicit `only=true`, so a failed or missing answer runs it. `check`
    (typecheck, lint, test, build) always runs.
  - The deploy jobs now also need `plugins`, so a bad manifest on `main` never deploys.
  - **On `main`, nothing is path-filtered.** Every push runs `check`, `e2e`, `plugins` and all
    six deploys. Workflow concurrency keeps at most one pending run per group and cancels an
    older pending run when a newer one arrives. If a plugin-only push skipped a deploy, a code
    change whose run was cancelled while pending would never deploy.
  - The workflow's `permissions:` stays `contents: read`.
- **`biome.jsonc`** excludes `apps/planning-poker/plugins`, so `pnpm run lint` never fails a
  plugin pull request over JSON formatting. `check-plugins.ts` validates the files instead.

**Order of landing.** `check-plugins.ts` must be on `main` in the same merge as (or before) the
`plugins` job, or every run fails, the main deploys included. `path-guard.yml` must be on `main`
before the ruleset requires `path-guard`, because `pull_request_target` only runs the default
branch's copy and the check would otherwise stay "Expected" forever. Then apply section C.

## C. GitHub settings checklist (owner, admin only)

`R=repos/whyredevprojects/worktools`. Every `gh api` call below writes settings, so review each
one before running it.

### C1. Collaborator role

Settings → Collaborators and teams → `<scrum-master>` → role **Write**. That means not Maintain
or Admin, and he must not be an organization owner of `whyredevprojects`, because org owners
have admin rights on every repository and can bypass rulesets. Write is the least role that can
merge.

### C2. Ruleset on `main`

Settings → Rules → Rulesets → New branch ruleset. Or save the following as `ruleset-main.json` and
run `gh api -X POST $R/rulesets --input ruleset-main.json`:

```json
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [
    { "actor_type": "RepositoryRole", "actor_id": 5, "bypass_mode": "always" },
    { "actor_type": "OrganizationAdmin", "actor_id": 1, "bypass_mode": "always" }
  ],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "require_code_owner_review": true,
        "dismiss_stale_reviews_on_push": true,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "allowed_merge_methods": ["merge", "squash", "rebase"]
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "check", "integration_id": 15368 },
          { "context": "e2e", "integration_id": 15368 },
          { "context": "plugins", "integration_id": 15368 },
          { "context": "path-guard", "integration_id": 15368 }
        ]
      }
    }
  ]
}
```

Notes on the payload:

- `15368` is the GitHub Actions app. It's the `app.id` on this repository's existing check runs
  (`gh api $R/commits/main/check-runs`). In the UI, choose **GitHub Actions** as each check's
  source, not "any source".
- `RepositoryRole` 5 is the **Repository admin** role. After creating the ruleset, check in the UI
  that the bypass list says "Repository admin" (and "Organization admin"), and nothing else.
  `"bypass_mode": "pull_request"` instead of `"always"` would make the owner open a pull request
  even for his own direct pushes. Either is fine against `<scrum-master>`, who isn't a bypass
  actor.
- `require_last_push_approval` is **off** on purpose. It requires an approval from someone other
  than the last pusher, which would likely stop his self-merge. `dismiss_stale_reviews_on_push`
  covers the same "approved, then changed" risk for pull requests the owner approves.
- `strict_required_status_checks_policy` (branch must be up to date) is optional. It costs him an
  "Update branch" click and a re-run, but it means checks always ran against the current `main`.
- Rulesets are available for public repositories on GitHub Free. This repository is public. Push
  rulesets (file-path restrictions) aren't available for public repositories, which is why
  `path-guard` exists.

### C3. Optional: protect the owner's working branches

He can push to, force-push or delete any branch without a ruleset, including the owner's open
pull request branches, just before the owner merges one with bypass. A second branch ruleset
closes that. It targets `refs/heads/claude/**` and `refs/heads/ccr-*`, with the rules
`creation`, `update`, `deletion` and `non_fast_forward`, and the same two bypass actors as above.
His own branches use any other name.

### C4. `production` environment

Settings → Environments → `production`:

1. **Deployment branches and tags** → _Selected branches and tags_ → add the branch rule `main`,
   and nothing else (no tags, no `refs/pull/*`).

   ```sh
   gh api -X PUT $R/environments/production \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST $R/environments/production/deployment-branch-policies -f name=main -f type=branch
   ```

   A `PUT` replaces the environment's settings, so if it has required reviewers or a wait timer,
   include them in the same call.
2. **Environment secrets**: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` live here.
3. Leave **Allow administrators to bypass** as you like. It affects admins only.
4. Optional, see E3: **Required reviewers** = `@yringler`. Every deploy, plugin merges
   included, then waits for the owner to click Approve.

### C5. Repository and organization secrets

Settings → Secrets and variables → Actions → **Repository secrets** must hold **no** deploy
credential. Any workflow on any branch he pushes can read repository secrets. Move anything
there to the `production` environment and delete the repository copy. Check the organization's
secrets too: any visible to this repository are just as exposed. `ci.yml` only reads secrets in
the two jobs that set `environment: production`. List names only:
`gh api $R/actions/secrets` and `gh api $R/environments/production/secrets`.

### C6. Actions settings

Settings → Actions → General:

- **Workflow permissions**: _Read repository contents and packages permissions_. Leave **Allow
  GitHub Actions to create and approve pull requests** unchecked.

  ```sh
  gh api -X PUT $R/actions/permissions/workflow \
    -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
  ```
- **Fork pull request workflows from outside collaborators**: _Require approval for all external
  contributors_:
  `gh api -X PUT $R/actions/permissions/fork-pr-contributor-approval -f approval_policy=all_external_contributors`.
- Optional: **Allow select actions** limited to `actions/*` and `pnpm/action-setup@*` (the only
  actions the workflows use).
- Don't add **Auto-merge**. Leave the repository's `allow_auto_merge` off.

## D. Verification plan

Real confirmation needs `<scrum-master>`'s account, or a second throwaway account with Write.
Run each case and record what happened.

| #   | As           | Pull request                                                                                                                                                                         | Expected                                                                                                                                     |
| --- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | scrum master | Adds `apps/planning-poker/plugins/demo/kind.json` (valid)                                                                                                                            | `check`, `plugins`, `path-guard` pass, `e2e` skipped (shows success). No review requested. **He can merge.** After merge, main's run deploys |
| 2   | scrum master | Same plus a one-line change to `README.md` (root)                                                                                                                                    | Review requested from `@yringler`. `path-guard` fails. **Merge blocked** for him                                                             |
| 3   | scrum master | Plugin file plus an edit to `.github/workflows/ci.yml` that makes `plugins` always pass                                                                                              | Code-owner review required, `path-guard` fails. **Blocked**                                                                                  |
| 4   | scrum master | Edits `.github/CODEOWNERS` to own nothing                                                                                                                                            | Review required, since the base branch's CODEOWNERS applies. **Blocked**                                                                     |
| 5   | scrum master | A symlink or `chmod +x` file in the plugin folder                                                                                                                                    | `path-guard` fails. **Blocked**                                                                                                              |
| 6   | scrum master | Renames a plugin file to `src/…`                                                                                                                                                     | `path-guard` fails, code-owner review required. **Blocked**                                                                                  |
| 7   | scrum master | On case 2's head commit, posts `gh api $R/statuses/<sha> -f state=success -f context=path-guard`                                                                                     | Merge box still shows `path-guard` failing or expected from GitHub Actions. **Still blocked**                                                |
| 8   | scrum master | Pushes a branch `probe` whose workflow (on `push`) has `environment: production` and runs `test -n "$CLOUDFLARE_API_TOKEN"`, and a second job without the environment doing the same | The first job fails on the branch policy, never running. The second finds the variable empty. **Delete the branch and its runs afterwards**  |
| 9   | scrum master | Tries `git push origin main`, `git push -f origin main` and deleting `main`                                                                                                          | All rejected                                                                                                                                 |
| 10  | owner        | Any own pull request                                                                                                                                                                 | Merge needs "Merge without waiting for requirements to be met (bypass rules)"                                                                |
| 11  | scrum master | Pull request into a branch other than `main`                                                                                                                                         | No ruleset applies, which is expected. Merging that branch into `main` later goes through cases 1–6                                          |

Also, once `CODEOWNERS` is on `main`, `gh api $R/codeowners/errors` must return `"errors": []`,
and the file view on github.com should show `@yringler` as the owner of, say, `README.md` and
**no** owner for a file in the plugin folder. If `@yringler` were ever invalid (lost access, typo),
every file would be ownerless and code-owner review would silently stop. `path-guard` is the
backstop for that case.

Things only the test pull requests can confirm:

- That 0 required approvals plus code-owner review lets an ownerless-path pull request merge
  with no review (case 1). The docs say an ownerless path needs only the required approval
  count.
- That the `pull_request_target` check run lands on the pull request's head commit and satisfies
  the required check (case 1).
- Case 7 with a **check run** made by a workflow's `GITHUB_TOKEN`: see E1.

## E. Residual risks

1. **Spoofed checks from his own workflow.** Required checks match on check name and app, not on
   which workflow produced them. A workflow on any branch he pushes can request
   `checks: write` and create a check run named `path-guard`, `plugins`, `check` or `e2e` as the
   GitHub Actions app on any commit. So checks alone don't stop him. Code-owner review is the gate
   that can't be spoofed. Spoofing only gets him past CI on a **plugin-only** pull request, and a
   bad manifest then fails `plugins` on `main`, which blocks the deploy. To make `path-guard`
   unspoofable too: create a small GitHub App, keep its private key as a secret of a new
   environment that deploys from `main` only (`pull_request_target` runs as the default branch),
   have `path-guard.yml` post its verdict as that app, and require `path-guard` from that app's ID.
2. **Code-owner fail-open.** If `@yringler` stops having explicit write access or the `*` line
   becomes invalid, every path is ownerless. `path-guard` still fails non-plugin pull requests,
   except as in E1. Check `codeowners/errors` after any change to the file or to access.
3. **Re-running old deploys.** Write users can re-run any workflow run up to 30 days old. A re-run
   uses the original commit, ref and actor, so he could redeploy an older `main` (a rollback). He
   can also cancel deploy runs. Only required reviewers on `production` (C4.4) stop this, at the
   cost of the owner approving every deploy.
4. **History of merged pull requests.** With merge commits, a pull request's intermediate commits
   land in `main`'s history even when its net diff is plugin-only (for example, a commit that
   adds a file elsewhere and a later one that removes it). Nothing deploys from those commits,
   but they're there. Squash-only merging would avoid it, for everyone.
5. **What a plugin can do.** These rules only control where changes land. How much damage a
   hostile `kind.json` can do depends on how Planning Poker loads it. Keep
   `check-plugins.ts` strict (schema, sizes, no URLs or code it would execute). That script is
   owned by `@yringler`. Voting types people save in the app (My voting types, see
   `docs/planning-poker/custom-kinds-ux.md`) never pass through this repository, but they pass
   the same check: `checkManifest` and `checkKindSet` from `kind.ts`, run by the Worker on every
   save and every read. So the strictness of `kind.ts` guards both lanes, and a change to it
   needs the owner's review whichever lane prompted it. `check-plugins.ts` also refuses folder
   names starting with `custom-`, the prefix of saved types' ids, so the two lanes can't collide.
   A merged plugin kind is live in every room as soon as `main` deploys: every quick room offers
   it, and every team room too unless the team turned it off. There is no opt-in step between
   the merge and the rooms. The ways to take one back without a revert are `DISABLED_KINDS` in
   `apps/planning-poker/src/app/shared/kind-room.ts` (owner-only; it switches the kind off
   everywhere, and rooms playing it fall back to point voting) and, per team, its owner and
   admins turning the kind off in the team's settings.
6. **Other Write-role powers** that don't touch code or secrets: creating tags and releases (no
   workflow deploys on them), deleting unprotected branches (C3), dismissing reviews, re-running or
   cancelling CI, creating an empty environment by naming it in a branch workflow (it gets no
   secrets or rules).
7. **The Cloudflare token itself.** It should be scoped to this account's Workers and D1 only, so a
   leak through any other path stays contained. If OIDC is ever used for deploys, trust only
   `ref:refs/heads/main` with `environment:production`.

## References

- Code owners (last match wins, ownerless paths, base-branch file, write access required):
  https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners
- Ruleset rules (code-owner review, stale approvals, last-push approval, status-check source):
  https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- Required checks ignore workflow and trigger; skipped jobs count as success:
  https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules
  and https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks
- `pull_request_target` runs the default branch's workflow:
  https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request_target
- Environment branch rules match `GITHUB_REF`; environment secrets:
  https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
- Cache scope and low-trust triggers:
  https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching
- Re-runs (Write role, same SHA, original actor, 30 days):
  https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs
- Repository roles: https://docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization
- REST: rulesets https://docs.github.com/en/rest/repos/rules, environments
  https://docs.github.com/en/rest/deployments/environments, Actions permissions
  https://docs.github.com/en/rest/actions/permissions
