# Тексти для Chrome Web Store (копіюй як є)

## Назва
PhotoReel — фото у відео

## Короткий опис (до 132 символів)
Збирай фото з будь-якого сайту і роби з них MP4-слайдшоу для TikTok, Reels, Shorts і YouTube за хвилину.

## Повний опис (українська)
PhotoReel перетворює фото з будь-якого сайту на готове відео MP4.

Як це працює:
1. Відкрий сторінку сайту і натисни на іконку PhotoReel.
2. «Зібрати фото з цієї сторінки»: розширення саме прокрутить сторінку і знайде всі фото.
3. У редакторі налаштуй відео і натисни «Створити MP4».

Можливості:
• Тривалість кожного фото, плавні переходи, легкий зум (ефект Кена Бернса)
• Обмеження відео за кількістю фото або за тривалістю (наприклад, рівно 1 хвилина)
• Формати 16:9, 9:16 (TikTok, Reels, Shorts), 1:1 і 4:5
• Розмитий фон для фото з іншими пропорціями
• Розумний фільтр: відсіює аватарки, логотипи, іконки та повтори
• Порядок фото перетягуванням або випадково
• Збір фото з кількох сторінок в одну колекцію

Конфіденційність: усе обробляється на твоєму комп'ютері. Фото й відео нікуди не завантажуються.

Безкоштовна версія: без обмежень за тривалістю, відео в 720p з невеликим водяним знаком.
PhotoReel Pro (разова оплата): 1080p (Full HD) і без водяного знака.

## Full description (English)
PhotoReel turns photos from any website into a ready-to-post MP4 video.

How it works:
1. Open a web page and click the PhotoReel icon.
2. "Collect photos from this page": the extension scrolls the page and finds every photo.
3. Adjust the video in the editor and click "Create MP4".

Features:
• Duration per photo, smooth crossfades, gentle Ken Burns zoom
• Limit the video by number of photos or by total length (e.g. exactly 1 minute)
• 16:9, 9:16 (TikTok, Reels, Shorts), 1:1 and 4:5 formats
• Blurred background for photos with a different aspect ratio
• Smart filter that skips avatars, logos, icons and duplicates
• Reorder by drag & drop or shuffle
• Collect photos from several pages into one collection

Privacy: everything runs locally on your computer. Photos and videos are never uploaded.

Free: no length limits, 720p video with a small watermark.
PhotoReel Pro (one-time payment): 1080p Full HD, no watermark.

## Категорія
Фото (Photos)

## Мова
Українська (можна додати English як другу мову)

---

# Вкладка «Конфіденційність» (Privacy practices)

## Єдина мета (Single purpose)
Збирати фото з відкритої вебсторінки та створювати з них відео-слайдшоу MP4 на комп'ютері користувача.
(EN: Collect photos from the open web page and create an MP4 slideshow video from them on the user's computer.)

## Обґрунтування дозволів (Permission justification)

**activeTab**
Потрібен, щоб після натискання кнопки «Зібрати фото» отримати доступ до поточної вкладки і знайти на ній фото.
(EN: Used to access the current tab after the user clicks "Collect photos" in order to find images on it.)

**scripting**
Запускає скрипт пошуку фото на сторінці (тільки коли користувач натискає «Зібрати фото»). Скрипт лише читає адреси зображень і за потреби прокручує сторінку, щоб підвантажились фото.
(EN: Injects the photo-finder script into the page, only when the user clicks "Collect photos". It only reads image URLs and optionally scrolls the page to load lazy images.)

**storage**
Зберігає локально колекцію фото, налаштування відео і стан ліцензії Pro.
(EN: Stores the photo collection, video settings and Pro license state locally.)

**unlimitedStorage**
Колекція може містити сотні адрес фото, тому стандартного ліміту сховища може не вистачити.
(EN: A collection can hold hundreds of photo URLs, which can exceed the default storage quota.)

**Host permission (<all_urls>)**
Фото на сайтах часто розміщені на інших доменах (CDN). Щоб намалювати їх у відео, розширенню потрібно завантажити ці зображення з будь-якого домену. Без цього браузер блокує використання чужих зображень у полотні (canvas). Дані сторінок не збираються й не передаються.
(EN: Photos are often hosted on other domains (CDNs). To draw them into the video, the extension must fetch these images from any domain; otherwise the browser blocks cross-origin images in the canvas. No page data is collected or transmitted.)

## Віддалений код (Remote code)
Ні, я не використовую віддалений код. (No, I am not using remote code.)

## Використання даних (Data usage)
Відміть: **Authentication information** (бо для Pro ліцензійний ключ надсилається на сервер перевірки).
Решту пунктів не відмічай.
Постав усі три галочки-підтвердження (не продаю дані, не використовую для інших цілей, не для кредитоспроможності).

## Посилання на політику конфіденційності
https://github.com/pooricher88/PhotoReel/blob/main/PRIVACY.md
