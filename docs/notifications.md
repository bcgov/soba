# Notification emails

How SOBA builds and sends notification emails, and what every email must follow. People receiving
them know the product as CHEFS, so every email says CHEFS.

## How a send works

Every email is sent by a job; see [Sending from a job](#sending-from-a-job). The job sends through
`sendEachAddress`, which calls `notificationService.sendEmail(context, email)`
(`backend/src/features/notifications/service.ts`) once per address. The service checks the
`notifications` feature, calls the active notification plugin and writes one `notification_audit`
row per call, with the job's id. It never throws: the outcome comes back in the result.
`NOTIFICATION_DEFAULT_CODE` picks the plugin: `notification-noop` by default, `notify-v1` where
Notify is set up; see the [Notify v1 README](../backend/src/plugins/notify-v1/README.md) for its
settings.

Notify takes a finished subject and one body, typed `text` or `html`. SOBA renders every email
itself; there are no provider templates. What Notify does with the body:

- It puts the body into its own HTML page, behind a Government of British Columbia header: a logo
  (a remote image) and a grey rule, 600px wide. A `text` body gets the same treatment, so every
  email reaches people as HTML.
- The message has one `text/html` part in UTF-8 and no plain-text alternative. A reader whose
  client shows mail as plain text sees the words of a link but may not see its address.
- Subjects with accents and dashes arrive intact.
- It adds no footer.

Notify's test service delivers only to the addresses on its safelist.

## The email kit

`backend/src/core/integrations/notification/email/` builds every email. It has two layers: the
layout frames any email, and a block for each kind of email fills it.

| file                 | role                                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `html.ts`            | `markup`, a template tag that escapes every value unless it is markup the tag built, and `SafeHtml`, which nothing else can make. A look-alike object or `true` throws                                              |
| `language.ts`        | `EmailLanguage` (`en`, `fr`), `EmailLanguages` (adds `both`) and `DEFAULT_EMAIL_LANGUAGE`                                                                                                                           |
| `layout.ts`          | `renderEmail(parts, languages)`: the container, the order of `both`, "(Le français suit)", the divider, the footer and a one-line subject. Also `heading`, `paragraph`, `link`, `languageSection`, `withLineBreaks` |
| `submissionEmail.ts` | the block for an email about a submission: `defineSubmissionEmail` and `renderSubmissionEmail`                                                                                                                      |

The tag is named `markup`, not `html`: Prettier reformats the contents of any template tagged
`html`, which would change the emails.

Links in emails come from `backend/src/core/appLinks.ts`, which any feature uses for links into the
designer and forms apps. Its helpers are the only makers of `SafeUrl`, and `assertAppLinkBases`
stops startup when `DESIGNER_APP_URL` or `FORMS_APP_URL` is set but unusable.

The layout knows nothing about submissions. An email about something else, such as a form reminder
or a finished export, gets its own small block on the layout. It does not stretch the submission
block or fake a Confirmation ID.

## Templates

A template holds words only, in English and French; the type requires both. It never writes markup.
An email about a submission supplies, for each language, a subject and one sentence, as functions of
the form name, and link text. When its words need one more fact, such as the time a link stops
working, a function takes that fact and returns the template, as
`backend/src/plugins/post-submission-email-package/email.ts` does:

```ts
export const ASSIGNED_EMAIL = defineSubmissionEmail({
  en: {
    subject: ({ form }) => `${form} Submission Assignment`,
    sentence: ({ form }) =>
      `You have been assigned to a ${form} submission. Please sign in to review it.`,
    linkText: "View this submission",
  },
  fr: {
    subject: ({ form }) => `Attribution de soumission : ${form}`,
    sentence: ({ form }) =>
      `Une soumission pour ${form} vous a été attribuée. Veuillez vous connecter pour l’examiner.`,
    linkText: "Voir cette soumission",
  },
});
```

The sender renders it with the facts and the language:

```ts
const content = renderSubmissionEmail(
  ASSIGNED_EMAIL,
  {
    formName: facts.formName,
    confirmationCode: facts.confirmationCode,
    link: (language) =>
      designerSubmissionUrl(
        env.getDesignerAppUrl(),
        language,
        facts.formId,
        submissionId,
      ),
    comment, // only when the reviewer attached it to the email
  },
  DEFAULT_EMAIL_LANGUAGE,
);
```

For each language, the submission block renders the Confirmation ID in bold, the sentence and the
link. A template may add a `title`, rendered as a heading above the Confirmation ID, and a
`linksIntro`, a line before the links that is left out when the email has no link. An email may
also name a second link, with `secondLinkText` in its template and `secondLink` in its facts, such
as a signed-in submitter's past submissions; the block renders it after the first, and leaves it
out when either is missing. After every language's section it adds the reviewer's comment, once,
under "Comments:", "Commentaires :", or "Comments: / Commentaires :" in an email in both. The
subject ends with the Confirmation ID, as ` (code)`, so mail clients do not thread every email
about one form into a single conversation.

- **Form names** go through `cleanName` before a template sees them: no control or format
  characters, no links, one line, at most 200 characters.
- **Subjects** are plain text, never HTML. The layout puts the finished subject on one line.
- **Comments** are shown as typed: escaped, with their line breaks kept. Nothing is removed from
  them, so a mail client may still turn a URL in one into a link.
- **Links** are `SafeUrl`s, made only by the link helpers. They require `https`, allowing `http`
  only on localhost; they refuse credentials, a query or a fragment; they are built from the parsed
  base, so stray whitespace in a setting never reaches a link; and they encode each path segment.
  A link is built when the email renders, once for each language, so each language links
  under its own path. With no base URL set, the email has no link, except the submission package
  email, which is not sent without one.

Templates live beside the feature that sends them, such as
`backend/src/features/submission-review/statusEmailTemplates.ts` and the notice in
`backend/src/plugins/post-submission-email-addresses/notice.ts`.

## Language

Every template has English and French, and every send says which to use: `en`, `fr` or `both`.
SOBA does not record recipients' languages, so every email goes out in `DEFAULT_EMAIL_LANGUAGE`,
which is `both`.

An email in both languages is one message: "(Le français suit)" first, the English section, a
divider, the French section, the comment once, then one footer with each language's sentence on its
own line. Each section and each footer sentence carries its `lang` attribute; the comment claims no
language. The subject is `English subject / French subject (code)`.

French copy is reviewed by a fluent French speaker before it merges.

## Content

- **What an email carries:** the Confirmation ID, the form name, the reviewer's comment when one is
  attached, a link, and the time that link stops working when it does. Never submitted answers or
  other personal data.
- **Submitter email copies:** contain the form name and Confirmation ID, with submission links
  determined by the requester's sign-in status and the form's public URL sharing setting. Signed-in
  requesters receive a submission link. Anonymous requesters on public forms receive one only when
  `allowSubmissionUrlSharing` is enabled. A past submissions link is included only for signed-in
  requesters on non-public forms. Submission answers are never included.
- **One email per address,** so no recipient sees another's address.
- **No email to the person who made the change.** Assigning a submission to yourself sends nothing,
  and whoever made the change is left out of the submitters an email goes to, even a reviewer who
  is also a submitter. A submitter sending their own submission back to revise emails no one.
- **Words:** CHEFS, "sign in" (never "login") and "Confirmation ID" ("ID de confirmation", as the
  app's French screens say). Links say what they open, such
  as "View this submission"; the URL itself is not printed.
- **Where links go:** staff links open the designer; submitter links open the forms app.
- **Markup:** inline styles only, with text that meets WCAG AA contrast. Links have an explicit
  colour and an underline. Layout tables have `role="presentation"`. No images.
- **Shape:** a fragment, with no `<html>` or `<body>`, in one container of `max-width: 600px` to
  line up with Notify's header. No header or logo of our own, since Notify adds one; the footer is
  ours.

## Sending from a job

Code that causes an email never calls Notify, and never queues the email itself. It records an
event: a job queued in the transaction that saves what happened. When the event job runs, its
fan-out queues one job for each reaction recorded with the event, and the email is one of those
reactions. The event commits or rolls back with the change, and its jobs retry while Notify is slow
or down. A failed email never undoes the change that caused it. Every review status change records
its event; a submit records one only where post-submission actions are available.

A submitter asking for a copy of their confirmation changes nothing else, so the request is its own
record: one transaction saves a `submitter_email_copy_request` row, with the address they typed,
and queues the `submission.email-copy` job that names it (`features/submitter-email-copy`). The job's
params hold the request id only, so the address stays out of job rows. Request rows keep the
address with no expiry, as `notification_audit` rows keep recipients.

The confirmation screen feature (`confirmation-screen`) controls five form settings: `showConfirmationId`,
`showSubmissionAnswers`, `allowSubmitterEmailCopy`, `allowSubmitterPrint`, and `allowSubmissionUrlSharing`.
These settings no longer have individual feature flags.

The `allowSubmitterEmailCopy` setting allows submitters to request an email containing the form name,
Confirmation ID, and applicable submission links. Copies are sent only while the `notifications`
feature is enabled.

Every email-copy request needs a valid, unexpired `X-Submission-Token` for the submission and
requesting actor, including requests from signed-in participants. Sign-in, a participant grant or
URL sharing does not replace the token. A missing, invalid or expired token returns 404 and queues
no email. The confirmation page sends the token saved for that submission in the tab's session
storage; the token is not included in emailed links. If it expires while the page is open, using
Email receipt reports that the confirmation page has expired.

A signed in requester receives a link to their submission. On a non-public form, they also receive
a link to their past submissions. An anonymous requester on a public form receives a submission
link only when `allowSubmissionUrlSharing` is enabled for that form.

Public submission URL sharing allows anyone with the URL to view a completed submission. Email
copies never contain submitted answers.

| event                       | recorded by                                          | its reactions                                                                                                                          |
| --------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `submission.submitted`      | a submit (`submissionService`)                       | the post-submission actions the form has on, such as "Email a notice" (`features/post-submission`)                                     |
| `submission.status-changed` | a review status change (`updateStatus`, `reviseOwn`) | the entries in `STATUS_REACTIONS` that the change calls for (`features/submission-review/statusReactions.ts`): today, the status email |

- **One event job per event,** with its type named `<resource>.<event>`. Its dedupe key is
  `<type>:<event id>`, so a retried request records nothing new. After the commit, `nudgeJobs` wakes
  the pool, so the reactions run within seconds. Dev-data seeding records no events.
- **Reactions are recorded with the event.** Which ones are available here, such as whether
  notifications are on, is checked before the transaction. Which ones the event calls for is
  decided inside it, and the event's `params.actions` records them, so later settings changes don't
  alter them. The Jobs tabs show them as "Actions recorded". A new reaction to an existing event is
  a new entry in that event's list; the code that records the event does not change.
- **The fan-out queues the reactions.** The transaction that records the event's job as succeeded
  marks its children queued and inserts one job per recorded reaction, with dedupe key
  `<reaction type>:<event id>`, the event as parent and the event's creator as its own. Once the
  children are queued, the event can't be run again; their jobs can. A stop asked for before then
  ends the event cancelled with nothing queued, and a reaction the database refuses ends it dead.
  When the submission, its form or its workspace is already gone, the event ends cancelled with that
  reason and queues nothing.
- **Params hold ids and choices, never content.** A status-changed event's params are
  `{ statusChangeId, actions }`, and its status email's are
  `{ statusChangeId, options: { attachComment } }`: a reaction's job keeps its recorded options
  under `options`, as an action's job does, so the admin Jobs tab lists them. The reaction reads the
  recipients and the comment when it runs, so addresses and comments stay out of job rows and their
  backups. The Jobs tabs count such a job's sent and refused addresses from its audit rows; how
  many it has in all, and how many are left, aren't known until it has run.
- **The reaction checks the event still applies.** A status email ends cancelled once the
  submission, its form or its workspace is gone, or when the submission's status has moved on since
  the change, so a late retry or a re-run never sends an out-of-date email.
- **Retry or stop:**

  | the job                       | when                                                                                                                                                                 |
  | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | throws, so it retries         | the provider fails without refusing the address, or times out; an audit row could not be written                                                                     |
  | waits for the daily reset     | the day's sends reached `NOTIFICATION_DAILY_LIMIT`; the job is deferred to the next midnight, without using an attempt                                               |
  | waits for a pause             | the provider answered 429, or a pause after one is in force (see the provider's limit below); without using an attempt                                               |
  | ends cancelled, with a reason | notifications or another feature the job requires are off; the event no longer applies; no one is left to send to; a recipient cannot be resolved, such as an assignee who can no longer review the form |

  Cancel reasons show in the Jobs tabs, so they name no address, comment or form name.

- **One send step,** `sendEachAddress` (`backend/src/core/integrations/notification/sendEachAddress.ts`):
  1. Puts each address in lower case and drops duplicates.
  2. Counts an address no provider would take as refused, without sending to it.
  3. Skips the addresses this job already handled. With none left it stops, unless none was ever
     sent (step 6).
  4. Checks that notifications are on.
  5. Sends to one address at a time. Before each send it checks the job's `requiredFeatures`, and
     the job ends cancelled when one is off. It then checks that the environment may still
     send today and that no pause after the provider's limit is in force; otherwise the job waits
     for the daily reset or the end of the pause, and goes on from that address. A refused address
     (400 or 422) is recorded and skipped. A send refused at the provider's limit (429) is recorded
     as `limited`, which starts or lengthens the pause, and the job waits for it to end. Any other
     failure throws.
  6. Ends cancelled when no email on the list has been sent, on this attempt or an earlier one:
     every address was refused.
- **Attribution.** `jobNotifications(job, actorId)` binds the service to the job; `actorId` is a
  function that gives the user each send is attributed to. A send is attributed to the person whose
  action caused it. Running an email's job again attributes its sends to whoever ran it; running an
  event again does not, since the jobs it queues keep the event's creator. An action a form is
  configured with, such as the notice, sends as the system user.
- **The daily limit.** The environment sends up to `NOTIFICATION_DAILY_LIMIT` emails a day (3000
  when unset, under Notify's 100,000 a month over 31 days; 100 in PR environments), counted from
  midnight in `NOTIFICATION_DAILY_RESET_TIME_ZONE` (`America/Vancouver` when unset) over every email
  job's sends the provider accepted or refused, by the database clock. Past it, a job sends what
  fits and the rest wait for the next day; the limit drops no email, though a job that no longer
  applies when it wakes ends cancelled. Each send reads the day's count from the database first, so
  every backend pod shares it. The read and the send are separate steps, so sends in flight together
  can each take the last of the room. Every email job runs in the light pool, so a day that reaches
  the limit can end past it by up to the backend's pods times `JOB_LIGHT_CONCURRENCY`. The limit
  stays at least that far under 3225, Notify's 100,000 over 31 days: prod's 3200 allows 6 pods of 4,
  so 3224 at most.
- **The provider's limit.** Notify answers 429 at a sending limit, a rate or its monthly quota. A
  429 pauses every email job, and only email jobs, for a minute after it; each further 429 before
  Notify accepts an email doubles the pause, up to an hour. 429s in the same clock minute, as from
  sends in flight together, count once, and sends count in the order they started. The daily limit
  keeps the environment under the monthly quota.
- **Copy request limits.** A submitter's copy, sent to an address they type, is also checked when
  they ask: per submission, address, form, workspace and environment, counted from its own
  requests, and refused with 429 `email_copy_limit_reached` (`SUBMITTER_EMAIL_COPY_*_HOURLY_LIMIT`).

## Emails today

| email                   | sent to                                                    | link                                                                                                                                                                                                              | sent by                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| New submission (notice) | the addresses a form's "Email a notice" action lists       | the submission in the designer                                                                                                                                                                                    | the action's job, queued by the `submission.submitted` fan-out (`plugins/post-submission-email-addresses`), as the system user                       |
| Submission package      | the addresses a form's "Submit to Email" action lists      | the package's download page in the designer, until the package expires or its feature is off for the form                                                                                                         | the action's `email` step, after its build step stores the package (`plugins/post-submission-email-package`), as the system user                     |
| Assigned                | the reviewer the submission is assigned to                 | the submission in the designer                                                                                                                                                                                    | a `submission.status-email` job, queued by the `submission.status-changed` fan-out (`features/submission-review/statusEmailJob.ts`), as the reviewer |
| Revision requested      | the submission's owner and active collaborators            | the submission's `submit` page in the forms app                                                                                                                                                                   | a `submission.status-email` job, as the reviewer; none when a submitter sends their own submission back                                              |
| Review complete         | the submission's owner and active collaborators            | the submission in the forms app                                                                                                                                                                                   | a `submission.status-email` job, as the reviewer                                                                                                     |
| Submitter's copy        | the address the submitter typed on the confirmation screen | the submission in the forms app for signed-in requesters, or anonymous requesters on public forms when `allowSubmissionUrlSharing` is enabled; past submissions only for signed-in requesters on non-public forms | a `submission.email-copy` job, while queued with the request (`features/submitter-email-copy`), as the requester                                     |

The submission package email goes out once per address, on a submission's first submit, after the
action's build step has stored `<form name>-<confirmation ID>.zip`. It holds the submission's
document, named `<template name>-<confirmation ID>.pdf` after the name staff gave its template, and
the files uploaded with it as `attachments/<n>-<original name>`. An upload over the per-file limit,
or one deleted, is left out and listed in `missing-files.txt`; the email always says that files left
out are listed in the package.
The link opens the package page, which needs sign-in and `submission_read` on the form, and the
email gives the time, in Pacific time, after which the link stops working. Each time the email step
starts, the package is kept at least `PLUGIN_POST_SUBMISSION_EMAIL_PACKAGE_RETENTION_DAYS` (7 by
default) from then. The build step ends cancelled while notifications are off, and waits while no
email room is left today or the provider has paused sends; it does not check `DESIGNER_APP_URL`.
The email step ends dead, sending nothing, when `DESIGNER_APP_URL` is not set or the package is
gone.

## Adding an email

1. Choose the block. An email about a submission uses `defineSubmissionEmail`; anything else gets a
   block of its own on `layout.ts`.
2. Write the template beside the feature that sends it, in English and French.
3. Build its link with a link helper, or add one to `backend/src/core/appLinks.ts` if the page is new.
4. Add a `JobType` code (`backend/src/core/db/codes/index.ts`) and a job spec in
   `backend/src/core/jobs/` with its pool, `requiredFeatures` (`notifications`, and any other
   feature it can't run without), `maxAttempts`, `timeoutMs` and params schema. Keep the spec apart
   from the handler, so queuing the job does not load the handler.
5. Write the handler beside the feature. It loads the event and checks it still applies, resolves
   the recipients without the person who caused it, renders with `DEFAULT_EMAIL_LANGUAGE`, and
   calls `sendEachAddress` with `jobNotifications(job, () => Promise.resolve(actorId))` and the
   job's `checkFeatures`.
6. Register the handler in `getJobRegistry` (`backend/src/core/jobs/catalog.ts`) and name the type:
   `TYPE_NAMES` in `backend/src/core/services/jobViewService.ts` for the admin filter, and the
   constant and its `OWN_TYPE_LABELS` entry in `frontend/src/features/jobs/jobs.ts` with
   `jobs.types` in `en.json` and `fr.json`. Add it to `submissionJobTypes()` if it belongs to a
   submission.
7. Hang it off its event as a reaction. For an existing event, add an entry to the event's list,
   such as `STATUS_REACTIONS`, with its job spec, whether it can run here, and the rule that decides
   which events call for it and the options to record. For a new kind of event, add the event the
   way `submission.submitted` and `submission.status-changed` are built:
   - a `JobType` code and a spec
   - an enqueue function in `backend/src/core/jobs/enqueue.ts`, run in the transaction that saves
     the event, which records the reactions
   - `nudgeJobs` after the commit
   - a fan-out registered in the catalog, which queues the reactions with `queueOnSuccess`, so
     neither the server nor the page offers to run the event again once it has
   - its names in the Jobs tabs
8. Test it: the full English body, a French subject and body, the reaction's rule, the handler's
   recipients, cancel reasons and attribution, and that the event records the reaction once. Unit
   tests use no real database.
9. Send it to a safelisted mailbox through Notify test and look at it before it merges. Get the
   French reviewed.
