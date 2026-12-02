# Security Policy

## Supported versions

Security fixes are applied to the latest minor release on `main`. Please upgrade before reporting an issue you found on an
older version.

| Version | Supported |
| ------- | --------- |
| 1.1.x   | Yes       |
| < 1.1   | No        |

## Reporting a vulnerability

**Do not open a public issue.** Report privately by either:

- Using GitHub's [private vulnerability reporting](https://github.com/iambhvsh/scroxy/security/advisories/new), or
- Emailing [iambhvsh@proton.me](mailto:iambhvsh@proton.me).

Please include what you found, steps to reproduce (or a proof of concept), the affected version or commit, and the
impact you believe it has. Include the `X-Request-Id` from a response if the issue involves a live deployment.

## What to expect

These are targets for a volunteer-maintained project, not contractual guarantees:

| Step                                   | Target         |
| -------------------------------------- | -------------- |
| Acknowledge your report                | within 3 days  |
| Initial assessment and severity        | within 7 days  |
| Fix or mitigation for confirmed issues | within 30 days |

You will be kept informed, and credited in the release notes unless you prefer otherwise. Fixes are published together with
an advisory and a `CHANGELOG.md` entry.

## Scope

In scope: the Worker code in this repository, its default configuration, and its documentation. Out of scope: Cloudflare
platform vulnerabilities (report those to Cloudflare), vulnerabilities requiring a compromised secret, volumetric denial of
service, and findings that apply only to a deployment's own custom changes.

See the [threat model](docs/threat-model.md) for known and accepted risks.

## Safe harbour

Good-faith research that follows this policy, avoids privacy violations and service disruption, and targets only your own
deployment will not be pursued legally.
