/**
 * 광주시 청년지원센터 - 2026 네트워킹 파티 <응답하라 더누림>
 * 참가자 부스별 출석 등록 페이지 로직 (app.js)
 * - GPS 위치 제한 완전 제거
 * - KST(+09:00) 기준 활성화 시작 시각 1초 단위 감시 및 무새로고침 자동 전환
 * - 부스 고유 코드별 localStorage 중복 출석 방지 (checked_in_${boothCode})
 * - 엄격한 실명 검증, 생년월일 6자리->yyyy-mm-dd, 연락처, 광주시 청년 구분, 재료 수령 필수 동의
 */

// ============================================================================
// 설정
// ============================================================================
const APP_CONFIG = window.APP_CONFIG || {};

const IS_TEST_MODE =
  typeof APP_CONFIG.IS_TEST_MODE === 'boolean' ? APP_CONFIG.IS_TEST_MODE : true;

const GAS_WEB_APP_URL = String(APP_CONFIG.GAS_WEB_APP_URL || '').trim();

const DEFAULT_EVENT_DATE = '2026-12-16';
const DEFAULT_OPEN_TIME = '15:30';
const CODE_PREFIX = 'gjyouth-';

const STORAGE_KEY_BOOTHS = 'gjyouth_party2026_booths';
const STORAGE_KEY_ATTENDANCE = 'gjyouth_party2026_attendance';
const STORAGE_KEY_GUESTBOOK = 'gjyouth_party2026_guestbook';
const STORAGE_KEY_BOOTH_META_PREFIX = 'gjyouth_party2026_booth_meta_';
const BOOTH_META_CACHE_TTL_MS = 1000 * 60 * 30; // 30분 캐시

const YOUTH_CATEGORIES = ['거주', '재직', '재학', '활동', '기관/단체'];
const ALLOWED_GENDERS = ['여', '남'];
const ORG_CATEGORY_VALUE = '기관/단체';

const NAME_BLACKLIST = [
  '홍길동',
  '테스트',
  '관리자',
  '아무개',
  '가나다',
  '이름없음',
  '김철수',
  '이영희',
  '박민수',
  '성명',
  '이름',
];

const ERROR_MSG_INVALID_QR = '잘못된 접근입니다. 현장 QR코드를 직접 스캔해 주세요.';
const ERROR_MSG_INVALID_BIRTH6 = '올바른 생년월일 6자리(예: 960211)를 입력해주세요.';
const ERROR_MSG_PRIVACY_CONSENT = '개인정보 수집·이용에 동의하지 않으시면 프로그램을 이용할 수 없습니다.';
const ERROR_MSG_MATERIAL_CONSENT = '재료 수령에 동의하지 않으시면 프로그램을 이용할 수 없습니다.';
const ERROR_MSG_GUESTBOOK_REQUIRED =
  '방명록이 접수되지 않았습니다.\n입구에서 방명록을 먼저 작성한 후 프로그램을 신청해 주세요.\n(1부 16:00~18:00 이룸홀 앞 / 2부 18:00~21:00 센터 인포데스크)';
const ERROR_MSG_DUPLICATE_BOOTH = '이미 출석(신청) 처리가 완료되었습니다. 중복 참여는 불가합니다.';
const ERROR_MSG_DUPLICATE_GUESTBOOK = '이미 방명록 작성이 완료되었습니다. 중복 등록은 불가합니다.';
const ERROR_MSG_DUPLICATE_DEVICE_BOOTH =
  '이미 이 휴대폰에서 출석(신청) 처리가 완료되었습니다. 1기기 1인만 참여할 수 있습니다. (휴대폰 오류·배터리 방전 등은 현장 스태프에게 문의해 주세요.)';
const ERROR_MSG_DUPLICATE_DEVICE_GUESTBOOK =
  '이미 이 휴대폰에서 방명록 작성이 완료되었습니다. 1기기 1인만 등록할 수 있습니다. (휴대폰 오류·배터리 방전 등은 현장 스태프에게 문의해 주세요.)';

const DEVICE_ID_STORAGE_KEY = 'gjyouth_party2026_device_id';
const DEVICE_ID_COOKIE_NAME = 'gjyouth_party2026_device_id';
const SESSION_QR_KEY_PREFIX = 'gjyouth_party2026_qr_session_';
const RANDOM_KEY_CHARSET = 'abcdefghjkmnpqrstuvwxyz23456789';
const RANDOM_KEY_LENGTH = 16;

function buildPrivacyModalHtml() {
  return `
      <h3>1. 개인정보 수집·이용 목적</h3>
      <p>경기도 광주시 청년지원센터는 <strong>2026 네트워킹 파티 &lt;응답하라 더누림&gt;</strong>의 원활한 행사 운영, 부스별 출석·방문 확인, 참여자 통계 작성, 광주시 청년 해당 여부 확인 및 사업 결과보고를 위하여 아래와 같이 개인정보를 수집·이용합니다.</p>
      <h3>2. 수집하는 개인정보 항목</h3>
      <ul>
        <li><strong>필수 항목:</strong> 성명, 성별, 생년월일, 광주시 청년 구분(기관/단체 선택 시 기관/단체명 포함)</li>
        <li><strong>자동 기록 항목:</strong> 코드, 부스/방명록명, 등록날짜, 등록시간, 연령 기준 청년여부</li>
      </ul>
      <h3>3. 개인정보의 보유 및 이용기간</h3>
      <p>수집일로부터 해당 사업 종료 및 결과보고·정산 완료 시까지 보유·이용하며, 관계 법령에 따라 보존이 필요한 경우 해당 법령에서 정한 기간 동안 안전하게 보관 후 지체 없이 파기합니다.</p>
      <div class="consent-modal-notice">
        ※ 귀하는 개인정보 수집·이용에 대한 동의를 거부할 권리가 있습니다. 다만, 필수 항목에 동의하지 않으실 경우 등록 및 프로그램 이용이 제한됩니다.
      </div>
    `;
}

const CONSENT_MODAL_CONTENT = {
  privacy: {
    title: '[필수] 개인정보 수집·이용 동의',
    radioName: 'privacyConsent',
    rowId: 'privacyConsentRow',
    getHtml: () => buildPrivacyModalHtml(),
  },
  material: {
    title: '[필수] 프로그램 체험 재료 수령 동의',
    radioName: 'materialConsent',
    rowId: 'materialConsentRow',
    getHtml: () => `
      <h3>1. 1인 1회 체험 재료 지급 원칙</h3>
      <ul>
        <li>부스별 체험 재료는 현장 출석 등록을 완료한 참여자 본인에 한하여 <strong>부스당 1인 1회</strong> 지급됩니다.</li>
        <li>출석 완료 화면을 강사님 또는 운영 스태프에게 확인받은 후 재료를 수령해 주세요.</li>
      </ul>
      <h3>2. 무단 이탈 및 대리 수령 금지</h3>
      <ul>
        <li>체험 프로그램에 참여하지 않고 재료만 수령한 뒤 무단 이탈하거나, 타인의 정보를 이용해 <strong>대리 수령·중복 수령</strong>하는 행위는 엄격히 금지됩니다.</li>
        <li>부정 수령 확인 시 재료 회수 및 향후 센터 프로그램 참여가 제한될 수 있습니다.</li>
      </ul>
      <h3>3. 재료 소진 및 파손·분실 주의</h3>
      <ul>
        <li>체험 재료는 한정 수량으로 준비되어 조기 소진될 수 있으며, 수령 후 개인 부주의로 인한 파손·분실 시 추가 지급 또는 교환이 불가합니다.</li>
        <li>체험 도구 및 재료 사용 시 강사님의 안전 안내에 따라 이용해 주세요.</li>
      </ul>
      <div class="consent-modal-notice">
        ※ 위 체험 재료 수령 기준에 동의하지 않으실 경우 해당 체험 프로그램 이용 및 재료 수령이 불가합니다.
      </div>
    `,
  },
};

let currentBooth = null;
let openTimerId = null;
let activeConsentModalKey = null;
let bypassedLocalGuestbookGate = false;

// ============================================================================
// 참가자 고유 식별값(ID) · 부스별 중복 출석 키 · 방명록 완료 상태 · URL 랜덤 키 마스킹
// ============================================================================

function buildParticipantUniqueId(eventDate, participantName, birthDate) {
  const datePart = normalizeIsoDate(eventDate);
  const namePart = String(participantName || '').replace(/\s+/g, '');
  const birthPart = String(birthDate || '').trim();
  return `${datePart}|${namePart}|${birthPart}`;
}

let cachedDeviceId = '';

function sanitizeDeviceId(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
}

function readCookieValue(name) {
  try {
    const cookieStr = String(document.cookie || '');
    if (!cookieStr) return '';
    const prefix = `${name}=`;
    const parts = cookieStr.split(';');
    for (let i = 0; i < parts.length; i++) {
      const item = parts[i].trim();
      if (item.startsWith(prefix)) {
        return decodeURIComponent(item.slice(prefix.length));
      }
    }
  } catch (err) {}
  return '';
}

function writeCookieValue(name, value) {
  try {
    const secureAttr = window.location && window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encodeURIComponent(value)}; max-age=31536000; path=/; SameSite=Lax${secureAttr}`;
  } catch (err) {}
}

function generateDeviceId() {
  const hexChars = '0123456789ABCDEF';
  let suffix = '';
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      suffix += hexChars[bytes[i] % 16];
    }
    return `DEV-${suffix}`;
  }
  for (let i = 0; i < 12; i++) {
    suffix += hexChars[Math.floor(Math.random() * 16)];
  }
  return `DEV-${suffix}`;
}

/**
 * 1기기 1인 중복·대리 출석 방지용 영구 기기 식별자(localStorage + Cookie 이중 동기화)
 * - localStorage만 삭제해도 Cookie에서 동일 기기ID를 복원해 서버 중복 검증 유지
 */
function getOrCreateDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;

  let fromStorage = '';
  try {
    fromStorage = sanitizeDeviceId(localStorage.getItem(DEVICE_ID_STORAGE_KEY));
  } catch (err) {}

  const fromCookie = sanitizeDeviceId(readCookieValue(DEVICE_ID_COOKIE_NAME));
  const resolved = fromStorage || fromCookie || generateDeviceId();

  cachedDeviceId = resolved;
  try {
    if (fromStorage !== resolved) {
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, resolved);
    }
  } catch (err) {}
  if (fromCookie !== resolved) {
    writeCookieValue(DEVICE_ID_COOKIE_NAME, resolved);
  }
  return resolved;
}

function generateRandomMaskKey() {
  let out = 'rnd_';
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    const bytes = new Uint32Array(RANDOM_KEY_LENGTH);
    window.crypto.getRandomValues(bytes);
    for (let i = 0; i < RANDOM_KEY_LENGTH; i++) {
      out += RANDOM_KEY_CHARSET[bytes[i] % RANDOM_KEY_CHARSET.length];
    }
    return out;
  }
  for (let i = 0; i < RANDOM_KEY_LENGTH; i++) {
    out += RANDOM_KEY_CHARSET[Math.floor(Math.random() * RANDOM_KEY_CHARSET.length)];
  }
  return out;
}

function saveQrSessionToStorage(maskKey, urlBooth) {
  try {
    sessionStorage.setItem(
      `${SESSION_QR_KEY_PREFIX}${maskKey}`,
      JSON.stringify({
        maskKey,
        urlBooth,
        createdAt: Date.now(),
      })
    );
  } catch (err) {}
}

function readQrSessionFromStorage(maskKey) {
  if (!maskKey) return null;
  try {
    const raw = sessionStorage.getItem(`${SESSION_QR_KEY_PREFIX}${maskKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.urlBooth && parsed.urlBooth.code) {
      return parsed.urlBooth;
    }
  } catch (err) {}
  return null;
}

/**
 * QR 링크 공유 차단 핵심 보안 로직:
 * - 원본 QR 파라미터(code=gjyouth-...)를 메모리에 확보한 직후
 *   window.history.replaceState로 주소창의 code를 무작위 랜덤 키값으로 덮어쓰고
 *   나머지 QR 파라미터(booth/type/date/time/openTime)를 모두 제거
 * - 현재 탭의 sessionStorage에만 매핑을 저장하므로, 주소창 링크를 복사해
 *   새 탭/다른 브라우저/타인 기기에서 열면 유효한 코드가 없어 즉시 차단됨
 */
function maskAddressBarWithRandomKey(urlBooth) {
  const maskKey = generateRandomMaskKey();
  saveQrSessionToStorage(maskKey, urlBooth);

  try {
    if (window.history && typeof window.history.replaceState === 'function') {
      const maskedUrl = new URL(window.location.href);
      maskedUrl.search = '';
      maskedUrl.searchParams.set('code', maskKey);
      window.history.replaceState(
        { qrMaskKey: maskKey },
        '',
        `${maskedUrl.pathname}${maskedUrl.search}${maskedUrl.hash}`
      );
    }
  } catch (err) {}

  return maskKey;
}

function getGuestbookDoneStorageKey(eventDate) {
  return `guestbook_checked_in_${normalizeIsoDate(eventDate)}`;
}

function getLocalGuestbookProfile(eventDate) {
  try {
    const raw = localStorage.getItem(getGuestbookDoneStorageKey(eventDate));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    return null;
  }
}

function saveLocalGuestbookProfile(eventDate, profile) {
  try {
    localStorage.setItem(getGuestbookDoneStorageKey(eventDate), JSON.stringify(profile));
  } catch (err) {}
}

function getCheckedInStorageKey(boothCode) {
  return `checked_in_${boothCode}`;
}

function getParticipantBoothStorageKey(boothCode, participantId) {
  return `checked_in_pid_${boothCode}_${participantId}`;
}

function getBoothCheckedInRecord(boothCode) {
  if (!boothCode) return null;
  try {
    const raw = localStorage.getItem(getCheckedInStorageKey(boothCode));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
    return { boothCode, checkedInAt: String(raw) };
  } catch (err) {
    return null;
  }
}

function hasLocalParticipantBoothRecord(boothCode, participantId) {
  if (!boothCode || !participantId) return false;
  try {
    return Boolean(localStorage.getItem(getParticipantBoothStorageKey(boothCode, participantId)));
  } catch (err) {
    return false;
  }
}

function saveBoothCheckedInRecord(boothCode, record) {
  if (!boothCode) return;
  try {
    localStorage.setItem(getCheckedInStorageKey(boothCode), JSON.stringify(record));
    if (record && record.participantId) {
      localStorage.setItem(
        getParticipantBoothStorageKey(boothCode, record.participantId),
        JSON.stringify(record)
      );
    }
  } catch (err) {}
}

// ============================================================================
// 한국 표준시(KST, +09:00) 및 날짜/시간 유틸리티
// ============================================================================

function normalizeIsoDate(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})\.?$/);
  if (!m) return DEFAULT_EVENT_DATE;
  return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
}

function normalizeOpenTime(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return DEFAULT_OPEN_TIME;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return DEFAULT_OPEN_TIME;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * 한국 표준시(Asia/Seoul, +09:00) 기준 날짜/시간 구성 요소 반환
 */
function getKstDateTimeParts(dateObj = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(dateObj);
    const map = {};
    parts.forEach((p) => {
      map[p.type] = p.value;
    });
    const hour = map.hour === '24' ? '00' : map.hour;
    if (map.year && map.month && map.day) {
      return {
        year: Number(map.year),
        date: `${map.year}-${map.month}-${map.day}`,
        time: `${hour}:${map.minute}:${map.second}`,
      };
    }
  } catch (err) {}

  const kst = new Date(dateObj.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const y = kst.getUTCFullYear();
  return {
    year: y,
    date: `${y}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())}`,
    time: `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}:${pad(kst.getUTCSeconds())}`,
  };
}

/**
 * KST(+09:00) 기준 활성화 시작 시각을 UTC Epoch 밀리초로 변환
 */
function getKstOpenTimestampMs(eventDate, openTime) {
  const dateStr = normalizeIsoDate(eventDate);
  const timeStr = normalizeOpenTime(openTime);
  return new Date(`${dateStr}T${timeStr}:00+09:00`).getTime();
}

/**
 * 안내 문구용 한글 월/일 포맷 (예: 2026-12-16 -> "12월 16일")
 */
function formatKoreanMonthDay(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(isoDate || '');
  return `${Number(m[2])}월 ${Number(m[3])}일`;
}

function normalizeQrType(raw) {
  return String(raw || '').trim().toLowerCase() === 'guestbook' ? 'guestbook' : 'program';
}

function formatOpenNoticeMessage(eventDate, openTime, qrType = 'program') {
  const prefix = normalizeQrType(qrType) === 'guestbook' ? '방명록 작성은' : '출석 체크는';
  return `${prefix} ${formatKoreanMonthDay(eventDate)} ${normalizeOpenTime(openTime)}부터 활성화됩니다.`;
}

function formatRemainingCountdown(diffMs) {
  const totalSec = Math.max(0, Math.ceil(diffMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}일 ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

// ============================================================================
// 두벌식 영문 타자 -> 한글 실시간 조합 + 엄격한 실명/생년월일/연락처/청년여부 검증
// ============================================================================

const ENG_TO_JAMO = {
  r: 'ㄱ', R: 'ㄲ', s: 'ㄴ', e: 'ㄷ', E: 'ㄸ', f: 'ㄹ', a: 'ㅁ',
  q: 'ㅂ', Q: 'ㅃ', t: 'ㅅ', T: 'ㅆ', d: 'ㅇ', w: 'ㅈ', W: 'ㅉ',
  c: 'ㅊ', z: 'ㅋ', x: 'ㅌ', v: 'ㅍ', g: 'ㅎ',
  k: 'ㅏ', o: 'ㅐ', i: 'ㅑ', O: 'ㅒ', j: 'ㅓ', p: 'ㅔ', u: 'ㅕ',
  P: 'ㅖ', h: 'ㅗ', y: 'ㅛ', n: 'ㅜ', b: 'ㅠ', m: 'ㅡ', l: 'ㅣ',
};
const CHOSEONG_LIST = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const JUNGSEONG_LIST = ['ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅘ','ㅙ','ㅚ','ㅛ','ㅜ','ㅝ','ㅞ','ㅟ','ㅠ','ㅡ','ㅢ','ㅣ'];
const JONGSEONG_LIST = ['','ㄱ','ㄲ','ㄳ','ㄴ','ㄵ','ㄶ','ㄷ','ㄹ','ㄺ','ㄻ','ㄼ','ㄽ','ㄾ','ㄿ','ㅀ','ㅁ','ㅂ','ㅄ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const COMPLEX_VOWEL_MAP = { 'ㅗㅏ':'ㅘ','ㅗㅐ':'ㅙ','ㅗㅣ':'ㅚ','ㅜㅓ':'ㅝ','ㅜㅔ':'ㅞ','ㅜㅣ':'ㅟ','ㅡㅣ':'ㅢ' };
const SPLIT_VOWEL_MAP = { 'ㅘ':['ㅗ','ㅏ'],'ㅙ':['ㅗ','ㅐ'],'ㅚ':['ㅗ','ㅣ'],'ㅝ':['ㅜ','ㅓ'],'ㅞ':['ㅜ','ㅔ'],'ㅟ':['ㅜ','ㅣ'],'ㅢ':['ㅡ','ㅣ'] };
const COMPLEX_JONG_MAP = { 'ㄱㅅ':'ㄳ','ㄴㅈ':'ㄵ','ㄴㅎ':'ㄶ','ㄹㄱ':'ㄺ','ㄹㅁ':'ㄻ','ㄹㅂ':'ㄼ','ㄹㅅ':'ㄽ','ㄹㅌ':'ㄾ','ㄹㅍ':'ㄿ','ㄹㅎ':'ㅀ','ㅂㅅ':'ㅄ' };
const SPLIT_JONG_MAP = { 'ㄳ':['ㄱ','ㅅ'],'ㄵ':['ㄴ','ㅈ'],'ㄶ':['ㄴ','ㅎ'],'ㄺ':['ㄹ','ㄱ'],'ㄻ':['ㄹ','ㅁ'],'ㄼ':['ㄹ','ㅂ'],'ㄽ':['ㄹ','ㅅ'],'ㄾ':['ㄹ','ㅌ'],'ㄿ':['ㄹ','ㅍ'],'ㅀ':['ㄹ','ㅎ'],'ㅄ':['ㅂ','ㅅ'] };
const CHOSEONG_SET = new Set(CHOSEONG_LIST);
const JUNGSEONG_SET = new Set(JUNGSEONG_LIST);

function isVowelJamo(ch) {
  return JUNGSEONG_SET.has(ch);
}

function isConsonantJamo(ch) {
  return CHOSEONG_SET.has(ch);
}

function decomposeToJamoStream(text) {
  const stream = [];
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const offset = code - 0xac00;
      const cho = Math.floor(offset / 588);
      const jung = Math.floor((offset % 588) / 28);
      const jong = offset % 28;
      stream.push(CHOSEONG_LIST[cho]);
      const v = JUNGSEONG_LIST[jung];
      if (SPLIT_VOWEL_MAP[v]) stream.push(...SPLIT_VOWEL_MAP[v]);
      else stream.push(v);
      if (jong > 0) {
        const j = JONGSEONG_LIST[jong];
        if (SPLIT_JONG_MAP[j]) stream.push(...SPLIT_JONG_MAP[j]);
        else stream.push(j);
      }
    } else if (ENG_TO_JAMO[ch]) {
      stream.push(ENG_TO_JAMO[ch]);
    } else if (ENG_TO_JAMO[ch.toLowerCase()]) {
      stream.push(ENG_TO_JAMO[ch.toLowerCase()]);
    } else if (SPLIT_VOWEL_MAP[ch]) {
      stream.push(...SPLIT_VOWEL_MAP[ch]);
    } else if (SPLIT_JONG_MAP[ch]) {
      stream.push(...SPLIT_JONG_MAP[ch]);
    } else {
      stream.push(ch);
    }
  }
  return stream;
}

function convertEngTypingToHangul(text) {
  const stream = decomposeToJamoStream(text);
  let out = '';
  let i = 0;

  while (i < stream.length) {
    const c = stream[i];
    if (isConsonantJamo(c) && i + 1 < stream.length && isVowelJamo(stream[i + 1])) {
      const choIdx = CHOSEONG_LIST.indexOf(c);
      i += 1;

      let vowel = stream[i];
      i += 1;
      if (i < stream.length && COMPLEX_VOWEL_MAP[vowel + stream[i]]) {
        vowel = COMPLEX_VOWEL_MAP[vowel + stream[i]];
        i += 1;
      }
      const jungIdx = JUNGSEONG_LIST.indexOf(vowel);

      let jongIdx = 0;
      if (i < stream.length && isConsonantJamo(stream[i])) {
        const cand1 = stream[i];
        const next1IsVowel = i + 1 < stream.length && isVowelJamo(stream[i + 1]);
        const j1Idx = JONGSEONG_LIST.indexOf(cand1);

        if (!next1IsVowel && j1Idx > 0) {
          if (i + 1 < stream.length && isConsonantJamo(stream[i + 1])) {
            const combined = COMPLEX_JONG_MAP[cand1 + stream[i + 1]];
            const next2IsVowel = i + 2 < stream.length && isVowelJamo(stream[i + 2]);
            if (combined && !next2IsVowel) {
              jongIdx = JONGSEONG_LIST.indexOf(combined);
              i += 2;
            } else {
              jongIdx = j1Idx;
              i += 1;
            }
          } else {
            jongIdx = j1Idx;
            i += 1;
          }
        }
      }

      out += String.fromCharCode(0xac00 + choIdx * 588 + jungIdx * 28 + jongIdx);
    } else if (isVowelJamo(c) && i + 1 < stream.length && COMPLEX_VOWEL_MAP[c + stream[i + 1]]) {
      out += COMPLEX_VOWEL_MAP[c + stream[i + 1]];
      i += 2;
    } else {
      out += c;
      i += 1;
    }
  }

  return out;
}

/**
 * 엄격한 실명 검증 (공백 제거 후 한글 완성형 2~5자, 3회 연속 반복 금지, 블랙리스트 차단)
 */
function validateParticipantName(rawValue) {
  const cleaned = String(rawValue || '').replace(/\s+/g, '');

  if (!cleaned) {
    return { valid: false, message: '성명을 입력해주세요.' };
  }
  if (!/^[가-힣]{2,5}$/.test(cleaned)) {
    return {
      valid: false,
      message: '한글 완성형 2~5글자 실명만 입력할 수 있습니다.',
    };
  }
  if (/(.)\1{2,}/.test(cleaned)) {
    return {
      valid: false,
      message: '동일한 글자를 3회 이상 반복할 수 없습니다.',
    };
  }
  if (NAME_BLACKLIST.includes(cleaned)) {
    return {
      valid: false,
      message: '올바른 실명을 입력해주세요.',
    };
  }

  return { valid: true, cleanedName: cleaned };
}

/**
 * 생년월일 6자리(YYMMDD) 검증 및 yyyy-mm-dd 변환
 * - 30 ~ 99 => 1930 ~ 1999년
 * - 00 ~ 20 => 2000 ~ 2020년
 */
function parseBirthDate6(rawValue) {
  const digits = String(rawValue || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(digits)) {
    return { valid: false, message: ERROR_MSG_INVALID_BIRTH6 };
  }

  const yy = parseInt(digits.slice(0, 2), 10);
  const mm = parseInt(digits.slice(2, 4), 10);
  const dd = parseInt(digits.slice(4, 6), 10);

  let fullYear = null;
  if (yy >= 30 && yy <= 99) {
    fullYear = 1900 + yy;
  } else if (yy >= 0 && yy <= 20) {
    fullYear = 2000 + yy;
  } else {
    return { valid: false, message: ERROR_MSG_INVALID_BIRTH6 };
  }

  if (mm < 1 || mm > 12) {
    return { valid: false, message: ERROR_MSG_INVALID_BIRTH6 };
  }

  const maxDays = new Date(fullYear, mm, 0).getDate();
  if (dd < 1 || dd > maxDays) {
    return { valid: false, message: ERROR_MSG_INVALID_BIRTH6 };
  }

  const iso = `${fullYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  return { valid: true, iso, digits, fullYear };
}

/**
 * 연도별 청년 여부 자동 계산 (등록 연도 기준 연 나이 19~39세 => '청년', 그 외 => '청년외')
 */
function calculateYouthStatus(birthDateStr, referenceYear) {
  const currentYear = Number(referenceYear) || getKstDateTimeParts().year;
  const match = String(birthDateStr || '').trim().match(/^(\d{4})/);
  if (!match) return '청년외';

  const birthYear = parseInt(match[1], 10);
  const minYouthYear = currentYear - 39;
  const maxYouthYear = currentYear - 19;

  if (birthYear >= minYouthYear && birthYear <= maxYouthYear) {
    return '청년';
  }
  return '청년외';
}

// ============================================================================
// URL 파라미터 해석 및 데이터 레이어
// ============================================================================

function parseBoothFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const code = String(params.get('code') || '').trim();
  const qrType = normalizeQrType(params.get('type'));
  const boothName = String(params.get('booth') || '').trim();
  const rawDate = String(params.get('date') || '').trim();
  const programTime = String(params.get('time') || '').trim();
  const rawOpenTime = String(params.get('openTime') || '').trim();

  if (!code) {
    return null;
  }

  // 1) 정상 원본 QR URL 진입 (code가 gjyouth- 접두사):
  //    메모리에 확보 후 즉시 랜덤 키값으로 주소창을 덮어쓰고 sessionStorage에 바인딩
  if (code.startsWith(CODE_PREFIX)) {
    const urlBooth = {
      code,
      qrType,
      boothName,
      eventDate: rawDate ? normalizeIsoDate(rawDate) : '',
      programTime,
      openTime: rawOpenTime ? normalizeOpenTime(rawOpenTime) : '',
    };
    maskAddressBarWithRandomKey(urlBooth);
    return urlBooth;
  }

  // 2) 주소창이 이미 랜덤 키값으로 치환된 상태:
  //    동일 탭의 sessionStorage에 바인딩된 유효 세션이 있을 때만 허용 (새 탭/링크 공유 시 즉시 차단)
  const restored = readQrSessionFromStorage(code);
  if (restored && restored.code && restored.code.startsWith(CODE_PREFIX)) {
    return restored;
  }

  return null;
}

function getLocalBooths() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BOOTHS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function getLocalRecordsByType(qrType) {
  const key = normalizeQrType(qrType) === 'guestbook' ? STORAGE_KEY_GUESTBOOK : STORAGE_KEY_ATTENDANCE;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function saveLocalRecordsByType(qrType, list) {
  const key = normalizeQrType(qrType) === 'guestbook' ? STORAGE_KEY_GUESTBOOK : STORAGE_KEY_ATTENDANCE;
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch (err) {}
}

function getCachedBoothMeta(code) {
  if (!code) return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_BOOTH_META_PREFIX}${code}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data) return null;
    if (parsed.cachedAt && Date.now() - parsed.cachedAt > BOOTH_META_CACHE_TTL_MS) {
      return null;
    }
    return parsed.data;
  } catch (err) {
    return null;
  }
}

function saveCachedBoothMeta(booth) {
  if (!booth || !booth.code || !booth.boothName) return;
  try {
    localStorage.setItem(
      `${STORAGE_KEY_BOOTH_META_PREFIX}${booth.code}`,
      JSON.stringify({ data: booth, cachedAt: Date.now() })
    );
  } catch (err) {}
}

function mergeBoothMeta(base, override) {
  if (!override) return base;
  return {
    code: override.code || base.code,
    qrType: normalizeQrType(override.qrType || base.qrType),
    boothName: override.boothName || base.boothName,
    eventDate: normalizeIsoDate(override.eventDate || base.eventDate),
    programTime: String(override.programTime || base.programTime || '').trim(),
    openTime: normalizeOpenTime(override.openTime || base.openTime),
  };
}

/**
 * 네트워크 대기 없이 URL 파라미터 + localStorage 캐시로 즉시 부스 정보 구성 (0ms 렌더링용)
 */
function buildImmediateBoothInfo(urlBooth) {
  let resolved = {
    code: urlBooth.code,
    qrType: normalizeQrType(urlBooth.qrType),
    boothName: urlBooth.boothName || '',
    eventDate: urlBooth.eventDate || DEFAULT_EVENT_DATE,
    programTime: urlBooth.programTime || '',
    openTime: urlBooth.openTime || DEFAULT_OPEN_TIME,
  };

  if (IS_TEST_MODE) {
    const found = getLocalBooths().find((b) => b.code === urlBooth.code);
    if (found) resolved = mergeBoothMeta(resolved, found);
  } else {
    const cached = getCachedBoothMeta(urlBooth.code);
    if (cached) resolved = mergeBoothMeta(resolved, cached);
  }

  if (!resolved.boothName) return null;
  return resolved;
}

/**
 * 백그라운드 최신 부스 메타데이터 조회 (4.5초 타임아웃, 캐시 자동 갱신)
 */
async function fetchRemoteBoothMeta(urlBooth) {
  if (IS_TEST_MODE || !GAS_WEB_APP_URL) return null;
  try {
    const requestUrl = new URL(GAS_WEB_APP_URL);
    requestUrl.searchParams.set('action', 'getBooth');
    requestUrl.searchParams.set('code', urlBooth.code);

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;
    try {
      const response = await fetch(requestUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response.ok) return null;
      const result = await response.json();
      if (result.status === 'success' && result.data) {
        const merged = mergeBoothMeta(
          {
            code: urlBooth.code,
            qrType: normalizeQrType(urlBooth.qrType),
            boothName: urlBooth.boothName || '',
            eventDate: urlBooth.eventDate || DEFAULT_EVENT_DATE,
            programTime: urlBooth.programTime || '',
            openTime: urlBooth.openTime || DEFAULT_OPEN_TIME,
          },
          result.data
        );
        saveCachedBoothMeta(merged);
        return merged;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch (err) {
    // 네트워크 지연/오류 시 즉시 렌더링된 정보 유지
  }
  return null;
}

async function resolveBoothInfo(urlBooth) {
  const immediate = buildImmediateBoothInfo(urlBooth);
  if (immediate) return immediate;
  return fetchRemoteBoothMeta(urlBooth);
}

async function submitPartyAttendance(payload) {
  const qrType = normalizeQrType(payload.qrType);
  const isGuestbook = qrType === 'guestbook';

  if (IS_TEST_MODE) {
    const openMs = getKstOpenTimestampMs(payload.eventDate, payload.openTime);
    if (Date.now() < openMs) {
      return {
        status: 'before_open_time',
        message: formatOpenNoticeMessage(payload.eventDate, payload.openTime, qrType),
      };
    }

    const kst = getKstDateTimeParts();

    // 프로그램 출석부 모드: 당일 방명록 선접수 여부 검증
    if (!isGuestbook) {
      const guestbookRecords = getLocalRecordsByType('guestbook');
      const hasGuestbook = guestbookRecords.some(
        (row) =>
          row.attendanceDate === kst.date &&
          row.participantName === payload.participantName &&
          row.birthDate === payload.birthDate
      );
      if (!hasGuestbook) {
        return {
          status: 'guestbook_required',
          message: ERROR_MSG_GUESTBOOK_REQUIRED,
        };
      }
    }

    const records = getLocalRecordsByType(qrType);
    const reqDeviceId = sanitizeDeviceId(payload.deviceId);
    const isParticipantDuplicate = records.some(
      (row) =>
        (isGuestbook || row.boothCode === payload.boothCode) &&
        row.attendanceDate === kst.date &&
        row.participantName === payload.participantName &&
        row.birthDate === payload.birthDate
    );

    if (isParticipantDuplicate) {
      return {
        status: 'duplicate',
        isDuplicate: true,
        duplicateReason: 'participant',
        message: isGuestbook ? ERROR_MSG_DUPLICATE_GUESTBOOK : ERROR_MSG_DUPLICATE_BOOTH,
      };
    }

    const isDeviceDuplicate = Boolean(
      reqDeviceId &&
        records.some(
          (row) =>
            (isGuestbook || row.boothCode === payload.boothCode) &&
            row.attendanceDate === kst.date &&
            sanitizeDeviceId(row.deviceId) === reqDeviceId
        )
    );

    if (isDeviceDuplicate) {
      return {
        status: 'duplicate',
        isDuplicate: true,
        duplicateReason: 'device',
        message: isGuestbook
          ? ERROR_MSG_DUPLICATE_DEVICE_GUESTBOOK
          : ERROR_MSG_DUPLICATE_DEVICE_BOOTH,
      };
    }

    const youthStatus = calculateYouthStatus(payload.birthDate, kst.year);
    const seqNumber = String(records.length + 1);
    const privacyConsentMark = payload.privacyConsent === '동의함' ? 'O' : 'X';
    const materialConsentMark = payload.materialConsent === '동의함' ? 'O' : 'X';
    const participantId = buildParticipantUniqueId(kst.date, payload.participantName, payload.birthDate);
    const record = {
      seqNumber,
      qrType,
      participantId,
      deviceId: reqDeviceId,
      attendanceDate: kst.date,
      attendanceTime: kst.time,
      boothCode: payload.boothCode,
      boothName: payload.boothName,
      participantName: payload.participantName,
      gender: payload.gender,
      birthDate: payload.birthDate,
      youthStatus,
      youthCategory: payload.youthCategory,
      organizationName: payload.organizationName || '',
      privacyConsent: privacyConsentMark,
      ...(isGuestbook ? {} : { materialConsent: materialConsentMark }),
    };

    records.push(record);
    saveLocalRecordsByType(qrType, records);

    return {
      status: 'success',
      message: isGuestbook ? '방명록 작성이 완료되었습니다.' : '출석이 완료되었습니다.',
      data: record,
    };
  }

  if (!GAS_WEB_APP_URL) {
    throw new Error('GAS_WEB_APP_URL이 설정되지 않았습니다.');
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: isGuestbook ? 'registerGuestbook' : 'registerPartyAttendance',
      ...payload,
      qrType,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  return response.json();
}

// ============================================================================
// UI 초기화 및 이벤트 처리
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  // 섹션 요소
  const loadingSection = document.getElementById('loadingSection');
  const invalidSection = document.getElementById('invalidSection');
  const invalidTitle = document.getElementById('invalidTitle');
  const invalidMessage = document.getElementById('invalidMessage');
  const waitingSection = document.getElementById('waitingSection');
  const guestbookRequiredSection = document.getElementById('guestbookRequiredSection');
  const gateBoothName = document.getElementById('gateBoothName');
  const alreadyDidGuestbookBtn = document.getElementById('alreadyDidGuestbookBtn');
  const formSection = document.getElementById('formSection');
  const completeSection = document.getElementById('completeSection');
  const duplicateSection = document.getElementById('duplicateSection');
  const duplicateBoothName = document.getElementById('duplicateBoothName');
  const duplicateTitle = document.getElementById('duplicateTitle');
  const duplicateMessage = document.getElementById('duplicateMessage');
  const testModeBadge = document.getElementById('testModeBadge');

  // 대기 화면 요소
  const waitingBoothName = document.getElementById('waitingBoothName');
  const waitingProgramTime = document.getElementById('waitingProgramTime');
  const waitingOpenNotice = document.getElementById('waitingOpenNotice');
  const waitingCurrentTime = document.getElementById('waitingCurrentTime');
  const waitingCountdown = document.getElementById('waitingCountdown');

  // 폼 요소
  const qrTypeBadge = document.getElementById('qrTypeBadge');
  const boothTitleDisplay = document.getElementById('boothTitleDisplay');
  const eventDateBadge = document.getElementById('eventDateBadge');
  const programTimeBadge = document.getElementById('programTimeBadge');
  const attendanceForm = document.getElementById('attendanceForm');
  const participantNameInput = document.getElementById('participantName');
  const birthDateInput = document.getElementById('birthDateInput');
  const genderGroup = document.getElementById('genderGroup');
  const youthCategoryGroup = document.getElementById('youthCategoryGroup');
  const organizationInputWrap = document.getElementById('organizationInputWrap');
  const organizationInput = document.getElementById('organizationInput');
  const agreeAllConsentCheckbox = document.getElementById('agreeAllConsentCheckbox');
  const privacyConsentRow = document.getElementById('privacyConsentRow');
  const materialConsentRow = document.getElementById('materialConsentRow');
  const openPrivacyModalBtn = document.getElementById('openPrivacyModalBtn');
  const openMaterialModalBtn = document.getElementById('openMaterialModalBtn');
  const submitBtn = document.getElementById('submitBtn');

  // 약관 전문 팝업(모달) 요소
  const consentModal = document.getElementById('consentModal');
  const consentModalTitle = document.getElementById('consentModalTitle');
  const consentModalBody = document.getElementById('consentModalBody');
  const closeConsentModalBtn = document.getElementById('closeConsentModalBtn');
  const consentModalDisagreeBtn = document.getElementById('consentModalDisagreeBtn');
  const consentModalAgreeBtn = document.getElementById('consentModalAgreeBtn');

  // 오류 요소
  const nameError = document.getElementById('nameError');
  const birthError = document.getElementById('birthError');
  const genderError = document.getElementById('genderError');
  const youthCategoryError = document.getElementById('youthCategoryError');
  const organizationError = document.getElementById('organizationError');
  const formAlert = document.getElementById('formAlert');

  // 완료 화면 요소 (최초 등록 성공 전용)
  const instructorCallout = document.getElementById('instructorCallout');
  const completeCalloutTag = document.getElementById('completeCalloutTag');
  const completeCalloutTitle = document.getElementById('completeCalloutTitle');
  const summaryBoothKey = document.getElementById('summaryBoothKey');
  const summaryBoothName = document.getElementById('summaryBoothName');
  const summaryProgramTimeRow = document.getElementById('summaryProgramTimeRow');
  const summaryProgramTime = document.getElementById('summaryProgramTime');
  const summaryParticipantName = document.getElementById('summaryParticipantName');
  const summaryYouthCategory = document.getElementById('summaryYouthCategory');
  const summaryTimeKey = document.getElementById('summaryTimeKey');
  const summaryCheckedInAt = document.getElementById('summaryCheckedInAt');
  const completeFootnote = document.getElementById('completeFootnote');
  const completeWatermarkLayer = document.getElementById('completeWatermarkLayer');
  const liveAuthDateText = document.getElementById('liveAuthDateText');
  const liveAuthClock = document.getElementById('liveAuthClock');
  let liveClockTimerId = null;

  if (IS_TEST_MODE && testModeBadge) {
    testModeBadge.classList.remove('hidden');
  }

  // --------------------------------------------------------------------------
  // 화면 전환 헬퍼
  // --------------------------------------------------------------------------
  function stopOpenTimer() {
    if (openTimerId !== null) {
      clearInterval(openTimerId);
      openTimerId = null;
    }
  }

  function stopLiveClockTimer() {
    if (liveClockTimerId !== null) {
      clearInterval(liveClockTimerId);
      liveClockTimerId = null;
    }
  }

  function startLiveClockTimer() {
    stopLiveClockTimer();
    function tickLiveClock() {
      const kst = getKstDateTimeParts(new Date());
      if (liveAuthDateText) liveAuthDateText.textContent = `${kst.date} (KST)`;
      if (liveAuthClock) liveAuthClock.textContent = kst.time;
    }
    tickLiveClock();
    liveClockTimerId = setInterval(tickLiveClock, 1000);
  }

  function applyCompleteWatermark(info, isGuestbook) {
    const rawCheckedAt = String(info.checkedInAt || '').trim();
    const fallbackKst = getKstDateTimeParts(new Date());
    const parts = rawCheckedAt.split(/\s+/);
    const datePart = parts[0] && /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) ? parts[0] : fallbackKst.date;
    const timePart = parts[1] && /^\d{2}:\d{2}:\d{2}$/.test(parts[1]) ? parts[1] : fallbackKst.time;
    const namePart = String(info.participantName || '').trim() || '참가자';
    const prefix = isGuestbook ? '방명록' : '출석시간';
    const line1 = `${prefix} ${timePart}`;
    const line2 = `${namePart} · ${datePart}`;
    const wmColor = isGuestbook ? '#6d28d9' : '#047857';

    if (window.CaptureGuard && typeof window.CaptureGuard.setWatermark === 'function') {
      if (completeWatermarkLayer) {
        window.CaptureGuard.setWatermark({
          targetEl: completeWatermarkLayer,
          line1,
          line2,
          color: wmColor,
          opacity1: 0.21,
          opacity2: 0.16,
          width: 220,
          height: 130,
        });
      }
      window.CaptureGuard.setWatermark({
        line1,
        line2,
        color: wmColor,
        opacity1: 0.13,
        opacity2: 0.1,
        width: 240,
        height: 150,
      });
    }
  }

  function clearCompleteWatermark() {
    if (window.CaptureGuard && typeof window.CaptureGuard.clearWatermark === 'function') {
      if (completeWatermarkLayer) window.CaptureGuard.clearWatermark(completeWatermarkLayer);
      window.CaptureGuard.clearWatermark();
    }
  }

  function enableCompleteCaptureGuard() {
    if (window.CaptureGuard && typeof window.CaptureGuard.enableProtection === 'function') {
      window.CaptureGuard.enableProtection();
    }
  }

  function disableCompleteCaptureGuard() {
    if (window.CaptureGuard && typeof window.CaptureGuard.disableProtection === 'function') {
      window.CaptureGuard.disableProtection();
    }
  }

  function hideAllSections() {
    stopLiveClockTimer();
    clearCompleteWatermark();
    disableCompleteCaptureGuard();
    document.body.classList.remove('modal-open');
    if (consentModal) consentModal.classList.add('hidden');
    loadingSection.classList.add('hidden');
    invalidSection.classList.add('hidden');
    waitingSection.classList.add('hidden');
    if (guestbookRequiredSection) guestbookRequiredSection.classList.add('hidden');
    formSection.classList.add('hidden');
    completeSection.classList.add('hidden');
    if (duplicateSection) duplicateSection.classList.add('hidden');
  }

  function syncOrganizationInputVisibility(categoryVal, shouldFocus = false) {
    if (!organizationInputWrap) return;
    if (categoryVal === ORG_CATEGORY_VALUE) {
      organizationInputWrap.classList.remove('hidden');
      if (shouldFocus && organizationInput) {
        organizationInput.focus();
      }
    } else {
      organizationInputWrap.classList.add('hidden');
      if (organizationInput) organizationInput.value = '';
      if (organizationError) clearFieldError(organizationError, [organizationInput]);
    }
  }

  function applyGuestbookPrefill(profile) {
    if (!profile) return;
    if (profile.participantName && !participantNameInput.value) {
      participantNameInput.value = profile.participantName;
    }
    if (profile.birth6 && !birthDateInput.value) {
      birthDateInput.value = profile.birth6;
    }
    if (profile.gender && ALLOWED_GENDERS.includes(profile.gender)) {
      document.querySelectorAll('input[name="gender"]').forEach((r) => {
        r.checked = r.value === profile.gender;
      });
    }
    if (profile.youthCategory && YOUTH_CATEGORIES.includes(profile.youthCategory)) {
      document.querySelectorAll('input[name="youthCategory"]').forEach((r) => {
        r.checked = r.value === profile.youthCategory;
      });
      syncOrganizationInputVisibility(profile.youthCategory, false);
      if (profile.youthCategory === ORG_CATEGORY_VALUE && profile.organizationName && organizationInput) {
        organizationInput.value = profile.organizationName;
      }
    }
  }

  function showGuestbookRequiredScreen(booth) {
    stopOpenTimer();
    hideAllSections();
    if (gateBoothName) gateBoothName.textContent = booth.boothName;
    if (guestbookRequiredSection) {
      guestbookRequiredSection.classList.remove('hidden');
    }
  }

  if (alreadyDidGuestbookBtn) {
    alreadyDidGuestbookBtn.addEventListener('click', () => {
      bypassedLocalGuestbookGate = true;
      if (currentBooth) {
        showFormOrReceipt(currentBooth);
      }
    });
  }

  function showInvalidScreen(message, title) {
    stopOpenTimer();
    hideAllSections();
    if (title) invalidTitle.textContent = title;
    if (message) invalidMessage.textContent = message;
    invalidSection.classList.remove('hidden');
  }

  /**
   * 중복 참여 불가 전용 안내 화면 (최초 등록 완료 화면 completeSection은 절대 표시하지 않음)
   */
  function showDuplicateScreen(booth, customMessage) {
    stopOpenTimer();
    hideAllSections();

    const isGuestbook = normalizeQrType(booth && booth.qrType) === 'guestbook';
    if (duplicateBoothName) {
      duplicateBoothName.textContent = (booth && booth.boothName) || '';
    }
    if (duplicateTitle) {
      duplicateTitle.innerHTML = isGuestbook
        ? '이미 방명록 작성이 완료되었습니다.<br />중복 등록은 불가합니다.'
        : '이미 출석(신청) 처리가 완료되었습니다.<br />중복 참여는 불가합니다.';
    }
    if (duplicateMessage) {
      if (customMessage) {
        duplicateMessage.textContent = customMessage;
      } else {
        duplicateMessage.innerHTML = isGuestbook
          ? '방명록은 1인 1회만 작성하실 수 있습니다.<br />체험 부스에 참여하시려면 각 부스의 QR코드를 스캔해 주세요.'
          : '부스당 1인 1회만 참여하실 수 있습니다.<br />다른 체험 부스에 참여하시려면 해당 부스의 QR코드를 새로 스캔해 주세요.';
      }
    }

    if (duplicateSection) {
      duplicateSection.classList.remove('hidden');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * 최초 출석/방명록 등록 성공 시에만 노출되는 강사님 확인용 완료 화면
   */
  function showCompleteScreen(info) {
    stopOpenTimer();
    hideAllSections();

    const isGuestbook =
      normalizeQrType(info.qrType || (currentBooth && currentBooth.qrType)) === 'guestbook';
    const progTime = info.programTime || (currentBooth && currentBooth.programTime) || '';

    if (isGuestbook) {
      if (instructorCallout) instructorCallout.classList.add('instructor-callout--guestbook');
      if (completeCalloutTag) completeCalloutTag.textContent = '방명록 작성 완료';
      if (completeCalloutTitle) {
        completeCalloutTitle.innerHTML =
          '방명록 작성이 완료되었습니다.<br />즐거운 네트워킹 파티 되세요!';
      }
      if (summaryBoothKey) summaryBoothKey.textContent = '방명록명';
      if (summaryTimeKey) summaryTimeKey.textContent = '작성 완료 시각';
      if (completeFootnote) {
        completeFootnote.textContent =
          '체험 부스에 참여하실 경우 각 부스에 비치된 QR코드를 스캔해 출석해 주세요.';
      }
    } else {
      if (instructorCallout) instructorCallout.classList.remove('instructor-callout--guestbook');
      if (completeCalloutTag) completeCalloutTag.textContent = '강사님 확인용';
      if (completeCalloutTitle) {
        completeCalloutTitle.innerHTML =
          '출석이 완료되었습니다.<br />강사님께 이 화면을 보여주세요.';
      }
      if (summaryBoothKey) summaryBoothKey.textContent = '부스명';
      if (summaryTimeKey) summaryTimeKey.textContent = '출석 완료 시각';
      if (completeFootnote) {
        completeFootnote.textContent =
          '다른 체험 부스에 참여하실 경우 해당 부스의 QR코드를 새로 스캔해 출석해 주세요.';
      }
    }

    summaryBoothName.textContent = info.boothName || (currentBooth && currentBooth.boothName) || '-';
    if (progTime && summaryProgramTimeRow && summaryProgramTime) {
      summaryProgramTime.textContent = progTime;
      summaryProgramTimeRow.classList.remove('hidden');
    } else if (summaryProgramTimeRow) {
      summaryProgramTimeRow.classList.add('hidden');
    }
    summaryParticipantName.textContent = info.participantName || '-';
    const categoryDisplay =
      info.youthCategory === ORG_CATEGORY_VALUE && info.organizationName
        ? `${info.youthCategory} (${info.organizationName})`
        : info.youthCategory || '-';
    summaryYouthCategory.textContent = categoryDisplay;
    summaryCheckedInAt.textContent = info.checkedInAt || '-';

    completeSection.classList.remove('hidden');
    startLiveClockTimer();
    applyCompleteWatermark(info, isGuestbook);
    enableCompleteCaptureGuard();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showFormOrReceipt(booth) {
    stopOpenTimer();

    // 코드별 1기기 1회 중복 출석/작성 체크: 중복 시 완료 화면 대신 중복 불가 전용 안내 화면만 표시
    const prevRecord = getBoothCheckedInRecord(booth.code);
    if (prevRecord) {
      showDuplicateScreen(booth);
      return;
    }

    const isGuestbook = normalizeQrType(booth.qrType) === 'guestbook';

    // 프로그램 출석부 진입 시 방명록 선접수 1차 확인 (기기 기록 없으면 작성 위치 안내 화면)
    if (!isGuestbook && !bypassedLocalGuestbookGate) {
      const localGuestbook = getLocalGuestbookProfile(booth.eventDate);
      if (!localGuestbook) {
        showGuestbookRequiredScreen(booth);
        return;
      }
      applyGuestbookPrefill(localGuestbook);
    }

    if (qrTypeBadge) {
      qrTypeBadge.textContent = isGuestbook ? '방명록' : '프로그램 출석';
      qrTypeBadge.classList.toggle('badge--guestbook', isGuestbook);
      qrTypeBadge.classList.toggle('badge--primary', !isGuestbook);
    }

    boothTitleDisplay.textContent = booth.boothName;
    eventDateBadge.textContent = booth.eventDate;

    if (programTimeBadge) {
      if (booth.programTime) {
        programTimeBadge.textContent = `운영 ${booth.programTime}`;
        programTimeBadge.classList.remove('hidden');
      } else {
        programTimeBadge.classList.add('hidden');
      }
    }

    // 방명록 모드: 재료 수령 동의 항목 숨김 (기본 인적사항 + 개인정보 동의만 수집)
    if (materialConsentRow) {
      materialConsentRow.classList.toggle('hidden', isGuestbook);
    }
    submitBtn.textContent = isGuestbook ? '방명록 등록하기' : '출석 등록하기';

    hideFormAlert();
    hideAllSections();
    formSection.classList.remove('hidden');
  }

  /**
   * KST 기준 활성화 시각 이전 대기 화면 표시 및 1초 단위 감시
   * - 활성화 시각 도달 즉시 새로고침 없이 입력 폼으로 자동 전환
   */
  function showWaitingScreenWithTimer(booth) {
    stopOpenTimer();
    const openTargetMs = getKstOpenTimestampMs(booth.eventDate, booth.openTime);

    waitingBoothName.textContent = booth.boothName;
    if (waitingProgramTime) {
      if (booth.programTime) {
        waitingProgramTime.textContent = `운영 시간: ${booth.programTime}`;
        waitingProgramTime.classList.remove('hidden');
      } else {
        waitingProgramTime.classList.add('hidden');
      }
    }
    waitingOpenNotice.textContent = formatOpenNoticeMessage(
      booth.eventDate,
      booth.openTime,
      booth.qrType
    );

    function tick() {
      const nowMs = Date.now();
      const diffMs = openTargetMs - nowMs;

      if (diffMs <= 0) {
        showFormOrReceipt(booth);
        return;
      }

      const kst = getKstDateTimeParts(new Date(nowMs));
      waitingCurrentTime.textContent = `${kst.date} ${kst.time}`;
      waitingCountdown.textContent = formatRemainingCountdown(diffMs);
    }

    hideAllSections();
    waitingSection.classList.remove('hidden');
    tick();
    openTimerId = setInterval(tick, 1000);
  }

  // --------------------------------------------------------------------------
  // 입력 오류 헬퍼 및 실시간 포맷팅
  // --------------------------------------------------------------------------
  function showFieldError(errorEl, message, inputEls = []) {
    errorEl.textContent = message;
    errorEl.classList.add('visible');
    inputEls.forEach((el) => el && el.classList.add('is-invalid'));
  }

  function clearFieldError(errorEl, inputEls = []) {
    errorEl.textContent = '';
    errorEl.classList.remove('visible');
    inputEls.forEach((el) => el && el.classList.remove('is-invalid'));
  }

  function showFormAlert(message) {
    formAlert.textContent = message;
    formAlert.classList.remove('hidden');
  }

  function hideFormAlert() {
    formAlert.textContent = '';
    formAlert.classList.add('hidden');
  }

  // 성명 입력 (영문 타자 -> 한글 조합 지원)
  let isComposingName = false;
  participantNameInput.addEventListener('compositionstart', () => {
    isComposingName = true;
  });
  participantNameInput.addEventListener('compositionend', () => {
    isComposingName = false;
  });
  participantNameInput.addEventListener('input', (e) => {
    if (
      !isComposingName &&
      !(e && e.isComposing) &&
      /[a-zA-Z]/.test(participantNameInput.value)
    ) {
      const converted = convertEngTypingToHangul(participantNameInput.value);
      if (converted !== participantNameInput.value) {
        participantNameInput.value = converted;
      }
    }
    clearFieldError(nameError, [participantNameInput]);
    hideFormAlert();
  });

  // 모바일 키보드 '다음' 키로 생년월일 입력칸으로 즉시 이동
  participantNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !isComposingName && !(e && e.isComposing)) {
      e.preventDefault();
      birthDateInput.focus();
    }
  });

  // 성별 선택 변경
  document.querySelectorAll('input[name="gender"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (genderError) clearFieldError(genderError, [genderGroup]);
      hideFormAlert();
    });
  });

  // 생년월일 6자리 숫자 전용 (6자리 유효 입력 완료 시 모바일 키패드 자동 닫기)
  birthDateInput.addEventListener('input', () => {
    const digitsOnly = birthDateInput.value.replace(/\D/g, '').slice(0, 6);
    if (birthDateInput.value !== digitsOnly) {
      birthDateInput.value = digitsOnly;
    }
    clearFieldError(birthError, [birthDateInput]);
    hideFormAlert();
    if (digitsOnly.length === 6 && parseBirthDate6(digitsOnly).valid) {
      birthDateInput.blur();
    }
  });

  birthDateInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      birthDateInput.blur();
    }
  });

  birthDateInput.addEventListener('blur', () => {
    if (!birthDateInput.value.trim()) return;
    const check = parseBirthDate6(birthDateInput.value);
    if (!check.valid) {
      showFieldError(birthError, check.message, [birthDateInput]);
    }
  });

  // 광주시 청년 구분 라디오 버튼 선택 이벤트 (기관/단체 선택 시 기관/단체명 입력칸 노출)
  document.querySelectorAll('input[name="youthCategory"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      clearFieldError(youthCategoryError, [youthCategoryGroup]);
      syncOrganizationInputVisibility(radio.value, true);
      hideFormAlert();
    });
  });

  if (organizationInput) {
    organizationInput.addEventListener('input', () => {
      if (organizationError) clearFieldError(organizationError, [organizationInput]);
      hideFormAlert();
    });
    organizationInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        organizationInput.blur();
      }
    });
  }

  // --------------------------------------------------------------------------
  // 필수 동의 라디오 · 원탭 전체 동의 · 전문 팝업(모달) 양방향 연동
  // --------------------------------------------------------------------------
  function syncAgreeAllCheckboxState() {
    if (!agreeAllConsentCheckbox) return;
    const isGuestbook = Boolean(currentBooth && normalizeQrType(currentBooth.qrType) === 'guestbook');
    const privacyOk = getSelectedConsentValue('privacyConsent') === '동의함';
    const materialOk = isGuestbook || getSelectedConsentValue('materialConsent') === '동의함';
    agreeAllConsentCheckbox.checked = privacyOk && materialOk;
  }

  function setConsentRadioValue(radioName, value) {
    const radios = document.querySelectorAll(`input[name="${radioName}"]`);
    radios.forEach((radio) => {
      radio.checked = radio.value === value;
    });
    if (radioName === 'privacyConsent' && privacyConsentRow) {
      privacyConsentRow.classList.remove('is-invalid');
    }
    if (radioName === 'materialConsent' && materialConsentRow) {
      materialConsentRow.classList.remove('is-invalid');
    }
    syncAgreeAllCheckboxState();
    hideFormAlert();
  }

  function getSelectedConsentValue(radioName) {
    const checked = document.querySelector(`input[name="${radioName}"]:checked`);
    return checked ? checked.value : '';
  }

  function openConsentModal(key) {
    const config = CONSENT_MODAL_CONTENT[key];
    if (!config || !consentModal) return;
    const isGuestbook = Boolean(currentBooth && normalizeQrType(currentBooth.qrType) === 'guestbook');
    activeConsentModalKey = key;
    consentModalTitle.textContent = config.title;
    consentModalBody.innerHTML = config.getHtml(isGuestbook);
    consentModalBody.scrollTop = 0;
    consentModal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    consentModalAgreeBtn.focus();
  }

  function closeConsentModal() {
    if (!consentModal) return;
    consentModal.classList.add('hidden');
    document.body.classList.remove('modal-open');
    activeConsentModalKey = null;
  }

  if (openPrivacyModalBtn) {
    openPrivacyModalBtn.addEventListener('click', () => openConsentModal('privacy'));
  }
  if (openMaterialModalBtn) {
    openMaterialModalBtn.addEventListener('click', () => openConsentModal('material'));
  }
  if (closeConsentModalBtn) {
    closeConsentModalBtn.addEventListener('click', closeConsentModal);
  }
  if (consentModal) {
    consentModal.addEventListener('click', (e) => {
      if (e.target === consentModal) closeConsentModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeConsentModalKey) {
      closeConsentModal();
    }
  });

  if (consentModalAgreeBtn) {
    consentModalAgreeBtn.addEventListener('click', () => {
      const config = CONSENT_MODAL_CONTENT[activeConsentModalKey];
      if (config) {
        setConsentRadioValue(config.radioName, '동의함');
      }
      closeConsentModal();
    });
  }

  if (consentModalDisagreeBtn) {
    consentModalDisagreeBtn.addEventListener('click', () => {
      const config = CONSENT_MODAL_CONTENT[activeConsentModalKey];
      if (config) {
        setConsentRadioValue(config.radioName, '동의안함');
      }
      closeConsentModal();
    });
  }

  if (agreeAllConsentCheckbox) {
    agreeAllConsentCheckbox.addEventListener('change', () => {
      const isGuestbook = Boolean(currentBooth && normalizeQrType(currentBooth.qrType) === 'guestbook');
      if (agreeAllConsentCheckbox.checked) {
        setConsentRadioValue('privacyConsent', '동의함');
        if (!isGuestbook) {
          setConsentRadioValue('materialConsent', '동의함');
        }
      } else {
        document.querySelectorAll('input[name="privacyConsent"], input[name="materialConsent"]').forEach((r) => {
          r.checked = false;
        });
      }
      hideFormAlert();
    });
  }

  document.querySelectorAll('input[name="privacyConsent"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (privacyConsentRow) privacyConsentRow.classList.remove('is-invalid');
      syncAgreeAllCheckboxState();
      hideFormAlert();
    });
  });

  document.querySelectorAll('input[name="materialConsent"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (materialConsentRow) materialConsentRow.classList.remove('is-invalid');
      syncAgreeAllCheckboxState();
      hideFormAlert();
    });
  });

  // --------------------------------------------------------------------------
  // 출석 폼 검증 및 제출
  // --------------------------------------------------------------------------
  function validateForm() {
    const isGuestbook = Boolean(currentBooth && normalizeQrType(currentBooth.qrType) === 'guestbook');

    hideFormAlert();
    clearFieldError(nameError, [participantNameInput]);
    clearFieldError(birthError, [birthDateInput]);
    if (genderError) clearFieldError(genderError, [genderGroup]);
    clearFieldError(youthCategoryError, [youthCategoryGroup]);
    if (organizationError) clearFieldError(organizationError, [organizationInput]);
    if (privacyConsentRow) privacyConsentRow.classList.remove('is-invalid');
    if (materialConsentRow) materialConsentRow.classList.remove('is-invalid');

    let firstInvalidEl = null;
    let firstInvalidScrollEl = null;

    // 1) 성명 검증
    const nameCheck = validateParticipantName(participantNameInput.value);
    if (!nameCheck.valid) {
      showFieldError(nameError, nameCheck.message, [participantNameInput]);
      firstInvalidEl = firstInvalidEl || participantNameInput;
      firstInvalidScrollEl = firstInvalidScrollEl || participantNameInput;
    }

    // 2) 생년월일 6자리 검증 -> yyyy-mm-dd
    const birthCheck = parseBirthDate6(birthDateInput.value);
    if (!birthCheck.valid) {
      showFieldError(birthError, birthCheck.message, [birthDateInput]);
      firstInvalidEl = firstInvalidEl || birthDateInput;
      firstInvalidScrollEl = firstInvalidScrollEl || birthDateInput;
    }

    // 2-2) 성별 선택 검증
    const selectedGenderEl = document.querySelector('input[name="gender"]:checked');
    const gender = selectedGenderEl ? selectedGenderEl.value : '';
    if (!ALLOWED_GENDERS.includes(gender)) {
      if (genderError) {
        showFieldError(genderError, '성별(여/남)을 선택해주세요.', [genderGroup]);
      }
      firstInvalidEl = firstInvalidEl || (genderGroup && genderGroup.querySelector('input[type="radio"]'));
      firstInvalidScrollEl = firstInvalidScrollEl || genderGroup;
    }

    // 3) 광주시 청년 구분 선택 검증
    const selectedCategoryEl = document.querySelector('input[name="youthCategory"]:checked');
    const youthCategory = selectedCategoryEl ? selectedCategoryEl.value : '';
    if (!YOUTH_CATEGORIES.includes(youthCategory)) {
      showFieldError(youthCategoryError, '광주시 청년 구분을 선택해주세요.', [youthCategoryGroup]);
      firstInvalidEl = firstInvalidEl || youthCategoryGroup.querySelector('input[type="radio"]');
      firstInvalidScrollEl = firstInvalidScrollEl || youthCategoryGroup;
    }

    // 3-2) 기관/단체 선택 시 기관/단체명 필수 검증
    let organizationName = '';
    if (youthCategory === ORG_CATEGORY_VALUE) {
      organizationName = organizationInput ? organizationInput.value.trim() : '';
      if (!organizationName) {
        if (organizationError) {
          showFieldError(organizationError, '소속 기관 또는 단체명을 입력해주세요.', [organizationInput]);
        }
        firstInvalidEl = firstInvalidEl || organizationInput;
        firstInvalidScrollEl = firstInvalidScrollEl || organizationInput;
      }
    }

    if (firstInvalidEl) {
      if (firstInvalidScrollEl && typeof firstInvalidScrollEl.scrollIntoView === 'function') {
        firstInvalidScrollEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      firstInvalidEl.focus();
      return { valid: false };
    }

    // 4) 개인정보 수집·이용 동의 검증 (미선택 또는 동의안함 시 알림창 차단)
    const privacyConsent = getSelectedConsentValue('privacyConsent');
    if (privacyConsent !== '동의함') {
      if (privacyConsentRow) privacyConsentRow.classList.add('is-invalid');
      window.alert(ERROR_MSG_PRIVACY_CONSENT);
      const privacyAgreeRadio = document.querySelector('input[name="privacyConsent"][value="동의함"]');
      if (privacyAgreeRadio) privacyAgreeRadio.focus();
      return { valid: false };
    }

    // 5) 프로그램 체험 재료 수령 동의 검증 (프로그램 출석부 모드에서만 필수)
    let materialConsent = '';
    if (!isGuestbook) {
      materialConsent = getSelectedConsentValue('materialConsent');
      if (materialConsent !== '동의함') {
        if (materialConsentRow) materialConsentRow.classList.add('is-invalid');
        window.alert(ERROR_MSG_MATERIAL_CONSENT);
        const materialAgreeRadio = document.querySelector('input[name="materialConsent"][value="동의함"]');
        if (materialAgreeRadio) materialAgreeRadio.focus();
        return { valid: false };
      }
    }

    return {
      valid: true,
      participantName: nameCheck.cleanedName,
      gender,
      birth6: birthCheck.digits,
      birthDate: birthCheck.iso,
      youthCategory,
      organizationName,
      privacyConsent,
      materialConsent,
    };
  }

  attendanceForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentBooth) return;

    // 활성화 시각 재확인 (클라이언트 1차)
    const openMs = getKstOpenTimestampMs(currentBooth.eventDate, currentBooth.openTime);
    if (Date.now() < openMs) {
      showWaitingScreenWithTimer(currentBooth);
      return;
    }

    // 부스별 기기 중복 제출 재확인 (1차: 기기 단위 -> 완료 화면 대신 중복 불가 화면만 단독 표시)
    const existingLocal = getBoothCheckedInRecord(currentBooth.code);
    if (existingLocal) {
      const isGuestbookMode = normalizeQrType(currentBooth.qrType) === 'guestbook';
      window.alert(isGuestbookMode ? ERROR_MSG_DUPLICATE_GUESTBOOK : ERROR_MSG_DUPLICATE_BOOTH);
      showDuplicateScreen(currentBooth);
      return;
    }

    const validated = validateForm();
    if (!validated.valid) return;

    const isGuestbook = normalizeQrType(currentBooth.qrType) === 'guestbook';
    const kstNowForPid = getKstDateTimeParts();
    const localParticipantId = buildParticipantUniqueId(
      kstNowForPid.date,
      validated.participantName,
      validated.birthDate
    );

    // 부스별 참가자 고유 식별값 기준 1차 중복 차단 (localStorage)
    if (!isGuestbook && hasLocalParticipantBoothRecord(currentBooth.code, localParticipantId)) {
      window.alert(ERROR_MSG_DUPLICATE_BOOTH);
      showDuplicateScreen(currentBooth);
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = isGuestbook ? '방명록 등록 중...' : '출석 등록 중...';

    try {
      const deviceId = getOrCreateDeviceId();
      const result = await submitPartyAttendance({
        qrType: currentBooth.qrType,
        boothCode: currentBooth.code,
        boothName: currentBooth.boothName,
        eventDate: currentBooth.eventDate,
        programTime: currentBooth.programTime,
        openTime: currentBooth.openTime,
        participantId: localParticipantId,
        deviceId,
        participantName: validated.participantName,
        gender: validated.gender,
        birthDate: validated.birthDate,
        youthCategory: validated.youthCategory,
        organizationName: validated.organizationName,
        privacyConsent: validated.privacyConsent,
        materialConsent: validated.materialConsent,
      });

      if (result.status === 'before_open_time') {
        showWaitingScreenWithTimer(currentBooth);
        return;
      } else if (result.status === 'guestbook_required') {
        const rawMsg = result.message || ERROR_MSG_GUESTBOOK_REQUIRED;
        const msg = String(rawMsg).replace(/\.\s+/g, '.\n');
        showFormAlert(msg);
        window.alert(msg);
        return;
      } else if (result.status === 'duplicate' || result.isDuplicate === true) {
        const isDeviceDup = result.duplicateReason === 'device';
        const msg =
          result.message ||
          (isDeviceDup
            ? isGuestbook
              ? ERROR_MSG_DUPLICATE_DEVICE_GUESTBOOK
              : ERROR_MSG_DUPLICATE_DEVICE_BOOTH
            : isGuestbook
              ? ERROR_MSG_DUPLICATE_GUESTBOOK
              : ERROR_MSG_DUPLICATE_BOOTH);
        if (isDeviceDup) {
          saveBoothCheckedInRecord(currentBooth.code, {
            qrType: currentBooth.qrType,
            boothCode: currentBooth.code,
            deviceId,
            deviceBlocked: true,
          });
        }
        window.alert(msg);
        showDuplicateScreen(currentBooth, isDeviceDup ? msg : undefined);
        return;
      } else if (result.status === 'success') {
        const resData = result.data || {};
        const kstNow = getKstDateTimeParts();
        const checkedDate = resData.attendanceDate || kstNow.date;
        const checkedTime = resData.attendanceTime || kstNow.time;
        const confirmedParticipantId =
          resData.participantId ||
          buildParticipantUniqueId(checkedDate, validated.participantName, validated.birthDate);

        const receipt = {
          qrType: currentBooth.qrType,
          participantId: confirmedParticipantId,
          boothCode: currentBooth.code,
          boothName: resData.boothName || currentBooth.boothName,
          programTime: currentBooth.programTime || '',
          participantName: resData.participantName || validated.participantName,
          youthCategory: resData.youthCategory || validated.youthCategory,
          organizationName: resData.organizationName || validated.organizationName || '',
          checkedInDate: checkedDate,
          checkedInTime: checkedTime,
          checkedInAt: `${checkedDate} ${checkedTime}`,
        };

        saveBoothCheckedInRecord(currentBooth.code, receipt);

        // 방명록 작성 완료 시 이후 프로그램 출석 허용 + 기본정보 자동 입력용 프로필 저장
        if (isGuestbook) {
          saveLocalGuestbookProfile(currentBooth.eventDate, {
            participantId: confirmedParticipantId,
            participantName: validated.participantName,
            gender: validated.gender,
            birth6: validated.birth6,
            birthDate: validated.birthDate,
            youthCategory: validated.youthCategory,
            organizationName: validated.organizationName || '',
            checkedInDate: checkedDate,
            checkedInTime: checkedTime,
          });
        }

        // 최초 신규 등록 성공 시에만 강사 확인용 완료 화면 표시
        showCompleteScreen(receipt);
        return;
      }

      showFormAlert(
        result.message ||
          (isGuestbook
            ? '방명록 등록에 실패했습니다. 입력 내용을 다시 확인해주세요.'
            : '출석 등록에 실패했습니다. 입력 내용을 다시 확인해주세요.')
      );
    } catch (err) {
      showFormAlert('서버와 통신하는 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = isGuestbook ? '방명록 등록하기' : '출석 등록하기';
    }
  });

  // --------------------------------------------------------------------------
  // 초기 진입 흐름 (Instant-First: URL/캐시 기반 즉시 렌더링 + 백그라운드 동기화)
  // --------------------------------------------------------------------------
  function applyBoothHeaderDisplay(booth) {
    const isGuestbook = normalizeQrType(booth.qrType) === 'guestbook';
    const pageSuffix = isGuestbook ? '방명록' : '출석';
    document.title = `${booth.boothName} ${pageSuffix} | <응답하라 더누림>`;

    if (boothTitleDisplay) boothTitleDisplay.textContent = booth.boothName;
    if (eventDateBadge) eventDateBadge.textContent = booth.eventDate;
    if (programTimeBadge) {
      if (booth.programTime) {
        programTimeBadge.textContent = `운영 ${booth.programTime}`;
        programTimeBadge.classList.remove('hidden');
      } else {
        programTimeBadge.classList.add('hidden');
      }
    }
    if (waitingBoothName) waitingBoothName.textContent = booth.boothName;
    if (gateBoothName) gateBoothName.textContent = booth.boothName;
    if (duplicateBoothName) duplicateBoothName.textContent = booth.boothName;
  }

  function renderBoothScreen(booth) {
    currentBooth = booth;
    applyBoothHeaderDisplay(booth);

    // 활성화 시각(KST) 이전이면 대기 화면 (1초마다 체크 후 자동 전환)
    const openMs = getKstOpenTimestampMs(booth.eventDate, booth.openTime);
    if (Date.now() < openMs) {
      showWaitingScreenWithTimer(booth);
      return;
    }

    showFormOrReceipt(booth);
  }

  async function initPage() {
    const urlBooth = parseBoothFromUrl();
    if (!urlBooth) {
      showInvalidScreen(ERROR_MSG_INVALID_QR);
      return;
    }

    // 1) URL 파라미터 + localStorage 캐시로 백엔드 대기 없이 즉시 화면 표시
    const immediateBooth = buildImmediateBoothInfo(urlBooth);
    if (immediateBooth) {
      saveCachedBoothMeta(immediateBooth);
      renderBoothScreen(immediateBooth);

      // 백그라운드에서 최신 부스 메타데이터만 조용히 동기화 (사용자 입력값 보존)
      if (!IS_TEST_MODE && GAS_WEB_APP_URL) {
        fetchRemoteBoothMeta(urlBooth).then((remoteBooth) => {
          if (!remoteBooth || !currentBooth || currentBooth.code !== remoteBooth.code) return;
          const prevOpenMs = getKstOpenTimestampMs(currentBooth.eventDate, currentBooth.openTime);
          const nextOpenMs = getKstOpenTimestampMs(remoteBooth.eventDate, remoteBooth.openTime);
          currentBooth = remoteBooth;
          applyBoothHeaderDisplay(remoteBooth);

          // 활성화 시각이 변경된 경우에만 대기/폼 화면 전환 반영
          if (Date.now() < nextOpenMs && !waitingSection.classList.contains('hidden')) {
            showWaitingScreenWithTimer(remoteBooth);
          } else if (Date.now() < nextOpenMs && Date.now() >= prevOpenMs && !formSection.classList.contains('hidden')) {
            showWaitingScreenWithTimer(remoteBooth);
          } else if (Date.now() >= nextOpenMs && !waitingSection.classList.contains('hidden')) {
            showFormOrReceipt(remoteBooth);
          }
        });
      }
      return;
    }

    // 2) 축약 URL(?code=gjyouth-XXXX) 등 부스명 미포함 + 캐시 미존재 시에만 서버 조회
    try {
      const remoteBooth = await fetchRemoteBoothMeta(urlBooth);
      if (!remoteBooth) {
        showInvalidScreen(ERROR_MSG_INVALID_QR);
        return;
      }
      renderBoothScreen(remoteBooth);
    } catch (err) {
      showInvalidScreen(
        '부스 정보를 불러오는 중 오류가 발생했습니다. 잠시 후 QR코드를 다시 스캔해주세요.'
      );
    }
  }

  // iOS Safari / Android 브라우저 백그라운드 복귀 및 bfcache 복원 시 대기 타이머 즉시 동기화
  function syncWaitingOnResume() {
    if (!currentBooth || waitingSection.classList.contains('hidden')) return;
    const openMs = getKstOpenTimestampMs(currentBooth.eventDate, currentBooth.openTime);
    if (Date.now() >= openMs) {
      showFormOrReceipt(currentBooth);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncWaitingOnResume();
  });

  window.addEventListener('pageshow', (e) => {
    if (consentModal && consentModal.classList.contains('hidden')) {
      document.body.classList.remove('modal-open');
    }
    if (e && e.persisted) syncWaitingOnResume();
  });

  initPage();
});
