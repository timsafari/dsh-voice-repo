# Публикация плагина

Есть два канала: **npm** (основной — установка друзьями без Git и без настройки) и
**собственный market-индекс** для вкладки **Discover**. Официальный каталог DeepSeek
(`@deepseek-ai/…`) курируется самой DeepSeek; сторонние плагины туда не добавляются
самостоятельно.

## npm — основной канал

1. Аккаунт на npmjs.com (username должен совпадать со scope пакета: `timsafari`),
   затем один раз `npm login` (браузерная авторизация).
2. Подними `version` в `package.json`, проверь `pnpm test`, затем:

   ```bash
   npm publish          # publishConfig.access: public уже задан в package.json
   ```

3. Проверь: `https://registry.npmjs.org/@timsafari/dsh-whisper-voice-input` — должна
   появиться версия; страница пакета `https://www.npmjs.com/package/@timsafari/dsh-whisper-voice-input`.

Установка пользователями (без Git): **Plugins → Add plugin** → `@timsafari/dsh-whisper-voice-input`
или `dsh plugin add @timsafari/dsh-whisper-voice-input`. Обновления — кнопкой **Update**
(реестровые версии обновляются из registry).

## market-индекс для вкладки Discover

«Библиотека плагинов» DeepSeek Harness (вкладка **Discover** на странице Plugins) —
это настраиваемые **рыночные индексы**: JSON-документы формата 1 по https-адресу.
Этот раздел — как публиковать и обновлять этот плагин в собственном индексе.

## Файлы

- `plugin-market.json` — индекс: имя, локализованные описания, иконка, версия и
  источник (`type: 'npm'` — из реестра, или git-пин: `url` + 40-символьный SHA).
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
   (`plugins[0].repository.url`):
   `https://github.com/<user>/<repo>` — без `.git`, без query/fragment.
4. Закоммить индекс и запушь:

   ```bash
   git add plugin-market.json && git commit -m "Publish plugin market index" && git push
   ```

5. Индекс доступен по адресу
   `https://raw.githubusercontent.com/<user>/<repo>/main/plugin-market.json`.
6. В DSH: включи **Custom plugin indexes** (Experimental), во вкладке **Discover**
   нажми **Add index source** и вставь этот адрес (или добавь его в конфиг строки
   `dsh-plugin-market` профиля). Плагин появится в списке с кнопкой Install.

## Выпуск новой версии

1. Подними `version` в `package.json`, пересобери `pnpm run build`, проверь `pnpm test`.
2. Опубликуй в npm: `npm publish`.
3. Добавь в `plugin-market.json` новый элемент в `versions` (список по убыванию
   SemVer; `publishTimestamp` — время публикации в секундах;
   `source: {"type":"npm","registry":"https://registry.npmjs.org"}`), закоммить и запушь.
4. У пользователей индекс обновится по TTL кеша (10 минут); у установленных из
   registry копий появится **Update available**.

## Правила формата, которые нарушать нельзя

- `plugins[].name` — имя npm-пакета, уникальное внутри индекса.
- `source.type: 'npm'` — опциональный `registry` (https-URL); без него — registry
  устанавливающего клиента.
- `source.type: 'git'` — канонический https-URL репозитория с owner и проектом, без
  учётных данных, query и fragment; `commit` — строго 40 hex-символов, существующий
  коммит в этом репозитории.
- `versions` — непустой, отсортирован по убыванию SemVer.
- `engines.dsh` — SemVer-диапазон проверенных версий DSH (сейчас `0.2.2-rc.5`).
- `icon` — data:URL или абсолютный/относительный (от индекса) URL картинки.
