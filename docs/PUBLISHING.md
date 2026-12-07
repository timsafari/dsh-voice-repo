# Публикация в библиотеку плагинов (Discover)

«Библиотека плагинов» DeepSeek Harness (вкладка **Discover** на странице Plugins) —
это настраиваемые **рыночные индексы**: JSON-документы формата 1 по https-адресу.
Этот файл — как публиковать и обновлять этот плагин в собственном индексе.

Официальный каталог DeepSeek (`@deepseek-ai/…`) курируется самой DeepSeek; сторонние
плагины распространяются через индексы, которые каждый пользователь добавляет в
Настройки → Plugins → Discover.

## Файлы

- `plugin-market.json` — индекс: имя, локализованные описания, иконка, версия и
  **git-пин** (`url` репозитория + 40-символьный SHA коммита).
- Проверка формата: индекс валидируется парсером
  `@deepseek-ai/dsh-plugin-market-index` (в DSH он же проверяет при каждом скачивании).

## Разовая публикация

1. Создай **публичный** репозиторий на GitHub (например `dsh-whisper-voice`).
   Публичность обязательна: индекс скачивается plain-`fetch` без авторизации.
2. Запушь репозиторий:

   ```bash
   git remote add origin https://github.com/<user>/<repo>.git
   git push -u origin main
   ```

3. Впиши адрес репозитория в `plugin-market.json`
   (`plugins[0].versions[0].source.url` и `plugins[0].repository.url`):
   `https://github.com/<user>/<repo>` — без `.git`, без query/fragment.
4. Закоммить индекс и запушь:

   ```bash
   git add plugin-market.json && git commit -m "Publish plugin market index" && git push
   ```

5. Индекс доступен по адресу
   `https://raw.githubusercontent.com/<user>/<repo>/main/plugin-market.json`.
6. В DSH: **Settings → Plugins → Discover → Add index** — вставь этот адрес
   (или добавь его в конфиг строки `dsh-plugin-market` профиля). Плагин появится
   в списке с кнопкой Install.

## Выпуск новой версии

1. Подними `version` в `package.json`, пересобери `pnpm run build`, проверь `pnpm test`.
2. Закоммить и запушь; запомни новый SHA: `git rev-parse HEAD`.
3. Добавь в `plugin-market.json` новый элемент в `versions` (список по убыванию
   SemVer; `publishTimestamp` — время коммита в секундах) с новым SHA.
4. Запушь. У пользователей индекс обновится по TTL кеша (10 минут) и появится
   кнопка Update у установленного плагина.

## Правила формата, которые нарушать нельзя

- `source.url` — канонический https-URL репозитория с owner и проектом, без
  учётных данных, query и fragment.
- `source.commit` — строго 40 hex-символов, существующий коммит в этом репозитории.
- `versions` — непустой, отсортирован по убыванию SemVer.
- `engines.dsh` — SemVer-диапазон проверенных версий DSH (сейчас `0.2.2-rc.5`).
- `icon` — data:URL или абсолютный/относительный (от индекса) URL картинки.
