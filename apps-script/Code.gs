/**
 * 광주시 청년지원센터 - 2026 네트워킹 파티 <응답하라 더누림>
 * 부스별 출석부 QR 웹 애플리케이션 Google Apps Script 백엔드 (apps-script/Code.gs)
 *
 * [전용 시트 구성]
 * 1. 2026연말파티_방명록 (방명록 통합 탭 1개, 13열):
 *    연번 | 방문날짜(yyyy-mm-dd) | 방문시간(HH:mm:ss) | 코드 | 방명록명 | 성명 | 성별 | 생년월일(yyyy-mm-dd) | 청년여부 | 광주시청년구분 | 기관/단체명 | 개인정보동의 | 등록경로
 * 2. 출석_<프로그램명> (각 프로그램/부스별 자동 생성 탭, 14열):
 *    연번 | 출석날짜(yyyy-mm-dd) | 출석시간(HH:mm:ss) | 부스코드 | 부스명 | 성명 | 성별 | 생년월일(yyyy-mm-dd) | 청년여부 | 광주시청년구분 | 기관/단체명 | 개인정보동의 | 재료수령동의 | 등록경로
 * 3. 2026연말파티_부스목록 (관리자 QR 메타데이터, 7열):
 *    생성일시 | 부스코드 | 부스명 | 행사날짜(yyyy-mm-dd) | 활성화시작시각(HH:mm) | QR유형 | 운영시간
 *
 * [주요 보안 및 데이터 정책]
 * - doPost(e) 상단에서 서버 시간(new Date(), KST) 기준으로 활성화 시각 이전 요청을 즉시 차단 (관리자 수기 등록은 관리자 PIN 인증으로 우회 허용)
 * - 프로그램 출석 등록 시 2026연말파티_방명록 당일 접수 여부(성명+생년월일)를 서버에서 이중 검증
 * - 모든 날짜(출석날짜, 방문날짜, 생년월일, 행사날짜)는 예외 없이 yyyy-mm-dd 텍스트(@) 형식으로 저장
 * - 날짜와 시간(HH:mm:ss)을 별도 열로 명확히 분리 저장, 동의 항목은 O / X로 표기
 * - 등록경로 열(기존 열 순서 유지, 마지막 열 추가)에 'QR' / '관리자수기' 구분 기록
 */

const PROGRAM_SHEET_PREFIX = '출석_';
const SHEET_GUESTBOOK = '2026연말파티_방명록';
const SHEET_BOOTHS = '2026연말파티_부스목록';

const ATTENDANCE_HEADERS = [
  '연번',
  '출석날짜(yyyy-mm-dd)',
  '출석시간(HH:mm:ss)',
  '부스코드',
  '부스명',
  '성명',
  '성별',
  '생년월일(yyyy-mm-dd)',
  '청년여부',
  '광주시청년구분',
  '기관/단체명',
  '개인정보동의',
  '재료수령동의',
  '등록경로',
  '기기ID',
];

const GUESTBOOK_HEADERS = [
  '연번',
  '방문날짜(yyyy-mm-dd)',
  '방문시간(HH:mm:ss)',
  '코드',
  '방명록명',
  '성명',
  '성별',
  '생년월일(yyyy-mm-dd)',
  '청년여부',
  '광주시청년구분',
  '기관/단체명',
  '개인정보동의',
  '등록경로',
  '기기ID',
];

const BOOTH_HEADERS = [
  '생성일시',
  '부스코드',
  '부스명',
  '행사날짜(yyyy-mm-dd)',
  '활성화시작시각(HH:mm)',
  'QR유형',
  '운영시간',
];

const TIMEZONE = 'Asia/Seoul';
const DEFAULT_EVENT_DATE = '2026-12-16';
const DEFAULT_OPEN_TIME = '15:30';
const CODE_PREFIX = 'gjyouth-';

const ADMIN_PASSWORD_PROPERTY_KEY = 'ADMIN_PASSWORD';
const SPREADSHEET_ID_PROPERTY_KEY = 'SPREADSHEET_ID';
const DEFAULT_ADMIN_PASSWORD = '1234';
const CACHE_KEY_BOOTHS_MAP = 'gjyouth_booths_map_v1';
const CACHE_KEY_SCHEMA_PREFIX = 'gjyouth_schema_v4_';
const CACHE_KEY_GUESTBOOK_DAY_PREFIX = 'gjyouth_gb_day_v1_';
const CACHE_TTL_BOOTHS_SEC = 300; // 5분
const CACHE_TTL_GUESTBOOK_DAY_SEC = 300; // 5분
const CACHE_TTL_SCHEMA_SEC = 21600; // 6시간

var _memoizedSpreadsheet = null;
var _memoizedAdminPassword = null;

const REGISTRATION_SOURCE_QR = 'QR';
const REGISTRATION_SOURCE_MANUAL = '관리자수기';
const DEFAULT_MANUAL_GUESTBOOK_CODE = 'gjyouth-MANUAL-GB';
const DEFAULT_MANUAL_GUESTBOOK_NAME = '현장 수기 방명록';

const ALLOWED_YOUTH_CATEGORIES = ['거주', '재직', '재학', '활동', '기관/단체'];
const ALLOWED_GENDERS = ['여', '남'];
const ORG_CATEGORY_VALUE = '기관/단체';
const ERROR_MSG_GUESTBOOK_REQUIRED =
  '방명록이 접수되지 않았습니다.\n입구에서 방명록을 먼저 작성한 후 프로그램을 신청해 주세요.\n(1부 16:00~18:00 이룸홀 앞 / 2부 18:00~21:00 센터 인포데스크)\n방명록에 입력한 이름·생년월일과 다를 경우 현장 스태프에게 문의해 주세요.';
const ERROR_MSG_DUPLICATE_BOOTH = '이미 출석(신청) 처리가 완료되었습니다. 중복 참여는 불가합니다.';
const ERROR_MSG_DUPLICATE_GUESTBOOK = '이미 방명록 작성이 완료되었습니다. 중복 등록은 불가합니다.';
const ERROR_MSG_DUPLICATE_DEVICE_BOOTH =
  '이미 이 휴대폰에서 출석(신청) 처리가 완료되었습니다. 1기기 1인만 참여할 수 있습니다. (휴대폰 오류·배터리 방전 등은 현장 스태프에게 문의해 주세요.)';
const ERROR_MSG_DUPLICATE_DEVICE_GUESTBOOK =
  '이미 이 휴대폰에서 방명록 작성이 완료되었습니다. 1기기 1인만 등록할 수 있습니다. (휴대폰 오류·배터리 방전 등은 현장 스태프에게 문의해 주세요.)';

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

const ADMIN_ACTIONS = [
  'verifyAdmin',
  'listBooths',
  'createBooth',
  'updateBooth',
  'deleteBooth',
  'deleteAllBooths',
  'getDashboardData',
  'updateGuestbookEntry',
  'deleteGuestbookEntry',
  'deleteGuestbookEntriesBatch',
  'updateBoothEntry',
  'deleteBoothEntry',
  'deleteBoothEntriesBatch',
  'adminRegisterGuestbook',
  'adminRegisterBoothAttendance',
];

const READ_ONLY_ADMIN_ACTIONS = ['verifyAdmin', 'listBooths', 'getDashboardData'];

/**
 * 관리자 비밀번호 검증
 * - 스크립트 속성(ADMIN_PASSWORD)이 설정되어 있으면 해당 값 사용, 미설정 시 '1234'
 */
function verifyAdminPassword(providedPassword) {
  if (_memoizedAdminPassword === null) {
    _memoizedAdminPassword =
      PropertiesService.getScriptProperties().getProperty(ADMIN_PASSWORD_PROPERTY_KEY) ||
      DEFAULT_ADMIN_PASSWORD;
  }

  const input = String(providedPassword || '');
  if (input !== _memoizedAdminPassword) {
    return {
      ok: false,
      status: 'unauthorized',
      message: '관리자 비밀번호가 일치하지 않습니다.',
    };
  }
  return { ok: true };
}

/**
 * GET 요청 처리
 * - ?action=ping (콜드스타트 워밍업용 경량 엔드포인트)
 * - ?action=getBooth&code=gjyouth-XXXXXX
 * - ?action=getDashboardData&adminPassword=...
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || '').trim();

    if (action === 'ping') {
      return createJsonResponse({ status: 'ok' });
    }

    if (action === 'getBooth') {
      const code = String(params.code || '').trim();
      if (!code) {
        return createJsonResponse({
          status: 'error',
          message: '부스 고유 코드가 필요합니다.',
        });
      }
      return handleGetBooth(code);
    }

    if (action === 'getDashboardData') {
      const auth = verifyAdminPassword(params.adminPassword);
      if (!auth.ok) {
        return createJsonResponse({
          status: auth.status,
          message: auth.message,
        });
      }
      return handleGetDashboardData(new Date());
    }

    return createJsonResponse({
      status: 'error',
      message: '지원하지 않는 요청(action)입니다.',
    });
  } catch (err) {
    return createJsonResponse({
      status: 'error',
      message: '서버 처리 중 오류가 발생했습니다: ' + err.message,
    });
  }
}

/**
 * POST 요청 처리 (쓰기 요청에만 LockService 동시성 제어 + 상단 서버 시간 이중 검증)
 * - 읽기 전용 관리자 요청(verifyAdmin / listBooths / getDashboardData): Lock 없이 즉시 병렬 응답
 * - 출석 등록 요청(registerPartyAttendance): 최상단에서 서버 시간(new Date()) 기준 활성화 시각 이전 차단
 */
function doPost(e) {
  var lock = null;
  var lockAcquired = false;
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return createJsonResponse({
        status: 'error',
        message: '요청 데이터가 비어 있습니다.',
      });
    }

    const payload = JSON.parse(e.postData.contents);
    const action = String(payload.action || 'registerPartyAttendance').trim();
    const serverNow = new Date();

    // 읽기 전용 관리자 요청은 ScriptLock 없이 즉시 처리 (참가자 출석과 병목 방지)
    if (READ_ONLY_ADMIN_ACTIONS.indexOf(action) !== -1) {
      const readAuth = verifyAdminPassword(payload.adminPassword);
      if (!readAuth.ok) {
        return createJsonResponse({
          status: readAuth.status,
          message: readAuth.message,
        });
      }
      if (action === 'verifyAdmin') {
        return createJsonResponse({
          status: 'success',
          message: '관리자 인증이 완료되었습니다.',
        });
      }
      if (action === 'listBooths') {
        return handleListBooths();
      }
      if (action === 'getDashboardData') {
        return handleGetDashboardData(serverNow);
      }
    }

    // 쓰기 요청만 ScriptLock 획득
    lock = LockService.getScriptLock();
    lock.waitLock(30000);
    lockAcquired = true;

    // [보안 핵심] 출석·방명록 등록 요청은 doPost 상단에서 서버 시간(new Date()) 기준으로 활성화 시각 이중 검증
    if (ADMIN_ACTIONS.indexOf(action) === -1) {
      const openCheck = verifyServerOpenTime(payload, serverNow);
      if (!openCheck.allowed) {
        return createJsonResponse({
          status: 'before_open_time',
          message: openCheck.message,
          serverTimeKst: Utilities.formatDate(serverNow, TIMEZONE, 'yyyy-MM-dd HH:mm:ss'),
        });
      }

      if (action === 'registerGuestbook' || normalizeQrType(payload.qrType) === 'guestbook') {
        return handleRegisterSubmission(payload, serverNow, openCheck.boothRecord, true);
      }

      if (action === 'registerPartyAttendance') {
        return handleRegisterSubmission(payload, serverNow, openCheck.boothRecord, false);
      }

      return createJsonResponse({
        status: 'error',
        message: '지원하지 않는 요청(action)입니다.',
      });
    }

    // 관리자 인증 및 부스 관리 요청
    const auth = verifyAdminPassword(payload.adminPassword);
    if (!auth.ok) {
      return createJsonResponse({
        status: auth.status,
        message: auth.message,
      });
    }

    if (action === 'verifyAdmin') {
      return createJsonResponse({
        status: 'success',
        message: '관리자 인증이 완료되었습니다.',
      });
    }
    if (action === 'listBooths') {
      return handleListBooths();
    }
    if (action === 'createBooth') {
      return handleCreateBooth(payload, serverNow);
    }
    if (action === 'updateBooth') {
      return handleUpdateBooth(payload);
    }
    if (action === 'deleteBooth') {
      return handleDeleteBooth(payload);
    }
    if (action === 'deleteAllBooths') {
      return handleDeleteAllBooths();
    }
    if (action === 'getDashboardData') {
      return handleGetDashboardData(serverNow);
    }
    if (action === 'updateGuestbookEntry') {
      return handleUpdateGuestbookEntry(payload, serverNow);
    }
    if (action === 'deleteGuestbookEntry') {
      return handleDeleteGuestbookEntry(payload);
    }
    if (action === 'deleteGuestbookEntriesBatch') {
      return handleDeleteGuestbookEntriesBatch(payload);
    }
    if (action === 'updateBoothEntry') {
      return handleUpdateBoothEntry(payload, serverNow);
    }
    if (action === 'deleteBoothEntry') {
      return handleDeleteBoothEntry(payload);
    }
    if (action === 'deleteBoothEntriesBatch') {
      return handleDeleteBoothEntriesBatch(payload);
    }
    if (action === 'adminRegisterGuestbook') {
      return handleAdminRegisterGuestbook(payload, serverNow);
    }
    if (action === 'adminRegisterBoothAttendance') {
      return handleAdminRegisterBoothAttendance(payload, serverNow);
    }

    return createJsonResponse({
      status: 'error',
      message: '지원하지 않는 요청(action)입니다.',
    });
  } catch (err) {
    return createJsonResponse({
      status: 'error',
      message: '서버 처리 중 오류가 발생했습니다: ' + err.message,
    });
  } finally {
    if (lockAcquired && lock) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        // Lock 미획득 시 무시
      }
    }
  }
}

function getScriptCacheSafe() {
  try {
    if (typeof CacheService !== 'undefined' && CacheService.getScriptCache) {
      return CacheService.getScriptCache();
    }
  } catch (err) {}
  return null;
}

function invalidateBoothCache() {
  const cache = getScriptCacheSafe();
  if (!cache) return;
  try {
    cache.remove(CACHE_KEY_BOOTHS_MAP);
  } catch (err) {}
}

/**
 * 기존 시트에 '성별' 열(7열) 및 신규 후행 열('등록경로')이 없는 경우 기존 데이터를 보존하며 자동 마이그레이션
 * - 확인 완료된 시트는 CacheService(6시간)에 기록해 매 요청마다 헤더 RPC 호출 생략
 */
function ensureParticipantGenderColumn(sheet, headers) {
  if (!sheet || sheet.getLastRow() === 0) return;
  if (headers !== GUESTBOOK_HEADERS && headers !== ATTENDANCE_HEADERS) return;

  const cache = getScriptCacheSafe();
  const cacheKey = CACHE_KEY_SCHEMA_PREFIX + sheet.getName();
  if (cache) {
    try {
      if (cache.get(cacheKey) === '1') return;
    } catch (err) {}
  }

  if (sheet.getLastColumn() >= 7) {
    const col7Header = String(sheet.getRange(1, 7).getDisplayValue() || '').trim();
    if (col7Header === '생년월일(yyyy-mm-dd)') {
      sheet.insertColumnBefore(7);
      const genderHeaderCell = sheet.getRange(1, 7);
      genderHeaderCell.setNumberFormat('@');
      genderHeaderCell.setValue('성별');
      genderHeaderCell.setFontWeight('bold');
      genderHeaderCell.setBackground('#f1f5f9');
    }
  }

  if (sheet.getLastColumn() < headers.length) {
    const existingColCount = sheet.getLastColumn();
    const missingHeaders = headers.slice(existingColCount);
    const missingRange = sheet.getRange(1, existingColCount + 1, 1, missingHeaders.length);
    missingRange.setNumberFormat('@');
    missingRange.setValues([missingHeaders]);
    missingRange.setFontWeight('bold');
    missingRange.setBackground('#f1f5f9');
  }

  if (cache) {
    try {
      cache.put(cacheKey, '1', CACHE_TTL_SCHEMA_SEC);
    } catch (err) {}
  }
}

/**
 * 연결된 구글 스프레드시트 반환
 * - 1순위: 스크립트 속성(SPREADSHEET_ID)이 등록되어 있으면 해당 ID의 시트 오픈 (독립 Apps Script 지원)
 * - 2순위: 현재 바인딩된 활성 스프레드시트(getActiveSpreadsheet) 사용
 */
function getTargetSpreadsheet() {
  if (_memoizedSpreadsheet) {
    return _memoizedSpreadsheet;
  }
  const propId = String(
    PropertiesService.getScriptProperties().getProperty(SPREADSHEET_ID_PROPERTY_KEY) || ''
  ).trim();
  if (propId) {
    _memoizedSpreadsheet = SpreadsheetApp.openById(propId);
    return _memoizedSpreadsheet;
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error(
      '연결된 구글 스프레드시트를 찾을 수 없습니다. 구글 시트의 [확장 프로그램 → Apps Script]에서 실행하거나, 프로젝트 설정의 스크립트 속성에 SPREADSHEET_ID를 등록해 주세요.'
    );
  }
  _memoizedSpreadsheet = active;
  return _memoizedSpreadsheet;
}

/**
 * 시트 조회 또는 자동 생성 (첫 행 헤더 스타일링 및 고정)
 */
function getOrCreateSheet(sheetName, headers) {
  const ss = getTargetSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setNumberFormat('@');
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#f1f5f9');
    sheet.setFrozenRows(1);
  } else if (headers === GUESTBOOK_HEADERS || headers === ATTENDANCE_HEADERS) {
    // 참가자 시트는 CacheService 기반 ensureParticipantGenderColumn에서 성별열+등록경로열을 1회만 검증
    ensureParticipantGenderColumn(sheet, headers);
  } else if (sheet.getLastColumn() < headers.length) {
    const existingColCount = sheet.getLastColumn();
    const missingHeaders = headers.slice(existingColCount);
    const missingRange = sheet.getRange(1, existingColCount + 1, 1, missingHeaders.length);
    missingRange.setNumberFormat('@');
    missingRange.setValues([missingHeaders]);
    missingRange.setFontWeight('bold');
    missingRange.setBackground('#f1f5f9');
  }

  return sheet;
}

// ============================================================================
// 날짜 / 시간 / 유효성 검증 유틸리티 (yyyy-mm-dd 통일)
// ============================================================================

/**
 * 날짜 문자열을 예외 없이 yyyy-mm-dd 형식으로 정규화
 */
function normalizeDateToYyyyMmDd(raw, fallbackDate) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})\.?$/);
  if (m) {
    const yyyy = Number(m[1]);
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    if (mm >= 1 && mm <= 12) {
      const maxDays = new Date(yyyy, mm, 0).getDate();
      if (dd >= 1 && dd <= maxDays) {
        return (
          String(yyyy) +
          '-' +
          (mm < 10 ? '0' + mm : String(mm)) +
          '-' +
          (dd < 10 ? '0' + dd : String(dd))
        );
      }
    }
  }
  return fallbackDate || '';
}

/**
 * 시간 문자열을 HH:mm 형식으로 정규화
 */
function normalizeOpenTime(raw, fallbackTime) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return (hh < 10 ? '0' + hh : String(hh)) + ':' + (mm < 10 ? '0' + mm : String(mm));
    }
  }
  return fallbackTime || DEFAULT_OPEN_TIME;
}

/**
 * KST(+09:00) 기준 활성화 시각을 UTC Epoch 밀리초로 변환
 */
function parseKstOpenTimeMs(eventDate, openTime) {
  const dateStr = normalizeDateToYyyyMmDd(eventDate, DEFAULT_EVENT_DATE);
  const timeStr = normalizeOpenTime(openTime, DEFAULT_OPEN_TIME);
  return new Date(dateStr + 'T' + timeStr + ':00+09:00').getTime();
}

function formatKoreanMonthDay(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(isoDate || '');
  return Number(m[2]) + '월 ' + Number(m[3]) + '일';
}

function normalizeQrType(raw) {
  return String(raw || '').trim().toLowerCase() === 'guestbook' ? 'guestbook' : 'program';
}

function normalizeDeviceId(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned;
}

/**
 * 프로그램(부스)별 전용 시트 탭 이름 생성 (Google Sheets 금지 문자 제거 및 길이 제한 적용)
 * 예: "크리스마스 무드등 만들기" -> "출석_크리스마스 무드등 만들기"
 */
function buildProgramSheetName(boothName, boothCode) {
  var safeName = String(boothName || '')
    .replace(/[\[\]\*\?:\/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim();

  if (!safeName) {
    safeName = String(boothCode || '프로그램').trim();
  }

  var fullName = PROGRAM_SHEET_PREFIX + safeName;
  if (fullName.length > 80) {
    fullName = fullName.slice(0, 80).trim();
  }
  return fullName;
}

/**
 * 서버 시간(new Date()) 기준 활성화 시각 이중 검증
 * - 시트에 등록된 부스/방명록이면 시트의 공식 행사날짜/활성화시각을 우선 적용해 클라이언트 변조 차단
 */
function verifyServerOpenTime(payload, serverNow) {
  const boothCode = String((payload && payload.boothCode) || '').trim();
  const boothRecord = boothCode ? findBoothByCode(boothCode) : null;
  const qrType = normalizeQrType((boothRecord && boothRecord.qrType) || (payload && payload.qrType));

  const eventDate = normalizeDateToYyyyMmDd(
    (boothRecord && boothRecord.eventDate) || (payload && payload.eventDate),
    DEFAULT_EVENT_DATE
  );
  const openTime = normalizeOpenTime(
    (boothRecord && boothRecord.openTime) || (payload && payload.openTime),
    DEFAULT_OPEN_TIME
  );

  const openMs = parseKstOpenTimeMs(eventDate, openTime);
  if (isNaN(openMs) || serverNow.getTime() < openMs) {
    const prefix = qrType === 'guestbook' ? '방명록 작성은 ' : '출석 체크는 ';
    return {
      allowed: false,
      boothRecord: boothRecord,
      message:
        prefix +
        formatKoreanMonthDay(eventDate) +
        ' ' +
        openTime +
        '부터 활성화됩니다.',
    };
  }

  return {
    allowed: true,
    boothRecord: boothRecord,
    eventDate: eventDate,
    openTime: openTime,
  };
}

/**
 * 생년월일 정규화 (yyyy-mm-dd, 8자리 YYYYMMDD, 6자리 YYMMDD -> yyyy-mm-dd)
 */
function normalizeBirthDateToYyyyMmDd(raw) {
  const direct = normalizeDateToYyyyMmDd(raw, '');
  if (direct) return direct;

  const digits = String(raw || '').replace(/\D/g, '');
  if (/^\d{8}$/.test(digits)) {
    const formatted8 = digits.slice(0, 4) + '-' + digits.slice(4, 6) + '-' + digits.slice(6, 8);
    const normalized8 = normalizeDateToYyyyMmDd(formatted8, '');
    if (normalized8) return normalized8;
  }

  if (/^\d{6}$/.test(digits)) {
    const yy = parseInt(digits.slice(0, 2), 10);
    const mm = parseInt(digits.slice(2, 4), 10);
    const dd = parseInt(digits.slice(4, 6), 10);

    var fullYear = null;
    if (yy >= 30 && yy <= 99) {
      fullYear = 1900 + yy;
    } else if (yy >= 0 && yy <= 20) {
      fullYear = 2000 + yy;
    }

    if (fullYear !== null && mm >= 1 && mm <= 12) {
      const maxDays = new Date(fullYear, mm, 0).getDate();
      if (dd >= 1 && dd <= maxDays) {
        return (
          String(fullYear) +
          '-' +
          (mm < 10 ? '0' + mm : String(mm)) +
          '-' +
          (dd < 10 ? '0' + dd : String(dd))
        );
      }
    }
  }
  return '';
}

/**
 * 엄격한 실명 검증
 */
function validateParticipantName(rawName) {
  const cleaned = String(rawName || '').replace(/\s+/g, '');
  if (!cleaned) {
    return { valid: false, message: '성명을 입력해주세요.' };
  }
  if (!/^[가-힣]{2,5}$/.test(cleaned)) {
    return { valid: false, message: '한글 완성형 2~5글자 실명만 입력할 수 있습니다.' };
  }
  if (/(.)\1{2,}/.test(cleaned)) {
    return { valid: false, message: '동일한 글자를 3회 이상 반복할 수 없습니다.' };
  }
  if (NAME_BLACKLIST.indexOf(cleaned) !== -1) {
    return { valid: false, message: '올바른 실명을 입력해주세요.' };
  }
  return { valid: true, cleanedName: cleaned };
}

/**
 * 연도별 청년 여부 자동 계산 (등록 연도 기준 연 나이 19~39세 => '청년', 그 외 => '청년외')
 */
function calculateYouthStatus(birthDateYyyyMmDd, currentYear) {
  const yearNum =
    Number(currentYear) || Number(Utilities.formatDate(new Date(), TIMEZONE, 'yyyy'));
  const m = String(birthDateYyyyMmDd || '').match(/^(\d{4})-/);
  if (!m) return '청년외';

  const birthYear = parseInt(m[1], 10);
  if (birthYear >= yearNum - 39 && birthYear <= yearNum - 19) {
    return '청년';
  }
  return '청년외';
}

// ============================================================================
// 부스 목록 CRUD (2026연말파티_부스목록)
// ============================================================================

function rowToBoothObject(row) {
  return {
    createdAt: String(row[0] || '').trim(),
    code: String(row[1] || '').trim(),
    boothName: String(row[2] || '').trim(),
    eventDate: normalizeDateToYyyyMmDd(row[3], DEFAULT_EVENT_DATE),
    openTime: normalizeOpenTime(row[4], DEFAULT_OPEN_TIME),
    qrType: normalizeQrType(row[5]),
    programTime: String(row[6] || '').trim(),
  };
}

function getCachedBoothsMap() {
  const cache = getScriptCacheSafe();
  if (cache) {
    try {
      const cachedRaw = cache.get(CACHE_KEY_BOOTHS_MAP);
      if (cachedRaw) {
        const cachedMap = JSON.parse(cachedRaw);
        if (cachedMap && typeof cachedMap === 'object') {
          return cachedMap;
        }
      }
    } catch (err) {}
  }

  const sheet = getOrCreateSheet(SHEET_BOOTHS, BOOTH_HEADERS);
  const lastRow = sheet.getLastRow();
  const map = {};
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, BOOTH_HEADERS.length).getDisplayValues();
    for (var i = 0; i < values.length; i++) {
      var rowCode = String(values[i][1] || '').trim();
      if (rowCode) {
        map[rowCode] = rowToBoothObject(values[i]);
      }
    }
  }

  if (cache) {
    try {
      const serialized = JSON.stringify(map);
      if (serialized.length < 95000) {
        cache.put(CACHE_KEY_BOOTHS_MAP, serialized, CACHE_TTL_BOOTHS_SEC);
      }
    } catch (err) {}
  }

  return map;
}

function findBoothByCode(code) {
  const map = getCachedBoothsMap();
  return map[code] || null;
}

function handleGetBooth(code) {
  const booth = findBoothByCode(code);
  if (!booth) {
    return createJsonResponse({
      status: 'not_found',
      message: '등록된 부스 정보를 찾을 수 없습니다.',
    });
  }
  return createJsonResponse({
    status: 'success',
    data: booth,
  });
}

function handleListBooths() {
  const sheet = getOrCreateSheet(SHEET_BOOTHS, BOOTH_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return createJsonResponse({ status: 'success', data: [] });
  }

  const values = sheet.getRange(2, 1, lastRow - 1, BOOTH_HEADERS.length).getDisplayValues();
  const list = [];
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][1] || '').trim()) {
      list.push(rowToBoothObject(values[i]));
    }
  }

  return createJsonResponse({ status: 'success', data: list });
}

function handleCreateBooth(payload, serverNow) {
  const code = String(payload.code || '').trim();
  const qrType = normalizeQrType(payload.qrType);
  const boothName = String(payload.boothName || '').trim();
  const eventDate = normalizeDateToYyyyMmDd(payload.eventDate, DEFAULT_EVENT_DATE);
  const openTime = normalizeOpenTime(payload.openTime, DEFAULT_OPEN_TIME);
  const programTime = String(payload.programTime || '').trim();

  if (!code || code.indexOf(CODE_PREFIX) !== 0 || !boothName) {
    return createJsonResponse({
      status: 'error',
      message: '고유 코드(gjyouth- 접두사)와 명칭을 모두 입력해주세요.',
    });
  }

  if (findBoothByCode(code)) {
    return createJsonResponse({
      status: 'duplicate_code',
      message: '이미 사용 중인 고유 코드입니다. 다른 코드를 입력해주세요.',
    });
  }

  const sheet = getOrCreateSheet(SHEET_BOOTHS, BOOTH_HEADERS);
  const createdAt = Utilities.formatDate(serverNow, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  const newRow = [createdAt, code, boothName, eventDate, openTime, qrType, programTime];

  const nextRow = sheet.getLastRow() + 1;
  const targetRange = sheet.getRange(nextRow, 1, 1, BOOTH_HEADERS.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues([newRow]);
  invalidateBoothCache();

  // QR 생성 시 해당 전용 시트 탭도 미리 자동 생성 (프로그램별 개별 탭 / 방명록 통합 탭)
  if (qrType === 'guestbook') {
    getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  } else {
    getOrCreateSheet(buildProgramSheetName(boothName, code), ATTENDANCE_HEADERS);
  }

  return createJsonResponse({
    status: 'success',
    message: 'QR 정보가 생성되었습니다.',
    data: rowToBoothObject(newRow),
  });
}

function handleUpdateBooth(payload) {
  const code = String(payload.code || '').trim();
  const qrType = normalizeQrType(payload.qrType);
  const boothName = String(payload.boothName || '').trim();
  const eventDate = normalizeDateToYyyyMmDd(payload.eventDate, DEFAULT_EVENT_DATE);
  const openTime = normalizeOpenTime(payload.openTime, DEFAULT_OPEN_TIME);
  const programTime = String(payload.programTime || '').trim();

  if (!code || !boothName) {
    return createJsonResponse({
      status: 'error',
      message: '고유 코드와 명칭을 모두 입력해주세요.',
    });
  }

  const sheet = getOrCreateSheet(SHEET_BOOTHS, BOOTH_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return createJsonResponse({ status: 'not_found', message: '수정할 항목을 찾을 수 없습니다.' });
  }

  const values = sheet.getRange(2, 1, lastRow - 1, BOOTH_HEADERS.length).getDisplayValues();
  var targetRowIndex = -1;
  var originalCreatedAt = '';
  var originalBoothName = '';
  var originalQrType = 'program';
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][1] || '').trim() === code) {
      targetRowIndex = i + 2;
      originalCreatedAt = String(values[i][0] || '').trim();
      originalBoothName = String(values[i][2] || '').trim();
      originalQrType = normalizeQrType(values[i][5]);
      break;
    }
  }

  if (targetRowIndex === -1) {
    return createJsonResponse({ status: 'not_found', message: '수정할 항목을 찾을 수 없습니다.' });
  }

  const updatedRow = [originalCreatedAt, code, boothName, eventDate, openTime, qrType, programTime];
  const targetRange = sheet.getRange(targetRowIndex, 1, 1, BOOTH_HEADERS.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues([updatedRow]);
  invalidateBoothCache();

  // 프로그램명이 변경된 경우 기존 프로그램 시트 탭 이름도 안전하게 동기화
  if (originalQrType === 'program' && qrType === 'program' && originalBoothName !== boothName) {
    const ss = getTargetSpreadsheet();
    const oldSheetName = buildProgramSheetName(originalBoothName, code);
    const newSheetName = buildProgramSheetName(boothName, code);
    const oldSheet = ss.getSheetByName(oldSheetName);
    if (oldSheet && !ss.getSheetByName(newSheetName)) {
      oldSheet.setName(newSheetName);
    }
  } else if (qrType === 'program') {
    getOrCreateSheet(buildProgramSheetName(boothName, code), ATTENDANCE_HEADERS);
  } else {
    getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  }

  return createJsonResponse({
    status: 'success',
    message: 'QR 정보가 수정되었습니다.',
    data: rowToBoothObject(updatedRow),
  });
}

function handleDeleteBooth(payload) {
  const code = String(payload.code || '').trim();
  if (!code) {
    return createJsonResponse({ status: 'error', message: '삭제할 부스 코드가 필요합니다.' });
  }

  const sheet = getOrCreateSheet(SHEET_BOOTHS, BOOTH_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return createJsonResponse({ status: 'not_found', message: '삭제할 부스를 찾을 수 없습니다.' });
  }

  const values = sheet.getRange(2, 1, lastRow - 1, BOOTH_HEADERS.length).getDisplayValues();
  var targetRowIndex = -1;
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][1] || '').trim() === code) {
      targetRowIndex = i + 2;
      break;
    }
  }

  if (targetRowIndex === -1) {
    return createJsonResponse({ status: 'not_found', message: '삭제할 부스를 찾을 수 없습니다.' });
  }

  sheet.deleteRow(targetRowIndex);
  invalidateBoothCache();
  return createJsonResponse({
    status: 'success',
    message: '부스가 삭제되었습니다.',
    data: { code: code },
  });
}

function handleDeleteAllBooths() {
  const sheet = getOrCreateSheet(SHEET_BOOTHS, BOOTH_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return createJsonResponse({
      status: 'success',
      message: '삭제할 부스 목록이 없습니다.',
      data: { deletedCount: 0 },
    });
  }

  const deletedCount = lastRow - 1;
  sheet.deleteRows(2, deletedCount);
  invalidateBoothCache();
  return createJsonResponse({
    status: 'success',
    message: '생성된 부스 QR 목록 ' + deletedCount + '건이 모두 삭제되었습니다.',
    data: { deletedCount: deletedCount },
  });
}

// ============================================================================
// 참가자 출석(2026연말파티_출석부) 및 방명록(2026연말파티_방명록) 분리 등록
// ============================================================================

function formatConsentMark(raw) {
  const s = String(raw || '').trim().toUpperCase();
  return s === '동의함' || s === 'O' ? 'O' : 'X';
}

function normalizeGender(raw) {
  const s = String(raw || '').trim();
  if (s === '여' || s === '여자' || s === '여성' || s.toUpperCase() === 'F') return '여';
  if (s === '남' || s === '남자' || s === '남성' || s.toUpperCase() === 'M') return '남';
  return '';
}

function invalidateGuestbookDayCache(attendanceDate) {
  const cache = getScriptCacheSafe();
  if (!cache || !attendanceDate) return;
  try {
    cache.remove(CACHE_KEY_GUESTBOOK_DAY_PREFIX + attendanceDate);
  } catch (err) {}
}

function addParticipantToGuestbookDayCache(attendanceDate, participantName, birthDate) {
  const cache = getScriptCacheSafe();
  if (!cache || !attendanceDate || !participantName || !birthDate) return;
  const cacheKey = CACHE_KEY_GUESTBOOK_DAY_PREFIX + attendanceDate;
  try {
    const raw = cache.get(cacheKey);
    if (!raw) return;
    const map = JSON.parse(raw);
    if (map && typeof map === 'object') {
      map[participantName + '|' + birthDate] = 1;
      const serialized = JSON.stringify(map);
      if (serialized.length < 90000) {
        cache.put(cacheKey, serialized, CACHE_TTL_GUESTBOOK_DAY_SEC);
      }
    }
  } catch (err) {}
}

/**
 * 당일 방명록 선접수 여부 확인 (CacheService 5분 캐시 우선 -> 미스 시 최소 범위 2~8열만 조회)
 */
function hasParticipantSignedGuestbook(attendanceDate, participantName, birthDate) {
  const lookupKey = participantName + '|' + birthDate;
  const cache = getScriptCacheSafe();
  const cacheKey = CACHE_KEY_GUESTBOOK_DAY_PREFIX + attendanceDate;

  if (cache) {
    try {
      const cachedRaw = cache.get(cacheKey);
      if (cachedRaw) {
        const cachedMap = JSON.parse(cachedRaw);
        if (cachedMap && typeof cachedMap === 'object') {
          if (cachedMap[lookupKey] === 1) return true;
          // 캐시 미등록 시에도 방금 등록된 건 누락 방지를 위해 캐시가 최신인 경우 바로 false 반환
          return false;
        }
      }
    } catch (err) {}
  }

  const gbSheet = getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  const lastRow = gbSheet.getLastRow();
  const dayMap = {};

  if (lastRow >= 2) {
    // 2열(방문날짜) ~ 8열(생년월일) 7개 열만 최소 범위 읽기
    const rows = gbSheet.getRange(2, 2, lastRow - 1, 7).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var existingDate = normalizeDateToYyyyMmDd(row[0], String(row[0] || '').trim());
      if (existingDate === attendanceDate) {
        var existingName = String(row[4] || '').trim();
        var existingBirth = normalizeDateToYyyyMmDd(row[6], String(row[6] || '').trim());
        if (existingName && existingBirth) {
          dayMap[existingName + '|' + existingBirth] = 1;
        }
      }
    }
  }

  if (cache) {
    try {
      const serialized = JSON.stringify(dayMap);
      if (serialized.length < 90000) {
        cache.put(cacheKey, serialized, CACHE_TTL_GUESTBOOK_DAY_SEC);
      }
    } catch (err) {}
  }

  return dayMap[lookupKey] === 1;
}

function handleRegisterSubmission(payload, serverNow, boothRecord, isGuestbookFlag) {
  const boothCode = String(payload.boothCode || '').trim();
  const boothName = String((boothRecord && boothRecord.boothName) || payload.boothName || '').trim();
  const resolvedType = boothRecord
    ? normalizeQrType(boothRecord.qrType)
    : isGuestbookFlag
    ? 'guestbook'
    : normalizeQrType(payload.qrType);
  const isGuestbook = resolvedType === 'guestbook';

  if (!boothCode || boothCode.indexOf(CODE_PREFIX) !== 0 || !boothName) {
    return createJsonResponse({
      status: 'error',
      message: '유효하지 않은 QR 정보입니다. 현장 QR코드를 다시 스캔해 주세요.',
    });
  }

  // 1. 성명 엄격 검증
  const nameCheck = validateParticipantName(payload.participantName);
  if (!nameCheck.valid) {
    return createJsonResponse({ status: 'error', message: nameCheck.message });
  }
  const participantName = nameCheck.cleanedName;

  // 1-2. 성별 필수 검증 (여 / 남)
  const gender = normalizeGender(payload.gender);
  if (ALLOWED_GENDERS.indexOf(gender) === -1) {
    return createJsonResponse({
      status: 'error',
      message: '성별(여/남)을 선택해주세요.',
    });
  }

  // 2. 생년월일 yyyy-mm-dd 통일 검증
  const birthDate = normalizeBirthDateToYyyyMmDd(payload.birthDate);
  if (!birthDate) {
    return createJsonResponse({
      status: 'error',
      message: '올바른 생년월일을 입력해주세요.',
    });
  }

  // 3. 광주시 청년 구분 및 기관/단체명 검증
  const youthCategory = String(payload.youthCategory || '').trim();
  if (ALLOWED_YOUTH_CATEGORIES.indexOf(youthCategory) === -1) {
    return createJsonResponse({
      status: 'error',
      message: '광주시 청년 구분(거주/재직/재학/활동/기관/단체)을 선택해주세요.',
    });
  }

  const organizationName =
    youthCategory === ORG_CATEGORY_VALUE ? String(payload.organizationName || '').trim() : '';
  if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
    return createJsonResponse({
      status: 'error',
      message: '소속 기관 또는 단체명을 입력해주세요.',
    });
  }

  // 4. 개인정보 수집·이용 동의 검증 (공통 필수 -> O / X 표기)
  const privacyConsentMark = formatConsentMark(payload.privacyConsent);
  if (privacyConsentMark !== 'O') {
    return createJsonResponse({
      status: 'error',
      message: '개인정보 수집·이용에 동의하지 않으시면 프로그램을 이용할 수 없습니다.',
    });
  }

  // 5. 프로그램 체험 재료 수령 동의 검증 (프로그램 출석부 모드에서만 필수 -> O / X 표기)
  const materialConsentMark = isGuestbook ? '' : formatConsentMark(payload.materialConsent);
  if (!isGuestbook && materialConsentMark !== 'O') {
    return createJsonResponse({
      status: 'error',
      message: '재료 수령에 동의하지 않으시면 프로그램을 이용할 수 없습니다.',
    });
  }

  // 6. KST 기준 날짜(yyyy-mm-dd) / 시간(HH:mm:ss) 분리 생성
  const attendanceDate = Utilities.formatDate(serverNow, TIMEZONE, 'yyyy-MM-dd');
  const attendanceTime = Utilities.formatDate(serverNow, TIMEZONE, 'HH:mm:ss');
  const currentYear = Number(Utilities.formatDate(serverNow, TIMEZONE, 'yyyy'));
  const youthStatus = calculateYouthStatus(birthDate, currentYear);

  // 7-2. 프로그램 출석부 모드: 당일 방명록 선접수 여부 서버 이중 검증
  if (!isGuestbook && !hasParticipantSignedGuestbook(attendanceDate, participantName, birthDate)) {
    return createJsonResponse({
      status: 'guestbook_required',
      message: ERROR_MSG_GUESTBOOK_REQUIRED,
    });
  }

  // 7. 방명록 통합 탭(2026연말파티_방명록) / 프로그램별 개별 탭(출석_<프로그램명>) 분리 저장
  const deviceId = normalizeDeviceId(payload.deviceId);
  const targetSheetName = isGuestbook
    ? SHEET_GUESTBOOK
    : buildProgramSheetName(boothName, boothCode);
  const targetHeaders = isGuestbook ? GUESTBOOK_HEADERS : ATTENDANCE_HEADERS;
  const sheet = getOrCreateSheet(targetSheetName, targetHeaders);
  const lastRow = sheet.getLastRow();

  if (lastRow >= 2) {
    // 2열(날짜) ~ 마지막 열(기기ID)까지 1회 읽기로 참가자 중복 + 1기기 대리/중복 참여 동시 검증
    const checkColCount = targetHeaders.length - 1;
    const deviceColOffset = checkColCount - 1;
    const existingRows = sheet.getRange(2, 2, lastRow - 1, checkColCount).getDisplayValues();

    for (var i = 0; i < existingRows.length; i++) {
      var row = existingRows[i];
      var existingDate = normalizeDateToYyyyMmDd(row[0], String(row[0] || '').trim());
      var existingBoothCode = String(row[2] || '').trim();
      var existingName = String(row[4] || '').trim();
      var existingBirth = normalizeDateToYyyyMmDd(row[6], String(row[6] || '').trim());
      var existingDeviceId = normalizeDeviceId(row[deviceColOffset]);

      var sameTarget = isGuestbook ? true : existingBoothCode === boothCode;

      if (
        sameTarget &&
        existingDate === attendanceDate &&
        existingName === participantName &&
        existingBirth === birthDate
      ) {
        return createJsonResponse({
          status: 'duplicate',
          isDuplicate: true,
          duplicateReason: 'participant',
          message: isGuestbook ? ERROR_MSG_DUPLICATE_GUESTBOOK : ERROR_MSG_DUPLICATE_BOOTH,
        });
      }

      if (
        deviceId &&
        existingDeviceId &&
        sameTarget &&
        existingDate === attendanceDate &&
        existingDeviceId === deviceId
      ) {
        return createJsonResponse({
          status: 'duplicate',
          isDuplicate: true,
          duplicateReason: 'device',
          message: isGuestbook
            ? ERROR_MSG_DUPLICATE_DEVICE_GUESTBOOK
            : ERROR_MSG_DUPLICATE_DEVICE_BOOTH,
        });
      }
    }
  }

  // 8. 연번 계산 및 텍스트(@) 서식 강제 기록
  const nextRow = sheet.getLastRow() + 1;
  const seqNumber = String(nextRow - 1);

  const newRow = isGuestbook
    ? [
        seqNumber,
        attendanceDate,
        attendanceTime,
        boothCode,
        boothName,
        participantName,
        gender,
        birthDate,
        youthStatus,
        youthCategory,
        organizationName,
        privacyConsentMark,
        REGISTRATION_SOURCE_QR,
        deviceId,
      ]
    : [
        seqNumber,
        attendanceDate,
        attendanceTime,
        boothCode,
        boothName,
        participantName,
        gender,
        birthDate,
        youthStatus,
        youthCategory,
        organizationName,
        privacyConsentMark,
        materialConsentMark,
        REGISTRATION_SOURCE_QR,
        deviceId,
      ];

  const targetRange = sheet.getRange(nextRow, 1, 1, targetHeaders.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues([newRow]);
  if (isGuestbook) {
    addParticipantToGuestbookDayCache(attendanceDate, participantName, birthDate);
  }

  return createJsonResponse({
    status: 'success',
    message: isGuestbook ? '방명록 작성이 완료되었습니다.' : '출석이 완료되었습니다.',
    data: {
      seqNumber: seqNumber,
      qrType: resolvedType,
      participantId: attendanceDate + '|' + participantName + '|' + birthDate,
      deviceId: deviceId,
      attendanceDate: attendanceDate,
      attendanceTime: attendanceTime,
      boothCode: boothCode,
      boothName: boothName,
      participantName: participantName,
      gender: gender,
      birthDate: birthDate,
      youthStatus: youthStatus,
      youthCategory: youthCategory,
      organizationName: organizationName,
      privacyConsent: privacyConsentMark,
      materialConsent: materialConsentMark,
      registrationSource: REGISTRATION_SOURCE_QR,
    },
  });
}

// ============================================================================
// 관리자 대시보드 조회 및 방명록 ↔ 부스 출석부 연동 수정/삭제 API
// ============================================================================

function getBoothListArray() {
  const map = getCachedBoothsMap();
  const codes = Object.keys(map);
  const list = [];
  for (var i = codes.length - 1; i >= 0; i--) {
    if (map[codes[i]]) {
      list.push(map[codes[i]]);
    }
  }
  return list;
}

function rowToGuestbookEntry(row, rowIndex) {
  return {
    sheetName: SHEET_GUESTBOOK,
    rowIndex: rowIndex,
    seqNumber: String(row[0] || '').trim(),
    attendanceDate: normalizeDateToYyyyMmDd(row[1], String(row[1] || '').trim()),
    attendanceTime: String(row[2] || '').trim(),
    boothCode: String(row[3] || '').trim(),
    boothName: String(row[4] || '').trim(),
    participantName: String(row[5] || '').trim(),
    gender: normalizeGender(row[6]),
    birthDate: normalizeDateToYyyyMmDd(row[7], String(row[7] || '').trim()),
    youthStatus: String(row[8] || '').trim(),
    youthCategory: String(row[9] || '').trim(),
    organizationName: String(row[10] || '').trim(),
    privacyConsent: formatConsentMark(row[11]),
    registrationSource: String(row[12] || '').trim(),
    deviceId: String(row[13] || '').trim(),
  };
}

function rowToBoothAttendanceEntry(row, sheetName, rowIndex) {
  return {
    sheetName: sheetName,
    rowIndex: rowIndex,
    seqNumber: String(row[0] || '').trim(),
    attendanceDate: normalizeDateToYyyyMmDd(row[1], String(row[1] || '').trim()),
    attendanceTime: String(row[2] || '').trim(),
    boothCode: String(row[3] || '').trim(),
    boothName: String(row[4] || '').trim(),
    participantName: String(row[5] || '').trim(),
    gender: normalizeGender(row[6]),
    birthDate: normalizeDateToYyyyMmDd(row[7], String(row[7] || '').trim()),
    youthStatus: String(row[8] || '').trim(),
    youthCategory: String(row[9] || '').trim(),
    organizationName: String(row[10] || '').trim(),
    privacyConsent: formatConsentMark(row[11]),
    materialConsent: formatConsentMark(row[12]),
    registrationSource: String(row[13] || '').trim(),
    deviceId: String(row[14] || '').trim(),
  };
}

function getAllProgramAttendanceSheets() {
  const ss = getTargetSpreadsheet();
  const sheets = ss.getSheets();
  const matched = [];
  for (var i = 0; i < sheets.length; i++) {
    var s = sheets[i];
    if (s.getName().indexOf(PROGRAM_SHEET_PREFIX) === 0) {
      ensureParticipantGenderColumn(s, ATTENDANCE_HEADERS);
      matched.push(s);
    }
  }
  return matched;
}

function renumberSheetSequenceColumn(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const count = lastRow - 1;
  const seqValues = [];
  for (var i = 0; i < count; i++) {
    seqValues.push([String(i + 1)]);
  }
  const range = sheet.getRange(2, 1, count, 1);
  range.setNumberFormat('@');
  range.setValues(seqValues);
}

function extractYearFromDate(dateStr, fallbackDateObj) {
  const m = String(dateStr || '').match(/^(\d{4})-/);
  if (m) return Number(m[1]);
  return Number(Utilities.formatDate(fallbackDateObj || new Date(), TIMEZONE, 'yyyy'));
}

function validateEditableParticipantPayload(payload, includeMaterialConsent) {
  const nameCheck = validateParticipantName(payload.participantName);
  if (!nameCheck.valid) {
    return { ok: false, message: nameCheck.message };
  }

  const gender = normalizeGender(payload.gender);
  if (ALLOWED_GENDERS.indexOf(gender) === -1) {
    return { ok: false, message: '성별(여/남)을 선택해주세요.' };
  }

  const birthDate = normalizeBirthDateToYyyyMmDd(payload.birthDate);
  if (!birthDate) {
    return { ok: false, message: '올바른 생년월일(yyyy-mm-dd)을 입력해주세요.' };
  }

  const youthCategory = String(payload.youthCategory || '').trim();
  if (ALLOWED_YOUTH_CATEGORIES.indexOf(youthCategory) === -1) {
    return {
      ok: false,
      message: '광주시 청년 구분(거주/재직/재학/활동/기관/단체)을 선택해주세요.',
    };
  }

  const organizationName =
    youthCategory === ORG_CATEGORY_VALUE ? String(payload.organizationName || '').trim() : '';
  if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
    return { ok: false, message: '소속 기관 또는 단체명을 입력해주세요.' };
  }

  const privacyConsent =
    payload.privacyConsent !== undefined && payload.privacyConsent !== null && payload.privacyConsent !== ''
      ? formatConsentMark(payload.privacyConsent)
      : null;

  const materialConsent =
    includeMaterialConsent &&
    payload.materialConsent !== undefined &&
    payload.materialConsent !== null &&
    payload.materialConsent !== ''
      ? formatConsentMark(payload.materialConsent)
      : null;

  return {
    ok: true,
    participantName: nameCheck.cleanedName,
    gender: gender,
    birthDate: birthDate,
    youthCategory: youthCategory,
    organizationName: organizationName,
    privacyConsent: privacyConsent,
    materialConsent: materialConsent,
  };
}

function verifyExpectedOriginalMatch(currentRow, expectedOriginal) {
  if (!expectedOriginal || typeof expectedOriginal !== 'object') return true;
  const curDate = normalizeDateToYyyyMmDd(currentRow[1], String(currentRow[1] || '').trim());
  const curName = String(currentRow[5] || '').trim();
  const curBirth = normalizeDateToYyyyMmDd(currentRow[7], String(currentRow[7] || '').trim());

  if (expectedOriginal.attendanceDate && expectedOriginal.attendanceDate !== curDate) {
    return false;
  }
  if (expectedOriginal.participantName && expectedOriginal.participantName !== curName) {
    return false;
  }
  if (expectedOriginal.birthDate && expectedOriginal.birthDate !== curBirth) {
    return false;
  }
  return true;
}

/**
 * 관리자 대시보드 전체 데이터 조회 (방명록 + 모든 부스 출석부 + 부스 목록)
 */
function handleGetDashboardData(serverNow) {
  const gbSheet = getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  const gbLastRow = gbSheet.getLastRow();
  const guestbook = [];

  if (gbLastRow >= 2) {
    const gbRows = gbSheet.getRange(2, 1, gbLastRow - 1, GUESTBOOK_HEADERS.length).getDisplayValues();
    for (var i = 0; i < gbRows.length; i++) {
      var row = gbRows[i];
      if (String(row[5] || '').trim() || String(row[1] || '').trim()) {
        guestbook.push(rowToGuestbookEntry(row, i + 2));
      }
    }
  }

  const boothAttendance = [];
  const programSheets = getAllProgramAttendanceSheets();
  for (var sIdx = 0; sIdx < programSheets.length; sIdx++) {
    var pSheet = programSheets[sIdx];
    var pLastRow = pSheet.getLastRow();
    if (pLastRow < 2) continue;

    var colCount = Math.min(Math.max(pSheet.getLastColumn(), ATTENDANCE_HEADERS.length), ATTENDANCE_HEADERS.length);
    var pRows = pSheet.getRange(2, 1, pLastRow - 1, colCount).getDisplayValues();
    var pSheetName = pSheet.getName();

    for (var rIdx = 0; rIdx < pRows.length; rIdx++) {
      var pRow = pRows[rIdx];
      if (String(pRow[5] || '').trim() || String(pRow[1] || '').trim()) {
        boothAttendance.push(rowToBoothAttendanceEntry(pRow, pSheetName, rIdx + 2));
      }
    }
  }

  const booths = getBoothListArray();
  const serverTimeKst = Utilities.formatDate(serverNow || new Date(), TIMEZONE, 'yyyy-MM-dd HH:mm:ss');

  return createJsonResponse({
    status: 'success',
    data: {
      serverTimeKst: serverTimeKst,
      guestbook: guestbook,
      boothAttendance: boothAttendance,
      booths: booths,
    },
  });
}

/**
 * 방명록 단건 수정 + 기존 부스 출석부(출석_*) 해당 참가자 정보 일괄 동기화
 */
function handleUpdateGuestbookEntry(payload, serverNow) {
  const rowIndex = parseInt(payload.rowIndex, 10);
  if (isNaN(rowIndex) || rowIndex < 2) {
    return createJsonResponse({
      status: 'error',
      message: '유효한 방명록 행 번호(rowIndex)가 필요합니다.',
    });
  }

  const validated = validateEditableParticipantPayload(payload, false);
  if (!validated.ok) {
    return createJsonResponse({ status: 'error', message: validated.message });
  }

  const gbSheet = getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  const gbLastRow = gbSheet.getLastRow();
  if (rowIndex > gbLastRow) {
    return createJsonResponse({
      status: 'not_found',
      message: '수정할 방명록 행을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  const allGbRows = gbSheet.getRange(2, 1, gbLastRow - 1, GUESTBOOK_HEADERS.length).getDisplayValues();
  const targetArrIdx = rowIndex - 2;
  const originalRow = allGbRows[targetArrIdx];

  if (!verifyExpectedOriginalMatch(originalRow, payload.expectedOriginal)) {
    return createJsonResponse({
      status: 'conflict',
      message: '방명록 데이터가 변경되어 행 위치가 일치하지 않습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  const originalDate = normalizeDateToYyyyMmDd(originalRow[1], String(originalRow[1] || '').trim());
  const originalCode = String(originalRow[3] || '').trim();
  const originalName = String(originalRow[5] || '').trim();
  const originalBirth = normalizeDateToYyyyMmDd(originalRow[7], String(originalRow[7] || '').trim());

  // 다른 행과 (날짜 + 성명 + 생년월일) 중복 여부 확인
  for (var i = 0; i < allGbRows.length; i++) {
    if (i === targetArrIdx) continue;
    var other = allGbRows[i];
    var otherDate = normalizeDateToYyyyMmDd(other[1], String(other[1] || '').trim());
    var otherCode = String(other[3] || '').trim();
    var otherName = String(other[5] || '').trim();
    var otherBirth = normalizeDateToYyyyMmDd(other[7], String(other[7] || '').trim());
    if (
      otherDate === originalDate &&
      otherCode === originalCode &&
      otherName === validated.participantName &&
      otherBirth === validated.birthDate
    ) {
      return createJsonResponse({
        status: 'duplicate',
        message: '동일한 성명과 생년월일의 방명록 기록이 이미 존재합니다.',
      });
    }
  }

  const rowYear = extractYearFromDate(originalDate, serverNow);
  const newYouthStatus = calculateYouthStatus(validated.birthDate, rowYear);
  const newPrivacyConsent =
    validated.privacyConsent !== null ? validated.privacyConsent : formatConsentMark(originalRow[11]);

  const updatedGbRow = [
    String(originalRow[0] || String(rowIndex - 1)).trim(),
    originalDate,
    String(originalRow[2] || '').trim(),
    originalCode,
    String(originalRow[4] || '').trim(),
    validated.participantName,
    validated.gender,
    validated.birthDate,
    newYouthStatus,
    validated.youthCategory,
    validated.organizationName,
    newPrivacyConsent,
    String(originalRow[12] || '').trim(),
    String(originalRow[13] || '').trim(),
  ];

  const gbRange = gbSheet.getRange(rowIndex, 1, 1, GUESTBOOK_HEADERS.length);
  gbRange.setNumberFormat('@');
  gbRange.setValues([updatedGbRow]);
  invalidateGuestbookDayCache(originalDate);

  // 기존에 이미 기록된 모든 부스 출석부(출석_*) 시트에서 해당 참가자 정보 일괄 동기화
  var syncedCount = 0;
  var syncedBoothMap = {};
  const programSheets = getAllProgramAttendanceSheets();

  for (var sIdx = 0; sIdx < programSheets.length; sIdx++) {
    var pSheet = programSheets[sIdx];
    var pLastRow = pSheet.getLastRow();
    if (pLastRow < 2) continue;

    var pRows = pSheet.getRange(2, 1, pLastRow - 1, ATTENDANCE_HEADERS.length).getDisplayValues();
    for (var rIdx = 0; rIdx < pRows.length; rIdx++) {
      var pRow = pRows[rIdx];
      var pDate = normalizeDateToYyyyMmDd(pRow[1], String(pRow[1] || '').trim());
      var pName = String(pRow[5] || '').trim();
      var pBirth = normalizeDateToYyyyMmDd(pRow[7], String(pRow[7] || '').trim());

      if (pDate === originalDate && pName === originalName && pBirth === originalBirth) {
        var pYear = extractYearFromDate(pDate, serverNow);
        var pYouthStatus = calculateYouthStatus(validated.birthDate, pYear);
        var syncValues = [
          validated.participantName,
          validated.gender,
          validated.birthDate,
          pYouthStatus,
          validated.youthCategory,
          validated.organizationName,
        ];
        // 성명(6열) ~ 기관/단체명(11열) 일괄 업데이트
        var syncRange = pSheet.getRange(rIdx + 2, 6, 1, 6);
        syncRange.setNumberFormat('@');
        syncRange.setValues([syncValues]);

        syncedCount += 1;
        var bName = String(pRow[4] || pSheet.getName().replace(PROGRAM_SHEET_PREFIX, '')).trim();
        if (bName) syncedBoothMap[bName] = true;
      }
    }
  }

  const syncedBooths = Object.keys(syncedBoothMap);
  const msg =
    syncedCount > 0
      ? '방명록 정보가 수정되었으며, 기존 부스 출석부 ' + syncedCount + '건도 함께 동기화되었습니다.'
      : '방명록 정보가 수정되었습니다. (연동된 기존 부스 출석 기록 없음)';

  return createJsonResponse({
    status: 'success',
    message: msg,
    data: {
      entry: rowToGuestbookEntry(updatedGbRow, rowIndex),
      syncedCount: syncedCount,
      syncedBooths: syncedBooths,
    },
  });
}

/**
 * 방명록 단건 삭제 (중복/오등록 정리용)
 */
function handleDeleteGuestbookEntry(payload) {
  const rowIndex = parseInt(payload.rowIndex, 10);
  if (isNaN(rowIndex) || rowIndex < 2) {
    return createJsonResponse({
      status: 'error',
      message: '유효한 방명록 행 번호(rowIndex)가 필요합니다.',
    });
  }

  const gbSheet = getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  const gbLastRow = gbSheet.getLastRow();
  if (rowIndex > gbLastRow) {
    return createJsonResponse({
      status: 'not_found',
      message: '삭제할 방명록 행을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  const currentRow = gbSheet.getRange(rowIndex, 1, 1, GUESTBOOK_HEADERS.length).getDisplayValues()[0];
  if (!verifyExpectedOriginalMatch(currentRow, payload.expectedOriginal)) {
    return createJsonResponse({
      status: 'conflict',
      message: '방명록 데이터가 변경되어 행 위치가 일치하지 않습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  const deletedDate = normalizeDateToYyyyMmDd(currentRow[1], String(currentRow[1] || '').trim());
  gbSheet.deleteRow(rowIndex);
  renumberSheetSequenceColumn(gbSheet);
  invalidateGuestbookDayCache(deletedDate);

  return createJsonResponse({
    status: 'success',
    message: '방명록 기록이 삭제되었습니다.',
  });
}

/**
 * 방명록 다건 일괄 삭제 (체크박스 선택 삭제용 · 큰 rowIndex부터 역순 삭제)
 */
function handleDeleteGuestbookEntriesBatch(payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : [];
  if (items.length === 0) {
    return createJsonResponse({
      status: 'error',
      message: '삭제할 방명록 항목을 선택해주세요.',
    });
  }

  const gbSheet = getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  const gbLastRow = gbSheet.getLastRow();
  if (gbLastRow < 2) {
    return createJsonResponse({
      status: 'not_found',
      message: '삭제할 방명록 기록이 없습니다.',
    });
  }

  const sortedItems = items
    .map(function (it) {
      return {
        rowIndex: parseInt(it && it.rowIndex, 10),
        expectedOriginal: (it && it.expectedOriginal) || null,
      };
    })
    .filter(function (it) {
      return !isNaN(it.rowIndex) && it.rowIndex >= 2;
    })
    .sort(function (a, b) {
      return b.rowIndex - a.rowIndex;
    });

  const seenRows = {};
  const affectedDates = {};
  var deletedCount = 0;
  var skippedCount = 0;

  for (var i = 0; i < sortedItems.length; i++) {
    var item = sortedItems[i];
    if (seenRows[item.rowIndex]) continue;
    seenRows[item.rowIndex] = true;

    if (item.rowIndex > gbSheet.getLastRow()) {
      skippedCount += 1;
      continue;
    }

    var currentRow = gbSheet
      .getRange(item.rowIndex, 1, 1, GUESTBOOK_HEADERS.length)
      .getDisplayValues()[0];
    if (!verifyExpectedOriginalMatch(currentRow, item.expectedOriginal)) {
      skippedCount += 1;
      continue;
    }

    var deletedDate = normalizeDateToYyyyMmDd(currentRow[1], String(currentRow[1] || '').trim());
    if (deletedDate) affectedDates[deletedDate] = true;
    gbSheet.deleteRow(item.rowIndex);
    deletedCount += 1;
  }

  if (deletedCount > 0) {
    renumberSheetSequenceColumn(gbSheet);
    Object.keys(affectedDates).forEach(function (d) {
      invalidateGuestbookDayCache(d);
    });
  }

  if (deletedCount === 0) {
    return createJsonResponse({
      status: 'conflict',
      message: '선택한 방명록 데이터가 이미 변경되었거나 삭제되었습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  return createJsonResponse({
    status: 'success',
    deletedCount: deletedCount,
    skippedCount: skippedCount,
    message:
      skippedCount > 0
        ? '선택한 방명록 ' + deletedCount + '건이 삭제되었습니다. (이미 변경된 ' + skippedCount + '건 제외)'
        : '선택한 방명록 ' + deletedCount + '건이 삭제되었습니다.',
  });
}

/**
 * 부스 출석부 단건 수정
 */
function handleUpdateBoothEntry(payload, serverNow) {
  const sheetName = String(payload.sheetName || '').trim();
  const rowIndex = parseInt(payload.rowIndex, 10);

  if (!sheetName || sheetName.indexOf(PROGRAM_SHEET_PREFIX) !== 0) {
    return createJsonResponse({
      status: 'error',
      message: '유효한 부스 출석부 시트 이름이 필요합니다.',
    });
  }
  if (isNaN(rowIndex) || rowIndex < 2) {
    return createJsonResponse({
      status: 'error',
      message: '유효한 행 번호(rowIndex)가 필요합니다.',
    });
  }

  const validated = validateEditableParticipantPayload(payload, true);
  if (!validated.ok) {
    return createJsonResponse({ status: 'error', message: validated.message });
  }

  const ss = getTargetSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || rowIndex > sheet.getLastRow()) {
    return createJsonResponse({
      status: 'not_found',
      message: '수정할 부스 출석 기록을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.',
    });
  }
  ensureParticipantGenderColumn(sheet, ATTENDANCE_HEADERS);

  const lastRow = sheet.getLastRow();
  const allRows = sheet.getRange(2, 1, lastRow - 1, ATTENDANCE_HEADERS.length).getDisplayValues();
  const targetArrIdx = rowIndex - 2;
  const originalRow = allRows[targetArrIdx];

  if (!verifyExpectedOriginalMatch(originalRow, payload.expectedOriginal)) {
    return createJsonResponse({
      status: 'conflict',
      message: '출석부 데이터가 변경되어 행 위치가 일치하지 않습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  const originalDate = normalizeDateToYyyyMmDd(originalRow[1], String(originalRow[1] || '').trim());
  const originalBoothCode = String(originalRow[3] || '').trim();

  // 동일 부스 시트 내 다른 행과의 중복 체크
  for (var i = 0; i < allRows.length; i++) {
    if (i === targetArrIdx) continue;
    var other = allRows[i];
    var otherDate = normalizeDateToYyyyMmDd(other[1], String(other[1] || '').trim());
    var otherCode = String(other[3] || '').trim();
    var otherName = String(other[5] || '').trim();
    var otherBirth = normalizeDateToYyyyMmDd(other[7], String(other[7] || '').trim());
    if (
      otherDate === originalDate &&
      otherCode === originalBoothCode &&
      otherName === validated.participantName &&
      otherBirth === validated.birthDate
    ) {
      return createJsonResponse({
        status: 'duplicate',
        message: '이 부스에 동일한 성명과 생년월일의 출석 기록이 이미 존재합니다.',
      });
    }
  }

  const rowYear = extractYearFromDate(originalDate, serverNow);
  const newYouthStatus = calculateYouthStatus(validated.birthDate, rowYear);
  const newPrivacyConsent =
    validated.privacyConsent !== null ? validated.privacyConsent : formatConsentMark(originalRow[11]);
  const newMaterialConsent =
    validated.materialConsent !== null ? validated.materialConsent : formatConsentMark(originalRow[12]);

  const updatedRow = [
    String(originalRow[0] || String(rowIndex - 1)).trim(),
    originalDate,
    String(originalRow[2] || '').trim(),
    originalBoothCode,
    String(originalRow[4] || '').trim(),
    validated.participantName,
    validated.gender,
    validated.birthDate,
    newYouthStatus,
    validated.youthCategory,
    validated.organizationName,
    newPrivacyConsent,
    newMaterialConsent,
    String(originalRow[13] || '').trim(),
    String(originalRow[14] || '').trim(),
  ];

  const targetRange = sheet.getRange(rowIndex, 1, 1, ATTENDANCE_HEADERS.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues([updatedRow]);

  return createJsonResponse({
    status: 'success',
    message: '부스 출석 정보가 수정되었습니다.',
    data: {
      entry: rowToBoothAttendanceEntry(updatedRow, sheetName, rowIndex),
    },
  });
}

/**
 * 부스 출석부 단건 삭제 (중복/오등록 정리용)
 */
function handleDeleteBoothEntry(payload) {
  const sheetName = String(payload.sheetName || '').trim();
  const rowIndex = parseInt(payload.rowIndex, 10);

  if (!sheetName || sheetName.indexOf(PROGRAM_SHEET_PREFIX) !== 0) {
    return createJsonResponse({
      status: 'error',
      message: '유효한 부스 출석부 시트 이름이 필요합니다.',
    });
  }
  if (isNaN(rowIndex) || rowIndex < 2) {
    return createJsonResponse({
      status: 'error',
      message: '유효한 행 번호(rowIndex)가 필요합니다.',
    });
  }

  const ss = getTargetSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || rowIndex > sheet.getLastRow()) {
    return createJsonResponse({
      status: 'not_found',
      message: '삭제할 부스 출석 기록을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.',
    });
  }
  ensureParticipantGenderColumn(sheet, ATTENDANCE_HEADERS);

  const currentRow = sheet.getRange(rowIndex, 1, 1, ATTENDANCE_HEADERS.length).getDisplayValues()[0];
  if (!verifyExpectedOriginalMatch(currentRow, payload.expectedOriginal)) {
    return createJsonResponse({
      status: 'conflict',
      message: '출석부 데이터가 변경되어 행 위치가 일치하지 않습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  sheet.deleteRow(rowIndex);
  renumberSheetSequenceColumn(sheet);

  return createJsonResponse({
    status: 'success',
    message: '부스 출석 기록이 삭제되었습니다.',
  });
}

/**
 * 부스 출석부 다건 일괄 삭제 (체크박스 선택 삭제용 · 시트별 큰 rowIndex부터 역순 삭제)
 */
function handleDeleteBoothEntriesBatch(payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : [];
  if (items.length === 0) {
    return createJsonResponse({
      status: 'error',
      message: '삭제할 부스 출석 항목을 선택해주세요.',
    });
  }

  const ss = getTargetSpreadsheet();
  const grouped = {};

  for (var i = 0; i < items.length; i++) {
    var raw = items[i] || {};
    var sName = String(raw.sheetName || '').trim();
    var rIdx = parseInt(raw.rowIndex, 10);
    if (!sName || sName.indexOf(PROGRAM_SHEET_PREFIX) !== 0 || isNaN(rIdx) || rIdx < 2) {
      continue;
    }
    if (!grouped[sName]) grouped[sName] = [];
    grouped[sName].push({
      rowIndex: rIdx,
      expectedOriginal: raw.expectedOriginal || null,
    });
  }

  var deletedCount = 0;
  var skippedCount = 0;

  Object.keys(grouped).forEach(function (sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) {
      skippedCount += grouped[sheetName].length;
      return;
    }
    ensureParticipantGenderColumn(sheet, ATTENDANCE_HEADERS);

    var sorted = grouped[sheetName].sort(function (a, b) {
      return b.rowIndex - a.rowIndex;
    });

    var seenRows = {};
    var sheetDeleted = 0;

    for (var j = 0; j < sorted.length; j++) {
      var item = sorted[j];
      if (seenRows[item.rowIndex]) continue;
      seenRows[item.rowIndex] = true;

      if (item.rowIndex > sheet.getLastRow()) {
        skippedCount += 1;
        continue;
      }

      var currentRow = sheet
        .getRange(item.rowIndex, 1, 1, ATTENDANCE_HEADERS.length)
        .getDisplayValues()[0];
      if (!verifyExpectedOriginalMatch(currentRow, item.expectedOriginal)) {
        skippedCount += 1;
        continue;
      }

      sheet.deleteRow(item.rowIndex);
      sheetDeleted += 1;
      deletedCount += 1;
    }

    if (sheetDeleted > 0) {
      renumberSheetSequenceColumn(sheet);
    }
  });

  if (deletedCount === 0) {
    return createJsonResponse({
      status: 'conflict',
      message: '선택한 출석부 데이터가 이미 변경되었거나 삭제되었습니다. 새로고침 후 다시 시도해주세요.',
    });
  }

  return createJsonResponse({
    status: 'success',
    deletedCount: deletedCount,
    skippedCount: skippedCount,
    message:
      skippedCount > 0
        ? '선택한 부스 출석 기록 ' + deletedCount + '건이 삭제되었습니다. (이미 변경된 ' + skippedCount + '건 제외)'
        : '선택한 부스 출석 기록 ' + deletedCount + '건이 삭제되었습니다.',
  });
}

// ============================================================================
// 관리자 현장 수기 등록 API (활성화 시각 openTime 우회 · 등록경로='관리자수기')
// ============================================================================

function resolveDefaultGuestbookMeta(payload) {
  const reqCode = String((payload && payload.boothCode) || '').trim();
  const reqName = String((payload && payload.boothName) || '').trim();
  if (reqCode && reqCode.indexOf(CODE_PREFIX) === 0 && reqName) {
    return { code: reqCode, boothName: reqName };
  }

  const booths = getBoothListArray();
  for (var i = 0; i < booths.length; i++) {
    if (normalizeQrType(booths[i].qrType) === 'guestbook' && booths[i].code) {
      return {
        code: booths[i].code,
        boothName: booths[i].boothName || DEFAULT_MANUAL_GUESTBOOK_NAME,
      };
    }
  }

  return {
    code: DEFAULT_MANUAL_GUESTBOOK_CODE,
    boothName: DEFAULT_MANUAL_GUESTBOOK_NAME,
  };
}

/**
 * 관리자 방명록 수기 등록
 * - 관리자 PIN 인증을 통과했으므로 openTime 제한 우회
 * - 서버 KST 기준 날짜(yyyy-mm-dd), 시간(HH:mm:ss), 생년월일(yyyy-mm-dd), 청년여부 자동 계산
 * - 등록경로 열에 '관리자수기' 기록
 * - 이후 참가자가 본인 휴대폰으로 부스 QR을 스캔해도 당일 방명록 선접수자로 정상 인식됨
 */
function handleAdminRegisterGuestbook(payload, serverNow) {
  const nameCheck = validateParticipantName(payload.participantName);
  if (!nameCheck.valid) {
    return createJsonResponse({ status: 'error', message: nameCheck.message });
  }
  const participantName = nameCheck.cleanedName;

  const gender = normalizeGender(payload.gender);
  if (ALLOWED_GENDERS.indexOf(gender) === -1) {
    return createJsonResponse({ status: 'error', message: '성별(여/남)을 선택해주세요.' });
  }

  const birthDate = normalizeBirthDateToYyyyMmDd(payload.birthDate);
  if (!birthDate) {
    return createJsonResponse({
      status: 'error',
      message: '올바른 생년월일(6자리 YYMMDD 또는 yyyy-mm-dd)을 입력해주세요.',
    });
  }

  const youthCategory = String(payload.youthCategory || '').trim();
  if (ALLOWED_YOUTH_CATEGORIES.indexOf(youthCategory) === -1) {
    return createJsonResponse({
      status: 'error',
      message: '광주시 청년 구분(거주/재직/재학/활동/기관/단체)을 선택해주세요.',
    });
  }

  const organizationName =
    youthCategory === ORG_CATEGORY_VALUE ? String(payload.organizationName || '').trim() : '';
  if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
    return createJsonResponse({
      status: 'error',
      message: '소속 기관 또는 단체명을 입력해주세요.',
    });
  }

  const privacyConsentMark = formatConsentMark(payload.privacyConsent);
  if (privacyConsentMark !== 'O') {
    return createJsonResponse({
      status: 'error',
      message: '개인정보 수집·이용 동의 확인이 필요합니다.',
    });
  }

  const now = serverNow || new Date();
  const attendanceDate = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd');
  const attendanceTime = Utilities.formatDate(now, TIMEZONE, 'HH:mm:ss');
  const currentYear = Number(Utilities.formatDate(now, TIMEZONE, 'yyyy'));
  const youthStatus = calculateYouthStatus(birthDate, currentYear);

  const gbMeta = resolveDefaultGuestbookMeta(payload);
  const gbSheet = getOrCreateSheet(SHEET_GUESTBOOK, GUESTBOOK_HEADERS);
  const lastRow = gbSheet.getLastRow();
  const allowDuplicate = Boolean(payload.allowDuplicate);

  if (!allowDuplicate && lastRow >= 2) {
    const existingRows = gbSheet.getRange(2, 2, lastRow - 1, 7).getDisplayValues();
    for (var i = 0; i < existingRows.length; i++) {
      var row = existingRows[i];
      var existingDate = normalizeDateToYyyyMmDd(row[0], String(row[0] || '').trim());
      var existingName = String(row[4] || '').trim();
      var existingBirth = normalizeDateToYyyyMmDd(row[6], String(row[6] || '').trim());
      if (
        existingDate === attendanceDate &&
        existingName === participantName &&
        existingBirth === birthDate
      ) {
        return createJsonResponse({
          status: 'duplicate',
          isDuplicate: true,
          canOverride: true,
          message: ERROR_MSG_DUPLICATE_GUESTBOOK,
        });
      }
    }
  }

  const nextRow = gbSheet.getLastRow() + 1;
  const seqNumber = String(nextRow - 1);
  const newRow = [
    seqNumber,
    attendanceDate,
    attendanceTime,
    gbMeta.code,
    gbMeta.boothName,
    participantName,
    gender,
    birthDate,
    youthStatus,
    youthCategory,
    organizationName,
    privacyConsentMark,
    REGISTRATION_SOURCE_MANUAL,
    '',
  ];

  const targetRange = gbSheet.getRange(nextRow, 1, 1, GUESTBOOK_HEADERS.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues([newRow]);
  addParticipantToGuestbookDayCache(attendanceDate, participantName, birthDate);

  return createJsonResponse({
    status: 'success',
    message: '[' + participantName + '] 방명록 수기 등록이 완료되었습니다.',
    data: {
      entry: rowToGuestbookEntry(newRow, nextRow),
    },
  });
}

/**
 * 관리자 부스 출석 수기 등록
 * - 관리자 PIN 인증을 통과했으므로 openTime 제한 우회
 * - 당일 방명록 미접수 여부 및 해당 부스 중복 참여 여부를 일반 QR과 동일하게 검증
 * - 현장 스태프 예외 승인(allowWithoutGuestbook / allowDuplicate) 시 우회 등록 허용
 * - 등록경로 열에 '관리자수기' 기록
 */
function handleAdminRegisterBoothAttendance(payload, serverNow) {
  const requestedCode = String(payload.boothCode || '').trim();
  const boothRecord = requestedCode ? findBoothByCode(requestedCode) : null;
  const boothCode = String((boothRecord && boothRecord.code) || requestedCode).trim();
  const boothName = String((boothRecord && boothRecord.boothName) || payload.boothName || '').trim();

  if (!boothName) {
    return createJsonResponse({
      status: 'error',
      message: '출석을 등록할 부스를 선택해주세요.',
    });
  }

  const nameCheck = validateParticipantName(payload.participantName);
  if (!nameCheck.valid) {
    return createJsonResponse({ status: 'error', message: nameCheck.message });
  }
  const participantName = nameCheck.cleanedName;

  const gender = normalizeGender(payload.gender);
  if (ALLOWED_GENDERS.indexOf(gender) === -1) {
    return createJsonResponse({ status: 'error', message: '성별(여/남)을 선택해주세요.' });
  }

  const birthDate = normalizeBirthDateToYyyyMmDd(payload.birthDate);
  if (!birthDate) {
    return createJsonResponse({
      status: 'error',
      message: '올바른 생년월일(6자리 YYMMDD 또는 yyyy-mm-dd)을 입력해주세요.',
    });
  }

  const youthCategory = String(payload.youthCategory || '').trim();
  if (ALLOWED_YOUTH_CATEGORIES.indexOf(youthCategory) === -1) {
    return createJsonResponse({
      status: 'error',
      message: '광주시 청년 구분(거주/재직/재학/활동/기관/단체)을 선택해주세요.',
    });
  }

  const organizationName =
    youthCategory === ORG_CATEGORY_VALUE ? String(payload.organizationName || '').trim() : '';
  if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
    return createJsonResponse({
      status: 'error',
      message: '소속 기관 또는 단체명을 입력해주세요.',
    });
  }

  const privacyConsentMark = formatConsentMark(payload.privacyConsent);
  if (privacyConsentMark !== 'O') {
    return createJsonResponse({
      status: 'error',
      message: '개인정보 수집·이용 동의 확인이 필요합니다.',
    });
  }

  const materialConsentMark = formatConsentMark(payload.materialConsent);
  if (materialConsentMark !== 'O') {
    return createJsonResponse({
      status: 'error',
      message: '프로그램 체험 재료 수령 동의 확인이 필요합니다.',
    });
  }

  const now = serverNow || new Date();
  const attendanceDate = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd');
  const attendanceTime = Utilities.formatDate(now, TIMEZONE, 'HH:mm:ss');
  const currentYear = Number(Utilities.formatDate(now, TIMEZONE, 'yyyy'));
  const youthStatus = calculateYouthStatus(birthDate, currentYear);

  // 1) 당일 방명록 선접수 여부 체크 (스태프 예외 승인 시 우회 허용)
  const allowWithoutGuestbook = Boolean(payload.allowWithoutGuestbook);
  const hasGuestbook = hasParticipantSignedGuestbook(attendanceDate, participantName, birthDate);
  if (!hasGuestbook && !allowWithoutGuestbook) {
    return createJsonResponse({
      status: 'guestbook_required',
      canOverride: true,
      message: ERROR_MSG_GUESTBOOK_REQUIRED,
    });
  }

  // 2) 대상 부스 시트 조회 및 중복 참여 여부 체크 (스태프 예외 승인 시 우회 허용)
  const requestedSheetName = String(payload.sheetName || '').trim();
  const targetSheetName =
    requestedSheetName && requestedSheetName.indexOf(PROGRAM_SHEET_PREFIX) === 0
      ? requestedSheetName
      : buildProgramSheetName(boothName, boothCode);
  const sheet = getOrCreateSheet(targetSheetName, ATTENDANCE_HEADERS);
  const lastRow = sheet.getLastRow();
  const allowDuplicate = Boolean(payload.allowDuplicate);

  if (!allowDuplicate && lastRow >= 2) {
    const existingRows = sheet.getRange(2, 2, lastRow - 1, 7).getDisplayValues();
    for (var i = 0; i < existingRows.length; i++) {
      var row = existingRows[i];
      var existingDate = normalizeDateToYyyyMmDd(row[0], String(row[0] || '').trim());
      var existingBoothCode = String(row[2] || '').trim();
      var existingName = String(row[4] || '').trim();
      var existingBirth = normalizeDateToYyyyMmDd(row[6], String(row[6] || '').trim());
      var sameBooth = boothCode ? existingBoothCode === boothCode || !existingBoothCode : true;
      if (
        sameBooth &&
        existingDate === attendanceDate &&
        existingName === participantName &&
        existingBirth === birthDate
      ) {
        return createJsonResponse({
          status: 'duplicate',
          isDuplicate: true,
          canOverride: true,
          message: ERROR_MSG_DUPLICATE_BOOTH,
        });
      }
    }
  }

  const nextRow = sheet.getLastRow() + 1;
  const seqNumber = String(nextRow - 1);
  const newRow = [
    seqNumber,
    attendanceDate,
    attendanceTime,
    boothCode,
    boothName,
    participantName,
    gender,
    birthDate,
    youthStatus,
    youthCategory,
    organizationName,
    privacyConsentMark,
    materialConsentMark,
    REGISTRATION_SOURCE_MANUAL,
    '',
  ];

  const targetRange = sheet.getRange(nextRow, 1, 1, ATTENDANCE_HEADERS.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues([newRow]);

  var suffixNotes = [];
  if (!hasGuestbook && allowWithoutGuestbook) suffixNotes.push('방명록 미접수 예외');
  if (allowDuplicate) suffixNotes.push('중복 예외');
  var noteText = suffixNotes.length > 0 ? ' (' + suffixNotes.join(', ') + ')' : '';

  return createJsonResponse({
    status: 'success',
    message: '[' + boothName + '] ' + participantName + '님 부스 출석 수기 등록이 완료되었습니다.' + noteText,
    data: {
      entry: rowToBoothAttendanceEntry(newRow, targetSheetName, nextRow),
    },
  });
}

/**
 * JSON 응답 생성 헬퍼
 */
function createJsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
