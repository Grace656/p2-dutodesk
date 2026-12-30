# StaffDesk · Plus Two High School, Bushenyi

Staff duty rota, term planner, team chat and message alerts. Motto: Combine Efforts.

This is a static website (no build step). Sign-in, data, alerts and password resets run on Supabase.

## Put it online
1. Create a **private** GitHub repository and upload every file in this folder to its root (not inside a sub-folder).
2. In Vercel: Add New Project, import the repository, Framework Preset "Other", then Deploy.

## Files
- `index.html`, `app.js`, `splash.js`, `timetable.js`, `lessons.js`, `styles.css`, `data.js`, `theme.js`, `boot.js`: the app.
- `sw.js`, `manifest.json`: installing on the phone, offline shell and message alerts.
- `vercel.json`: security headers, including the Content-Security-Policy.
- `supabase/migrations/20261229210000_staff_broadcasts.sql`: staff broadcasts, read tracking, and a test-alert log. Apply after review.
- `supabase/functions/broadcast/index.ts`: admin broadcasts and “Send me a test”. Deploy as `broadcast` with `verify_jwt = true`. Copy the same VAPID secrets used by `super-action`.
- `supabase/functions/desk-alerts/index.ts`: next-lesson reminders and extra-lesson alerts. Deploy as `desk-alerts` with `verify_jwt = false`. Copy the VAPID secrets and set `CRON_SECRET`. Schedule `POST` `{ "action": "lesson_reminders" }` every 5 minutes with header `x-cron-secret`.
- `supabase-config.js`: the Supabase project address and public key. The public key is meant to be in the website. Never put the `service_role` key anywhere in this folder.
- `supabase/functions/super-action`: the Edge Function for password resets and message alerts. Secrets stay in the Supabase dashboard, not in this folder.
- `supabase/migrations`: database checks for field lengths, the staff / push RPCs, the Duty log Seen / attachment migration, the chat edit / delete migration, the team-only Duty log / password rules migration, the timetable / teacher-code migration, the optional staff avatar migration, and the lesson-reminder / extra-lesson migration (apply after review).
- `tests/`: Playwright checks with a mocked school server. Run `npm test`.
- `fonts/`: self-hosted Ubuntu, Ubuntu Mono, and Lora files, with their licences.
- `badge.jpg`, `badge-splash.webp`, `icon.png`, `icon-192.png`, `icon-512.webp`, `icon-512-maskable.webp`, `apple-touch-icon.png`, `campus.jpg`, `leadership.jpg`, `log-bg.jpg`, `favicon.ico`: pictures.

## If the website address ever changes
- Supabase, Authentication, Passkeys: set the Relying Party ID and origin to the new address (fingerprint sign-in).
- Staff open the new address, install the app again and turn message alerts on again.
