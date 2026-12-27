# Sustainability and business

How this project could pay for itself one day, without taking anything away from the
people who use it. **This is a set of ideas, not a plan.** Nothing here is
implemented, offered, or decided.

> Build a valuable open-source product first. Monetize additional value, not
> artificial limitations.

## What will not change

- The app stays free and complete under the [GPL, version 3 or later](../../LICENSE).
- No feature is removed, limited, or delayed to sell it.
- No license keys, accounts, or telemetry.
- Paid work that improves the app goes into the public repository.
- Money does not buy a place on the roadmap that others cannot see.

The GPL also means that anybody else may sell services around the app, or the app
itself with its source. We accept that.
What we can offer is that we know it best.

## What it costs today

| Cost | Size |
| --- | --- |
| The maintainer's time | By far the biggest |
| Certificates to sign the macOS and Windows installers | A yearly fee each; not bought yet |
| A domain | Small |
| Hosting, CI, downloads | None: GitHub, free for public repositories |

So the first goal is modest: **pay for the certificates and the domain.** That removes
the warning that stops new users, and it is a clear thing to ask for.

## The options

Every rating is an estimate without evidence from customers.
**Effort** is the work to build it, **upkeep** the work that never ends.

### Support from the community

| Option | Value for users | Effort | Running cost | Local-first | Community | Income | Upkeep |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **GitHub Sponsors** | Signed installers, more time | Low | None | No effect | Good, if the use is public | Low | Low |
| **Donations elsewhere** | The same | Low | Fees | No effect | Good | Low | Low |
| **A company as sponsor** | The same, and trust | Medium | None | No effect | Good, with clear limits | Low to medium | Medium |

GitHub Sponsors works only for people in [supported
regions](https://docs.github.com/en/sponsors/getting-started-with-github-sponsors/about-github-sponsors).
Check that, and the tax rules, before you add a button.

### Services

| Option | Value for users | Effort | Running cost | Local-first | Community | Income | Upkeep |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Introduction for a company** | Leads start well | Low | Time | No effect | Neutral | Medium | Low |
| **Training for new team leads** | High: better leading, with or without the app | Medium | Time | No effect | Good, if the material is public | Medium | Medium |
| **Paid integrations** | Their tracker works | High | Test systems | No effect | Good, when it is published | Medium | **High** |
| **Moving data from other tools** | A quicker start | Medium | Time | No effect | Good | Low | Medium |
| **Support contract** | A guaranteed answer | Low | **Being available** | No effect | Risky: free users must not wait longer | Medium | High |

Services need no change in the product, so they can be tested with one customer and
stopped again. But they sell hours, and one maintainer has few.

### Products

| Option | Value for users | Effort | Running cost | Local-first | Community | Income | Upkeep |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Hosted relay for sync** | Sync works on difficult networks | Medium | Servers | Fits: it sees only encrypted data | Good, if everybody can run their own | Low | Medium |
| **Hosted backup** | Safety without effort | High | Servers, liability | Possible, if encrypted on the device | Neutral | Low to medium | High |
| **Installation and rules for companies** | IT departments can allow the app | Medium | Low | Fits | Neutral | Medium | Medium |
| **Reports for a whole organization** | Managers see several teams | High | High | **Conflict:** private notes would leave the lead's computer | **Risky:** close to surveillance | Unknown | High |
| **SSO and central administration** | Companies ask for it by habit | High | High | **Conflict:** there is no server and one user | Neutral | Unknown | High |
| **Help from AI** | Less writing | Medium | None: users bring their own account | Fits only with consent; it exists today in this form | Mixed | Low | Medium |

## What we think now

1. **Start with sponsorship** when there are regular users, for one named goal: signed
   installers.
2. **Try one service with one company** that asks for it. Not before.
3. **Of the products, the relay fits best.** It solves a real problem, sees no content,
   and people can run their own.
4. **SSO and reports for an organization do not fit** the app as it is. They need a
   server and change who the app is for. A lead who fears that a manager reads the
   notes stops writing honest ones.

"Companies pay for enterprise features" is an assumption. Nobody has asked us yet.

## What has to be true first

| Before | We need |
| --- | --- |
| A sponsor button | 15 people who use it every week, and a public list of what the money is for |
| A paid service | A company that asks by itself, and a second person who can answer |
| A paid product | Five interviews in which people describe the problem without being asked, and at least two who agree to pay before it is built |

Ask in those talks: What have you tried? What does the problem cost you? Who would
have to approve it? **"I would pay for that" is not evidence. An order is.**

## Risks

- **Two masters.** Paying customers want other things than the community. The answer is
  a public roadmap.
- **Trust.** Privacy is the reason to choose the app. One step toward telemetry or
  locked features would destroy it.
- **One person.** Customers need somebody who answers in the holidays. Find a second
  maintainer before you sign anything.
- **The name.** Do not spend money on a brand that is not checked:
  [risks](COMPETITIVE_ANALYSIS.md#risks).

Look at this page again after the first 90 days, with the numbers in
[Growth metrics](GROWTH_METRICS.md).
