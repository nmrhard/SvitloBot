# svitloBot

Node.js бот для Telegram, який:
- приймає webhook події статусу світла (`online` / `offline`);
- надсилає повідомлення про зміну статусу;
- автоматично перевіряє графік відключень для `GPV5.1` та надсилає PNG у окремий тред.

## Технології

- Node.js
- Fastify
- Sequelize
- PostgreSQL
- Vitest

## Швидкий старт

1. Встановити залежності:
   - `npm install`
2. Заповнити `.env`.
3. Запустити:
   - `npm start`

## Скрипти

- `npm start` — запуск сервера
- `npm test` — запуск тестів

## Структура

- `src/app.js` — старт застосунку
- `src/routes/` — HTTP маршрути
- `src/controllers/` — контролери
- `src/services/` — бізнес-логіка (Telegram, scheduler, status)
- `src/models/` — Sequelize моделі
- `src/utils/` — утиліти

## API

### Health

- `GET /`
- відповідь: `{ "message": "Request received" }`

### Monitor webhook

- `POST /`
- секрет `MONITOR_WEBHOOK_SECRET`: заголовок `x-webhook-secret` або query `?secret=` (для провайдерів без кастомних заголовків). Без секрету — `401`, якщо env не задано — `503`.
- body:
  - `monitor_status`: `online` або `offline`
  - `timestamp`: Unix timestamp (секунди)

При валідному запиті:
- обчислюється тривалість попереднього стану;
- надсилається повідомлення в Telegram;
- зберігається новий стан у БД.

### Планове ввімкнення / вимкнення

Береться з того ж графіка, що й щоденні перевірки (`DAILY_JSON_URL`, група `DAILY_GROUP_KEY`):
- при вимкненні: `🗓 Планове включення` — кінець запланованого відключення. Додається лише якщо відключення є в графіку (з допуском 60 хв до початку, бо часто вимикають раніше графіка; пізніше — без обмежень);
- при ввімкненні: `🗓 Планове відключення` — початок наступного запланованого відключення. Якщо світло дали раніше за графік (під час планового відключення), показується наступне відключення після нього — без обмежень за часом;
- враховуються тільки точні відключення (`no`, `first`, `second`), «можливі» (`maybe`, `mfirst`, `msecond`) ігноруються;
- графік кешується на 5 хв; якщо оновлення не вдалося, використовується останній збережений;
- якщо графіка немає, він недоступний (таймаут 2 с) або час виходить за межі відомих днів — рядок не додається.

### Причина відключення (ДТЕК)

Якщо задані `GITHUB_DISPATCH_TOKEN` і `GITHUB_REPO`, до повідомлення про **зникнення** світла пізніше дописується причина з сайту ДТЕК:

1. Повідомлення про відключення надсилається одразу; бот зберігає його `message_id` в `outage_reason_lookup` і запускає workflow `outage-reason.yml` через `repository_dispatch`.
2. Workflow (`scraper/`, Playwright — сайт ДТЕК за Incapsula) отримує `sub_type` для адреси і шле `POST /internal/outage-reason` (`x-api-key`).
3. Якщо причина є — бот редагує повідомлення (`editMessageText`), додаючи рядок `⚠️ Причина: …`. Якщо ДТЕК її ще не опублікував — workflow перезапускається кожні `OUTAGE_REASON_CHECK_INTERVAL_MINUTES` (10 хв).

Перевірки зупиняються, коли причину знайдено, світло повернулося або минуло `OUTAGE_REASON_MAX_WAIT_MINUTES` (60 хв). Повідомлення про увімкнення не змінюється. Редагування не надсилає нового сповіщення в Telegram.

GitHub Secrets для workflow:

| Secret | Опис |
| --- | --- |
| `DTEK_REGION` | `k` — Київ, `kr` — Київська обл., `dn`, `o`, `d` |
| `DTEK_CITY` | Місто, як у підказці на сайті ДТЕК (для `k` — порожнє) |
| `DTEK_STREET` | Вулиця 1 в 1 з підказкою сайту (`вул. …`) |
| `DTEK_HOUSE` | Номер будинку |
| `REASON_CALLBACK_URL` | `https://<bot>/internal/outage-reason` |
| `CHECK_API_KEY` | той самий, що `INTERNAL_CHECK_API_KEY` |

`GITHUB_DISPATCH_TOKEN` — fine-grained PAT лише на цей репозиторій з правом **Contents: Read and write**.

### Internal: outage reason

- `POST /internal/outage-reason`, заголовок `x-api-key: INTERNAL_CHECK_API_KEY`
- body: `eventTime` (Unix, секунди), `status` (`found` / `no_outage` / `error`), `subType`, `startDate`, `endDate`, `error`
- відповідь: `{ "ok": true, "applied": true|false }` (`false` — причини ще немає, подія застаріла або вже оновлена)

## Telegram: треди

- `CHAT_ID` — чат
- `THREAD_ID` — тред для статусних повідомлень
- `DAILY_THREAD_ID` — окремий тред для графіків

## Логіка щоденних перевірок графіка

> 📋 Детальний опис усіх сценаріїв та таблиця покриття: [SCENARIOS.md](./SCENARIOS.md)

Scheduler працює у часовій зоні `TIMEZONE` (рекомендовано `Europe/Kyiv`):

- старт вікна перевірок: `20:00`;
- крок: кожні `30` хв;
- остання перевірка: `00:00`.

На кожній ітерації:

1. Завантажує `DAILY_JSON_URL` (`kyiv-region.json`).
2. Шукає дані на завтра для групи `DAILY_GROUP_KEY` (за замовчуванням `GPV5.1`) у `fact.data`.
3. Якщо дані вперше з'явились — надсилає PNG (`DAILY_PNG_URL`) в `DAILY_THREAD_ID`.
4. Якщо дані вже були і JSON змінився — надсилає оновлений графік з поміткою про оновлення.
5. Якщо до `00:00` даних немає — надсилає повідомлення:
   - `Графік відключень на {{date}} відсутній`

### Перевірка графіка на сьогодні

Бот також перевіряє зміни у графіку **на сьогодні**:

- Відстежує зміни у даних для поточної дати (today).
- Якщо вчора обіцяли "без відключень", а сьогодні з'явилися відключення — **надсилає попередження** з поміткою `⚠️ ЗМІНЕНО - з'явилися відключення!`
- Якщо відключення скасували (всі години стали `yes`) — надсилає повідомлення про скасування.
- Якщо графік на сьогодні вчора ввечері вже надсилався як «на завтра», опівночі дубль не приходить. Якщо ж про цю дату бот ще не повідомляв (наприклад, стан у БД очищено), надсилається `Графік відключень на DD.MM.YYYY`.

## Приклад `.env`

```env
API_TOKEN=your_telegram_bot_token
DATABASE_URL=postgresql://user:password@host:5432/db

CHAT_ID=-100xxxxxxxxxx
THREAD_ID=2
DAILY_THREAD_ID=114

TIMEZONE=Europe/Kyiv

DAILY_JSON_URL=https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/kyiv-region.json
DAILY_GROUP_KEY=GPV5.1
DAILY_PNG_URL=https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/images/kyiv-region/gpv-5-1-emergency.png

DAILY_CHECK_START_HOUR=20
DAILY_CHECK_START_MINUTE=0
DAILY_CHECK_END_HOUR=0
DAILY_CHECK_END_MINUTE=0
DAILY_CHECK_INTERVAL_MINUTES=30

MONITOR_WEBHOOK_SECRET=long_random_string

# Причина відключення з сайту ДТЕК (вимкнено, якщо не задано)
GITHUB_DISPATCH_TOKEN=github_pat_xxx
GITHUB_REPO=nmrhard/SvitloBot
OUTAGE_REASON_CHECK_INTERVAL_MINUTES=10
OUTAGE_REASON_MAX_WAIT_MINUTES=60
# Домени UI через кому; поза production за замовчуванням http://localhost:4321
CORS_ORIGINS=https://your-ui.netlify.app
```

## Нотатки

- Scheduler запускається разом із застосунком.
- Для застосування змін у `.env` потрібен перезапуск процесу.
