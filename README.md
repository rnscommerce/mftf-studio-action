# MFTF Studio for GitHub Actions

Runs a project's MFTF tests against a Magento or Adobe Commerce instance, and
shows the results on the run's page. Where a test failed, the page links to a
report with the reason, the step and a screenshot.

```yaml
name: Tests
on: push

jobs:
  tests:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
      - uses: rnscommerce/mftf-studio-action@v1.2
        with:
          magento-version: 2.4.8-p5
        env:
          MAGENTO_REPOSITORY_KEY: ${{ secrets.MAGENTO_REPOSITORY_KEY }}
          COMPOSER_AUTH: ${{ secrets.COMPOSER_AUTH }}
          MAGENTO_ADMIN_USERNAME: ${{ secrets.MAGENTO_ADMIN_USERNAME }}
          MAGENTO_ADMIN_PASSWORD: ${{ secrets.MAGENTO_ADMIN_PASSWORD }}
          OTP_SHARED_SECRET: ${{ secrets.OTP_SHARED_SECRET }}
```

## Your own Magento

The tests can use the Action Groups, pages and data of the instance's own code.
Choose its repository and branch in MFTF Studio, or name them in the project's
profile:

```
STUDIO_MAGENTO_REPOSITORY=https://github.com/acme/shop.git
STUDIO_MAGENTO_BRANCH=staging
```

| Secret                   |                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `MAGENTO_REPOSITORY_KEY` | A private SSH key whose public half is a deploy key of that repository, without write access. Not needed for a public one |
| `COMPOSER_AUTH`          | Composer's logins as JSON, such as `{"http-basic": {"repo.magento.com": {"username": "…", "password": "…"}}}` |

A project that names no repository is tested with the standard Magento of
`magento-version`.

## The instance

The instance has to be reachable from GitHub. Its address comes from the
project's profile, or from `MAGENTO_BASE_URL` under `env`.

| Input             |                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `magento-version` | The Magento version the instance runs, for a project that names no repository of its own. Leave it out for one that tests something else |
| `tests`           | Tests or suites to run, by name with a space between them. Without it, the project's own tests |
| `profile`         | The profile to run with. Without it, the project's default                                     |
| `options`         | Run options as JSON, such as `{"viewport": "mobile", "timeout": 60}`                            |
| `project`         | The project's folder. Without it, the repository                                               |
| `check`           | `true` to try the repository, the logins and the instance's address, and run no test            |
| `studio-version`  | The MFTF Studio release to run with, by its tag. Without it, `v0.1.27-linux`                   |

## Settings

Anything set in Studio's settings or credentials can be given under `env` by
its name, and is used instead of what the project holds. Keep passwords and
keys in the repository's secrets.

The first run downloads Magento's code and keeps it for the next ones, except
your own in a public repository, where others could read what is kept. It runs on
GitHub's Ubuntu machines.
