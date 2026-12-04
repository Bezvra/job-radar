# IT Job Radar — Privacy Policy

_Last updated: 5 December 2026_

IT Job Radar is a browser extension that collects job listings from Djinni and DOU, scores them against your profile and shows them in a report. It has no server of its own and no analytics: the developer receives no data from it.

## What stays on your device

-   **Your CV.** The PDF you upload in the setup wizard is read in the browser (pdf.js). The text is used once to suggest technologies, a level and spoken languages, and is then discarded. Neither the file nor its text is stored or sent anywhere.
-   **Settings.** Scoring rules, job feeds, thresholds, the city and work formats you chose, the minimum salary, the interface language and, if you set one up, your Telegram bot token and chat id. They are kept in the extension's local storage (`chrome.storage.local`) in this browser profile.
-   **Jobs.** The listings found, their scores and the statuses you set (saved, applied, hidden), also in local storage. Jobs older than 45 days are removed, except the ones you saved or applied to.

Removing the extension deletes all of it. The Backup button on the settings page saves the settings and your saved and applied jobs to a file on your computer, where you choose; it isn't uploaded anywhere.

## What the extension sends, and where

-   **djinni.co and jobs.dou.ua.** On a schedule (every few hours, as set in the settings), the extension downloads the RSS feeds you chose and, for some Djinni jobs, the job page to read the company name and whether the job is remote. When you paste a search address in the setup wizard, the feed is downloaded once to count its jobs. These are plain requests without cookies: the sites don't learn who you are, and nothing about you or your CV is included.
-   **api.lever.co, boards-api.greenhouse.io, api.ashbyhq.com, apply.workable.com and <company>.teamtailor.com**, only if you turn on «Company career sites» on the Sources tab (Chrome asks for this access then). With each refresh the extension downloads the public list of open jobs of each company on its list from the job board service the company uses (Lever, Greenhouse, Ashby, Workable or Teamtailor): one request per company, without cookies, carrying nothing about you.
-   **api.telegram.org**, only if you connect a Telegram bot. The extension sends new matching jobs (title, company, salary, score and link) to your own bot with the token you provided, reads the bot's updates once to find your chat id, and, while the browser is open, keeps reading them for presses of the buttons under each job (only presses from your own chat are acted on).

Nothing is sent to any other address.

## The page in your tab

When you click the extension's icon, it reads the page open in that tab (the job title, company and description) to score it. This happens only on your click, uses Chrome's `activeTab` permission and makes no requests to that site. The result is kept only if you click Save or Applied.

## Permissions

-   `storage`: keep your settings and jobs in this browser.
-   `unlimitedStorage`: lift Chrome's 10 MB limit on that local storage, so a long list of jobs with full descriptions doesn't stop the extension from saving new ones. It is still only on your computer, and jobs older than 45 days are still removed.
-   `alarms`: check the feeds on the schedule you set.
-   `notifications`: tell you about new matching jobs (can be turned off).
-   `activeTab` and `scripting`: read the job in your current tab when you click the icon.
-   Access to `djinni.co`, `jobs.dou.ua` and `api.telegram.org`: download the feeds and job pages, and send jobs to your Telegram bot.
-   Optional access to `api.lever.co`, `boards-api.greenhouse.io`, `api.ashbyhq.com`, `apply.workable.com` and `*.teamtailor.com`, asked for only when you turn on «Company career sites»: download those companies' lists of open jobs.

## Contact

Questions about this policy: open an issue at https://github.com/Bezvra/job-radar/issues.

---

# Політика конфіденційності

IT Job Radar — розширення для браузера, яке збирає вакансії з Djinni та DOU, оцінює їх за вашим профілем і показує у звіті. У нього немає власного сервера й аналітики: розробник не отримує від нього жодних даних.

**На вашому пристрої:** CV (PDF) читається в браузері, використовується один раз для підказок і не зберігається та нікуди не надсилається. Налаштування (правила, джерела, місто, формати, мінімальна зарплата, мова, токен Telegram-бота) і знайдені вакансії зберігаються лише в локальному сховищі розширення в цьому профілі браузера. Видалення розширення видаляє все.

**Що надсилається:** запити без cookies до djinni.co і jobs.dou.ua за розкладом (RSS-фіди та сторінки вакансій Djinni, щоб дізнатися компанію); лише якщо ви ввімкнули «Сайти компаній», запити без cookies до api.lever.co, boards-api.greenhouse.io, api.ashbyhq.com, apply.workable.com і \*.teamtailor.com за відкритими вакансіями компаній зі списку (браузер спитає дозвіл); і — лише якщо ви підключили бота — нові відповідні вакансії до вашого Telegram-бота через api.telegram.org. Більше нікуди.

**Сторінка у вкладці:** після кліку на іконку розширення читає відкриту сторінку вакансії, щоб її оцінити, без запитів до цього сайту. Результат зберігається, лише якщо ви натиснете «Зберегти» або «Подав».
