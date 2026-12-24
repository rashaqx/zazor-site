<?php
/*
 * Zazor: приём заявок с сайта.
 *
 * Принимает форму (POST, multipart/form-data), проверяет согласие и защиту от спама,
 * присваивает номер, сохраняет копию заявки в закрытой папке zazor-private
 * (вне публичной папки сайта), отправляет её в Telegram и на почту.
 * Токены и адреса лежат только в zazor-private/config.php и в браузер не попадают.
 *
 * Самопроверка для владельца (ключ check_key из config.php):
 *   https://zazor.by/send.php?check=КЛЮЧ            — состояние настроек
 *   https://zazor.by/send.php?check=КЛЮЧ&chats=1    — найти chat id Telegram
 *   https://zazor.by/send.php?check=КЛЮЧ&test=1     — отправить тестовую заявку
 */

declare(strict_types=1);

const ZZ_VERSION = '2026-12-17';
const ZZ_ALLOWED_MIME = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];

date_default_timezone_set('Europe/Minsk');

header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

/* ---------- где лежит закрытая папка ---------- */
function zz_private_dir(): ?string
{
    $candidates = [
        dirname(__DIR__) . '/zazor-private',          // www/zazor-private (рядом с папкой сайта)
        dirname(__DIR__, 2) . '/zazor-private',       // на уровень выше
    ];
    foreach ($candidates as $d) {
        if (is_dir($d) && is_file($d . '/config.php')) {
            return realpath($d) ?: $d;
        }
    }
    return null;
}

function zz_config(?string $dir): ?array
{
    if ($dir === null) {
        return null;
    }
    $c = require $dir . '/config.php';
    if (!is_array($c)) {
        return null;
    }
    $defaults = [
        'telegram_token'   => '',
        'telegram_chat_id' => '',
        'mail_to'          => [],
        'mail_from'        => '',
        'site_name'        => 'zazor.by',
        'check_key'        => '',
        'max_photos'       => 8,
        'max_photo_mb'     => 8,
        'max_total_mb'     => 25,
        'min_fill_seconds' => 3,
        'rate_per_10min'   => 5,
        'rate_per_day'     => 20,
        'keep_days'        => 365,
        'salt'             => '',
        'telegram_api'     => 'https://api.telegram.org',
    ];
    $c = array_merge($defaults, $c);
    if (is_string($c['mail_to'])) {
        $c['mail_to'] = array_filter(array_map('trim', explode(',', $c['mail_to'])));
    }
    return $c;
}

function zz_json(array $data, int $code = 200): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function zz_fail(string $msg, int $code = 400): void
{
    zz_json(['ok' => false, 'error' => $msg], $code);
}

/* ---------- журнал без персональных данных ---------- */
function zz_log(string $dir, string $line): void
{
    $logDir = $dir . '/logs';
    if (!is_dir($logDir)) {
        @mkdir($logDir, 0700, true);
    }
    @file_put_contents($logDir . '/send-' . date('Y-m') . '.log', date('Y-m-d H:i:s') . ' ' . $line . "\n", FILE_APPEND | LOCK_EX);
}

/* ---------- чистка строк ---------- */
function zz_str($v, int $max): string
{
    if (!is_string($v)) {
        return '';
    }
    $v = str_replace(["\r\n", "\r"], "\n", $v);
    $v = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $v) ?? '';
    $v = trim($v);
    if (mb_strlen($v) > $max) {
        $v = mb_substr($v, 0, $max) . '…';
    }
    return $v;
}

function zz_oneline(string $v): string
{
    return trim(preg_replace('/\s+/u', ' ', $v) ?? '');
}

/* ---------- ограничение частоты (по хэшу IP, сам IP не хранится) ---------- */
function zz_rate_ok(string $dir, array $cfg): bool
{
    $rlDir = $dir . '/ratelimit';
    if (!is_dir($rlDir)) {
        @mkdir($rlDir, 0700, true);
    }
    $ip = $_SERVER['REMOTE_ADDR'] ?? '0';
    $file = $rlDir . '/' . substr(hash('sha256', $cfg['salt'] . '|' . $ip), 0, 32) . '.txt';
    $now = time();
    $fh = @fopen($file, 'c+');
    if (!$fh) {
        return true; // не смогли проверить — не блокируем клиента
    }
    flock($fh, LOCK_EX);
    $raw = stream_get_contents($fh) ?: '';
    $times = array_values(array_filter(array_map('intval', explode(',', $raw)), fn($t) => $t > $now - 86400));
    $last10 = count(array_filter($times, fn($t) => $t > $now - 600));
    $ok = $last10 < (int)$cfg['rate_per_10min'] && count($times) < (int)$cfg['rate_per_day'];
    if ($ok) {
        $times[] = $now;
    }
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, implode(',', $times));
    flock($fh, LOCK_UN);
    fclose($fh);
    return $ok;
}

/* ---------- номер заявки ---------- */
function zz_next_number(string $dir): string
{
    $file = $dir . '/counter.txt';
    $fh = fopen($file, 'c+');
    flock($fh, LOCK_EX);
    $n = (int)trim(stream_get_contents($fh) ?: '0');
    $n = max($n, 1000) + 1;
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, (string)$n);
    flock($fh, LOCK_UN);
    fclose($fh);
    return 'Z-' . $n;
}

/* ---------- раз в сутки удаляем копии старше keep_days ---------- */
function zz_cleanup(string $dir, array $cfg): void
{
    $mark = $dir . '/last-cleanup.txt';
    if (is_file($mark) && filemtime($mark) > time() - 86400) {
        return;
    }
    @touch($mark);
    $limit = time() - 86400 * max(1, (int)$cfg['keep_days']);
    foreach (glob($dir . '/requests/*/*', GLOB_ONLYDIR) ?: [] as $req) {
        if (filemtime($req) < $limit) {
            foreach (glob($req . '/*') ?: [] as $f) {
                @unlink($f);
            }
            @rmdir($req);
        }
    }
    foreach (glob($dir . '/requests/*', GLOB_ONLYDIR) ?: [] as $month) {
        @rmdir($month); // удалится, только если пустая
    }
    foreach (glob($dir . '/ratelimit/*.txt') ?: [] as $f) {
        if (filemtime($f) < time() - 86400 * 2) {
            @unlink($f);
        }
    }
    foreach (glob($dir . '/logs/*.log') ?: [] as $f) {
        if (filemtime($f) < $limit) {
            @unlink($f);
        }
    }
}

/* ---------- Telegram ---------- */
function zz_tg(array $cfg, string $method, array $fields): array
{
    if ($cfg['telegram_token'] === '' || !function_exists('curl_init')) {
        return ['ok' => false, 'description' => 'not configured'];
    }
    $ch = curl_init(rtrim((string)$cfg['telegram_api'], '/') . '/bot' . $cfg['telegram_token'] . '/' . $method);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $fields,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 40,
    ]);
    $res = curl_exec($ch);
    $err = curl_error($ch);
    curl_close($ch);
    if ($res === false) {
        return ['ok' => false, 'description' => 'curl: ' . $err];
    }
    $j = json_decode((string)$res, true);
    return is_array($j) ? $j : ['ok' => false, 'description' => 'bad response'];
}

function zz_send_telegram(array $cfg, string $text, array $photos): array
{
    if ($cfg['telegram_token'] === '' || $cfg['telegram_chat_id'] === '') {
        return ['ok' => false, 'description' => 'not configured'];
    }
    if (mb_strlen($text) > 4000) {
        $text = mb_substr($text, 0, 3990) . "\n…";
    }
    $r = zz_tg($cfg, 'sendMessage', ['chat_id' => $cfg['telegram_chat_id'], 'text' => $text, 'disable_web_page_preview' => 'true']);
    if (!($r['ok'] ?? false) || !$photos) {
        return $r;
    }
    // фото пачками по 10 (ограничение Telegram)
    foreach (array_chunk($photos, 10) as $chunk) {
        $media = [];
        $fields = ['chat_id' => $cfg['telegram_chat_id']];
        foreach ($chunk as $i => $p) {
            $key = 'p' . $i;
            $media[] = ['type' => 'photo', 'media' => 'attach://' . $key];
            $fields[$key] = new CURLFile($p['path'], $p['mime'], $p['name']);
        }
        if (count($chunk) === 1) {
            $one = ['chat_id' => $cfg['telegram_chat_id'], 'photo' => $fields['p0']];
            $pr = zz_tg($cfg, 'sendPhoto', $one);
        } else {
            $fields['media'] = json_encode($media, JSON_UNESCAPED_SLASHES);
            $pr = zz_tg($cfg, 'sendMediaGroup', $fields);
        }
        if (!($pr['ok'] ?? false)) {
            return ['ok' => true, 'photos_failed' => true, 'description' => (string)($pr['description'] ?? '')];
        }
    }
    return $r;
}

/* ---------- почта (через mail() хостинга) ---------- */
function zz_send_mail(array $cfg, string $subject, string $text, array $photos): bool
{
    if (!$cfg['mail_to'] || $cfg['mail_from'] === '') {
        return false;
    }
    $from = $cfg['mail_from'];
    $boundary = 'zz' . bin2hex(random_bytes(12));
    $headers = [
        'From: =?UTF-8?B?' . base64_encode('Zazor заявки') . "?= <$from>",
        "Reply-To: $from",
        'MIME-Version: 1.0',
        "Content-Type: multipart/mixed; boundary=\"$boundary\"",
    ];
    $body = "--$boundary\r\n"
        . "Content-Type: text/plain; charset=UTF-8\r\n"
        . "Content-Transfer-Encoding: base64\r\n\r\n"
        . chunk_split(base64_encode($text)) . "\r\n";
    foreach ($photos as $p) {
        $body .= "--$boundary\r\n"
            . "Content-Type: {$p['mime']}; name=\"{$p['name']}\"\r\n"
            . "Content-Transfer-Encoding: base64\r\n"
            . "Content-Disposition: attachment; filename=\"{$p['name']}\"\r\n\r\n"
            . chunk_split(base64_encode((string)file_get_contents($p['path']))) . "\r\n";
    }
    $body .= "--$boundary--\r\n";
    $subj = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $okAll = true;
    foreach ($cfg['mail_to'] as $to) {
        if (!filter_var($to, FILTER_VALIDATE_EMAIL)) {
            $okAll = false;
            continue;
        }
        $okAll = @mail($to, $subj, $body, implode("\r\n", $headers), '-f' . $from) && $okAll;
    }
    return $okAll;
}

/* ---------- самопроверка ---------- */
function zz_check(?string $dir, ?array $cfg): void
{
    header('Content-Type: text/plain; charset=utf-8');
    $key = (string)($_GET['check'] ?? '');
    if ($cfg === null) {
        echo "Папка zazor-private с файлом config.php не найдена.\n"
            . "Она должна лежать рядом с папкой сайта (в папке www), а не внутри неё.\n";
        exit;
    }
    if ($cfg['check_key'] === '' || strlen($cfg['check_key']) < 12 || !hash_equals($cfg['check_key'], $key)) {
        http_response_code(403);
        echo "Нет доступа. Проверьте check_key в config.php (не короче 12 символов).\n";
        exit;
    }
    $yes = fn($b) => $b ? 'да' : 'НЕТ';
    echo "Zazor: проверка приёма заявок (версия " . ZZ_VERSION . ")\n\n";
    echo "PHP: " . PHP_VERSION . "\n";
    echo "Закрытая папка найдена: да\n";
    echo "Можно записывать в закрытую папку: " . $yes(is_writable($dir)) . "\n";
    echo "Модуль curl (нужен для Telegram): " . $yes(function_exists('curl_init')) . "\n";
    echo "Модуль fileinfo (проверка фото): " . $yes(class_exists('finfo')) . "\n";
    echo "Модуль mbstring: " . $yes(function_exists('mb_strlen')) . "\n";
    echo "Функция mail(): " . $yes(function_exists('mail')) . "\n";
    echo "Лимит одного файла (upload_max_filesize): " . ini_get('upload_max_filesize') . "\n";
    echo "Лимит всей заявки (post_max_size): " . ini_get('post_max_size') . "\n";
    echo "Файлов за раз (max_file_uploads): " . ini_get('max_file_uploads') . "\n\n";
    echo "Токен Telegram заполнен: " . $yes($cfg['telegram_token'] !== '') . "\n";
    echo "Chat id заполнен: " . $yes($cfg['telegram_chat_id'] !== '') . "\n";
    echo "Почта получателя: " . $yes((bool)$cfg['mail_to']) . "\n";
    echo "Почта отправителя (mail_from): " . $yes($cfg['mail_from'] !== '') . "\n";
    echo "Соль для защиты от спама (salt): " . $yes(strlen((string)$cfg['salt']) >= 12) . "\n\n";

    if ($cfg['telegram_token'] !== '') {
        $me = zz_tg($cfg, 'getMe', []);
        echo "Связь с Telegram: " . (($me['ok'] ?? false) ? 'есть, бот @' . ($me['result']['username'] ?? '?') : 'НЕТ (' . ($me['description'] ?? '') . ')') . "\n";
    }

    if (isset($_GET['chats'])) {
        echo "\nЧаты, где бот получил сообщения (напишите боту /start или добавьте его в группу и обновите страницу):\n";
        $up = zz_tg($cfg, 'getUpdates', []);
        $seen = [];
        foreach (($up['result'] ?? []) as $u) {
            foreach (['message', 'my_chat_member', 'channel_post', 'edited_message'] as $k) {
                if (!isset($u[$k]['chat']['id'])) {
                    continue;
                }
                $c = $u[$k]['chat'];
                $seen[(string)$c['id']] = ($c['title'] ?? trim(($c['first_name'] ?? '') . ' ' . ($c['last_name'] ?? ''))) . ' (' . ($c['type'] ?? '') . ')';
            }
        }
        if (!$seen) {
            echo "  пока ничего. Напишите боту любое сообщение и обновите страницу.\n";
        }
        foreach ($seen as $id => $title) {
            echo "  chat id: $id   — $title\n";
        }
    }

    if (isset($_GET['test'])) {
        $text = "ТЕСТ с сайта {$cfg['site_name']}\nЕсли вы это видите, отправка работает.\n" . date('d.m.Y H:i');
        $tg = zz_send_telegram($cfg, $text, []);
        $ml = zz_send_mail($cfg, 'ТЕСТ: заявки с сайта ' . $cfg['site_name'], $text, []);
        echo "\nТестовое сообщение в Telegram: " . (($tg['ok'] ?? false) ? 'отправлено' : 'НЕ отправлено (' . ($tg['description'] ?? '') . ')') . "\n";
        echo "Тестовое письмо: " . ($ml ? 'передано почтовому серверу (проверьте ящик и папку «Спам»)' : 'НЕ отправлено') . "\n";
        zz_log($dir, 'TEST tg=' . (($tg['ok'] ?? false) ? 'ok' : 'fail') . ' mail=' . ($ml ? 'ok' : 'fail'));
    }
    exit;
}

/* ================= основной код ================= */

$dir = zz_private_dir();
$cfg = zz_config($dir);

if (isset($_GET['check'])) {
    zz_check($dir, $cfg);
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    zz_fail('Метод не поддерживается', 405);
}
if ($dir === null || $cfg === null) {
    zz_fail('Приём заявок ещё не настроен. Позвоните или напишите нам.', 503);
}

// запрос больше post_max_size: PHP отдаёт пустые $_POST и $_FILES
if (empty($_POST) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
    zz_log($dir, 'REJECT too_big len=' . (int)$_SERVER['CONTENT_LENGTH']);
    zz_fail('Слишком большие фото. Прикрепите меньше фото или отправьте без них.', 413);
}

// спам: поле-ловушка заполнено
if (trim((string)($_POST['company_site'] ?? '')) !== '') {
    zz_log($dir, 'SPAM honeypot');
    zz_json(['ok' => true, 'number' => 'Z-' . random_int(1001, 9999)]); // боту не показываем, что его поймали
}
// спам: форму отправили слишком быстро после загрузки страницы
$started = (int)($_POST['form_started'] ?? 0);
if ($started > 0 && (time() * 1000 - $started) < (int)$cfg['min_fill_seconds'] * 1000) {
    zz_log($dir, 'SPAM too_fast');
    zz_fail('Слишком быстро. Подождите пару секунд и отправьте ещё раз.', 429);
}

// согласие на обработку персональных данных обязательно
if (($_POST['agree'] ?? '') !== '1') {
    zz_fail('Отметьте согласие на обработку персональных данных.');
}

$contact = zz_oneline(zz_str($_POST['contact'] ?? '', 120));
if ($contact === '') {
    zz_fail('Укажите телефон или Telegram.');
}
$channelNames = ['telegram' => 'Telegram', 'call' => 'Звонок', 'viber' => 'Viber'];
$channel = (string)($_POST['channel'] ?? 'telegram');
if (!isset($channelNames[$channel])) {
    $channel = 'telegram';
}
$car  = zz_oneline(zz_str($_POST['car'] ?? '', 150));
$vin  = zz_oneline(zz_str($_POST['vin'] ?? '', 300));
$list = zz_str($_POST['list'] ?? '', 3000);

$items = [];
$rawItems = json_decode((string)($_POST['items'] ?? '[]'), true);
if (is_array($rawItems)) {
    foreach (array_slice($rawItems, 0, 50) as $it) {
        if (!is_array($it)) {
            continue;
        }
        $items[] = [
            'code'  => zz_oneline(zz_str((string)($it['code'] ?? ''), 40)),
            'name'  => zz_oneline(zz_str((string)($it['name'] ?? ''), 200)),
            'qty'   => ($it['qty'] ?? '') === 'pair' ? 'пара' : '1 шт.',
            'price' => is_numeric($it['price'] ?? null) ? (float)$it['price'] : null,
        ];
    }
}

if (!zz_rate_ok($dir, $cfg)) {
    zz_log($dir, 'REJECT rate_limit');
    zz_fail('Слишком много заявок подряд. Попробуйте позже или позвоните нам.', 429);
}

// фото: проверяем тип по содержимому и размер
$photosIn = [];
if (isset($_FILES['photos']) && is_array($_FILES['photos']['name'] ?? null)) {
    $f = $_FILES['photos'];
    foreach ($f['name'] as $i => $n) {
        if (($f['error'][$i] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) {
            continue;
        }
        $photosIn[] = ['tmp' => $f['tmp_name'][$i], 'size' => (int)$f['size'][$i], 'error' => (int)$f['error'][$i]];
    }
}
if (count($photosIn) > (int)$cfg['max_photos']) {
    zz_fail('Можно приложить не больше ' . (int)$cfg['max_photos'] . ' фото.');
}
$finfo = class_exists('finfo') ? new finfo(FILEINFO_MIME_TYPE) : null;
$total = 0;
$photosOk = [];
$photosBad = 0;
foreach ($photosIn as $p) {
    if ($p['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($p['tmp'])) {
        $photosBad++;
        continue;
    }
    if ($p['size'] > (int)$cfg['max_photo_mb'] * 1048576) {
        $photosBad++;
        continue;
    }
    $mime = $finfo ? (string)$finfo->file($p['tmp']) : '';
    if (!isset(ZZ_ALLOWED_MIME[$mime]) || @getimagesize($p['tmp']) === false) {
        $photosBad++;
        continue;
    }
    $total += $p['size'];
    if ($total > (int)$cfg['max_total_mb'] * 1048576) {
        $photosBad++;
        continue;
    }
    $photosOk[] = ['tmp' => $p['tmp'], 'mime' => $mime, 'ext' => ZZ_ALLOWED_MIME[$mime]];
}

if (!$items && $list === '' && !$photosOk) {
    zz_fail('Добавьте хотя бы одну запчасть, список или фото.');
}

// номер и копия заявки в закрытой папке
$number = zz_next_number($dir);
$reqDir = $dir . '/requests/' . date('Y-m') . '/' . $number;
@mkdir($reqDir, 0700, true);
$photos = [];
foreach ($photosOk as $i => $p) {
    $name = $number . '-' . ($i + 1) . '.' . $p['ext'];
    $dest = $reqDir . '/' . $name;
    if (@move_uploaded_file($p['tmp'], $dest)) {
        @chmod($dest, 0600);
        $photos[] = ['path' => $dest, 'mime' => $p['mime'], 'name' => $name];
    }
}

$lines = [];
$lines[] = "Заявка $number с сайта {$cfg['site_name']}";
$lines[] = 'Время: ' . date('d.m.Y H:i');
$lines[] = 'Контакт: ' . $contact;
$lines[] = 'Как ответить: ' . $channelNames[$channel];
$lines[] = 'Машина: ' . ($car !== '' ? $car : 'не указана');
if ($vin !== '') {
    $lines[] = 'VIN / лот: ' . $vin;
}
if ($items) {
    $lines[] = '';
    $lines[] = 'Запчасти с сайта:';
    foreach ($items as $k => $it) {
        $lines[] = ($k + 1) . '. ' . $it['code'] . ' ' . $it['name'] . ', ' . $it['qty'] . ($it['price'] !== null ? ', ~' . rtrim(rtrim(number_format($it['price'], 2, '.', ''), '0'), '.') . ' BYN' : '');
    }
}
if ($list !== '') {
    $lines[] = '';
    $lines[] = 'Список от клиента:';
    $lines[] = $list;
}
$lines[] = '';
$lines[] = 'Фото: ' . count($photos) . ($photosBad ? " (не приняты: $photosBad — не фото или слишком большие)" : '');
$lines[] = 'Согласие на обработку ПД: дано ' . date('d.m.Y H:i');
$text = implode("\n", $lines);

$record = [
    'number'   => $number,
    'created'  => date('c'),
    'contact'  => $contact,
    'channel'  => $channel,
    'car'      => $car,
    'vin'      => $vin,
    'items'    => $items,
    'list'     => $list,
    'photos'   => array_column($photos, 'name'),
    'consent'  => ['given' => true, 'at' => date('c'), 'policy' => 'zazor.by/#privacy', 'consent' => 'zazor.by/#consent', 'version' => ZZ_VERSION],
];
@file_put_contents($reqDir . '/request.json', json_encode($record, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), LOCK_EX);
@chmod($reqDir . '/request.json', 0600);

$tg = zz_send_telegram($cfg, $text, $photos);
$tgOk = (bool)($tg['ok'] ?? false);
$mailOk = zz_send_mail($cfg, "Заявка $number с сайта {$cfg['site_name']}", $text, $photos);

// в журнал: только номер, счётчики и результат доставки. Без контактов, текста и фото.
zz_log($dir, sprintf(
    '%s items=%d list=%s photos=%d bad=%d tg=%s%s mail=%s',
    $number,
    count($items),
    $list !== '' ? 'yes' : 'no',
    count($photos),
    $photosBad,
    $tgOk ? 'ok' : 'fail',
    $tgOk ? (!empty($tg['photos_failed']) ? '(photos_fail)' : '') : '(' . substr(preg_replace('/[^\w .:-]/u', '', (string)($tg['description'] ?? '')), 0, 80) . ')',
    $mailOk ? 'ok' : 'fail'
));

zz_cleanup($dir, $cfg);

if (!$tgOk && !$mailOk) {
    zz_fail("Заявка $number сохранена, но не дошла до менеджера. Пожалуйста, позвоните или напишите нам.", 502);
}
zz_json(['ok' => true, 'number' => $number]);
