// Publishes the Reel dated today (IST) in queue.json at about 6 PM IST.
// Script Property needed: IG_TOKEN (never put it in this file or in GitHub).
const REPO = 'https://raw.githubusercontent.com/Joelkoshyjohn/reels-for-instagram-/main/';
const API = 'https://graph.instagram.com/';
const TZ = 'Asia/Kolkata';
const P = () => PropertiesService.getScriptProperties();

function call(path, params, method) {
  params.access_token = P().getProperty('IG_TOKEN');
  const qs = Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  const post = method === 'post';
  const r = UrlFetchApp.fetch(API + path + (post ? '' : '?' + qs),
    post ? {method: 'post', payload: params, muteHttpExceptions: true} : {muteHttpExceptions: true});
  const body = JSON.parse(r.getContentText());
  if (r.getResponseCode() >= 300) throw new Error(path + ': ' + JSON.stringify(body.error || body));
  return body;
}

function todayItem() {
  const day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const r = UrlFetchApp.fetch(REPO + 'queue.json?t=' + Date.now());
  return {day: day, item: JSON.parse(r.getContentText()).find(x => x.date === day)};
}

function notify(subject, text) {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), subject, text);
}

function publishToday() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const t = todayItem();
    if (P().getProperty('done_' + t.day)) return;
    if (!t.item) return notify('Reel queue is empty', 'No video queued for ' + t.day);
    const igId = call('me', {fields: 'user_id'}).user_id;
    let id = P().getProperty('container_' + t.day);
    let status = id ? call(id, {fields: 'status_code'}).status_code : '';
    if (status === 'PUBLISHED') return finish(t, 'unknown (check Instagram)', '');
    if (!id || status === 'ERROR' || status === 'EXPIRED') {
      id = call(igId + '/media', {media_type: 'REELS', video_url: REPO + t.item.file,
        caption: t.item.caption, is_ai_generated: 'true'}, 'post').id;
      P().setProperty('container_' + t.day, id);
      status = '';
    }
    for (let i = 0; i < 10 && status !== 'FINISHED'; i++) {
      Utilities.sleep(30000);
      status = call(id, {fields: 'status_code'}).status_code;
      if (status === 'ERROR') throw new Error('Instagram could not process the video');
    }
    if (status !== 'FINISHED') throw new Error('Video still processing');
    const media = call(igId + '/media_publish', {creation_id: id}, 'post').id;
    let link = '';
    try { link = call(media, {fields: 'permalink'}).permalink; } catch (e) {}
    finish(t, media, link);
  } catch (e) {
    notify('Reel publishing FAILED', String(e));
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function finish(t, media, link) {
  P().setProperty('done_' + t.day, media);
  let sheet = P().getProperty('SHEET');
  if (!sheet) {
    sheet = SpreadsheetApp.create('Reels publish log').getId();
    P().setProperty('SHEET', sheet);
  }
  SpreadsheetApp.openById(sheet).getSheets()[0].appendRow([t.day, t.item.file, media, link, new Date()]);
  notify('Reel published ' + t.day, link || media);
}

// Creates a precise one-off trigger for 6 PM IST.
function planToday() {
  clear('publishToday', true);
  const day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const at = new Date(day + 'T18:00:00+05:30');
  if (at > new Date()) ScriptApp.newTrigger('publishToday').timeBased().at(at).create();
}

function refreshToken() {
  try {
    P().setProperty('IG_TOKEN', call('refresh_access_token', {grant_type: 'ig_refresh_token'}).access_token);
  } catch (e) {
    notify('Instagram token refresh FAILED', String(e));
  }
}

function clear(name, onlyOneOff) {
  ScriptApp.getProjectTriggers().forEach(x => {
    if (x.getHandlerFunction() === name) ScriptApp.deleteTrigger(x);
  });
}

// Run once after checkSetup succeeds.
function install() {
  ['planToday', 'publishToday', 'refreshToken', 'backup'].forEach(n => clear(n));
  ScriptApp.newTrigger('planToday').timeBased().everyDays(1).atHour(15).inTimezone(TZ).create();
  ScriptApp.newTrigger('backup').timeBased().everyDays(1).atHour(19).inTimezone(TZ).create();
  ScriptApp.newTrigger('refreshToken').timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(10).create();
  planToday();
}

function backup() { publishToday(); }

// Posts nothing: checks the token, account and queue.
function checkSetup() {
  Logger.log(call('me', {fields: 'user_id,username,account_type'}));
  Logger.log(todayItem());
  notify('Reel setup check passed', 'Token, account and queue are readable.');
}
