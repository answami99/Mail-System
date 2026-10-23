# Pause and resume automatic email checks

Use the admin-only controls in **@RajasthanMail_bot**. Send `/menu` if the old keyboard remains.

- **⏹ Stop all monitoring** (`/stop_monitoring`) stops mailbox checks and holds email notification delivery for everyone. Saved accounts, credentials and queues are kept. A request or notification already in flight may still finish.
- **▶️ Start monitoring** (`/start_monitoring`) enables the mail workflows and immediately requests a check of every connected, active mailbox, even outside normal hours. Routine checks then continue daily from 09:30 to 18:00 IST. Shared mailboxes are checked once; personal notification pauses remain unchanged.
- **⚙️ Monitoring** (`/monitoring`) shows whether monitoring is on or stopped and whether GitHub accepted the startup check. Use **Retry startup check** if dispatch failed. Actual completion appears under **Last checks**; GitHub may queue a requested run.

Only the configured host Telegram account can use these controls. Other users cannot trigger them by typing commands or replaying button data. Previously access-failed mailboxes get one controlled recovery attempt on restart; another failure pauses that mailbox again.

Current maintenance state, 23 October 2026: monitoring remains **stopped** until the host taps Start. Cloudflare timers stay installed and skip GitHub dispatch while the global switch is off. The three mail workflows may remain disabled until Start enables them. No restart date is set.

The manual controls below are a backup if Telegram or the backend is unavailable. Normally you only need the Telegram buttons.

## Manual backup: pause

1. Open each GitHub workflow below. Choose the **⋯ menu** (**Workflow options** or **More workflow actions**) → **Disable workflow**, then confirm:
   - [Check email inboxes](https://github.com/answami99/Mail-System/actions/workflows/poll.yml): regular checks, including the GitHub fallback schedule.
   - [First connection check](https://github.com/answami99/Mail-System/actions/workflows/initial.yml): checks requested when someone connects or changes credentials.
   - [Deliver new mail events](https://github.com/answami99/Mail-System/actions/workflows/push.yml): checks requested by Exchange callbacks.
2. Open [Cloudflare Worker settings](https://dash.cloudflare.com/c7ff745b250f31836a109c7c78900347/workers/services/view/private-email-bot/production/settings). Under **Trigger events → Cron triggers**, remove the two schedule entries using the Delete icons beside those entries, then click the bottom **Save** button. This removes only the timer configuration; keep the Worker and its bindings/secrets.
3. If GitHub shows a mailbox-check run still queued or running, open that run and choose **Cancel workflow**. Disabling a workflow does not cancel a run that has already started.

After any manual timer removal, restore both cron entries before relying on Telegram Start for future scheduled checks.

## Manual backup: restore the timers

1. Once the Rajasthan mail service is working, use Telegram Start. If it reports a GitHub enable error, open the same three workflow links and click **Enable workflow**, then retry Start in Telegram. Enabling GitHub workflows alone does not override the global switch.
2. Open the Cloudflare settings link. Under **Trigger events → Cron triggers**, click **Add**, select **Cron expression**, paste the first expression below and add it. Repeat for the second expression. Click the bottom **Save** button if an Unsaved changes bar is shown.

   ```text
   */10 4-11 * * *
   0,10,20,30 12 * * *
   ```

   Cloudflare uses UTC. Together, these restore checks every ten minutes, daily from **09:30 through 18:00 IST**. Keep both entries, with the spaces as shown.
3. Reload the settings page to confirm both entries remain. In the bot, open **Last checks** after the next scheduled check to confirm the mailbox actually succeeded. A trigger being accepted is separate from a completed inbox scan.
4. If an individual mailbox still says **Paused** because it previously failed repeatedly, open its host management details and tap **Resume checks** after the service is working. Global trigger restoration does not clear an existing mailbox safety pause.

The bot's **Pause notifications** button affects only delivery to that Telegram account. It does not stop shared mailbox polling or the global timers.

The original schedule is retained in the repository configuration for restoration. A future deployment that applies its cron configuration may restore those timers, so keep this maintenance pause in mind when deploying.

## Verification images

- [GitHub regular checker disabled](auto-checks-paused-github.png)
- [GitHub event checker disabled](event-checks-paused-github.png)
- [Cloudflare timers removed](cloudflare-triggers-paused.png)
