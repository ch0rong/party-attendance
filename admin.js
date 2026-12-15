/**
 * 광주시 청년지원센터 - 2026 네트워킹 파티 <응답하라 더누림>
 * 부스별 출석 QR코드 발급 및 관리자 페이지 로직 (admin.js)
 */

// ============================================================================
// 설정
// ============================================================================
const APP_CONFIG = window.APP_CONFIG || {};

const IS_TEST_MODE =
  typeof APP_CONFIG.IS_TEST_MODE === 'boolean' ? APP_CONFIG.IS_TEST_MODE : true;

const GAS_WEB_APP_URL = String(APP_CONFIG.GAS_WEB_APP_URL || '').trim();

const ADMIN_PASSWORD = '1234';
let adminSessionPassword = '';

const EVENT_TITLE = '2026 네트워킹 파티 <응답하라 더누림>';
const DEFAULT_EVENT_DATE = '2026-12-16';
const DEFAULT_OPEN_TIME = '15:30';
const DEFAULT_PROGRAM_START = '16:00';
const DEFAULT_PROGRAM_END = '18:00';
const DEFAULT_GUESTBOOK_END = '21:00';

const QR_TYPE_LABELS = {
  program: '프로그램 (출석부)',
  guestbook: '방명록',
};

const STORAGE_KEY_BOOTHS = 'gjyouth_party2026_booths';
const STORAGE_KEY_ATTENDANCE = 'gjyouth_party2026_attendance';
const STORAGE_KEY_GUESTBOOK = 'gjyouth_party2026_guestbook';
const CODE_PREFIX = 'gjyouth-';
const CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
const YOUTH_CATEGORIES = ['거주', '재직', '재학', '활동', '기관/단체'];
const ALLOWED_GENDERS = ['여', '남'];
const ORG_CATEGORY_VALUE = '기관/단체';
const AUTO_REFRESH_INTERVAL_MS = 60000;
const REGISTRATION_SOURCE_MANUAL = '관리자수기';
const DEFAULT_MANUAL_GUESTBOOK_CODE = 'gjyouth-MANUAL-GB';
const DEFAULT_MANUAL_GUESTBOOK_NAME = '현장 수기 방명록';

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

let cachedBooths = [];
let cachedGuestbookEntries = [];
let cachedBoothAttendanceEntries = [];
let editingBoothCode = null;
let currentResultBooth = null;
let currentModalBooth = null;

let activeAdminTab = 'qr';
let selectedBoothFilterKey = 'ALL';
let autoRefreshTimerId = null;
let isEditModalOpen = false;
let isDashboardFetching = false;
let lastDashboardFetchMs = 0;
let currentEditTarget = null; // { mode: 'guestbook' | 'booth', entry: {...} }
let feedbackHideTimerId = null;

// ============================================================================
// 유틸리티 함수
// ============================================================================

function normalizeIsoDate(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})\.?$/);
  if (!m) return DEFAULT_EVENT_DATE;
  const yyyy = m[1];
  const mm = String(Number(m[2])).padStart(2, '0');
  const dd = String(Number(m[3])).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * 24시간제 수기 시간 입력 자동 인식 및 HH:mm 정규화
 * - 지원 형식: "12:00", "9:30", "19:00", "21:30", "19시", "19시 30분", "1900", "930", "19", "19.30"
 * - 유효 범위: 00:00 ~ 23:59 (실패 시 빈 문자열 반환)
 */
function parseManual24hTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';

  let hh = null;
  let mm = null;

  // 1) HH:mm / H:mm / HH.mm / HH-mm / HH:mm:ss
  let m = s.match(/^(\d{1,2})\s*[:.\-]\s*(\d{1,2})(?::\d{2})?$/);
  if (m) {
    hh = Number(m[1]);
    mm = Number(m[2]);
  }

  // 2) 한글 표기: "19시", "19시 30분", "9시 5분"
  if (hh === null) {
    m = s.match(/^(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분?)?$/);
    if (m) {
      hh = Number(m[1]);
      mm = m[2] !== undefined ? Number(m[2]) : 0;
    }
  }

  // 3) 숫자만 입력: "19" -> 19:00, "930" -> 09:30, "1930" -> 19:30
  if (hh === null && /^\d{1,4}$/.test(s)) {
    if (s.length <= 2) {
      hh = Number(s);
      mm = 0;
    } else if (s.length === 3) {
      hh = Number(s.slice(0, 1));
      mm = Number(s.slice(1, 3));
    } else {
      hh = Number(s.slice(0, 2));
      mm = Number(s.slice(2, 4));
    }
  }

  if (
    hh === null ||
    mm === null ||
    Number.isNaN(hh) ||
    Number.isNaN(mm) ||
    hh < 0 ||
    hh > 23 ||
    mm < 0 ||
    mm > 59
  ) {
    return '';
  }

  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeOpenTime(raw) {
  return parseManual24hTime(raw) || DEFAULT_OPEN_TIME;
}

function formatDateWithWeekday(dateStr) {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return String(dateStr || '');
  const weekday =
    WEEKDAY_LABELS[new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getDay()];
  return `${dateStr} (${weekday})`;
}

function sanitizeCodeSuffix(raw) {
  let val = String(raw || '').trim();
  if (val.toLowerCase().startsWith(CODE_PREFIX)) {
    val = val.slice(CODE_PREFIX.length);
  }
  return val.replace(/[^a-zA-Z0-9_-]/g, '');
}

function generateBoothCodeSuffix(existingCodes = []) {
  const existingSet = new Set(existingCodes);

  for (let attempt = 0; attempt < 30; attempt++) {
    let suffix = '';
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const randomBytes = new Uint32Array(CODE_LENGTH);
      window.crypto.getRandomValues(randomBytes);
      for (let i = 0; i < CODE_LENGTH; i++) {
        suffix += CODE_CHARSET[randomBytes[i] % CODE_CHARSET.length];
      }
    } else {
      for (let i = 0; i < CODE_LENGTH; i++) {
        suffix += CODE_CHARSET[Math.floor(Math.random() * CODE_CHARSET.length)];
      }
    }

    if (!existingSet.has(`${CODE_PREFIX}${suffix}`)) {
      return suffix;
    }
  }

  return Date.now().toString(36).toUpperCase().slice(-CODE_LENGTH);
}

function normalizeQrType(raw) {
  return String(raw || '').trim().toLowerCase() === 'guestbook' ? 'guestbook' : 'program';
}

function formatTimeRange(startTime, endTime) {
  const s = String(startTime || '').trim();
  const e = String(endTime || '').trim();
  if (s && e) return `${s} ~ ${e}`;
  if (s) return `${s} ~`;
  if (e) return `~ ${e}`;
  return '';
}

function parseTimeRangeParts(rawRange) {
  const str = String(rawRange || '').trim();
  if (!str) return { start: '', end: '' };
  const parts = str.split(/\s*~\s*/);
  const start = parseManual24hTime(parts[0] || '');
  const end = parseManual24hTime(parts[1] || '');
  return { start, end };
}

function normalizeBoothObject(raw) {
  const code = String((raw && raw.code) || '').trim();
  const qrType = normalizeQrType(raw && (raw.qrType || raw.type));
  const boothName = String((raw && (raw.boothName || raw.name)) || '').trim();
  const eventDate = normalizeIsoDate(raw && (raw.eventDate || raw.date));
  const programTime = String((raw && (raw.programTime || raw.time)) || '').trim();
  const openTime = normalizeOpenTime(raw && raw.openTime);

  return {
    createdAt: String((raw && raw.createdAt) || '').trim(),
    code,
    qrType,
    boothName,
    eventDate,
    programTime,
    openTime,
  };
}

/**
 * 부스/방명록 전용 URL 생성
 * - 파라미터: type(program|guestbook), code, booth, date(yyyy-mm-dd), time(운영시간), openTime(HH:mm)
 */
function buildBoothAttendanceUrl(booth) {
  const url = new URL('./index.html', window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('type', normalizeQrType(booth.qrType));
  url.searchParams.set('code', booth.code);
  url.searchParams.set('booth', booth.boothName);
  url.searchParams.set('date', booth.eventDate);
  if (booth.programTime) {
    url.searchParams.set('time', booth.programTime);
  }
  url.searchParams.set('openTime', booth.openTime);
  return url.toString();
}

function formatKstDateTimeNow() {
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
    }).formatToParts(new Date());
    const map = {};
    parts.forEach((p) => {
      map[p.type] = p.value;
    });
    const hh = map.hour === '24' ? '00' : map.hour;
    return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}:${map.second}`;
  } catch (err) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }
}

function formatKstTimeNow() {
  const full = formatKstDateTimeNow();
  return full.split(' ')[1] || full;
}

function normalizeBirthDateIso(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})\.?$/);
  if (!m) return '';
  const yyyy = Number(m[1]);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  if (yyyy < 1900 || yyyy > 2100 || mm < 1 || mm > 12) return '';
  const maxDays = new Date(yyyy, mm, 0).getDate();
  if (dd < 1 || dd > maxDays) return '';
  return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/**
 * 생년월일 유연 정규화 (yyyy-mm-dd, 8자리 YYYYMMDD, 6자리 YYMMDD -> yyyy-mm-dd)
 */
function normalizeFlexibleBirthDateIso(raw) {
  const direct = normalizeBirthDateIso(raw);
  if (direct) return direct;

  const digits = String(raw || '').replace(/\D/g, '');
  if (/^\d{8}$/.test(digits)) {
    const formatted8 = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    const normalized8 = normalizeBirthDateIso(formatted8);
    if (normalized8) return normalized8;
  }

  if (/^\d{6}$/.test(digits)) {
    const yy = parseInt(digits.slice(0, 2), 10);
    const mm = parseInt(digits.slice(2, 4), 10);
    const dd = parseInt(digits.slice(4, 6), 10);

    let fullYear = null;
    if (yy >= 30 && yy <= 99) {
      fullYear = 1900 + yy;
    } else if (yy >= 0 && yy <= 20) {
      fullYear = 2000 + yy;
    }

    if (fullYear !== null && mm >= 1 && mm <= 12) {
      const maxDays = new Date(fullYear, mm, 0).getDate();
      if (dd >= 1 && dd <= maxDays) {
        return `${fullYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }
  }

  return '';
}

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
  if (NAME_BLACKLIST.includes(cleaned)) {
    return { valid: false, message: '올바른 실명을 입력해주세요.' };
  }
  return { valid: true, cleanedName: cleaned };
}

function calculateYouthStatus(birthDateIso, referenceYear) {
  const refYear = Number(referenceYear) || Number(formatKstDateTimeNow().slice(0, 4)) || 2026;
  const m = String(birthDateIso || '').match(/^(\d{4})-/);
  if (!m) return '청년외';
  const birthYear = parseInt(m[1], 10);
  if (birthYear >= refYear - 39 && birthYear <= refYear - 19) {
    return '청년';
  }
  return '청년외';
}

function extractYearFromIsoDate(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-/);
  return m ? Number(m[1]) : Number(formatKstDateTimeNow().slice(0, 4)) || 2026;
}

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

const BOOTH_EXPORT_HEADERS = [
  '연번',
  '성별',
  '생년월일',
  '광주시 청년구분',
  '이름',
];

function buildBoothExportRows(entries) {
  const sortedAsc = [...entries].sort((a, b) => {
    const dateCmp = String(a.attendanceDate || '').localeCompare(String(b.attendanceDate || ''));
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = String(a.attendanceTime || '').localeCompare(String(b.attendanceTime || ''));
    if (timeCmp !== 0) return timeCmp;
    return (Number(a.rowIndex) || 0) - (Number(b.rowIndex) || 0);
  });

  return sortedAsc.map((entry, idx) => [
    String(idx + 1),
    normalizeGender(entry.gender),
    String(entry.birthDate || '').trim(),
    String(entry.youthCategory || '').trim(),
    String(entry.participantName || '').trim(),
  ]);
}

function escapeXmlText(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeExcelSheetName(rawName) {
  const cleaned = String(rawName || '출석명단')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || '출석명단';
}

function colIndexToExcelLetter(colIdx) {
  let n = colIdx + 1;
  let letter = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZipBytes(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  files.forEach((file) => {
    const nameBytes = encoder.encode(file.name);
    const dataBytes =
      file.data instanceof Uint8Array ? file.data : encoder.encode(String(file.data || ''));
    const crc = computeCrc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true);         // Version needed (2.0)
    lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    lv.setUint16(8, 0, true);          // Compression method: 0 (store)
    lv.setUint16(10, 0, true);         // Mod time
    lv.setUint16(12, 0x21, true);      // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);         // Version made by
    cv.setUint16(6, 20, true);         // Version needed
    cv.setUint16(8, 0x0800, true);     // UTF-8 flag
    cv.setUint16(10, 0, true);         // Method: store
    cv.setUint16(12, 0, true);         // Mod time
    cv.setUint16(14, 0x21, true);      // Mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  });

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let pos = 0;
  localParts.forEach((p) => {
    output.set(p, pos);
    pos += p.length;
  });
  centralParts.forEach((p) => {
    output.set(p, pos);
    pos += p.length;
  });
  output.set(eocd, pos);
  return output;
}

/**
 * 외부 라이브러리 없이 순수 OOXML(.xlsx) 바이너리 생성 (표 서식 없음, 내용 복사용 최적화)
 */
function buildBoothExportXlsxBytes(entries, sheetTitle = '출석명단') {
  const rows = [BOOTH_EXPORT_HEADERS, ...buildBoothExportRows(entries)];
  const safeSheetName = escapeXmlText(sanitizeExcelSheetName(sheetTitle));

  const rowXmlList = rows.map((row, rIdx) => {
    const rowNum = rIdx + 1;
    const cellsXml = row
      .map((cellVal, cIdx) => {
        const ref = `${colIndexToExcelLetter(cIdx)}${rowNum}`;
        if (rIdx > 0 && cIdx === 0 && /^\d+$/.test(String(cellVal))) {
          return `<c r="${ref}" t="n"><v>${cellVal}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXmlText(cellVal)}</t></is></c>`;
      })
      .join('');
    return `<row r="${rowNum}">${cellsXml}</row>`;
  });

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/></sheets>` +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="1"><font><sz val="11"/><name val="맑은 고딕"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    '</styleSheet>';

  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<cols>' +
    '<col min="1" max="1" width="8" customWidth="1"/>' +
    '<col min="2" max="2" width="8" customWidth="1"/>' +
    '<col min="3" max="3" width="15" customWidth="1"/>' +
    '<col min="4" max="4" width="16" customWidth="1"/>' +
    '<col min="5" max="5" width="14" customWidth="1"/>' +
    '</cols>' +
    `<sheetData>${rowXmlList.join('')}</sheetData>` +
    '</worksheet>';

  return createStoredZipBytes([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/styles.xml', data: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ]);
}

function buildBoothExportTsvContent(entries) {
  const rows = [BOOTH_EXPORT_HEADERS, ...buildBoothExportRows(entries)];
  return rows
    .map((row) => row.map((cell) => String(cell || '').replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\r\n');
}

// ============================================================================
// 실시간 빠른 검색(생년월일 유연 매칭) & <mark> 하이라이트 유틸리티
// ============================================================================

function tokenizeSearchQuery(rawQuery) {
  return String(rawQuery || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isDateLikeSearchToken(token) {
  const s = String(token || '').trim();
  return /\d/.test(s) && /^[\d\-./]+$/.test(s);
}

function matchesBirthDateToken(birthIso, token) {
  const birthStr = String(birthIso || '').trim();
  const tok = String(token || '').trim();
  if (!birthStr || !tok) return false;

  if (birthStr.toLowerCase().includes(tok.toLowerCase())) {
    return true;
  }

  if (isDateLikeSearchToken(tok)) {
    const birthDigits = birthStr.replace(/\D/g, '');
    const tokDigits = tok.replace(/\D/g, '');
    if (tokDigits && birthDigits.includes(tokDigits)) {
      return true;
    }
  }
  return false;
}

function matchesParticipantSearch(entry, rawQuery, includeBoothFields = false) {
  const tokens = tokenizeSearchQuery(rawQuery);
  if (tokens.length === 0) return true;

  const textFields = [
    entry.participantName,
    entry.organizationName,
    entry.youthCategory,
  ];
  if (includeBoothFields) {
    textFields.push(entry.boothName, entry.boothCode);
  } else {
    textFields.push(entry.boothName, entry.boothCode);
  }
  const combinedLower = textFields
    .map((v) => String(v || ''))
    .join(' ')
    .toLowerCase();

  return tokens.every((tok) => {
    const lowerTok = tok.toLowerCase();
    if (combinedLower.includes(lowerTok)) return true;
    if (matchesBirthDateToken(entry.birthDate, tok)) return true;
    return false;
  });
}

function renderMaskedText(container, text, mask) {
  let i = 0;
  while (i < text.length) {
    const isMarked = Boolean(mask[i]);
    let j = i + 1;
    while (j < text.length && Boolean(mask[j]) === isMarked) {
      j += 1;
    }
    const chunk = text.slice(i, j);
    if (isMarked) {
      const mark = document.createElement('mark');
      mark.className = 'search-highlight';
      mark.textContent = chunk;
      container.appendChild(mark);
    } else {
      container.appendChild(document.createTextNode(chunk));
    }
    i = j;
  }
}

function appendHighlightedText(container, rawText, tokens) {
  const text = String(rawText || '');
  if (!text) return;
  if (!tokens || tokens.length === 0) {
    container.textContent = text;
    return;
  }

  const lowerText = text.toLowerCase();
  const mask = new Array(text.length).fill(false);
  let hasAnyMatch = false;

  tokens.forEach((tok) => {
    const needle = String(tok || '').toLowerCase();
    if (!needle) return;
    let startPos = 0;
    while (startPos < lowerText.length) {
      const found = lowerText.indexOf(needle, startPos);
      if (found === -1) break;
      for (let k = found; k < found + needle.length; k++) {
        mask[k] = true;
      }
      hasAnyMatch = true;
      startPos = found + 1;
    }
  });

  if (!hasAnyMatch) {
    container.textContent = text;
    return;
  }

  renderMaskedText(container, text, mask);
}

function appendHighlightedBirthDate(container, rawBirth, tokens) {
  const birthStr = String(rawBirth || '');
  if (!birthStr) return;
  if (!tokens || tokens.length === 0) {
    container.textContent = birthStr;
    return;
  }

  const lowerBirth = birthStr.toLowerCase();
  const mask = new Array(birthStr.length).fill(false);
  let hasAnyMatch = false;

  // 원본 문자열에서 숫자 문자만 추출 및 원본 인덱스 매핑 (예: "1998-05-12" -> digits "19980512")
  let digits = '';
  const digitPosMap = [];
  for (let i = 0; i < birthStr.length; i++) {
    if (/\d/.test(birthStr[i])) {
      digits += birthStr[i];
      digitPosMap.push(i);
    }
  }

  tokens.forEach((tok) => {
    const trimmed = String(tok || '').trim();
    if (!trimmed) return;
    const lowerTok = trimmed.toLowerCase();

    // 1) 직접 부분 일치 (예: "1998-05-12", "05-12", "98-05")
    let directMatched = false;
    let pos = 0;
    while (pos < lowerBirth.length) {
      const found = lowerBirth.indexOf(lowerTok, pos);
      if (found === -1) break;
      for (let k = found; k < found + lowerTok.length; k++) {
        mask[k] = true;
      }
      directMatched = true;
      hasAnyMatch = true;
      pos = found + 1;
    }

    // 2) 하이픈 없이 숫자 매칭 (예: "19980512", "980512", "0512", "98.05.12")
    if (!directMatched && isDateLikeSearchToken(trimmed)) {
      const tokDigits = trimmed.replace(/\D/g, '');
      if (tokDigits) {
        let dPos = 0;
        while (dPos < digits.length) {
          const found = digits.indexOf(tokDigits, dPos);
          if (found === -1) break;
          const origStart = digitPosMap[found];
          const origEnd = digitPosMap[found + tokDigits.length - 1];
          for (let k = origStart; k <= origEnd; k++) {
            mask[k] = true;
          }
          hasAnyMatch = true;
          dPos = found + 1;
        }
      }
    }
  });

  if (!hasAnyMatch) {
    container.textContent = birthStr;
    return;
  }

  renderMaskedText(container, birthStr, mask);
}

async function copyTextWithFeedback(text, buttonEl) {
  let copied = false;

  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (err) {
      copied = false;
    }
  }

  if (!copied) {
    const tempTextarea = document.createElement('textarea');
    tempTextarea.value = text;
    tempTextarea.setAttribute('readonly', '');
    tempTextarea.style.position = 'fixed';
    tempTextarea.style.top = '-9999px';
    tempTextarea.style.left = '-9999px';
    document.body.appendChild(tempTextarea);
    tempTextarea.select();
    try {
      copied = document.execCommand('copy');
    } catch (err) {
      copied = false;
    }
    document.body.removeChild(tempTextarea);
  }

  if (!buttonEl) return copied;

  const originalText = buttonEl.dataset.originalText || buttonEl.textContent.trim();
  buttonEl.dataset.originalText = originalText;

  if (buttonEl._copyTimer) {
    clearTimeout(buttonEl._copyTimer);
  }

  if (copied) {
    buttonEl.textContent = '복사 완료!';
    buttonEl.classList.add('btn--copied');
    buttonEl._copyTimer = setTimeout(() => {
      buttonEl.textContent = originalText;
      buttonEl.classList.remove('btn--copied');
    }, 2000);
  } else {
    alert('자동 복사에 실패했습니다. 링크를 직접 선택해 복사해주세요.');
  }

  return copied;
}

// ============================================================================
// QR 코드 Canvas 렌더링 및 PNG 다운로드 (UTF-8 지원 + 고해상도 출력)
// ============================================================================

function renderQrToCanvas(text, canvasEl, fallbackImgEl, size = 240) {
  if (!canvasEl) return false;

  if (typeof window.qrcode === 'function') {
    try {
      if (window.qrcode.stringToBytesFuncs && window.qrcode.stringToBytesFuncs['UTF-8']) {
        window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8'];
      }
      const qr = window.qrcode(0, 'M');
      qr.addData(text, 'Byte');
      qr.make();

      const moduleCount = qr.getModuleCount();
      const quietZone = 4;
      const totalModules = moduleCount + quietZone * 2;
      const scale = Math.max(4, Math.floor((size * 2) / totalModules));
      const pixelSize = totalModules * scale;

      canvasEl.width = pixelSize;
      canvasEl.height = pixelSize;
      canvasEl.style.width = `${size}px`;
      canvasEl.style.height = `${size}px`;

      const ctx = canvasEl.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pixelSize, pixelSize);

      ctx.fillStyle = '#0f172a';
      for (let row = 0; row < moduleCount; row++) {
        for (let col = 0; col < moduleCount; col++) {
          if (qr.isDark(row, col)) {
            ctx.fillRect(
              (col + quietZone) * scale,
              (row + quietZone) * scale,
              scale,
              scale
            );
          }
        }
      }

      canvasEl.classList.remove('hidden');
      if (fallbackImgEl) fallbackImgEl.classList.add('hidden');
      return true;
    } catch (err) {
      // Fall through to external fallback
    }
  }

  // CDN 로드 실패 시 외부 QR 이미지 폴백
  canvasEl.classList.add('hidden');
  if (fallbackImgEl) {
    fallbackImgEl.src = `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(text)}`;
    fallbackImgEl.classList.remove('hidden');
  }
  return false;
}

/**
 * 부스명·행사일시 라벨이 포함된 인쇄용 고해상도 QR PNG 다운로드
 */
function downloadBoothQrPng(booth) {
  if (!booth) return;
  const url = buildBoothAttendanceUrl(booth);

  if (typeof window.qrcode !== 'function') {
    window.open(
      `https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(url)}`,
      '_blank',
      'noopener,noreferrer'
    );
    return;
  }

  if (window.qrcode.stringToBytesFuncs && window.qrcode.stringToBytesFuncs['UTF-8']) {
    window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8'];
  }
  const qr = window.qrcode(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();

  const moduleCount = qr.getModuleCount();
  const quietZone = 4;
  const totalModules = moduleCount + quietZone * 2;
  const scale = Math.max(8, Math.floor(480 / totalModules));
  const qrSize = totalModules * scale;

  const padX = 48;
  const headerH = 104;
  const footerH = 112;
  const canvasW = Math.max(540, qrSize + padX * 2);
  const canvasH = headerH + qrSize + footerH;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = canvasW;
  outCanvas.height = canvasH;
  const ctx = outCanvas.getContext('2d');

  // 배경
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const typeLabel = QR_TYPE_LABELS[normalizeQrType(booth.qrType)] || '프로그램 (출석부)';

  // 상단 행사명 + 유형 + 부스/방명록명
  ctx.textAlign = 'center';
  ctx.fillStyle = booth.qrType === 'guestbook' ? '#7c3aed' : '#1d63ed';
  ctx.font = 'bold 17px sans-serif';
  ctx.fillText(`${EVENT_TITLE} · ${typeLabel}`, canvasW / 2, 36, canvasW - 40);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText(booth.boothName, canvasW / 2, 78, canvasW - 48);

  // 중앙 QR코드
  const qrOriginX = Math.floor((canvasW - qrSize) / 2);
  const qrOriginY = headerH;
  ctx.fillStyle = '#0f172a';
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(
          qrOriginX + (col + quietZone) * scale,
          qrOriginY + (row + quietZone) * scale,
          scale,
          scale
        );
      }
    }
  }

  // 하단 운영시간 / 활성화 안내 / 코드
  const timeText = booth.programTime
    ? `${booth.eventDate} · 운영시간 ${booth.programTime}`
    : `${booth.eventDate}`;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(timeText, canvasW / 2, headerH + qrSize + 30);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText(
    `QR 활성화: ${booth.openTime}부터 (KST)`,
    canvasW / 2,
    headerH + qrSize + 60
  );

  ctx.fillStyle = '#64748b';
  ctx.font = '14px monospace';
  ctx.fillText(`코드: ${booth.code}`, canvasW / 2, headerH + qrSize + 88);

  const safeName = booth.boothName.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30);
  const link = document.createElement('a');
  link.download = `QR_${booth.code}_${safeName}.png`;
  link.href = outCanvas.toDataURL('image/png');
  link.click();
}

// ============================================================================
// 데이터 레이어 (localStorage 테스트 모드 / GAS 실연동 모드)
// ============================================================================

function getLocalBooths() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BOOTHS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeBoothObject);
  } catch (err) {
    return [];
  }
}

function saveLocalBooths(booths) {
  localStorage.setItem(STORAGE_KEY_BOOTHS, JSON.stringify(booths));
}

async function verifyAdminPassword(password) {
  if (IS_TEST_MODE) {
    if (password === ADMIN_PASSWORD) {
      return { ok: true };
    }
    return { ok: false, message: '비밀번호가 일치하지 않습니다.' };
  }

  if (!GAS_WEB_APP_URL) {
    return {
      ok: false,
      message: 'GAS_WEB_APP_URL이 설정되지 않았습니다. config.js 설정을 확인해주세요.',
    };
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'verifyAdmin',
      adminPassword: password,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  const result = await response.json();
  if (result.status === 'success') {
    return { ok: true };
  }

  return {
    ok: false,
    message: result.message || '비밀번호가 일치하지 않습니다.',
  };
}

async function fetchBoothList() {
  if (IS_TEST_MODE) {
    return getLocalBooths();
  }

  if (!GAS_WEB_APP_URL) {
    throw new Error('GAS_WEB_APP_URL이 설정되지 않았습니다.');
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'listBooths',
      adminPassword: adminSessionPassword,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  const result = await response.json();
  if (result.status !== 'success') {
    throw new Error(result.message || '부스 목록을 불러오지 못했습니다.');
  }

  return Array.isArray(result.data) ? result.data.map(normalizeBoothObject) : [];
}

async function saveNewBooth(boothData) {
  const payloadFields = {
    code: boothData.code,
    qrType: normalizeQrType(boothData.qrType),
    boothName: boothData.boothName,
    eventDate: normalizeIsoDate(boothData.eventDate),
    programTime: String(boothData.programTime || '').trim(),
    openTime: normalizeOpenTime(boothData.openTime),
  };

  if (IS_TEST_MODE) {
    const list = getLocalBooths();
    if (list.some((item) => item.code === payloadFields.code)) {
      throw new Error('이미 사용 중인 부스 고유 코드입니다. 다른 코드를 입력해주세요.');
    }
    const record = normalizeBoothObject({
      createdAt: formatKstDateTimeNow(),
      ...payloadFields,
    });
    list.unshift(record);
    saveLocalBooths(list);
    return record;
  }

  if (!GAS_WEB_APP_URL) {
    throw new Error('GAS_WEB_APP_URL이 설정되지 않았습니다.');
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'createBooth',
      adminPassword: adminSessionPassword,
      ...payloadFields,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  const result = await response.json();
  if (result.status !== 'success') {
    throw new Error(result.message || '부스 생성에 실패했습니다.');
  }

  return normalizeBoothObject(result.data || payloadFields);
}

async function updateExistingBooth(boothData) {
  const payloadFields = {
    code: boothData.code,
    qrType: normalizeQrType(boothData.qrType),
    boothName: boothData.boothName,
    eventDate: normalizeIsoDate(boothData.eventDate),
    programTime: String(boothData.programTime || '').trim(),
    openTime: normalizeOpenTime(boothData.openTime),
  };

  if (IS_TEST_MODE) {
    const list = getLocalBooths();
    const idx = list.findIndex((item) => item.code === payloadFields.code);
    if (idx === -1) {
      throw new Error('수정할 부스를 찾을 수 없습니다.');
    }
    const updated = normalizeBoothObject({
      ...list[idx],
      ...payloadFields,
    });
    list[idx] = updated;
    saveLocalBooths(list);
    return updated;
  }

  if (!GAS_WEB_APP_URL) {
    throw new Error('GAS_WEB_APP_URL이 설정되지 않았습니다.');
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'updateBooth',
      adminPassword: adminSessionPassword,
      ...payloadFields,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  const result = await response.json();
  if (result.status !== 'success') {
    throw new Error(result.message || '부스 수정에 실패했습니다.');
  }

  return normalizeBoothObject(result.data || payloadFields);
}

async function deleteBoothByCode(code) {
  if (IS_TEST_MODE) {
    const list = getLocalBooths();
    const filtered = list.filter((item) => item.code !== code);
    if (filtered.length === list.length) {
      throw new Error('삭제할 부스를 찾을 수 없습니다.');
    }
    saveLocalBooths(filtered);
    return { code };
  }

  if (!GAS_WEB_APP_URL) {
    throw new Error('GAS_WEB_APP_URL이 설정되지 않았습니다.');
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'deleteBooth',
      adminPassword: adminSessionPassword,
      code,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  const result = await response.json();
  if (result.status !== 'success') {
    throw new Error(result.message || '부스 삭제에 실패했습니다.');
  }

  return result.data;
}

async function deleteAllBoothsApi() {
  if (IS_TEST_MODE) {
    const list = getLocalBooths();
    const deletedCount = list.length;
    saveLocalBooths([]);
    return {
      status: 'success',
      message: `생성된 부스 QR 목록 ${deletedCount}건이 모두 삭제되었습니다.`,
      data: { deletedCount },
    };
  }

  return postGasAdminAction('deleteAllBooths');
}

// ============================================================================
// 대시보드(방명록 / 부스별 출석부) 데이터 레이어 (localStorage 테스트 / GAS 실연동)
// ============================================================================

function getLocalStorageArray(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function saveLocalStorageArray(key, arr) {
  localStorage.setItem(key, JSON.stringify(arr));
}

function normalizeGuestbookEntry(raw, fallbackRowIndex) {
  const attendanceDate = normalizeIsoDate(raw && raw.attendanceDate);
  const birthDate = normalizeBirthDateIso(raw && raw.birthDate) || String((raw && raw.birthDate) || '').trim();
  const rowIndex = Number((raw && raw.rowIndex) || fallbackRowIndex || 2);
  return {
    sheetName: String((raw && raw.sheetName) || '2026연말파티_방명록').trim(),
    rowIndex,
    seqNumber: String((raw && raw.seqNumber) || Math.max(1, rowIndex - 1)).trim(),
    attendanceDate,
    attendanceTime: String((raw && raw.attendanceTime) || '').trim(),
    boothCode: String((raw && raw.boothCode) || '').trim(),
    boothName: String((raw && raw.boothName) || '').trim(),
    participantName: String((raw && raw.participantName) || '').trim(),
    gender: normalizeGender(raw && raw.gender),
    birthDate,
    youthStatus:
      String((raw && raw.youthStatus) || '').trim() ||
      calculateYouthStatus(birthDate, extractYearFromIsoDate(attendanceDate)),
    youthCategory: String((raw && raw.youthCategory) || '').trim(),
    organizationName: String((raw && raw.organizationName) || '').trim(),
    privacyConsent: formatConsentMark(raw && raw.privacyConsent),
    registrationSource: String((raw && raw.registrationSource) || '').trim(),
  };
}

function normalizeBoothAttendanceEntry(raw, fallbackRowIndex) {
  const attendanceDate = normalizeIsoDate(raw && raw.attendanceDate);
  const birthDate = normalizeBirthDateIso(raw && raw.birthDate) || String((raw && raw.birthDate) || '').trim();
  const boothName = String((raw && raw.boothName) || '').trim();
  const rowIndex = Number((raw && raw.rowIndex) || fallbackRowIndex || 2);
  return {
    sheetName: String((raw && raw.sheetName) || `출석_${boothName || '프로그램'}`).trim(),
    rowIndex,
    seqNumber: String((raw && raw.seqNumber) || Math.max(1, rowIndex - 1)).trim(),
    attendanceDate,
    attendanceTime: String((raw && raw.attendanceTime) || '').trim(),
    boothCode: String((raw && raw.boothCode) || '').trim(),
    boothName,
    participantName: String((raw && raw.participantName) || '').trim(),
    gender: normalizeGender(raw && raw.gender),
    birthDate,
    youthStatus:
      String((raw && raw.youthStatus) || '').trim() ||
      calculateYouthStatus(birthDate, extractYearFromIsoDate(attendanceDate)),
    youthCategory: String((raw && raw.youthCategory) || '').trim(),
    organizationName: String((raw && raw.organizationName) || '').trim(),
    privacyConsent: formatConsentMark(raw && raw.privacyConsent),
    materialConsent: formatConsentMark(raw && raw.materialConsent),
    registrationSource: String((raw && raw.registrationSource) || '').trim(),
  };
}

async function postGasAdminActionRaw(action, bodyFields = {}) {
  if (!GAS_WEB_APP_URL) {
    throw new Error('GAS_WEB_APP_URL이 설정되지 않았습니다.');
  }

  const response = await fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action,
      adminPassword: adminSessionPassword,
      ...bodyFields,
    }),
  });

  if (!response.ok) {
    throw new Error(`서버 응답 오류 (HTTP ${response.status})`);
  }

  const result = await response.json();
  if (result.status === 'unauthorized') {
    const authErr = new Error(result.message || '관리자 인증이 만료되었습니다.');
    authErr.code = 'UNAUTHORIZED';
    throw authErr;
  }
  return result;
}

async function postGasAdminAction(action, bodyFields = {}) {
  const result = await postGasAdminActionRaw(action, bodyFields);
  if (result.status !== 'success') {
    throw new Error(result.message || '요청 처리에 실패했습니다.');
  }
  return result;
}

async function fetchDashboardData() {
  if (IS_TEST_MODE) {
    const localGuestbook = getLocalStorageArray(STORAGE_KEY_GUESTBOOK).map((item, idx) =>
      normalizeGuestbookEntry(item, idx + 2)
    );
    const localAttendance = getLocalStorageArray(STORAGE_KEY_ATTENDANCE).map((item, idx) =>
      normalizeBoothAttendanceEntry(item, idx + 2)
    );
    const localBooths = getLocalBooths();
    return {
      serverTimeKst: formatKstDateTimeNow(),
      guestbook: localGuestbook,
      boothAttendance: localAttendance,
      booths: localBooths,
    };
  }

  const result = await postGasAdminAction('getDashboardData');
  const data = result.data || {};
  return {
    serverTimeKst: String(data.serverTimeKst || formatKstDateTimeNow()),
    guestbook: Array.isArray(data.guestbook)
      ? data.guestbook.map((item, idx) => normalizeGuestbookEntry(item, idx + 2))
      : [],
    boothAttendance: Array.isArray(data.boothAttendance)
      ? data.boothAttendance.map((item, idx) => normalizeBoothAttendanceEntry(item, idx + 2))
      : [],
    booths: Array.isArray(data.booths) ? data.booths.map(normalizeBoothObject) : [],
  };
}

async function updateGuestbookEntryApi(payload) {
  if (IS_TEST_MODE) {
    const gbList = getLocalStorageArray(STORAGE_KEY_GUESTBOOK);
    const arrIdx = payload.rowIndex - 2;
    if (arrIdx < 0 || arrIdx >= gbList.length) {
      throw new Error('수정할 방명록 기록을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.');
    }

    const orig = normalizeGuestbookEntry(gbList[arrIdx], payload.rowIndex);
    if (
      payload.expectedOriginal &&
      (orig.participantName !== payload.expectedOriginal.participantName ||
        orig.birthDate !== payload.expectedOriginal.birthDate ||
        orig.attendanceDate !== payload.expectedOriginal.attendanceDate)
    ) {
      throw new Error('방명록 데이터가 변경되었습니다. 새로고침 후 다시 시도해주세요.');
    }

    const dup = gbList.some((item, idx) => {
      if (idx === arrIdx) return false;
      const n = normalizeGuestbookEntry(item, idx + 2);
      return (
        n.attendanceDate === orig.attendanceDate &&
        n.boothCode === orig.boothCode &&
        n.participantName === payload.participantName &&
        n.birthDate === payload.birthDate
      );
    });
    if (dup) {
      throw new Error('동일한 성명과 생년월일의 방명록 기록이 이미 존재합니다.');
    }

    const newYouthStatus = calculateYouthStatus(
      payload.birthDate,
      extractYearFromIsoDate(orig.attendanceDate)
    );
    const updatedGb = {
      ...gbList[arrIdx],
      participantName: payload.participantName,
      gender: normalizeGender(payload.gender),
      birthDate: payload.birthDate,
      youthStatus: newYouthStatus,
      youthCategory: payload.youthCategory,
      organizationName: payload.youthCategory === ORG_CATEGORY_VALUE ? payload.organizationName : '',
      privacyConsent: formatConsentMark(payload.privacyConsent),
    };
    gbList[arrIdx] = updatedGb;
    saveLocalStorageArray(STORAGE_KEY_GUESTBOOK, gbList);

    // 기존 부스 출석부 기록 일괄 동기화
    const attList = getLocalStorageArray(STORAGE_KEY_ATTENDANCE);
    let syncedCount = 0;
    const syncedBoothSet = new Set();
    for (let i = 0; i < attList.length; i++) {
      const a = normalizeBoothAttendanceEntry(attList[i], i + 2);
      if (
        a.attendanceDate === orig.attendanceDate &&
        a.participantName === orig.participantName &&
        a.birthDate === orig.birthDate
      ) {
        attList[i] = {
          ...attList[i],
          participantName: payload.participantName,
          gender: normalizeGender(payload.gender),
          birthDate: payload.birthDate,
          youthStatus: calculateYouthStatus(payload.birthDate, extractYearFromIsoDate(a.attendanceDate)),
          youthCategory: payload.youthCategory,
          organizationName:
            payload.youthCategory === ORG_CATEGORY_VALUE ? payload.organizationName : '',
        };
        syncedCount += 1;
        if (a.boothName) syncedBoothSet.add(a.boothName);
      }
    }
    if (syncedCount > 0) {
      saveLocalStorageArray(STORAGE_KEY_ATTENDANCE, attList);
    }

    const message =
      syncedCount > 0
        ? `방명록 정보가 수정되었으며, 기존 부스 출석부 ${syncedCount}건도 함께 동기화되었습니다.`
        : '방명록 정보가 수정되었습니다. (연동된 기존 부스 출석 기록 없음)';

    return {
      status: 'success',
      message,
      data: { syncedCount, syncedBooths: Array.from(syncedBoothSet) },
    };
  }

  return postGasAdminAction('updateGuestbookEntry', payload);
}

async function deleteGuestbookEntryApi(payload) {
  if (IS_TEST_MODE) {
    const gbList = getLocalStorageArray(STORAGE_KEY_GUESTBOOK);
    const arrIdx = payload.rowIndex - 2;
    if (arrIdx < 0 || arrIdx >= gbList.length) {
      throw new Error('삭제할 방명록 기록을 찾을 수 없습니다.');
    }
    gbList.splice(arrIdx, 1);
    gbList.forEach((item, idx) => {
      item.seqNumber = String(idx + 1);
    });
    saveLocalStorageArray(STORAGE_KEY_GUESTBOOK, gbList);
    return { status: 'success', message: '방명록 기록이 삭제되었습니다.' };
  }

  return postGasAdminAction('deleteGuestbookEntry', payload);
}

async function updateBoothEntryApi(payload) {
  if (IS_TEST_MODE) {
    const attList = getLocalStorageArray(STORAGE_KEY_ATTENDANCE);
    const arrIdx = payload.rowIndex - 2;
    if (arrIdx < 0 || arrIdx >= attList.length) {
      throw new Error('수정할 부스 출석 기록을 찾을 수 없습니다.');
    }

    const orig = normalizeBoothAttendanceEntry(attList[arrIdx], payload.rowIndex);
    const dup = attList.some((item, idx) => {
      if (idx === arrIdx) return false;
      const n = normalizeBoothAttendanceEntry(item, idx + 2);
      return (
        n.attendanceDate === orig.attendanceDate &&
        n.boothCode === orig.boothCode &&
        n.participantName === payload.participantName &&
        n.birthDate === payload.birthDate
      );
    });
    if (dup) {
      throw new Error('이 부스에 동일한 성명과 생년월일의 출석 기록이 이미 존재합니다.');
    }

    attList[arrIdx] = {
      ...attList[arrIdx],
      participantName: payload.participantName,
      gender: normalizeGender(payload.gender),
      birthDate: payload.birthDate,
      youthStatus: calculateYouthStatus(
        payload.birthDate,
        extractYearFromIsoDate(orig.attendanceDate)
      ),
      youthCategory: payload.youthCategory,
      organizationName: payload.youthCategory === ORG_CATEGORY_VALUE ? payload.organizationName : '',
      privacyConsent: formatConsentMark(payload.privacyConsent),
      materialConsent: formatConsentMark(payload.materialConsent),
    };
    saveLocalStorageArray(STORAGE_KEY_ATTENDANCE, attList);
    return { status: 'success', message: '부스 출석 정보가 수정되었습니다.' };
  }

  return postGasAdminAction('updateBoothEntry', payload);
}

async function deleteBoothEntryApi(payload) {
  if (IS_TEST_MODE) {
    const attList = getLocalStorageArray(STORAGE_KEY_ATTENDANCE);
    const arrIdx = payload.rowIndex - 2;
    if (arrIdx < 0 || arrIdx >= attList.length) {
      throw new Error('삭제할 부스 출석 기록을 찾을 수 없습니다.');
    }
    attList.splice(arrIdx, 1);
    attList.forEach((item, idx) => {
      item.seqNumber = String(idx + 1);
    });
    saveLocalStorageArray(STORAGE_KEY_ATTENDANCE, attList);
    return { status: 'success', message: '부스 출석 기록이 삭제되었습니다.' };
  }

  return postGasAdminAction('deleteBoothEntry', payload);
}

async function deleteGuestbookEntriesBulkApi(entries, onProgress) {
  const sortedDesc = [...entries].sort((a, b) => (Number(b.rowIndex) || 0) - (Number(a.rowIndex) || 0));

  if (IS_TEST_MODE) {
    const gbList = getLocalStorageArray(STORAGE_KEY_GUESTBOOK);
    let deletedCount = 0;
    sortedDesc.forEach((entry) => {
      const arrIdx = (Number(entry.rowIndex) || 0) - 2;
      if (arrIdx >= 0 && arrIdx < gbList.length) {
        gbList.splice(arrIdx, 1);
        deletedCount += 1;
      }
    });
    gbList.forEach((item, idx) => {
      item.seqNumber = String(idx + 1);
    });
    saveLocalStorageArray(STORAGE_KEY_GUESTBOOK, gbList);
    return {
      status: 'success',
      deletedCount,
      message: `선택한 방명록 ${deletedCount}건이 삭제되었습니다.`,
    };
  }

  if (sortedDesc.length === 1) {
    const entry = sortedDesc[0];
    return deleteGuestbookEntryApi({
      rowIndex: entry.rowIndex,
      expectedOriginal: {
        attendanceDate: entry.attendanceDate,
        participantName: entry.participantName,
        birthDate: entry.birthDate,
      },
    });
  }

  const items = sortedDesc.map((entry) => ({
    rowIndex: entry.rowIndex,
    expectedOriginal: {
      attendanceDate: entry.attendanceDate,
      participantName: entry.participantName,
      birthDate: entry.birthDate,
    },
  }));

  try {
    return await postGasAdminAction('deleteGuestbookEntriesBatch', { items });
  } catch (batchErr) {
    const errMsg = String((batchErr && batchErr.message) || '');
    if (!errMsg.includes('지원하지 않는 요청')) {
      throw batchErr;
    }

    // Apps Script 미재배포 환경 자동 폴백: 기존 단건 삭제 API를 큰 rowIndex부터 역순 호출
    let deletedCount = 0;
    for (let i = 0; i < sortedDesc.length; i++) {
      const entry = sortedDesc[i];
      if (typeof onProgress === 'function') onProgress(i + 1, sortedDesc.length);
      await deleteGuestbookEntryApi({
        rowIndex: entry.rowIndex,
        expectedOriginal: {
          attendanceDate: entry.attendanceDate,
          participantName: entry.participantName,
          birthDate: entry.birthDate,
        },
      });
      deletedCount += 1;
    }
    return {
      status: 'success',
      deletedCount,
      message: `선택한 방명록 ${deletedCount}건이 삭제되었습니다.`,
    };
  }
}

async function deleteBoothEntriesBulkApi(entries, onProgress) {
  const sortedDesc = [...entries].sort((a, b) => {
    const sheetCmp = String(a.sheetName || '').localeCompare(String(b.sheetName || ''));
    if (sheetCmp !== 0) return sheetCmp;
    return (Number(b.rowIndex) || 0) - (Number(a.rowIndex) || 0);
  });

  if (IS_TEST_MODE) {
    const attList = getLocalStorageArray(STORAGE_KEY_ATTENDANCE);
    const byRowDesc = [...entries].sort((a, b) => (Number(b.rowIndex) || 0) - (Number(a.rowIndex) || 0));
    let deletedCount = 0;
    byRowDesc.forEach((entry) => {
      const arrIdx = (Number(entry.rowIndex) || 0) - 2;
      if (arrIdx >= 0 && arrIdx < attList.length) {
        attList.splice(arrIdx, 1);
        deletedCount += 1;
      }
    });
    attList.forEach((item, idx) => {
      item.seqNumber = String(idx + 1);
    });
    saveLocalStorageArray(STORAGE_KEY_ATTENDANCE, attList);
    return {
      status: 'success',
      deletedCount,
      message: `선택한 부스 출석 기록 ${deletedCount}건이 삭제되었습니다.`,
    };
  }

  if (sortedDesc.length === 1) {
    const entry = sortedDesc[0];
    return deleteBoothEntryApi({
      sheetName: entry.sheetName,
      rowIndex: entry.rowIndex,
      expectedOriginal: {
        attendanceDate: entry.attendanceDate,
        participantName: entry.participantName,
        birthDate: entry.birthDate,
      },
    });
  }

  const items = sortedDesc.map((entry) => ({
    sheetName: entry.sheetName,
    rowIndex: entry.rowIndex,
    expectedOriginal: {
      attendanceDate: entry.attendanceDate,
      participantName: entry.participantName,
      birthDate: entry.birthDate,
    },
  }));

  try {
    return await postGasAdminAction('deleteBoothEntriesBatch', { items });
  } catch (batchErr) {
    const errMsg = String((batchErr && batchErr.message) || '');
    if (!errMsg.includes('지원하지 않는 요청')) {
      throw batchErr;
    }

    // Apps Script 미재배포 환경 자동 폴백: 기존 단건 삭제 API를 시트별 큰 rowIndex부터 역순 호출
    let deletedCount = 0;
    for (let i = 0; i < sortedDesc.length; i++) {
      const entry = sortedDesc[i];
      if (typeof onProgress === 'function') onProgress(i + 1, sortedDesc.length);
      await deleteBoothEntryApi({
        sheetName: entry.sheetName,
        rowIndex: entry.rowIndex,
        expectedOriginal: {
          attendanceDate: entry.attendanceDate,
          participantName: entry.participantName,
          birthDate: entry.birthDate,
        },
      });
      deletedCount += 1;
    }
    return {
      status: 'success',
      deletedCount,
      message: `선택한 부스 출석 기록 ${deletedCount}건이 삭제되었습니다.`,
    };
  }
}

async function adminRegisterGuestbookApi(payload) {
  if (IS_TEST_MODE) {
    const kstNow = formatKstDateTimeNow();
    const [attendanceDate, attendanceTime] = kstNow.split(' ');
    const currentYear = extractYearFromIsoDate(attendanceDate);
    const gbList = getLocalStorageArray(STORAGE_KEY_GUESTBOOK);

    const isDup = gbList.some((item, idx) => {
      const n = normalizeGuestbookEntry(item, idx + 2);
      return (
        n.attendanceDate === attendanceDate &&
        n.participantName === payload.participantName &&
        n.birthDate === payload.birthDate
      );
    });
    if (isDup && !payload.allowDuplicate) {
      return {
        status: 'duplicate',
        isDuplicate: true,
        canOverride: true,
        message: '이미 방명록 작성이 완료되었습니다. 중복 등록은 불가합니다.',
      };
    }

    const localBooths = getLocalBooths();
    const gbQr = localBooths.find((b) => normalizeQrType(b.qrType) === 'guestbook');
    const boothCode = (gbQr && gbQr.code) || DEFAULT_MANUAL_GUESTBOOK_CODE;
    const boothName = (gbQr && gbQr.boothName) || DEFAULT_MANUAL_GUESTBOOK_NAME;

    const record = {
      seqNumber: String(gbList.length + 1),
      qrType: 'guestbook',
      participantId: `${attendanceDate}|${payload.participantName}|${payload.birthDate}`,
      attendanceDate,
      attendanceTime,
      boothCode,
      boothName,
      participantName: payload.participantName,
      gender: normalizeGender(payload.gender),
      birthDate: payload.birthDate,
      youthStatus: calculateYouthStatus(payload.birthDate, currentYear),
      youthCategory: payload.youthCategory,
      organizationName: payload.youthCategory === ORG_CATEGORY_VALUE ? payload.organizationName : '',
      privacyConsent: formatConsentMark(payload.privacyConsent),
      registrationSource: REGISTRATION_SOURCE_MANUAL,
    };

    gbList.push(record);
    saveLocalStorageArray(STORAGE_KEY_GUESTBOOK, gbList);

    return {
      status: 'success',
      message: `[${payload.participantName}] 방명록 수기 등록이 완료되었습니다.`,
      data: { entry: normalizeGuestbookEntry(record, gbList.length + 1) },
    };
  }

  return postGasAdminActionRaw('adminRegisterGuestbook', payload);
}

async function adminRegisterBoothAttendanceApi(payload) {
  if (IS_TEST_MODE) {
    const kstNow = formatKstDateTimeNow();
    const [attendanceDate, attendanceTime] = kstNow.split(' ');
    const currentYear = extractYearFromIsoDate(attendanceDate);

    const gbList = getLocalStorageArray(STORAGE_KEY_GUESTBOOK);
    const hasGuestbook = gbList.some((item, idx) => {
      const n = normalizeGuestbookEntry(item, idx + 2);
      return (
        n.attendanceDate === attendanceDate &&
        n.participantName === payload.participantName &&
        n.birthDate === payload.birthDate
      );
    });
    if (!hasGuestbook && !payload.allowWithoutGuestbook) {
      return {
        status: 'guestbook_required',
        canOverride: true,
        message:
          '방명록이 접수되지 않았습니다.\n입구에서 방명록을 먼저 작성한 후 프로그램을 신청해 주세요.\n(1부 16:00~18:00 이룸홀 앞 / 2부 18:00~21:00 센터 인포데스크)\n방명록에 입력한 이름·생년월일과 다를 경우 현장 스태프에게 문의해 주세요.',
      };
    }

    const attList = getLocalStorageArray(STORAGE_KEY_ATTENDANCE);
    const isDup = attList.some((item, idx) => {
      const n = normalizeBoothAttendanceEntry(item, idx + 2);
      const sameBooth = payload.boothCode
        ? n.boothCode === payload.boothCode
        : n.boothName === payload.boothName;
      return (
        sameBooth &&
        n.attendanceDate === attendanceDate &&
        n.participantName === payload.participantName &&
        n.birthDate === payload.birthDate
      );
    });
    if (isDup && !payload.allowDuplicate) {
      return {
        status: 'duplicate',
        isDuplicate: true,
        canOverride: true,
        message: '이미 출석(신청) 처리가 완료되었습니다. 중복 참여는 불가합니다.',
      };
    }

    const record = {
      sheetName: payload.sheetName || `출석_${payload.boothName || '프로그램'}`,
      seqNumber: String(attList.length + 1),
      qrType: 'program',
      participantId: `${attendanceDate}|${payload.participantName}|${payload.birthDate}`,
      attendanceDate,
      attendanceTime,
      boothCode: payload.boothCode || '',
      boothName: payload.boothName || '',
      participantName: payload.participantName,
      gender: normalizeGender(payload.gender),
      birthDate: payload.birthDate,
      youthStatus: calculateYouthStatus(payload.birthDate, currentYear),
      youthCategory: payload.youthCategory,
      organizationName: payload.youthCategory === ORG_CATEGORY_VALUE ? payload.organizationName : '',
      privacyConsent: formatConsentMark(payload.privacyConsent),
      materialConsent: formatConsentMark(payload.materialConsent),
      registrationSource: REGISTRATION_SOURCE_MANUAL,
    };

    attList.push(record);
    saveLocalStorageArray(STORAGE_KEY_ATTENDANCE, attList);

    const suffixNotes = [];
    if (!hasGuestbook && payload.allowWithoutGuestbook) suffixNotes.push('방명록 미접수 예외');
    if (isDup && payload.allowDuplicate) suffixNotes.push('중복 예외');
    const noteText = suffixNotes.length > 0 ? ` (${suffixNotes.join(', ')})` : '';

    return {
      status: 'success',
      message: `[${payload.boothName}] ${payload.participantName}님 부스 출석 수기 등록이 완료되었습니다.${noteText}`,
      data: { entry: normalizeBoothAttendanceEntry(record, attList.length + 1) },
    };
  }

  return postGasAdminActionRaw('adminRegisterBoothAttendance', payload);
}

function seedTestSampleData() {
  const existingBooths = getLocalBooths();
  const sampleBooths = [
    {
      createdAt: '2026-12-16 14:00:00',
      code: 'gjyouth-GB0001',
      qrType: 'guestbook',
      boothName: '1부 이룸홀 앞 방명록',
      eventDate: DEFAULT_EVENT_DATE,
      programTime: '16:00 ~ 21:00',
      openTime: '15:30',
    },
    {
      createdAt: '2026-12-16 14:05:00',
      code: 'gjyouth-MOOD01',
      qrType: 'program',
      boothName: '크리스마스 무드등 만들기',
      eventDate: DEFAULT_EVENT_DATE,
      programTime: '16:00 ~ 18:00',
      openTime: '15:30',
    },
    {
      createdAt: '2026-12-16 14:10:00',
      code: 'gjyouth-PERF02',
      qrType: 'program',
      boothName: '나만의 겨울 향수 조향',
      eventDate: DEFAULT_EVENT_DATE,
      programTime: '16:30 ~ 18:30',
      openTime: '15:30',
    },
    {
      createdAt: '2026-12-16 14:15:00',
      code: 'gjyouth-CARD03',
      qrType: 'program',
      boothName: '새해 소망 캘리그라피',
      eventDate: DEFAULT_EVENT_DATE,
      programTime: '18:00 ~ 20:00',
      openTime: '15:30',
    },
  ];

  const mergedBooths = [...existingBooths];
  sampleBooths.forEach((sb) => {
    if (!mergedBooths.some((b) => b.code === sb.code)) {
      mergedBooths.push(sb);
    }
  });
  saveLocalBooths(mergedBooths);

  const sampleGuestbook = [
    {
      seqNumber: '1',
      qrType: 'guestbook',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:02:14',
      boothCode: 'gjyouth-GB0001',
      boothName: '1부 이룸홀 앞 방명록',
      participantName: '김하늘',
      gender: '여',
      birthDate: '1997-04-12',
      youthStatus: '청년',
      youthCategory: '거주',
      organizationName: '',
      privacyConsent: 'O',
    },
    {
      seqNumber: '2',
      qrType: 'guestbook',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:05:31',
      boothCode: 'gjyouth-GB0001',
      boothName: '1부 이룸홀 앞 방명록',
      participantName: '박서준',
      gender: '남',
      birthDate: '1994-11-03',
      youthStatus: '청년',
      youthCategory: '재직',
      organizationName: '',
      privacyConsent: 'O',
    },
    {
      seqNumber: '3',
      qrType: 'guestbook',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:09:47',
      boothCode: 'gjyouth-GB0001',
      boothName: '1부 이룸홀 앞 방명록',
      participantName: '이지민',
      gender: '여',
      birthDate: '2003-08-21',
      youthStatus: '청년',
      youthCategory: '재학',
      organizationName: '',
      privacyConsent: 'O',
    },
    {
      seqNumber: '4',
      qrType: 'guestbook',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:14:05',
      boothCode: 'gjyouth-GB0001',
      boothName: '1부 이룸홀 앞 방명록',
      participantName: '최도윤',
      gender: '남',
      birthDate: '1984-02-19',
      youthStatus: '청년외',
      youthCategory: '기관/단체',
      organizationName: '광주시청년협의체',
      privacyConsent: 'O',
    },
    {
      seqNumber: '5',
      qrType: 'guestbook',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:18:52',
      boothCode: 'gjyouth-GB0001',
      boothName: '1부 이룸홀 앞 방명록',
      participantName: '정유진',
      gender: '여',
      birthDate: '1999-06-30',
      youthStatus: '청년',
      youthCategory: '활동',
      organizationName: '',
      privacyConsent: 'O',
    },
  ];

  const sampleAttendance = [
    {
      seqNumber: '1',
      qrType: 'program',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:10:02',
      boothCode: 'gjyouth-MOOD01',
      boothName: '크리스마스 무드등 만들기',
      participantName: '김하늘',
      gender: '여',
      birthDate: '1997-04-12',
      youthStatus: '청년',
      youthCategory: '거주',
      organizationName: '',
      privacyConsent: 'O',
      materialConsent: 'O',
    },
    {
      seqNumber: '2',
      qrType: 'program',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:15:20',
      boothCode: 'gjyouth-MOOD01',
      boothName: '크리스마스 무드등 만들기',
      participantName: '박서준',
      gender: '남',
      birthDate: '1994-11-03',
      youthStatus: '청년',
      youthCategory: '재직',
      organizationName: '',
      privacyConsent: 'O',
      materialConsent: 'O',
    },
    {
      seqNumber: '3',
      qrType: 'program',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:22:45',
      boothCode: 'gjyouth-PERF02',
      boothName: '나만의 겨울 향수 조향',
      participantName: '김하늘',
      gender: '여',
      birthDate: '1997-04-12',
      youthStatus: '청년',
      youthCategory: '거주',
      organizationName: '',
      privacyConsent: 'O',
      materialConsent: 'O',
    },
    {
      seqNumber: '4',
      qrType: 'program',
      attendanceDate: DEFAULT_EVENT_DATE,
      attendanceTime: '16:28:11',
      boothCode: 'gjyouth-PERF02',
      boothName: '나만의 겨울 향수 조향',
      participantName: '이지민',
      gender: '여',
      birthDate: '2003-08-21',
      youthStatus: '청년',
      youthCategory: '재학',
      organizationName: '',
      privacyConsent: 'O',
      materialConsent: 'O',
    },
  ];

  saveLocalStorageArray(STORAGE_KEY_GUESTBOOK, sampleGuestbook);
  saveLocalStorageArray(STORAGE_KEY_ATTENDANCE, sampleAttendance);
}

// ============================================================================
// UI 초기화 및 이벤트 바인딩
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  // 테스트 모드 배지
  const authTestModeBadge = document.getElementById('authTestModeBadge');
  const testModeBadge = document.getElementById('testModeBadge');
  const seedSampleDataBtn = document.getElementById('seedSampleDataBtn');
  if (IS_TEST_MODE) {
    if (authTestModeBadge) authTestModeBadge.classList.remove('hidden');
    if (testModeBadge) testModeBadge.classList.remove('hidden');
    if (seedSampleDataBtn) seedSampleDataBtn.classList.remove('hidden');
  }

  // 인증 요소
  const authSection = document.getElementById('authSection');
  const authForm = document.getElementById('authForm');
  const adminPasswordInput = document.getElementById('adminPasswordInput');
  const authError = document.getElementById('authError');
  const authSubmitBtn = document.getElementById('authSubmitBtn');
  const adminDashboard = document.getElementById('adminDashboard');

  // 폼 카드 / 수정 모드 요소
  const boothFormCard = document.getElementById('boothFormCard');
  const editModeBanner = document.getElementById('editModeBanner');
  const editModeCodeLabel = document.getElementById('editModeCodeLabel');
  const cancelEditBtn = document.getElementById('cancelEditBtn');
  const cancelEditBottomBtn = document.getElementById('cancelEditBottomBtn');
  const boothFormTitle = document.getElementById('boothFormTitle');
  const boothFormSubtitle = document.getElementById('boothFormSubtitle');

  // 입력 요소
  const createBoothForm = document.getElementById('createBoothForm');
  const qrTypeHelp = document.getElementById('qrTypeHelp');
  const labelBoothName = document.getElementById('labelBoothName');
  const labelProgramTime = document.getElementById('labelProgramTime');
  const inputBoothName = document.getElementById('inputBoothName');
  const inputEventDate = document.getElementById('inputEventDate');
  const inputOpenTime = document.getElementById('inputOpenTime');
  const inputStartTime = document.getElementById('inputStartTime');
  const inputEndTime = document.getElementById('inputEndTime');
  const inputBoothCodeSuffix = document.getElementById('inputBoothCodeSuffix');
  const regenBoothCodeBtn = document.getElementById('regenBoothCodeBtn');
  const createAlert = document.getElementById('createAlert');
  const createBoothBtn = document.getElementById('createBoothBtn');

  // 결과 카드 요소
  const createdResultSection = document.getElementById('createdResultSection');
  const resultTitleText = document.getElementById('resultTitleText');
  const resultCodeBadge = document.getElementById('resultCodeBadge');
  const resultQrCanvas = document.getElementById('resultQrCanvas');
  const resultQrFallbackImg = document.getElementById('resultQrFallbackImg');
  const resultQrCaption = document.getElementById('resultQrCaption');
  const downloadResultQrBtn = document.getElementById('downloadResultQrBtn');
  const resultQrType = document.getElementById('resultQrType');
  const resultNameKey = document.getElementById('resultNameKey');
  const resultBoothName = document.getElementById('resultBoothName');
  const resultEventDate = document.getElementById('resultEventDate');
  const resultProgramTimeRow = document.getElementById('resultProgramTimeRow');
  const resultProgramTime = document.getElementById('resultProgramTime');
  const resultOpenTime = document.getElementById('resultOpenTime');
  const resultUrlInput = document.getElementById('resultUrlInput');
  const copyResultUrlBtn = document.getElementById('copyResultUrlBtn');
  const openResultUrlLink = document.getElementById('openResultUrlLink');

  // 부스 목록 요소
  const refreshListBtn = document.getElementById('refreshListBtn');
  const deleteAllBoothsBtn = document.getElementById('deleteAllBoothsBtn');
  const boothListLoading = document.getElementById('boothListLoading');
  const boothListError = document.getElementById('boothListError');
  const boothListContainer = document.getElementById('boothListContainer');

  // QR 모달 요소
  const qrPreviewModal = document.getElementById('qrPreviewModal');
  const qrModalTitle = document.getElementById('qrModalTitle');
  const qrModalSubtitle = document.getElementById('qrModalSubtitle');
  const modalQrCanvas = document.getElementById('modalQrCanvas');
  const modalQrFallbackImg = document.getElementById('modalQrFallbackImg');
  const closeQrModalBtn = document.getElementById('closeQrModalBtn');
  const modalCopyUrlBtn = document.getElementById('modalCopyUrlBtn');
  const modalDownloadQrBtn = document.getElementById('modalDownloadQrBtn');

  // 탭 및 대시보드 컨트롤 요소
  const tabButtons = document.querySelectorAll('.admin-tab-btn');
  const tabPanelQr = document.getElementById('tabPanelQr');
  const tabPanelGuestbook = document.getElementById('tabPanelGuestbook');
  const tabPanelBooths = document.getElementById('tabPanelBooths');
  const tabGuestbookCount = document.getElementById('tabGuestbookCount');
  const tabBoothsCount = document.getElementById('tabBoothsCount');

  const dashboardControlBar = document.getElementById('dashboardControlBar');
  const autoRefreshIndicator = document.getElementById('autoRefreshIndicator');
  const autoRefreshText = document.getElementById('autoRefreshText');
  const lastUpdatedTime = document.getElementById('lastUpdatedTime');
  const refreshDashboardBtn = document.getElementById('refreshDashboardBtn');
  const refreshDashboardBtnText = document.getElementById('refreshDashboardBtnText');
  const dashboardFeedbackBanner = document.getElementById('dashboardFeedbackBanner');

  // 탭 2: 방명록 현황 요소
  const gbStatTotal = document.getElementById('gbStatTotal');
  const gbStatSub = document.getElementById('gbStatSub');
  const gbStatYouthRatio = document.getElementById('gbStatYouthRatio');
  const gbStatYouthDetail = document.getElementById('gbStatYouthDetail');
  const gbStatGenderRatio = document.getElementById('gbStatGenderRatio');
  const gbStatGenderDetail = document.getElementById('gbStatGenderDetail');
  const gbFilteredCount = document.getElementById('gbFilteredCount');
  const gbSelectionFooter = document.getElementById('gbSelectionFooter');
  const gbSelectedCountText = document.getElementById('gbSelectedCountText');
  const gbSelectAllBtn = document.getElementById('gbSelectAllBtn');
  const gbDeleteSelectedBtn = document.getElementById('gbDeleteSelectedBtn');
  const gbSelectAllCheckbox = document.getElementById('gbSelectAllCheckbox');
  const gbCopyTableBtn = document.getElementById('gbCopyTableBtn');
  const gbExportExcelBtn = document.getElementById('gbExportExcelBtn');
  const gbExportPdfBtn = document.getElementById('gbExportPdfBtn');
  const gbSearchBox = document.getElementById('gbSearchBox');
  const gbSearchInput = document.getElementById('gbSearchInput');
  const gbSearchKbdHint = document.getElementById('gbSearchKbdHint');
  const gbSearchResultBadge = document.getElementById('gbSearchResultBadge');
  const gbSearchClearBtn = document.getElementById('gbSearchClearBtn');
  const gbLoadingState = document.getElementById('gbLoadingState');
  const gbErrorState = document.getElementById('gbErrorState');
  const gbTableWrap = document.getElementById('gbTableWrap');
  const gbTableBody = document.getElementById('gbTableBody');
  const gbEmptyState = document.getElementById('gbEmptyState');
  const gbEmptyStateText = document.getElementById('gbEmptyStateText');
  const gbEmptyResetBtn = document.getElementById('gbEmptyResetBtn');
  const openManualGuestbookModalBtn = document.getElementById('openManualGuestbookModalBtn');

  // 탭 3: 부스별 신청 현황 요소
  const boothTotalSummaryBadge = document.getElementById('boothTotalSummaryBadge');
  const openManualBoothModalBtn = document.getElementById('openManualBoothModalBtn');
  const boothSummaryCards = document.getElementById('boothSummaryCards');
  const boothTableTitle = document.getElementById('boothTableTitle');
  const boothFilteredCount = document.getElementById('boothFilteredCount');
  const boothSelectionFooter = document.getElementById('boothSelectionFooter');
  const boothSelectedCountText = document.getElementById('boothSelectedCountText');
  const boothSelectAllBtn = document.getElementById('boothSelectAllBtn');
  const boothDeleteSelectedBtn = document.getElementById('boothDeleteSelectedBtn');
  const boothSelectAllCheckbox = document.getElementById('boothSelectAllCheckbox');
  const boothCopyTableBtn = document.getElementById('boothCopyTableBtn');
  const boothExportExcelBtn = document.getElementById('boothExportExcelBtn');
  const boothExportPdfBtn = document.getElementById('boothExportPdfBtn');
  const boothSearchBox = document.getElementById('boothSearchBox');
  const boothSearchInput = document.getElementById('boothSearchInput');
  const boothSearchKbdHint = document.getElementById('boothSearchKbdHint');
  const boothSearchResultBadge = document.getElementById('boothSearchResultBadge');
  const boothSearchClearBtn = document.getElementById('boothSearchClearBtn');
  const boothLoadingState = document.getElementById('boothLoadingState');
  const boothErrorState = document.getElementById('boothErrorState');
  const boothTableWrap = document.getElementById('boothTableWrap');
  const boothTableBody = document.getElementById('boothTableBody');
  const boothEmptyState = document.getElementById('boothEmptyState');
  const boothEmptyStateText = document.getElementById('boothEmptyStateText');
  const boothEmptyResetBtn = document.getElementById('boothEmptyResetBtn');

  // 참가자 수정 모달 요소
  const participantEditModal = document.getElementById('participantEditModal');
  const editModalTitle = document.getElementById('editModalTitle');
  const closeEditModalBtn = document.getElementById('closeEditModalBtn');
  const editModalSyncNotice = document.getElementById('editModalSyncNotice');
  const editModalMeta = document.getElementById('editModalMeta');
  const participantEditForm = document.getElementById('participantEditForm');
  const editParticipantName = document.getElementById('editParticipantName');
  const editBirthDate = document.getElementById('editBirthDate');
  const editYouthStatusPreview = document.getElementById('editYouthStatusPreview');
  const editOrganizationWrap = document.getElementById('editOrganizationWrap');
  const editOrganizationName = document.getElementById('editOrganizationName');
  const editPrivacyConsent = document.getElementById('editPrivacyConsent');
  const editMaterialConsentWrap = document.getElementById('editMaterialConsentWrap');
  const editMaterialConsent = document.getElementById('editMaterialConsent');
  const editModalAlert = document.getElementById('editModalAlert');
  const deleteEntryBtn = document.getElementById('deleteEntryBtn');
  const cancelEditModalBtn = document.getElementById('cancelEditModalBtn');
  const saveEditModalBtn = document.getElementById('saveEditModalBtn');

  // 방명록 수기 등록 모달 요소 (탭 2)
  const manualGuestbookModal = document.getElementById('manualGuestbookModal');
  const closeManualGbModalBtn = document.getElementById('closeManualGbModalBtn');
  const cancelManualGbBtn = document.getElementById('cancelManualGbBtn');
  const submitManualGbBtn = document.getElementById('submitManualGbBtn');
  const manualGuestbookForm = document.getElementById('manualGuestbookForm');
  const manualGbName = document.getElementById('manualGbName');
  const manualGbBirthDate = document.getElementById('manualGbBirthDate');
  const manualGbBirthPreview = document.getElementById('manualGbBirthPreview');
  const manualGbYouthStatusPreview = document.getElementById('manualGbYouthStatusPreview');
  const manualGbOrganizationWrap = document.getElementById('manualGbOrganizationWrap');
  const manualGbOrganizationName = document.getElementById('manualGbOrganizationName');
  const manualGbPrivacyConsent = document.getElementById('manualGbPrivacyConsent');
  const manualGbAlert = document.getElementById('manualGbAlert');

  // 부스 출석 수기 등록 모달 요소 (탭 3)
  const manualBoothModal = document.getElementById('manualBoothModal');
  const closeManualBoothModalBtn = document.getElementById('closeManualBoothModalBtn');
  const cancelManualBoothBtn = document.getElementById('cancelManualBoothBtn');
  const submitManualBoothBtn = document.getElementById('submitManualBoothBtn');
  const manualBoothForm = document.getElementById('manualBoothForm');
  const manualBoothSelect = document.getElementById('manualBoothSelect');
  const manualBoothAutocompleteWrap = document.getElementById('manualBoothAutocompleteWrap');
  const manualBoothGuestSearch = document.getElementById('manualBoothGuestSearch');
  const manualBoothGuestClearBtn = document.getElementById('manualBoothGuestClearBtn');
  const manualBoothGuestSuggestions = document.getElementById('manualBoothGuestSuggestions');
  const manualBoothSelectedChip = document.getElementById('manualBoothSelectedChip');
  const manualBoothSelectedChipText = document.getElementById('manualBoothSelectedChipText');
  const manualBoothClearSelectedBtn = document.getElementById('manualBoothClearSelectedBtn');
  const manualBoothCheckPreview = document.getElementById('manualBoothCheckPreview');
  const manualBoothName = document.getElementById('manualBoothName');
  const manualBoothBirthDate = document.getElementById('manualBoothBirthDate');
  const manualBoothBirthPreview = document.getElementById('manualBoothBirthPreview');
  const manualBoothYouthStatusPreview = document.getElementById('manualBoothYouthStatusPreview');
  const manualBoothOrganizationWrap = document.getElementById('manualBoothOrganizationWrap');
  const manualBoothOrganizationName = document.getElementById('manualBoothOrganizationName');
  const manualBoothPrivacyConsent = document.getElementById('manualBoothPrivacyConsent');
  const manualBoothMaterialConsent = document.getElementById('manualBoothMaterialConsent');
  const manualBoothAlert = document.getElementById('manualBoothAlert');

  // 초기 기본값 세팅
  inputEventDate.value = DEFAULT_EVENT_DATE;
  inputOpenTime.value = DEFAULT_OPEN_TIME;
  inputStartTime.value = DEFAULT_PROGRAM_START;
  inputEndTime.value = DEFAULT_PROGRAM_END;
  inputBoothCodeSuffix.value = generateBoothCodeSuffix();

  function getSelectedQrType() {
    const checked = document.querySelector('input[name="qrType"]:checked');
    return normalizeQrType(checked ? checked.value : 'program');
  }

  function setSelectedQrType(type) {
    const normalized = normalizeQrType(type);
    document.querySelectorAll('input[name="qrType"]').forEach((r) => {
      r.checked = r.value === normalized;
    });
    syncQrTypeUI(normalized, false);
  }

  function syncQrTypeUI(type, applyDefaultTimes = true) {
    const isGuestbook = normalizeQrType(type) === 'guestbook';
    if (isGuestbook) {
      labelBoothName.innerHTML = '방명록 명칭 / 위치 <span class="required-mark" aria-hidden="true">*</span>';
      inputBoothName.placeholder = '예: <응답하라 더누림> 행사장 입구 방명록';
      labelProgramTime.innerHTML = '운영 시간 <span class="optional-mark">(참가자 화면 및 QR 이미지 안내 표시용)</span>';
      qrTypeHelp.textContent =
        '방명록: 성명·생년월일·광주시 청년 구분(기관/단체명 포함)·개인정보 동의만 수집(재료 수령 동의 제외) · 방명록 시트(2026연말파티_방명록)에 별도 기록됩니다.';
      if (applyDefaultTimes && !editingBoothCode) {
        inputStartTime.value = DEFAULT_PROGRAM_START;
        inputEndTime.value = DEFAULT_GUESTBOOK_END;
      }
    } else {
      labelBoothName.innerHTML = '부스명 / 프로그램명 <span class="required-mark" aria-hidden="true">*</span>';
      inputBoothName.placeholder = '예: 크리스마스 무드등 만들기 부스';
      labelProgramTime.innerHTML = '프로그램 시간 <span class="optional-mark">(참가자 화면 및 QR 이미지 안내 표시용)</span>';
      qrTypeHelp.textContent =
        '프로그램(출석부): 체험 재료 수령 동의 포함 · 구글 시트에 프로그램별 개별 탭(출석_<프로그램명>)이 자동 생성되어 저장됩니다.';
      if (applyDefaultTimes && !editingBoothCode) {
        inputStartTime.value = DEFAULT_PROGRAM_START;
        inputEndTime.value = DEFAULT_PROGRAM_END;
      }
    }
  }

  document.querySelectorAll('input[name="qrType"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      syncQrTypeUI(radio.value, true);
      hideCreateAlert();
    });
  });

  function showCreateAlert(message) {
    createAlert.textContent = message;
    createAlert.classList.remove('hidden');
  }

  function hideCreateAlert() {
    createAlert.textContent = '';
    createAlert.classList.add('hidden');
  }

  inputBoothCodeSuffix.addEventListener('input', () => {
    const cleaned = sanitizeCodeSuffix(inputBoothCodeSuffix.value);
    if (inputBoothCodeSuffix.value !== cleaned) {
      inputBoothCodeSuffix.value = cleaned;
    }
    hideCreateAlert();
  });

  regenBoothCodeBtn.addEventListener('click', () => {
    if (editingBoothCode) return;
    inputBoothCodeSuffix.value = generateBoothCodeSuffix(cachedBooths.map((b) => b.code));
    hideCreateAlert();
  });

  [inputBoothName, inputEventDate, inputOpenTime, inputStartTime, inputEndTime].forEach((el) => {
    el.addEventListener('input', hideCreateAlert);
  });

  // 수기 입력 24시간제 시각 자동 포맷팅 (blur 시 "19시" / "1900" / "9:30" -> "19:00" / "09:30")
  [inputOpenTime, inputStartTime, inputEndTime].forEach((el) => {
    el.addEventListener('blur', () => {
      const raw = el.value.trim();
      if (!raw) return;
      const parsed = parseManual24hTime(raw);
      if (parsed) {
        el.value = parsed;
      }
    });
  });

  // --------------------------------------------------------------------------
  // 수정 모드 전환 / 초기화
  // --------------------------------------------------------------------------
  function resetFormToCreateMode() {
    editingBoothCode = null;
    editModeBanner.classList.add('hidden');
    cancelEditBottomBtn.classList.add('hidden');
    boothFormTitle.textContent = '새 부스 QR코드 생성';
    boothFormSubtitle.textContent =
      'QR 유형(프로그램/방명록), 명칭, 행사 날짜, 운영 시간, 활성화 시작 시각을 입력해 전용 QR코드를 발급합니다.';
    createBoothBtn.textContent = 'QR코드 생성 및 저장';

    createBoothForm.reset();
    setSelectedQrType('program');
    inputEventDate.value = DEFAULT_EVENT_DATE;
    inputOpenTime.value = DEFAULT_OPEN_TIME;
    inputStartTime.value = DEFAULT_PROGRAM_START;
    inputEndTime.value = DEFAULT_PROGRAM_END;
    inputBoothCodeSuffix.disabled = false;
    regenBoothCodeBtn.disabled = false;
    inputBoothCodeSuffix.value = generateBoothCodeSuffix(cachedBooths.map((b) => b.code));
    hideCreateAlert();
  }

  function enterEditMode(booth) {
    editingBoothCode = booth.code;
    editModeCodeLabel.textContent = booth.code;
    editModeBanner.classList.remove('hidden');
    cancelEditBottomBtn.classList.remove('hidden');
    boothFormTitle.textContent = 'QR 정보 수정';
    boothFormSubtitle.textContent =
      '수정 후 저장하면 변경된 유형·명칭·시간·활성화 시각이 반영된 QR코드가 다시 발급됩니다.';
    createBoothBtn.textContent = '변경사항 저장 및 QR 갱신';

    setSelectedQrType(booth.qrType);
    inputBoothName.value = booth.boothName || '';
    inputEventDate.value = normalizeIsoDate(booth.eventDate);
    inputOpenTime.value = normalizeOpenTime(booth.openTime);
    const parsedTime = parseTimeRangeParts(booth.programTime);
    inputStartTime.value = parsedTime.start;
    inputEndTime.value = parsedTime.end;
    inputBoothCodeSuffix.value = sanitizeCodeSuffix(booth.code);
    inputBoothCodeSuffix.disabled = true;
    regenBoothCodeBtn.disabled = true;
    hideCreateAlert();

    boothFormCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    inputBoothName.focus();
  }

  cancelEditBtn.addEventListener('click', resetFormToCreateMode);
  cancelEditBottomBtn.addEventListener('click', resetFormToCreateMode);

  // 실운영 모드: 관리자 비밀번호 입력 중 백그라운드로 GAS 콜드스타트 워밍업
  if (!IS_TEST_MODE && GAS_WEB_APP_URL) {
    try {
      const pingUrl = new URL(GAS_WEB_APP_URL);
      pingUrl.searchParams.set('action', 'ping');
      fetch(pingUrl.toString(), { method: 'GET', redirect: 'follow' }).catch(() => {});
    } catch (err) {}
  }

  // --------------------------------------------------------------------------
  // 관리자 비밀번호 인증 (실운영 시 1회 요청으로 인증 + 부스·방명록·출석부 통합 로드)
  // --------------------------------------------------------------------------
  authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const entered = adminPasswordInput.value.trim();

    authError.textContent = '';
    authError.classList.remove('visible');
    adminPasswordInput.classList.remove('is-invalid');

    if (!entered) {
      authError.textContent = '관리자 비밀번호를 입력해주세요.';
      authError.classList.add('visible');
      adminPasswordInput.classList.add('is-invalid');
      adminPasswordInput.focus();
      return;
    }

    authSubmitBtn.disabled = true;
    authSubmitBtn.textContent = '확인 중...';

    try {
      if (IS_TEST_MODE) {
        const result = await verifyAdminPassword(entered);
        if (!result.ok) {
          authError.textContent = result.message || '비밀번호가 일치하지 않습니다.';
          authError.classList.add('visible');
          adminPasswordInput.classList.add('is-invalid');
          adminPasswordInput.value = '';
          adminPasswordInput.focus();
          return;
        }
        adminSessionPassword = entered;
        adminPasswordInput.value = '';
        authSection.classList.add('hidden');
        adminDashboard.classList.remove('hidden');
        loadBoothList();
        loadDashboardData({ silent: true });
        return;
      }

      // 실운영 모드: getDashboardData 1회 호출로 PIN 검증 + 전체 초기 데이터를 동시에 수신 (3회 -> 1회 단축)
      adminSessionPassword = entered;
      const data = await fetchDashboardData();
      cachedGuestbookEntries = data.guestbook || [];
      cachedBoothAttendanceEntries = data.boothAttendance || [];
      cachedBooths = Array.isArray(data.booths) ? data.booths : [];
      lastDashboardFetchMs = Date.now();

      adminPasswordInput.value = '';
      authSection.classList.add('hidden');
      adminDashboard.classList.remove('hidden');

      renderBoothList(cachedBooths);
      if (!editingBoothCode && !inputBoothCodeSuffix.value.trim()) {
        inputBoothCodeSuffix.value = generateBoothCodeSuffix(cachedBooths.map((b) => b.code));
      }
      renderAllDashboardViews();
      updateLastUpdatedDisplay(data.serverTimeKst);
    } catch (err) {
      adminSessionPassword = '';
      if (err && err.code === 'UNAUTHORIZED') {
        authError.textContent = err.message || '비밀번호가 일치하지 않습니다.';
        authError.classList.add('visible');
        adminPasswordInput.classList.add('is-invalid');
        adminPasswordInput.value = '';
        adminPasswordInput.focus();
      } else {
        authError.textContent = err.message || '인증 확인 중 오류가 발생했습니다.';
        authError.classList.add('visible');
      }
    } finally {
      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = '확인';
    }
  });

  adminPasswordInput.addEventListener('input', () => {
    authError.textContent = '';
    authError.classList.remove('visible');
    adminPasswordInput.classList.remove('is-invalid');
  });

  // --------------------------------------------------------------------------
  // 생성 / 수정 완료 QR 결과 카드 표시
  // --------------------------------------------------------------------------
  function showResultCard(booth, isEdit = false) {
    currentResultBooth = booth;
    const attendanceUrl = buildBoothAttendanceUrl(booth);
    const isGuestbook = booth.qrType === 'guestbook';
    const typeLabel = QR_TYPE_LABELS[booth.qrType] || QR_TYPE_LABELS.program;

    resultTitleText.textContent = isEdit
      ? `${typeLabel} QR 정보가 수정되었습니다`
      : `${typeLabel} QR코드가 생성되었습니다`;
    resultCodeBadge.textContent = booth.code;
    resultQrType.textContent = typeLabel;
    resultNameKey.textContent = isGuestbook ? '방명록명' : '부스명';
    resultBoothName.textContent = booth.boothName;
    resultEventDate.textContent = formatDateWithWeekday(booth.eventDate);
    if (booth.programTime) {
      resultProgramTime.textContent = booth.programTime;
      resultProgramTimeRow.classList.remove('hidden');
    } else {
      resultProgramTimeRow.classList.add('hidden');
    }
    resultOpenTime.textContent = `${booth.openTime}부터 자동 활성화 (KST)`;
    resultQrCaption.textContent = booth.programTime
      ? `[${typeLabel}] ${booth.boothName} (${booth.programTime})`
      : `[${typeLabel}] ${booth.boothName} (${booth.eventDate} ${booth.openTime}~)`;

    resultUrlInput.value = attendanceUrl;
    openResultUrlLink.href = attendanceUrl;
    openResultUrlLink.textContent = isGuestbook ? '방명록 페이지 미리보기' : '출석 페이지 미리보기';

    renderQrToCanvas(attendanceUrl, resultQrCanvas, resultQrFallbackImg, 220);

    createdResultSection.classList.remove('hidden');
    createdResultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  copyResultUrlBtn.addEventListener('click', () => {
    if (!resultUrlInput.value) return;
    copyTextWithFeedback(resultUrlInput.value, copyResultUrlBtn);
  });

  downloadResultQrBtn.addEventListener('click', () => {
    if (!currentResultBooth) return;
    downloadBoothQrPng(currentResultBooth);
  });

  // --------------------------------------------------------------------------
  // QR 모달 제어
  // --------------------------------------------------------------------------
  function openQrModal(booth) {
    currentModalBooth = booth;
    const url = buildBoothAttendanceUrl(booth);
    const typeLabel = QR_TYPE_LABELS[booth.qrType] || QR_TYPE_LABELS.program;
    const timePart = booth.programTime ? ` · 운영 ${booth.programTime}` : '';
    qrModalTitle.textContent = `[${typeLabel}] ${booth.boothName}`;
    qrModalSubtitle.textContent = `${booth.code} · ${formatDateWithWeekday(booth.eventDate)}${timePart} · ${booth.openTime} 활성화 (KST)`;
    renderQrToCanvas(url, modalQrCanvas, modalQrFallbackImg, 240);
    qrPreviewModal.classList.remove('hidden');
  }

  function closeQrModal() {
    qrPreviewModal.classList.add('hidden');
    currentModalBooth = null;
  }

  closeQrModalBtn.addEventListener('click', closeQrModal);
  qrPreviewModal.addEventListener('click', (e) => {
    if (e.target === qrPreviewModal) closeQrModal();
  });
  modalCopyUrlBtn.addEventListener('click', () => {
    if (!currentModalBooth) return;
    copyTextWithFeedback(buildBoothAttendanceUrl(currentModalBooth), modalCopyUrlBtn);
  });
  modalDownloadQrBtn.addEventListener('click', () => {
    if (!currentModalBooth) return;
    downloadBoothQrPng(currentModalBooth);
  });

  // --------------------------------------------------------------------------
  // 부스 QR 생성 및 저장 제출
  // --------------------------------------------------------------------------
  createBoothForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideCreateAlert();

    const qrType = getSelectedQrType();
    const boothName = inputBoothName.value.trim();
    const eventDate = inputEventDate.value.trim();
    const rawOpenTime = inputOpenTime.value.trim();
    const rawStartTime = inputStartTime.value.trim();
    const rawEndTime = inputEndTime.value.trim();
    const openTime = parseManual24hTime(rawOpenTime);
    const startTime = rawStartTime ? parseManual24hTime(rawStartTime) : '';
    const endTime = rawEndTime ? parseManual24hTime(rawEndTime) : '';
    const suffix = sanitizeCodeSuffix(inputBoothCodeSuffix.value);

    if (!boothName) {
      showCreateAlert(
        qrType === 'guestbook'
          ? '방명록 명칭 또는 위치를 입력해주세요.'
          : '부스명 또는 프로그램명을 입력해주세요.'
      );
      inputBoothName.focus();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      showCreateAlert('행사 날짜를 올바르게 선택해주세요. (예: 2026-12-16)');
      inputEventDate.focus();
      return;
    }
    if (!openTime) {
      showCreateAlert('코드 활성화 시작 시각을 24시간 형식으로 입력해주세요. (예: 15:30, 19:00)');
      inputOpenTime.focus();
      return;
    }
    inputOpenTime.value = openTime;

    if (rawStartTime && !startTime) {
      showCreateAlert('프로그램 시작 시각을 24시간 형식으로 입력해주세요. (예: 16:00, 19:00)');
      inputStartTime.focus();
      return;
    }
    if (startTime) inputStartTime.value = startTime;

    if (rawEndTime && !endTime) {
      showCreateAlert('프로그램 종료 시각을 24시간 형식으로 입력해주세요. (예: 18:00, 21:00)');
      inputEndTime.focus();
      return;
    }
    if (endTime) inputEndTime.value = endTime;

    if (startTime && endTime && endTime < startTime) {
      showCreateAlert('종료 시각은 시작 시각 이후로 설정해주세요.');
      inputEndTime.focus();
      return;
    }
    if (!suffix || suffix.length < 2) {
      showCreateAlert('고유 코드는 영문/숫자 2자 이상 입력해주세요.');
      inputBoothCodeSuffix.focus();
      return;
    }

    const programTime = formatTimeRange(startTime, endTime);
    const isEditing = Boolean(editingBoothCode);
    const fullCode = isEditing ? editingBoothCode : `${CODE_PREFIX}${suffix}`;

    createBoothBtn.disabled = true;
    createBoothBtn.textContent = isEditing ? '수정 저장 중...' : 'QR코드 생성 중...';

    try {
      const payload = {
        code: fullCode,
        qrType,
        boothName,
        eventDate,
        programTime,
        openTime,
      };

      const savedBooth = isEditing
        ? await updateExistingBooth(payload)
        : await saveNewBooth(payload);

      showResultCard(savedBooth, isEditing);
      resetFormToCreateMode();
      await loadBoothList();
    } catch (err) {
      showCreateAlert(err.message || '저장 중 오류가 발생했습니다.');
    } finally {
      createBoothBtn.disabled = false;
      createBoothBtn.textContent = editingBoothCode
        ? '변경사항 저장 및 QR 갱신'
        : 'QR코드 생성 및 저장';
    }
  });

  // --------------------------------------------------------------------------
  // 생성된 부스 목록 렌더링
  // --------------------------------------------------------------------------
  function renderBoothList(booths) {
    boothListContainer.innerHTML = '';
    if (deleteAllBoothsBtn) {
      deleteAllBoothsBtn.disabled = !booths || booths.length === 0;
    }

    if (!booths || booths.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = '아직 생성된 부스 QR코드가 없습니다. 위 양식에서 첫 부스 QR을 생성해보세요.';
      boothListContainer.appendChild(empty);
      return;
    }

    booths.forEach((booth) => {
      const attendanceUrl = buildBoothAttendanceUrl(booth);

      const item = document.createElement('article');
      item.className = 'program-item';

      const top = document.createElement('div');
      top.className = 'program-item-top';

      const nameEl = document.createElement('h3');
      nameEl.className = 'program-item-name';
      nameEl.textContent = booth.boothName;

      const badges = document.createElement('div');
      badges.className = 'program-item-badges';

      const typeBadge = document.createElement('span');
      typeBadge.className =
        booth.qrType === 'guestbook' ? 'badge badge--guestbook' : 'badge badge--primary';
      typeBadge.textContent = booth.qrType === 'guestbook' ? '방명록' : '프로그램';
      badges.appendChild(typeBadge);

      const codeBadge = document.createElement('span');
      codeBadge.className = 'badge badge--code';
      codeBadge.textContent = booth.code;
      badges.appendChild(codeBadge);

      const timeBadge = document.createElement('span');
      timeBadge.className = 'badge badge--code';
      timeBadge.textContent = `${booth.openTime} 활성화`;
      badges.appendChild(timeBadge);

      top.appendChild(nameEl);
      top.appendChild(badges);

      const meta = document.createElement('div');
      meta.className = 'program-item-meta';

      const dateSpan = document.createElement('span');
      dateSpan.textContent = `날짜: ${formatDateWithWeekday(booth.eventDate)}`;
      meta.appendChild(dateSpan);

      if (booth.programTime) {
        const progTimeSpan = document.createElement('span');
        progTimeSpan.textContent = `운영시간: ${booth.programTime}`;
        meta.appendChild(progTimeSpan);
      }

      const openSpan = document.createElement('span');
      openSpan.textContent = `활성화 시작: ${booth.openTime} (KST)`;
      meta.appendChild(openSpan);

      if (booth.createdAt) {
        const createdSpan = document.createElement('span');
        createdSpan.textContent = `생성: ${booth.createdAt}`;
        meta.appendChild(createdSpan);
      }

      const linkRow = document.createElement('div');
      linkRow.className = 'program-item-link-row';

      const linkAnchor = document.createElement('a');
      linkAnchor.className = 'program-item-url';
      linkAnchor.href = attendanceUrl;
      linkAnchor.target = '_blank';
      linkAnchor.rel = 'noopener noreferrer';
      linkAnchor.textContent = attendanceUrl;

      const actions = document.createElement('div');
      actions.className = 'program-item-actions';

      const qrBtn = document.createElement('button');
      qrBtn.type = 'button';
      qrBtn.className = 'btn btn--primary btn--sm';
      qrBtn.textContent = 'QR 보기';
      qrBtn.addEventListener('click', () => openQrModal(booth));

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn--secondary btn--sm';
      copyBtn.textContent = '링크 복사';
      copyBtn.addEventListener('click', () => copyTextWithFeedback(attendanceUrl, copyBtn));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn--secondary btn--sm';
      editBtn.textContent = '수정';
      editBtn.addEventListener('click', () => enterEditMode(booth));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn--danger-outline btn--sm';
      deleteBtn.textContent = '삭제';
      deleteBtn.addEventListener('click', async () => {
        const ok = window.confirm(
          `[${booth.boothName}] (${booth.code}) 부스를 삭제하시겠습니까?\n기존 출석 완료 기록은 유지됩니다.`
        );
        if (!ok) return;

        deleteBtn.disabled = true;
        deleteBtn.textContent = '삭제 중...';
        try {
          await deleteBoothByCode(booth.code);
          if (editingBoothCode === booth.code) {
            resetFormToCreateMode();
          }
          if (currentResultBooth && currentResultBooth.code === booth.code) {
            createdResultSection.classList.add('hidden');
            currentResultBooth = null;
          }
          await loadBoothList();
        } catch (err) {
          alert(err.message || '부스 삭제 중 오류가 발생했습니다.');
          deleteBtn.disabled = false;
          deleteBtn.textContent = '삭제';
        }
      });

      actions.appendChild(qrBtn);
      actions.appendChild(copyBtn);
      actions.appendChild(editBtn);
      actions.appendChild(deleteBtn);

      linkRow.appendChild(linkAnchor);
      linkRow.appendChild(actions);

      item.appendChild(top);
      item.appendChild(meta);
      item.appendChild(linkRow);
      boothListContainer.appendChild(item);
    });
  }

  async function loadBoothList() {
    boothListError.classList.add('hidden');
    boothListLoading.classList.remove('hidden');
    boothListContainer.innerHTML = '';

    try {
      const booths = await fetchBoothList();
      cachedBooths = booths;
      renderBoothList(booths);
      if (!editingBoothCode && !inputBoothCodeSuffix.value.trim()) {
        inputBoothCodeSuffix.value = generateBoothCodeSuffix(cachedBooths.map((b) => b.code));
      }
    } catch (err) {
      boothListError.textContent = err.message || '부스 목록을 불러오지 못했습니다.';
      boothListError.classList.remove('hidden');
    } finally {
      boothListLoading.classList.add('hidden');
    }
  }

  refreshListBtn.addEventListener('click', loadBoothList);

  if (deleteAllBoothsBtn) {
    deleteAllBoothsBtn.addEventListener('click', async () => {
      const count = cachedBooths.length;
      if (count === 0) return;

      const ok = window.confirm(
        `생성된 부스 QR 목록 ${count}개를 모두 삭제하시겠습니까?\n삭제 후에는 복구할 수 없으며, 기존 출석·방명록 기록은 유지됩니다.`
      );
      if (!ok) return;

      deleteAllBoothsBtn.disabled = true;
      deleteAllBoothsBtn.textContent = '삭제 중...';
      try {
        const result = await deleteAllBoothsApi();
        if (editingBoothCode) {
          resetFormToCreateMode();
        }
        if (currentResultBooth) {
          createdResultSection.classList.add('hidden');
          currentResultBooth = null;
        }
        await loadBoothList();
        renderBoothSummaryCards();
        showDashboardFeedback(
          (result && result.message) || '생성된 부스 QR 목록이 모두 삭제되었습니다.',
          'info'
        );
      } catch (err) {
        if (handleUnauthorizedError(err)) return;
        alert(err.message || '전체 삭제 중 오류가 발생했습니다.');
      } finally {
        deleteAllBoothsBtn.textContent = '전체 삭제';
        deleteAllBoothsBtn.disabled = cachedBooths.length === 0;
      }
    });
  }

  // ==========================================================================
  // 관리자 탭 전환 · 실시간 새로고침(수동 + 1분 자동 갱신) · 모달 일시정지
  // ==========================================================================

  function showDashboardFeedback(message, type = 'success') {
    if (!dashboardFeedbackBanner) return;
    if (feedbackHideTimerId) {
      clearTimeout(feedbackHideTimerId);
      feedbackHideTimerId = null;
    }
    dashboardFeedbackBanner.className = `alert alert--${type}`;
    dashboardFeedbackBanner.textContent = message;
    dashboardFeedbackBanner.classList.remove('hidden');

    feedbackHideTimerId = setTimeout(() => {
      dashboardFeedbackBanner.classList.add('hidden');
    }, 6000);
  }

  function handleUnauthorizedError(err) {
    if (err && err.code === 'UNAUTHORIZED') {
      stopAutoRefreshTimer();
      adminSessionPassword = '';
      adminDashboard.classList.add('hidden');
      authSection.classList.remove('hidden');
      authError.textContent = err.message || '관리자 비밀번호를 다시 확인해주세요.';
      authError.classList.add('visible');
      adminPasswordInput.focus();
      return true;
    }
    return false;
  }

  function updateAutoRefreshIndicator() {
    if (!autoRefreshIndicator || !autoRefreshText) return;
    if (isEditModalOpen) {
      autoRefreshIndicator.classList.add('is-paused');
      autoRefreshText.textContent = '입력·수정 중 자동 갱신 일시중지';
    } else {
      autoRefreshIndicator.classList.remove('is-paused');
      autoRefreshText.textContent = '1분 자동 갱신 중';
    }
  }

  function stopAutoRefreshTimer() {
    if (autoRefreshTimerId !== null) {
      clearInterval(autoRefreshTimerId);
      autoRefreshTimerId = null;
    }
  }

  function startAutoRefreshTimer() {
    stopAutoRefreshTimer();
    updateAutoRefreshIndicator();
    if (!adminSessionPassword) return;
    if (activeAdminTab !== 'guestbook' && activeAdminTab !== 'booths') return;
    if (isEditModalOpen) return;

    autoRefreshTimerId = setInterval(() => {
      if (!adminSessionPassword || isEditModalOpen || isDashboardFetching || document.hidden) return;
      if (activeAdminTab !== 'guestbook' && activeAdminTab !== 'booths') return;
      loadDashboardData({ silent: true, isAuto: true });
    }, AUTO_REFRESH_INTERVAL_MS);
  }

  function pauseAutoRefreshForModal() {
    isEditModalOpen = true;
    stopAutoRefreshTimer();
    updateAutoRefreshIndicator();
  }

  function resumeAutoRefreshAfterModal() {
    isEditModalOpen = false;
    startAutoRefreshTimer();
  }

  function setActiveAdminTab(tabName) {
    activeAdminTab = tabName;

    tabButtons.forEach((btn) => {
      const isSelected = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });

    tabPanelQr.classList.toggle('hidden', tabName !== 'qr');
    tabPanelGuestbook.classList.toggle('hidden', tabName !== 'guestbook');
    tabPanelBooths.classList.toggle('hidden', tabName !== 'booths');

    const isStatusTab = tabName === 'guestbook' || tabName === 'booths';
    dashboardControlBar.classList.toggle('hidden', !isStatusTab);

    if (isStatusTab) {
      // 최근 20초 이내 로드된 최신 데이터가 있으면 탭 전환 시 중복 서버 호출 생략 (즉시 전환)
      const isFresh = lastDashboardFetchMs > 0 && Date.now() - lastDashboardFetchMs < 20000;
      if (!isFresh) {
        loadDashboardData({ silent: cachedGuestbookEntries.length > 0 || cachedBoothAttendanceEntries.length > 0 });
      }
      startAutoRefreshTimer();
    } else {
      stopAutoRefreshTimer();
    }
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveAdminTab(btn.dataset.tab);
    });
  });

  function updateLastUpdatedDisplay(serverTimeKst) {
    if (!lastUpdatedTime) return;
    const timePart =
      serverTimeKst && String(serverTimeKst).includes(' ')
        ? String(serverTimeKst).split(' ')[1]
        : formatKstTimeNow();
    lastUpdatedTime.textContent = `최근 업데이트: ${timePart}`;
  }

  function setRefreshButtonLoading(loading) {
    if (!refreshDashboardBtn) return;
    refreshDashboardBtn.disabled = loading;
    refreshDashboardBtn.classList.toggle('is-loading', loading);
    if (refreshDashboardBtnText) {
      refreshDashboardBtnText.textContent = loading ? '갱신 중...' : '새로고침';
    }
  }

  // ==========================================================================
  // 대시보드 데이터 로드 및 렌더링
  // ==========================================================================

  function sortEntriesNewestFirst(entries) {
    return [...entries].sort((a, b) => {
      const dateCmp = String(b.attendanceDate || '').localeCompare(String(a.attendanceDate || ''));
      if (dateCmp !== 0) return dateCmp;
      const timeCmp = String(b.attendanceTime || '').localeCompare(String(a.attendanceTime || ''));
      if (timeCmp !== 0) return timeCmp;
      return (Number(b.rowIndex) || 0) - (Number(a.rowIndex) || 0);
    });
  }

  function renderGuestbookSummaryStats() {
    const list = cachedGuestbookEntries;
    const total = list.length;
    let youthCount = 0;
    let femaleCount = 0;
    let maleCount = 0;

    list.forEach((item) => {
      if (item.youthStatus === '청년') youthCount += 1;
      if (item.gender === '여') femaleCount += 1;
      else if (item.gender === '남') maleCount += 1;
    });

    const nonYouthCount = total - youthCount;
    const youthPct = total > 0 ? Math.round((youthCount / total) * 100) : 0;
    const nonYouthPct = total > 0 ? 100 - youthPct : 0;

    const genderTotal = femaleCount + maleCount;
    const unknownGenderCount = total - genderTotal;
    const femalePct = genderTotal > 0 ? Math.round((femaleCount / genderTotal) * 100) : 0;
    const malePct = genderTotal > 0 ? 100 - femalePct : 0;

    gbStatTotal.textContent = `${total}명`;
    gbStatSub.textContent = total > 0 ? '방명록 등록 기준' : '아직 방명록 등록 인원이 없습니다';
    gbStatYouthRatio.textContent = `${youthPct}% / ${nonYouthPct}%`;
    gbStatYouthDetail.textContent = `청년 ${youthCount}명 · 청년외 ${nonYouthCount}명`;

    gbStatGenderRatio.textContent = `여 ${femalePct}% / 남 ${malePct}%`;
    gbStatGenderDetail.textContent =
      unknownGenderCount > 0
        ? `여 ${femaleCount}명 · 남 ${maleCount}명 (미기재 ${unknownGenderCount}명)`
        : `여 ${femaleCount}명 · 남 ${maleCount}명`;
  }

  function createGenderBadge(gender) {
    const span = document.createElement('span');
    if (gender === '여') {
      span.className = 'badge badge--female';
      span.textContent = '여';
    } else if (gender === '남') {
      span.className = 'badge badge--male';
      span.textContent = '남';
    } else {
      span.className = 'cell-muted';
      span.textContent = '-';
    }
    return span;
  }

  function createYouthStatusBadge(status) {
    const span = document.createElement('span');
    const isYouth = status === '청년';
    span.className = isYouth ? 'badge badge--youth' : 'badge badge--non-youth';
    span.textContent = isYouth ? '청년' : '청년외';
    return span;
  }

  function createCategoryBadge(category) {
    const span = document.createElement('span');
    span.className =
      category === ORG_CATEGORY_VALUE ? 'badge badge--guestbook' : 'badge badge--primary';
    span.textContent = category || '-';
    return span;
  }

  function createConsentBadge(mark) {
    const span = document.createElement('span');
    const isOk = mark === 'O';
    span.className = isOk ? 'badge badge--consent-o' : 'badge badge--consent-x';
    span.textContent = isOk ? 'O' : 'X';
    return span;
  }

  function updateQuickSearchControls(
    { searchBox, kbdHint, resultBadge, clearBtn },
    rawQuery,
    matchCount
  ) {
    const hasQuery = Boolean(String(rawQuery || '').trim());
    if (searchBox) searchBox.classList.toggle('has-query', hasQuery);
    if (kbdHint) kbdHint.classList.toggle('hidden', hasQuery);
    if (clearBtn) clearBtn.classList.toggle('hidden', !hasQuery);
    if (resultBadge) {
      resultBadge.classList.toggle('hidden', !hasQuery);
      resultBadge.textContent = `검색 결과: ${matchCount}건`;
      resultBadge.classList.toggle('is-zero', matchCount === 0);
    }
  }

  function getFilteredGuestbookEntries() {
    const rawQuery = gbSearchInput.value.trim();
    const sorted = sortEntriesNewestFirst(cachedGuestbookEntries);
    return sorted.filter((item) => {
      if (rawQuery && !matchesParticipantSearch(item, rawQuery, false)) return false;
      return true;
    });
  }

  const selectedGuestbookKeys = new Set();
  const selectedBoothKeys = new Set();

  function getGuestbookSelectionKey(entry) {
    return `gb::${entry.rowIndex}::${entry.attendanceDate}::${entry.participantName}::${entry.birthDate}`;
  }

  function getBoothSelectionKey(entry) {
    return `booth::${entry.sheetName}::${entry.rowIndex}::${entry.attendanceDate}::${entry.participantName}::${entry.birthDate}`;
  }

  function getSelectedVisibleGuestbookEntries(filtered) {
    return filtered.filter((entry) => selectedGuestbookKeys.has(getGuestbookSelectionKey(entry)));
  }

  function getSelectedVisibleBoothEntries(filtered) {
    return filtered.filter((entry) => selectedBoothKeys.has(getBoothSelectionKey(entry)));
  }

  function syncGuestbookSelectionUi(filtered) {
    const totalVisible = filtered.length;
    const selectedVisible = getSelectedVisibleGuestbookEntries(filtered);
    const selectedCount = selectedVisible.length;
    const allSelected = totalVisible > 0 && selectedCount === totalVisible;
    const hasSelection = selectedCount > 0;

    if (gbSelectionFooter) {
      gbSelectionFooter.classList.toggle('hidden', totalVisible === 0);
      gbSelectionFooter.classList.toggle('has-selection', hasSelection);
    }
    if (gbSelectedCountText) {
      gbSelectedCountText.classList.toggle('hidden', !hasSelection);
      gbSelectedCountText.textContent = `${selectedCount}건 선택됨`;
    }
    if (gbSelectAllCheckbox) {
      gbSelectAllCheckbox.disabled = totalVisible === 0;
      gbSelectAllCheckbox.checked = allSelected;
      gbSelectAllCheckbox.indeterminate = hasSelection && selectedCount < totalVisible;
    }
    if (gbSelectAllBtn) {
      gbSelectAllBtn.disabled = totalVisible === 0;
      gbSelectAllBtn.textContent = allSelected ? '전체 해제' : '전체 선택';
    }
    if (gbDeleteSelectedBtn) {
      gbDeleteSelectedBtn.classList.toggle('hidden', !hasSelection);
      gbDeleteSelectedBtn.disabled = !hasSelection;
      gbDeleteSelectedBtn.textContent = hasSelection
        ? `선택 삭제 (${selectedCount})`
        : '선택 삭제';
    }
  }

  function syncBoothSelectionUi(filtered) {
    const totalVisible = filtered.length;
    const selectedVisible = getSelectedVisibleBoothEntries(filtered);
    const selectedCount = selectedVisible.length;
    const allSelected = totalVisible > 0 && selectedCount === totalVisible;
    const hasSelection = selectedCount > 0;

    if (boothSelectionFooter) {
      boothSelectionFooter.classList.toggle('hidden', totalVisible === 0);
      boothSelectionFooter.classList.toggle('has-selection', hasSelection);
    }
    if (boothSelectedCountText) {
      boothSelectedCountText.classList.toggle('hidden', !hasSelection);
      boothSelectedCountText.textContent = `${selectedCount}건 선택됨`;
    }
    if (boothSelectAllCheckbox) {
      boothSelectAllCheckbox.disabled = totalVisible === 0;
      boothSelectAllCheckbox.checked = allSelected;
      boothSelectAllCheckbox.indeterminate = hasSelection && selectedCount < totalVisible;
    }
    if (boothSelectAllBtn) {
      boothSelectAllBtn.disabled = totalVisible === 0;
      boothSelectAllBtn.textContent = allSelected ? '전체 해제' : '전체 선택';
    }
    if (boothDeleteSelectedBtn) {
      boothDeleteSelectedBtn.classList.toggle('hidden', !hasSelection);
      boothDeleteSelectedBtn.disabled = !hasSelection;
      boothDeleteSelectedBtn.textContent = hasSelection
        ? `선택 삭제 (${selectedCount})`
        : '선택 삭제';
    }
  }

  function renderGuestbookTable() {
    const rawQuery = gbSearchInput.value.trim();
    const tokens = tokenizeSearchQuery(rawQuery);
    const filtered = getFilteredGuestbookEntries();

    const validGbKeys = new Set(cachedGuestbookEntries.map(getGuestbookSelectionKey));
    Array.from(selectedGuestbookKeys).forEach((k) => {
      if (!validGbKeys.has(k)) selectedGuestbookKeys.delete(k);
    });

    updateQuickSearchControls(
      {
        searchBox: gbSearchBox,
        kbdHint: gbSearchKbdHint,
        resultBadge: gbSearchResultBadge,
        clearBtn: gbSearchClearBtn,
      },
      rawQuery,
      filtered.length
    );

    gbFilteredCount.textContent = `표시 중 ${filtered.length}명 / 전체 ${cachedGuestbookEntries.length}명`;
    if (gbExportExcelBtn) gbExportExcelBtn.disabled = filtered.length === 0;
    if (gbExportPdfBtn) gbExportPdfBtn.disabled = filtered.length === 0;
    if (gbCopyTableBtn) gbCopyTableBtn.disabled = filtered.length === 0;
    syncGuestbookSelectionUi(filtered);
    gbTableBody.innerHTML = '';

    if (filtered.length === 0) {
      gbTableWrap.classList.add('hidden');
      gbEmptyState.classList.remove('hidden');
      if (rawQuery) {
        gbEmptyStateText.textContent = '검색어와 일치하는 참가자가 없습니다.';
        gbEmptyResetBtn.textContent = '검색 초기화';
        gbEmptyResetBtn.classList.remove('hidden');
      } else {
        gbEmptyStateText.textContent = '아직 등록된 방명록 기록이 없습니다.';
        gbEmptyResetBtn.classList.add('hidden');
      }
      return;
    }

    gbTableWrap.classList.remove('hidden');
    gbEmptyState.classList.add('hidden');

    filtered.forEach((entry) => {
      const tr = document.createElement('tr');
      const rowKey = getGuestbookSelectionKey(entry);
      const isChecked = selectedGuestbookKeys.has(rowKey);
      if (isChecked) tr.classList.add('is-selected');

      const tdCheck = document.createElement('td');
      tdCheck.className = 'col-check';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'table-row-checkbox';
      checkbox.checked = isChecked;
      checkbox.setAttribute('aria-label', `${entry.participantName} 방명록 선택`);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          selectedGuestbookKeys.add(rowKey);
          tr.classList.add('is-selected');
        } else {
          selectedGuestbookKeys.delete(rowKey);
          tr.classList.remove('is-selected');
        }
        syncGuestbookSelectionUi(getFilteredGuestbookEntries());
      });
      tdCheck.appendChild(checkbox);

      const tdSeq = document.createElement('td');
      tdSeq.className = 'col-num';
      tdSeq.textContent = entry.seqNumber;

      const tdTime = document.createElement('td');
      tdTime.className = 'cell-datetime';
      tdTime.textContent = `${entry.attendanceDate} ${entry.attendanceTime}`.trim();

      const tdName = document.createElement('td');
      tdName.className = 'cell-name';
      appendHighlightedText(tdName, entry.participantName, tokens);

      const tdGender = document.createElement('td');
      tdGender.className = 'col-center';
      tdGender.appendChild(createGenderBadge(entry.gender));

      const tdBirth = document.createElement('td');
      tdBirth.className = 'cell-birth';
      appendHighlightedBirthDate(tdBirth, entry.birthDate, tokens);

      const tdYouth = document.createElement('td');
      tdYouth.appendChild(createYouthStatusBadge(entry.youthStatus));

      const tdCat = document.createElement('td');
      tdCat.appendChild(createCategoryBadge(entry.youthCategory));

      const tdOrg = document.createElement('td');
      tdOrg.className = entry.organizationName ? 'cell-org' : 'cell-muted';
      tdOrg.title = entry.organizationName || '';
      if (entry.organizationName) {
        appendHighlightedText(tdOrg, entry.organizationName, tokens);
      } else {
        tdOrg.textContent = '-';
      }

      const tdConsent = document.createElement('td');
      tdConsent.className = 'col-center';
      tdConsent.appendChild(createConsentBadge(entry.privacyConsent));

      const tdAction = document.createElement('td');
      tdAction.className = 'col-action';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn--secondary btn--xs';
      editBtn.textContent = '수정';
      editBtn.addEventListener('click', () => openParticipantEditModal('guestbook', entry));
      tdAction.appendChild(editBtn);

      tr.appendChild(tdCheck);
      tr.appendChild(tdSeq);
      tr.appendChild(tdTime);
      tr.appendChild(tdName);
      tr.appendChild(tdGender);
      tr.appendChild(tdBirth);
      tr.appendChild(tdYouth);
      tr.appendChild(tdCat);
      tr.appendChild(tdOrg);
      tr.appendChild(tdConsent);
      tr.appendChild(tdAction);
      gbTableBody.appendChild(tr);
    });
  }

  function getBoothGroupKey(boothCode, boothName) {
    return String(boothCode || '').trim() || `NAME:${String(boothName || '').trim()}`;
  }

  function buildBoothSummaryItems() {
    const map = new Map();

    // 1. 등록된 프로그램 부스 메타데이터 우선 반영 (0명인 부스도 노출)
    cachedBooths
      .filter((b) => normalizeQrType(b.qrType) === 'program')
      .forEach((b) => {
        const key = getBoothGroupKey(b.code, b.boothName);
        map.set(key, {
          key,
          boothCode: b.code,
          boothName: b.boothName,
          programTime: b.programTime || '',
          count: 0,
        });
      });

    // 2. 실제 출석 기록 집계
    cachedBoothAttendanceEntries.forEach((entry) => {
      const key = getBoothGroupKey(entry.boothCode, entry.boothName);
      if (!map.has(key)) {
        map.set(key, {
          key,
          boothCode: entry.boothCode,
          boothName: entry.boothName || entry.sheetName.replace(/^출석_/, ''),
          programTime: '',
          count: 0,
        });
      }
      const group = map.get(key);
      group.count += 1;
      if (!group.boothName && entry.boothName) {
        group.boothName = entry.boothName;
      }
    });

    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.boothName.localeCompare(b.boothName, 'ko'));
  }

  function renderBoothSummaryCards() {
    const items = buildBoothSummaryItems();
    const totalCount = cachedBoothAttendanceEntries.length;

    if (
      selectedBoothFilterKey !== 'ALL' &&
      !items.some((item) => item.key === selectedBoothFilterKey)
    ) {
      selectedBoothFilterKey = 'ALL';
    }

    boothTotalSummaryBadge.textContent = `전체 ${totalCount}건 · 부스 ${items.length}개`;
    boothSummaryCards.innerHTML = '';

    // [전체 부스] 카드
    const allCard = document.createElement('button');
    allCard.type = 'button';
    allCard.className = `booth-summary-card${selectedBoothFilterKey === 'ALL' ? ' is-active' : ''}`;
    allCard.innerHTML = '';

    const allTop = document.createElement('div');
    allTop.className = 'booth-summary-top';
    const allName = document.createElement('span');
    allName.className = 'booth-summary-name';
    allName.textContent = '전체 부스 보기';
    const allCount = document.createElement('span');
    allCount.className = 'booth-summary-count';
    allCount.textContent = `${totalCount}명`;
    allTop.appendChild(allName);
    allTop.appendChild(allCount);

    const allMeta = document.createElement('div');
    allMeta.className = 'booth-summary-meta';
    allMeta.textContent = `등록 부스 ${items.length}개 통합`;

    allCard.appendChild(allTop);
    allCard.appendChild(allMeta);
    allCard.addEventListener('click', () => {
      selectedBoothFilterKey = 'ALL';
      renderBoothSummaryCards();
      renderBoothAttendanceTable();
    });
    boothSummaryCards.appendChild(allCard);

    // 개별 부스 카드
    items.forEach((item) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `booth-summary-card${selectedBoothFilterKey === item.key ? ' is-active' : ''}`;

      const top = document.createElement('div');
      top.className = 'booth-summary-top';

      const nameEl = document.createElement('span');
      nameEl.className = 'booth-summary-name';
      nameEl.textContent = item.boothName;

      const countEl = document.createElement('span');
      countEl.className = 'booth-summary-count';
      countEl.textContent = `${item.count}명`;

      top.appendChild(nameEl);
      top.appendChild(countEl);

      const meta = document.createElement('div');
      meta.className = 'booth-summary-meta';
      if (item.boothCode) {
        const codeSpan = document.createElement('span');
        codeSpan.textContent = item.boothCode;
        meta.appendChild(codeSpan);
      }
      if (item.programTime) {
        const timeSpan = document.createElement('span');
        timeSpan.textContent = item.programTime;
        meta.appendChild(timeSpan);
      }

      card.appendChild(top);
      card.appendChild(meta);
      card.addEventListener('click', () => {
        selectedBoothFilterKey = selectedBoothFilterKey === item.key ? 'ALL' : item.key;
        renderBoothSummaryCards();
        renderBoothAttendanceTable();
      });

      boothSummaryCards.appendChild(card);
    });
  }

  function getFilteredBoothAttendanceEntries() {
    const rawQuery = boothSearchInput.value.trim();
    const sorted = sortEntriesNewestFirst(cachedBoothAttendanceEntries);
    return sorted.filter((item) => {
      if (selectedBoothFilterKey !== 'ALL') {
        const key = getBoothGroupKey(item.boothCode, item.boothName);
        if (key !== selectedBoothFilterKey) return false;
      }
      if (rawQuery && !matchesParticipantSearch(item, rawQuery, true)) return false;
      return true;
    });
  }

  function getSelectedBoothExportLabel() {
    if (selectedBoothFilterKey === 'ALL') return '전체부스';
    const matchedBooth = buildBoothSummaryItems().find((b) => b.key === selectedBoothFilterKey);
    return matchedBooth ? matchedBooth.boothName : '선택부스';
  }

  function renderBoothAttendanceTable() {
    const rawQuery = boothSearchInput.value.trim();
    const tokens = tokenizeSearchQuery(rawQuery);
    const filtered = getFilteredBoothAttendanceEntries();

    const validBoothKeys = new Set(cachedBoothAttendanceEntries.map(getBoothSelectionKey));
    Array.from(selectedBoothKeys).forEach((k) => {
      if (!validBoothKeys.has(k)) selectedBoothKeys.delete(k);
    });

    updateQuickSearchControls(
      {
        searchBox: boothSearchBox,
        kbdHint: boothSearchKbdHint,
        resultBadge: boothSearchResultBadge,
        clearBtn: boothSearchClearBtn,
      },
      rawQuery,
      filtered.length
    );

    if (selectedBoothFilterKey === 'ALL') {
      boothTableTitle.textContent = '전체 부스 참가자 명단';
    } else {
      const matchedBooth = buildBoothSummaryItems().find((b) => b.key === selectedBoothFilterKey);
      boothTableTitle.textContent = matchedBooth
        ? `[${matchedBooth.boothName}] 참가자 명단`
        : '선택 부스 참가자 명단';
    }

    boothFilteredCount.textContent = `표시 중 ${filtered.length}건 / 전체 ${cachedBoothAttendanceEntries.length}건`;
    if (boothExportExcelBtn) boothExportExcelBtn.disabled = filtered.length === 0;
    if (boothExportPdfBtn) boothExportPdfBtn.disabled = filtered.length === 0;
    if (boothCopyTableBtn) boothCopyTableBtn.disabled = filtered.length === 0;
    syncBoothSelectionUi(filtered);
    boothTableBody.innerHTML = '';

    if (filtered.length === 0) {
      boothTableWrap.classList.add('hidden');
      boothEmptyState.classList.remove('hidden');
      if (rawQuery) {
        boothEmptyStateText.textContent = '검색어와 일치하는 참가자가 없습니다.';
        boothEmptyResetBtn.textContent = '검색 초기화';
        boothEmptyResetBtn.classList.remove('hidden');
      } else if (cachedBoothAttendanceEntries.length === 0) {
        boothEmptyStateText.textContent = '아직 등록된 부스 출석 기록이 없습니다.';
        boothEmptyResetBtn.classList.add('hidden');
      } else {
        boothEmptyStateText.textContent = '선택한 부스에 해당하는 출석 기록이 없습니다.';
        boothEmptyResetBtn.textContent = '전체 부스 보기';
        boothEmptyResetBtn.classList.remove('hidden');
      }
      return;
    }

    boothTableWrap.classList.remove('hidden');
    boothEmptyState.classList.add('hidden');

    filtered.forEach((entry) => {
      const tr = document.createElement('tr');
      const rowKey = getBoothSelectionKey(entry);
      const isChecked = selectedBoothKeys.has(rowKey);
      if (isChecked) tr.classList.add('is-selected');

      const tdCheck = document.createElement('td');
      tdCheck.className = 'col-check';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'table-row-checkbox';
      checkbox.checked = isChecked;
      checkbox.setAttribute('aria-label', `${entry.participantName} 부스 출석 선택`);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          selectedBoothKeys.add(rowKey);
          tr.classList.add('is-selected');
        } else {
          selectedBoothKeys.delete(rowKey);
          tr.classList.remove('is-selected');
        }
        syncBoothSelectionUi(getFilteredBoothAttendanceEntries());
      });
      tdCheck.appendChild(checkbox);

      const tdSeq = document.createElement('td');
      tdSeq.className = 'col-num';
      tdSeq.textContent = entry.seqNumber;

      const tdTime = document.createElement('td');
      tdTime.className = 'cell-datetime';
      tdTime.textContent = `${entry.attendanceDate} ${entry.attendanceTime}`.trim();

      const tdBooth = document.createElement('td');
      tdBooth.className = 'cell-booth-name';
      tdBooth.title = `${entry.boothName} (${entry.boothCode})`;
      appendHighlightedText(tdBooth, entry.boothName || entry.boothCode, tokens);

      const tdName = document.createElement('td');
      tdName.className = 'cell-name';
      appendHighlightedText(tdName, entry.participantName, tokens);

      const tdGender = document.createElement('td');
      tdGender.className = 'col-center';
      tdGender.appendChild(createGenderBadge(entry.gender));

      const tdBirth = document.createElement('td');
      tdBirth.className = 'cell-birth';
      appendHighlightedBirthDate(tdBirth, entry.birthDate, tokens);

      const tdYouth = document.createElement('td');
      tdYouth.appendChild(createYouthStatusBadge(entry.youthStatus));

      const tdCat = document.createElement('td');
      tdCat.appendChild(createCategoryBadge(entry.youthCategory));

      const tdOrg = document.createElement('td');
      tdOrg.className = entry.organizationName ? 'cell-org' : 'cell-muted';
      tdOrg.title = entry.organizationName || '';
      if (entry.organizationName) {
        appendHighlightedText(tdOrg, entry.organizationName, tokens);
      } else {
        tdOrg.textContent = '-';
      }

      const tdPrivacy = document.createElement('td');
      tdPrivacy.className = 'col-center';
      tdPrivacy.appendChild(createConsentBadge(entry.privacyConsent));

      const tdMaterial = document.createElement('td');
      tdMaterial.className = 'col-center';
      tdMaterial.appendChild(createConsentBadge(entry.materialConsent));

      const tdAction = document.createElement('td');
      tdAction.className = 'col-action';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn--secondary btn--xs';
      editBtn.textContent = '수정';
      editBtn.addEventListener('click', () => openParticipantEditModal('booth', entry));
      tdAction.appendChild(editBtn);

      tr.appendChild(tdCheck);
      tr.appendChild(tdSeq);
      tr.appendChild(tdTime);
      tr.appendChild(tdBooth);
      tr.appendChild(tdName);
      tr.appendChild(tdGender);
      tr.appendChild(tdBirth);
      tr.appendChild(tdYouth);
      tr.appendChild(tdCat);
      tr.appendChild(tdOrg);
      tr.appendChild(tdPrivacy);
      tr.appendChild(tdMaterial);
      tr.appendChild(tdAction);
      boothTableBody.appendChild(tr);
    });
  }

  function toggleSelectAllGuestbook(forceChecked) {
    const filtered = getFilteredGuestbookEntries();
    if (filtered.length === 0) return;
    const allSelected =
      getSelectedVisibleGuestbookEntries(filtered).length === filtered.length;
    const nextState = typeof forceChecked === 'boolean' ? forceChecked : !allSelected;

    filtered.forEach((entry) => {
      const key = getGuestbookSelectionKey(entry);
      if (nextState) {
        selectedGuestbookKeys.add(key);
      } else {
        selectedGuestbookKeys.delete(key);
      }
    });
    renderGuestbookTable();
  }

  function toggleSelectAllBooths(forceChecked) {
    const filtered = getFilteredBoothAttendanceEntries();
    if (filtered.length === 0) return;
    const allSelected =
      getSelectedVisibleBoothEntries(filtered).length === filtered.length;
    const nextState = typeof forceChecked === 'boolean' ? forceChecked : !allSelected;

    filtered.forEach((entry) => {
      const key = getBoothSelectionKey(entry);
      if (nextState) {
        selectedBoothKeys.add(key);
      } else {
        selectedBoothKeys.delete(key);
      }
    });
    renderBoothAttendanceTable();
  }

  if (gbSelectAllBtn) {
    gbSelectAllBtn.addEventListener('click', () => toggleSelectAllGuestbook());
  }
  if (gbSelectAllCheckbox) {
    gbSelectAllCheckbox.addEventListener('change', () => {
      toggleSelectAllGuestbook(gbSelectAllCheckbox.checked);
    });
  }
  if (boothSelectAllBtn) {
    boothSelectAllBtn.addEventListener('click', () => toggleSelectAllBooths());
  }
  if (boothSelectAllCheckbox) {
    boothSelectAllCheckbox.addEventListener('change', () => {
      toggleSelectAllBooths(boothSelectAllCheckbox.checked);
    });
  }

  if (gbDeleteSelectedBtn) {
    gbDeleteSelectedBtn.addEventListener('click', async () => {
      const filtered = getFilteredGuestbookEntries();
      const targets = getSelectedVisibleGuestbookEntries(filtered);
      if (targets.length === 0) return;

      const confirmed = window.confirm(
        `선택한 방명록 ${targets.length}건을 DB(구글 시트)에서 영구 삭제하시겠습니까?\n삭제된 기록은 복구할 수 없습니다.`
      );
      if (!confirmed) return;

      gbDeleteSelectedBtn.disabled = true;
      gbDeleteSelectedBtn.textContent = `삭제 중... (0/${targets.length})`;
      if (gbSelectAllBtn) gbSelectAllBtn.disabled = true;
      if (gbSelectAllCheckbox) gbSelectAllCheckbox.disabled = true;

      try {
        const result = await deleteGuestbookEntriesBulkApi(targets, (done, total) => {
          gbDeleteSelectedBtn.textContent = `삭제 중... (${done}/${total})`;
        });
        targets.forEach((entry) => selectedGuestbookKeys.delete(getGuestbookSelectionKey(entry)));
        await loadDashboardData({ silent: true });
        showDashboardFeedback(
          result.message || `선택한 방명록 ${targets.length}건이 삭제되었습니다.`,
          'info'
        );
      } catch (err) {
        if (handleUnauthorizedError(err)) return;
        showDashboardFeedback(
          `방명록 선택 삭제 중 오류가 발생했습니다: ${err.message || '잠시 후 다시 시도해 주세요.'}`,
          'danger'
        );
        await loadDashboardData({ silent: true });
      }
    });
  }

  if (boothDeleteSelectedBtn) {
    boothDeleteSelectedBtn.addEventListener('click', async () => {
      const filtered = getFilteredBoothAttendanceEntries();
      const targets = getSelectedVisibleBoothEntries(filtered);
      if (targets.length === 0) return;

      const boothLabel = getSelectedBoothExportLabel();
      const confirmed = window.confirm(
        `[${boothLabel}] 선택한 부스 출석 기록 ${targets.length}건을 DB(구글 시트)에서 영구 삭제하시겠습니까?\n삭제된 기록은 복구할 수 없습니다.`
      );
      if (!confirmed) return;

      boothDeleteSelectedBtn.disabled = true;
      boothDeleteSelectedBtn.textContent = `삭제 중... (0/${targets.length})`;
      if (boothSelectAllBtn) boothSelectAllBtn.disabled = true;
      if (boothSelectAllCheckbox) boothSelectAllCheckbox.disabled = true;

      try {
        const result = await deleteBoothEntriesBulkApi(targets, (done, total) => {
          boothDeleteSelectedBtn.textContent = `삭제 중... (${done}/${total})`;
        });
        targets.forEach((entry) => selectedBoothKeys.delete(getBoothSelectionKey(entry)));
        await loadDashboardData({ silent: true });
        showDashboardFeedback(
          result.message || `선택한 부스 출석 기록 ${targets.length}건이 삭제되었습니다.`,
          'info'
        );
      } catch (err) {
        if (handleUnauthorizedError(err)) return;
        showDashboardFeedback(
          `부스 출석 선택 삭제 중 오류가 발생했습니다: ${err.message || '잠시 후 다시 시도해 주세요.'}`,
          'danger'
        );
        await loadDashboardData({ silent: true });
      }
    });
  }

  function downloadGuestbookExcel() {
    const filtered = getFilteredGuestbookEntries();
    if (filtered.length === 0) {
      alert('다운로드할 방명록 명단이 없습니다.');
      return;
    }

    const hasSearchFilter = Boolean(gbSearchInput.value.trim());
    const sheetLabel = hasSearchFilter ? '방명록_검색결과' : '방명록명단';
    const xlsxBytes = buildBoothExportXlsxBytes(filtered, sheetLabel);
    const blob = new Blob([xlsxBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const datePart = formatKstDateTimeNow().split(' ')[0] || DEFAULT_EVENT_DATE;

    const link = document.createElement('a');
    link.href = url;
    link.download = `${sheetLabel}_${datePart}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showDashboardFeedback(
      `[${hasSearchFilter ? '방명록 검색 결과' : '방명록 전체'}] ${filtered.length}명 엑셀 파일(.xlsx)을 다운로드했습니다. (연번/성별/생년월일/광주시 청년구분/이름)`,
      'success'
    );
  }

  if (gbExportExcelBtn) {
    gbExportExcelBtn.addEventListener('click', downloadGuestbookExcel);
  }

  if (gbCopyTableBtn) {
    gbCopyTableBtn.addEventListener('click', async () => {
      const filtered = getFilteredGuestbookEntries();
      if (filtered.length === 0) return;
      const tsv = buildBoothExportTsvContent(filtered);
      const copied = await copyTextWithFeedback(tsv, gbCopyTableBtn);
      if (copied) {
        const hasSearchFilter = Boolean(gbSearchInput.value.trim());
        showDashboardFeedback(
          `[${hasSearchFilter ? '방명록 검색 결과' : '방명록 전체'}] ${filtered.length}명 표 내용을 복사했습니다. 엑셀 시트에 바로 붙여넣기(Ctrl+V) 하실 수 있습니다.`,
          'info'
        );
      }
    });
  }

  function downloadBoothAttendanceExcel() {
    const filtered = getFilteredBoothAttendanceEntries();
    if (filtered.length === 0) {
      alert('다운로드할 출석 명단이 없습니다.');
      return;
    }

    const rawBoothLabel = getSelectedBoothExportLabel();
    const xlsxBytes = buildBoothExportXlsxBytes(filtered, rawBoothLabel);
    const blob = new Blob([xlsxBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const boothLabel = rawBoothLabel
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .slice(0, 36);
    const datePart = formatKstDateTimeNow().split(' ')[0] || DEFAULT_EVENT_DATE;

    const link = document.createElement('a');
    link.href = url;
    link.download = `부스출석명단_${boothLabel}_${datePart}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showDashboardFeedback(
      `[${rawBoothLabel}] ${filtered.length}건 엑셀 파일(.xlsx)을 다운로드했습니다. (연번/성별/생년월일/광주시 청년구분/이름)`,
      'success'
    );
  }

  if (boothExportExcelBtn) {
    boothExportExcelBtn.addEventListener('click', downloadBoothAttendanceExcel);
  }

  if (boothCopyTableBtn) {
    boothCopyTableBtn.addEventListener('click', async () => {
      const filtered = getFilteredBoothAttendanceEntries();
      if (filtered.length === 0) return;
      const tsv = buildBoothExportTsvContent(filtered);
      const copied = await copyTextWithFeedback(tsv, boothCopyTableBtn);
      if (copied) {
        showDashboardFeedback(
          `[${getSelectedBoothExportLabel()}] ${filtered.length}건 표 내용을 복사했습니다. 엑셀 시트에 바로 붙여넣기(Ctrl+V) 하실 수 있습니다.`,
          'info'
        );
      }
    });
  }

  // ==========================================================================
  // 방명록 / 부스 출석부 PDF 다운로드 (화면 레이아웃 그대로 · 연번~동의 열만 출력)
  // ==========================================================================
  const PDF_CDN_HTML2CANVAS =
    'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
  const PDF_CDN_JSPDF =
    'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';
  let pdfLibrariesPromise = null;

  function loadExternalScript(src, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing && existing.dataset.loaded === 'true') {
        resolve();
        return;
      }

      const script = existing || document.createElement('script');
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`스크립트 로드 시간 초과: ${src}`));
      }, timeoutMs);

      const onLoad = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        script.dataset.loaded = 'true';
        resolve();
      };

      const onError = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`스크립트 로드 실패: ${src}`));
      };

      script.addEventListener('load', onLoad, { once: true });
      script.addEventListener('error', onError, { once: true });

      if (!existing) {
        script.src = src;
        script.async = true;
        document.head.appendChild(script);
      }
    });
  }

  function ensurePdfLibrariesLoaded() {
    if (window.html2canvas && window.jspdf && window.jspdf.jsPDF) {
      return Promise.resolve();
    }
    if (!pdfLibrariesPromise) {
      pdfLibrariesPromise = Promise.all([
        loadExternalScript(PDF_CDN_HTML2CANVAS),
        loadExternalScript(PDF_CDN_JSPDF),
      ])
        .then(() => {
          if (!window.html2canvas || !window.jspdf || !window.jspdf.jsPDF) {
            throw new Error('PDF 변환 라이브러리를 초기화하지 못했습니다.');
          }
        })
        .catch((err) => {
          pdfLibrariesPromise = null;
          throw err;
        });
    }
    return pdfLibrariesPromise;
  }

  function sortEntriesOldestFirst(entries) {
    return [...entries].sort((a, b) => {
      const dateCmp = String(a.attendanceDate || '').localeCompare(String(b.attendanceDate || ''));
      if (dateCmp !== 0) return dateCmp;
      const timeCmp = String(a.attendanceTime || '').localeCompare(String(b.attendanceTime || ''));
      if (timeCmp !== 0) return timeCmp;
      return (Number(a.rowIndex) || 0) - (Number(b.rowIndex) || 0);
    });
  }

  function createPdfTableHeader(mode) {
    const thead = document.createElement('thead');
    const tr = document.createElement('tr');
    const columns =
      mode === 'guestbook'
        ? [
            { label: '연번', cls: 'col-num' },
            { label: '방문일시', cls: '' },
            { label: '성명', cls: '' },
            { label: '성별', cls: 'col-center' },
            { label: '생년월일', cls: '' },
            { label: '청년여부', cls: '' },
            { label: '광주시청년구분', cls: '' },
            { label: '기관/단체명', cls: '' },
            { label: '동의', cls: 'col-center' },
          ]
        : [
            { label: '연번', cls: 'col-num' },
            { label: '출석일시', cls: '' },
            { label: '부스명', cls: '' },
            { label: '성명', cls: '' },
            { label: '성별', cls: 'col-center' },
            { label: '생년월일', cls: '' },
            { label: '청년여부', cls: '' },
            { label: '광주시청년구분', cls: '' },
            { label: '기관/단체명', cls: '' },
            { label: '개인정보', cls: 'col-center' },
            { label: '재료수령', cls: 'col-center' },
          ];

    columns.forEach((col) => {
      const th = document.createElement('th');
      if (col.cls) th.className = col.cls;
      th.textContent = col.label;
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    return thead;
  }

  function createPdfTableRow(mode, entry, seqNumber) {
    const tr = document.createElement('tr');

    const tdSeq = document.createElement('td');
    tdSeq.className = 'col-num';
    tdSeq.textContent = String(seqNumber);
    tr.appendChild(tdSeq);

    const tdTime = document.createElement('td');
    tdTime.className = 'cell-datetime';
    tdTime.textContent = `${entry.attendanceDate} ${entry.attendanceTime}`.trim();
    tr.appendChild(tdTime);

    if (mode === 'booth') {
      const tdBooth = document.createElement('td');
      tdBooth.className = 'cell-booth-name';
      tdBooth.textContent = entry.boothName || entry.boothCode || '-';
      tr.appendChild(tdBooth);
    }

    const tdName = document.createElement('td');
    tdName.className = 'cell-name';
    tdName.textContent = entry.participantName || '-';
    tr.appendChild(tdName);

    const tdGender = document.createElement('td');
    tdGender.className = 'col-center';
    tdGender.appendChild(createGenderBadge(entry.gender));
    tr.appendChild(tdGender);

    const tdBirth = document.createElement('td');
    tdBirth.className = 'cell-birth';
    tdBirth.textContent = entry.birthDate || '-';
    tr.appendChild(tdBirth);

    const tdYouth = document.createElement('td');
    tdYouth.appendChild(createYouthStatusBadge(entry.youthStatus));
    tr.appendChild(tdYouth);

    const tdCat = document.createElement('td');
    tdCat.appendChild(createCategoryBadge(entry.youthCategory));
    tr.appendChild(tdCat);

    const tdOrg = document.createElement('td');
    tdOrg.className = entry.organizationName ? 'cell-org' : 'cell-muted';
    tdOrg.textContent = entry.organizationName || '-';
    tr.appendChild(tdOrg);

    const tdPrivacy = document.createElement('td');
    tdPrivacy.className = 'col-center';
    tdPrivacy.appendChild(createConsentBadge(entry.privacyConsent));
    tr.appendChild(tdPrivacy);

    if (mode === 'booth') {
      const tdMaterial = document.createElement('td');
      tdMaterial.className = 'col-center';
      tdMaterial.appendChild(createConsentBadge(entry.materialConsent));
      tr.appendChild(tdMaterial);
    }

    return tr;
  }

  function createPdfPageSkeleton({ mode, title, subtitle, countLabel, generatedAt, isFirstPage }) {
    const page = document.createElement('div');
    page.className = 'pdf-export-page';

    const header = document.createElement('div');
    header.className = isFirstPage
      ? 'pdf-export-header'
      : 'pdf-export-header pdf-export-header--compact';

    const headerLeft = document.createElement('div');
    headerLeft.className = 'pdf-export-header-left';

    if (isFirstPage) {
      const kicker = document.createElement('p');
      kicker.className = 'pdf-export-kicker';
      kicker.textContent = `광주시 청년지원센터 · ${EVENT_TITLE}`;
      headerLeft.appendChild(kicker);
    }

    const titleEl = document.createElement('h1');
    titleEl.className = 'pdf-export-title';
    titleEl.textContent = title;
    headerLeft.appendChild(titleEl);

    if (isFirstPage && subtitle) {
      const subEl = document.createElement('p');
      subEl.className = 'pdf-export-subtitle';
      subEl.textContent = subtitle;
      headerLeft.appendChild(subEl);
    }

    const meta = document.createElement('div');
    meta.className = 'pdf-export-meta';
    if (isFirstPage) {
      const countPill = document.createElement('span');
      countPill.className = 'pdf-export-count-pill';
      countPill.textContent = countLabel;
      meta.appendChild(countPill);
    }
    const timeMeta = document.createElement('span');
    timeMeta.textContent = `출력일시: ${generatedAt}`;
    meta.appendChild(timeMeta);

    header.appendChild(headerLeft);
    header.appendChild(meta);
    page.appendChild(header);

    const body = document.createElement('div');
    body.className = 'pdf-export-body';

    const tableWrap = document.createElement('div');
    tableWrap.className = 'pdf-export-table-wrap';

    const table = document.createElement('table');
    table.className = 'pdf-export-table';
    table.appendChild(createPdfTableHeader(mode));

    const tbody = document.createElement('tbody');
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    body.appendChild(tableWrap);
    page.appendChild(body);

    const footer = document.createElement('div');
    footer.className = 'pdf-export-footer';
    const footerLeft = document.createElement('span');
    footerLeft.textContent = `광주시 청년지원센터 · ${EVENT_TITLE}`;
    const footerPageNum = document.createElement('span');
    footerPageNum.className = 'pdf-export-page-num';
    footer.appendChild(footerLeft);
    footer.appendChild(footerPageNum);
    page.appendChild(footer);

    return { page, body, tableWrap, tbody, footerPageNum };
  }

  function buildPaginatedPdfStage({ mode, entries, title, subtitle, countLabel, generatedAt }) {
    const stage = document.createElement('div');
    stage.className = 'pdf-export-stage';
    document.body.appendChild(stage);

    const sortedAsc = sortEntriesOldestFirst(entries);
    const pages = [];

    const appendNewPage = (isFirstPage) => {
      const bundle = createPdfPageSkeleton({
        mode,
        title,
        subtitle,
        countLabel,
        generatedAt,
        isFirstPage,
      });
      stage.appendChild(bundle.page);
      pages.push(bundle);
      return bundle;
    };

    let current = appendNewPage(true);

    sortedAsc.forEach((entry, idx) => {
      const row = createPdfTableRow(mode, entry, idx + 1);
      current.tbody.appendChild(row);

      const maxBodyHeight = current.body.clientHeight;
      if (current.tableWrap.offsetHeight > maxBodyHeight && current.tbody.children.length > 1) {
        current.tbody.removeChild(row);
        current = appendNewPage(false);
        current.tbody.appendChild(row);
      }
    });

    const totalPages = pages.length;
    pages.forEach((bundle, idx) => {
      bundle.footerPageNum.textContent = `${idx + 1} / ${totalPages} 페이지`;
    });

    return { stage, pageElements: pages.map((p) => p.page) };
  }

  function fallbackPrintPdfPages(pageElements, docTitle) {
    const printWin = window.open('', '_blank', 'width=1180,height=820');
    if (!printWin) return false;

    const pagesHtml = pageElements.map((el) => el.outerHTML).join('');
    const styleHref = new URL('./style.css', window.location.href).href;

    printWin.document.open();
    printWin.document.write(`<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeXmlText(docTitle)}</title>
  <link rel="stylesheet" href="${styleHref}" />
  <style>
    @page { size: A4 landscape; margin: 0; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .pdf-export-page {
      width: 297mm;
      height: 210mm;
      page-break-after: always;
      break-after: page;
    }
    .pdf-export-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
  </style>
</head>
<body>${pagesHtml}</body>
</html>`);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
    }, 350);
    return true;
  }

  async function exportTableToPdf({
    mode,
    entries,
    title,
    subtitle,
    countLabel,
    fileName,
    triggerBtn,
    successMessage,
  }) {
    const labelSpan = triggerBtn ? triggerBtn.querySelector('span') : null;
    const originalLabel = labelSpan ? labelSpan.textContent : '';

    if (triggerBtn) {
      triggerBtn.disabled = true;
      if (labelSpan) labelSpan.textContent = 'PDF 생성 중...';
    }

    let stage = null;
    try {
      const generatedAt = formatKstDateTimeNow().slice(0, 16);
      const built = buildPaginatedPdfStage({
        mode,
        entries,
        title,
        subtitle,
        countLabel,
        generatedAt,
      });
      stage = built.stage;
      const pageElements = built.pageElements;

      try {
        await ensurePdfLibrariesLoaded();
      } catch (cdnErr) {
        const openedPrint = fallbackPrintPdfPages(pageElements, title);
        if (openedPrint) {
          showDashboardFeedback(
            'PDF 변환 라이브러리 연결이 원활하지 않아 인쇄(PDF 저장) 창을 열었습니다. 대상 프린터를 [PDF로 저장]으로 선택해 주세요.',
            'info'
          );
          return;
        }
        throw cdnErr;
      }

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      for (let i = 0; i < pageElements.length; i++) {
        if (i > 0) pdf.addPage('a4', 'landscape');
        const canvas = await window.html2canvas(pageElements[i], {
          scale: 2,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
          scrollX: 0,
          scrollY: 0,
          width: 1122,
          height: 794,
          windowWidth: 1122,
          windowHeight: 794,
          onclone: (clonedDoc) => {
            const clonedStage = clonedDoc.querySelector('.pdf-export-stage');
            if (clonedStage) {
              clonedStage.style.left = '0';
              clonedStage.style.top = '0';
            }
          },
        });
        const imgData = canvas.toDataURL('image/png');
        pdf.addImage(imgData, 'PNG', 0, 0, 297, 210, undefined, 'FAST');
      }

      pdf.save(fileName);
      showDashboardFeedback(successMessage, 'success');
    } catch (err) {
      showDashboardFeedback(
        `PDF 생성 중 오류가 발생했습니다: ${(err && err.message) || '잠시 후 다시 시도해 주세요.'}`,
        'danger'
      );
    } finally {
      if (stage && stage.parentNode) {
        stage.parentNode.removeChild(stage);
      }
      if (triggerBtn) {
        if (labelSpan) labelSpan.textContent = originalLabel || 'PDF 다운로드';
        const remainingCount =
          mode === 'guestbook'
            ? getFilteredGuestbookEntries().length
            : getFilteredBoothAttendanceEntries().length;
        triggerBtn.disabled = remainingCount === 0;
      }
    }
  }

  async function downloadGuestbookPdf() {
    const filtered = getFilteredGuestbookEntries();
    if (filtered.length === 0) {
      alert('다운로드할 방명록 명단이 없습니다.');
      return;
    }

    const rawQuery = gbSearchInput.value.trim();
    const hasSearchFilter = Boolean(rawQuery);
    const datePart = formatKstDateTimeNow().split(' ')[0] || DEFAULT_EVENT_DATE;
    const fileLabel = hasSearchFilter ? '방명록_검색결과' : '방명록명단';

    await exportTableToPdf({
      mode: 'guestbook',
      entries: filtered,
      title: '방명록(입장 등록) 명단',
      subtitle: hasSearchFilter ? `검색 조건: "${rawQuery}"` : '',
      countLabel: `총 ${filtered.length}명`,
      fileName: `${fileLabel}_${datePart}.pdf`,
      triggerBtn: gbExportPdfBtn,
      successMessage: `[${hasSearchFilter ? '방명록 검색 결과' : '방명록 전체'}] ${filtered.length}명 PDF 파일(.pdf)을 다운로드했습니다.`,
    });
  }

  if (gbExportPdfBtn) {
    gbExportPdfBtn.addEventListener('click', downloadGuestbookPdf);
  }

  async function downloadBoothAttendancePdf() {
    const filtered = getFilteredBoothAttendanceEntries();
    if (filtered.length === 0) {
      alert('다운로드할 출석 명단이 없습니다.');
      return;
    }

    const rawBoothLabel = getSelectedBoothExportLabel();
    const rawQuery = boothSearchInput.value.trim();
    const hasSearchFilter = Boolean(rawQuery);
    const datePart = formatKstDateTimeNow().split(' ')[0] || DEFAULT_EVENT_DATE;
    const safeBoothLabel = rawBoothLabel.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 36);
    const docTitle =
      selectedBoothFilterKey === 'ALL'
        ? '전체 부스 참가자 출석부'
        : `[${rawBoothLabel}] 참가자 출석부`;

    await exportTableToPdf({
      mode: 'booth',
      entries: filtered,
      title: docTitle,
      subtitle: hasSearchFilter ? `검색 조건: "${rawQuery}"` : '',
      countLabel: `총 ${filtered.length}건`,
      fileName: `부스출석명단_${safeBoothLabel}_${datePart}.pdf`,
      triggerBtn: boothExportPdfBtn,
      successMessage: `[${rawBoothLabel}] ${filtered.length}건 출석부 PDF 파일(.pdf)을 다운로드했습니다.`,
    });
  }

  if (boothExportPdfBtn) {
    boothExportPdfBtn.addEventListener('click', downloadBoothAttendancePdf);
  }

  function renderAllDashboardViews() {
    tabGuestbookCount.textContent = String(cachedGuestbookEntries.length);
    tabBoothsCount.textContent = String(cachedBoothAttendanceEntries.length);
    renderGuestbookSummaryStats();
    renderGuestbookTable();
    renderBoothSummaryCards();
    renderBoothAttendanceTable();
  }

  async function loadDashboardData(options = {}) {
    const { silent = false, isAuto = false } = options;
    if (isDashboardFetching) return;

    isDashboardFetching = true;
    setRefreshButtonLoading(true);
    gbErrorState.classList.add('hidden');
    boothErrorState.classList.add('hidden');

    if (!silent) {
      gbLoadingState.classList.remove('hidden');
      boothLoadingState.classList.remove('hidden');
    }

    try {
      const data = await fetchDashboardData();
      cachedGuestbookEntries = data.guestbook || [];
      cachedBoothAttendanceEntries = data.boothAttendance || [];
      if (Array.isArray(data.booths)) {
        cachedBooths = data.booths;
      }
      lastDashboardFetchMs = Date.now();

      renderAllDashboardViews();
      updateLastUpdatedDisplay(data.serverTimeKst);
    } catch (err) {
      if (handleUnauthorizedError(err)) return;
      const msg = err.message || '현황 데이터를 불러오지 못했습니다.';
      if (!isAuto) {
        gbErrorState.textContent = msg;
        gbErrorState.classList.remove('hidden');
        boothErrorState.textContent = msg;
        boothErrorState.classList.remove('hidden');
      }
    } finally {
      isDashboardFetching = false;
      setRefreshButtonLoading(false);
      gbLoadingState.classList.add('hidden');
      boothLoadingState.classList.add('hidden');
    }
  }

  refreshDashboardBtn.addEventListener('click', () => {
    loadDashboardData({ silent: true, isAuto: false });
    if (activeAdminTab === 'guestbook' || activeAdminTab === 'booths') {
      startAutoRefreshTimer();
    }
  });

  if (seedSampleDataBtn) {
    seedSampleDataBtn.addEventListener('click', () => {
      if (!IS_TEST_MODE) return;
      const ok = window.confirm(
        '로컬 테스트용 샘플 방명록(5명)과 부스 출석부(4건) 데이터를 채우시겠습니까?'
      );
      if (!ok) return;
      seedTestSampleData();
      loadBoothList();
      loadDashboardData({ silent: false });
      showDashboardFeedback('테스트용 샘플 데이터가 생성되었습니다.', 'info');
    });
  }

  // 방명록 검색 이벤트 (80ms 디바운스 적용)
  let gbSearchDebounceId = null;
  function resetGuestbookFilters() {
    if (gbSearchDebounceId) clearTimeout(gbSearchDebounceId);
    gbSearchInput.value = '';
    renderGuestbookTable();
  }

  gbSearchInput.addEventListener('input', () => {
    if (gbSearchDebounceId) clearTimeout(gbSearchDebounceId);
    gbSearchDebounceId = setTimeout(renderGuestbookTable, 80);
  });
  gbSearchClearBtn.addEventListener('click', () => {
    resetGuestbookFilters();
    gbSearchInput.focus();
  });
  gbEmptyResetBtn.addEventListener('click', () => {
    resetGuestbookFilters();
    gbSearchInput.focus();
  });

  // 부스별 명단 검색 이벤트 (80ms 디바운스 적용)
  let boothSearchDebounceId = null;
  function resetBoothFilters(onlySearch = false) {
    if (boothSearchDebounceId) clearTimeout(boothSearchDebounceId);
    boothSearchInput.value = '';
    if (!onlySearch) {
      selectedBoothFilterKey = 'ALL';
    }
    renderBoothSummaryCards();
    renderBoothAttendanceTable();
  }

  boothSearchInput.addEventListener('input', () => {
    if (boothSearchDebounceId) clearTimeout(boothSearchDebounceId);
    boothSearchDebounceId = setTimeout(renderBoothAttendanceTable, 80);
  });
  boothSearchClearBtn.addEventListener('click', () => {
    resetBoothFilters(true);
    boothSearchInput.focus();
  });
  boothEmptyResetBtn.addEventListener('click', () => {
    const onlySearch = Boolean(boothSearchInput.value.trim());
    resetBoothFilters(onlySearch);
    if (onlySearch) boothSearchInput.focus();
  });

  // ==========================================================================
  // 참가자 정보 수정 / 삭제 모달 (모달 오픈 중 1분 자동 갱신 일시정지)
  // ==========================================================================

  function showEditModalAlert(message) {
    editModalAlert.textContent = message;
    editModalAlert.classList.remove('hidden');
  }

  function hideEditModalAlert() {
    editModalAlert.textContent = '';
    editModalAlert.classList.add('hidden');
  }

  function getSelectedEditGender() {
    const checked = document.querySelector('input[name="editGender"]:checked');
    return checked ? normalizeGender(checked.value) : '';
  }

  function getSelectedEditCategory() {
    const checked = document.querySelector('input[name="editYouthCategory"]:checked');
    return checked ? checked.value : '';
  }

  function syncEditOrgInputVisibility(categoryVal) {
    if (categoryVal === ORG_CATEGORY_VALUE) {
      editOrganizationWrap.classList.remove('hidden');
    } else {
      editOrganizationWrap.classList.add('hidden');
      editOrganizationName.value = '';
    }
  }

  function updateEditYouthStatusPreview() {
    const birthIso = normalizeBirthDateIso(editBirthDate.value);
    const refYear = currentEditTarget
      ? extractYearFromIsoDate(currentEditTarget.entry.attendanceDate)
      : extractYearFromIsoDate(DEFAULT_EVENT_DATE);

    if (!birthIso) {
      editYouthStatusPreview.className = 'badge badge--non-youth';
      editYouthStatusPreview.textContent = '생년월일 입력 필요';
      return;
    }

    const status = calculateYouthStatus(birthIso, refYear);
    editYouthStatusPreview.className =
      status === '청년' ? 'badge badge--youth' : 'badge badge--non-youth';
    editYouthStatusPreview.textContent = `${status} (${refYear}년 기준)`;
  }

  document.querySelectorAll('input[name="editGender"]').forEach((radio) => {
    radio.addEventListener('change', hideEditModalAlert);
  });

  document.querySelectorAll('input[name="editYouthCategory"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      syncEditOrgInputVisibility(radio.value);
      hideEditModalAlert();
    });
  });

  editBirthDate.addEventListener('input', () => {
    updateEditYouthStatusPreview();
    hideEditModalAlert();
  });
  editParticipantName.addEventListener('input', hideEditModalAlert);
  editOrganizationName.addEventListener('input', hideEditModalAlert);

  function openParticipantEditModal(mode, entry) {
    pauseAutoRefreshForModal();
    currentEditTarget = { mode, entry };
    hideEditModalAlert();

    const isGuestbook = mode === 'guestbook';
    editModalTitle.textContent = isGuestbook ? '방명록 정보 수정' : '부스 출석 정보 수정';

    if (isGuestbook) {
      editModalSyncNotice.className = 'sync-notice-box';
      editModalSyncNotice.textContent =
        '저장 시 방명록 시트뿐만 아니라 기존에 이미 기록된 부스별 출석부 시트의 해당 참가자 정보도 함께 일괄 동기화됩니다.';
      saveEditModalBtn.textContent = '저장 (부스 출석부 연동)';
      editMaterialConsentWrap.classList.add('hidden');
    } else {
      editModalSyncNotice.className = 'sync-notice-box sync-notice-box--booth';
      editModalSyncNotice.textContent =
        '현재 선택한 부스 출석부 행의 정보만 수정됩니다. 방명록 원본과 전체 부스를 일괄 수정하려면 [방명록 현황] 탭에서 수정해 주세요.';
      saveEditModalBtn.textContent = '수정 저장';
      editMaterialConsentWrap.classList.remove('hidden');
    }

    editModalMeta.textContent = isGuestbook
      ? `위치: ${entry.boothName || '방명록'} · 방문: ${entry.attendanceDate} ${entry.attendanceTime} · 시트 ${entry.rowIndex}행`
      : `부스: ${entry.boothName || entry.boothCode} · 출석: ${entry.attendanceDate} ${entry.attendanceTime} · 시트 ${entry.rowIndex}행`;

    editParticipantName.value = entry.participantName || '';
    editBirthDate.value = normalizeBirthDateIso(entry.birthDate) || '';

    document.querySelectorAll('input[name="editGender"]').forEach((radio) => {
      radio.checked = radio.value === normalizeGender(entry.gender);
    });

    document.querySelectorAll('input[name="editYouthCategory"]').forEach((radio) => {
      radio.checked = radio.value === entry.youthCategory;
    });
    syncEditOrgInputVisibility(entry.youthCategory);
    if (entry.youthCategory === ORG_CATEGORY_VALUE) {
      editOrganizationName.value = entry.organizationName || '';
    }

    editPrivacyConsent.value = formatConsentMark(entry.privacyConsent);
    if (!isGuestbook) {
      editMaterialConsent.value = formatConsentMark(entry.materialConsent);
    }

    updateEditYouthStatusPreview();
    participantEditModal.classList.remove('hidden');
    editParticipantName.focus();
  }

  function closeParticipantEditModal() {
    participantEditModal.classList.add('hidden');
    currentEditTarget = null;
    hideEditModalAlert();
    resumeAutoRefreshAfterModal();
  }

  closeEditModalBtn.addEventListener('click', closeParticipantEditModal);
  cancelEditModalBtn.addEventListener('click', closeParticipantEditModal);
  participantEditModal.addEventListener('click', (e) => {
    if (e.target === participantEditModal) closeParticipantEditModal();
  });

  function getActiveTabSearchInput() {
    if (activeAdminTab === 'guestbook') return gbSearchInput;
    if (activeAdminTab === 'booths') return boothSearchInput;
    return null;
  }

  function isEditableElementFocused(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  document.addEventListener('keydown', (e) => {
    const editModalOpen = !participantEditModal.classList.contains('hidden');
    const qrModalOpen = !qrPreviewModal.classList.contains('hidden');
    const manualGbOpen = manualGuestbookModal && !manualGuestbookModal.classList.contains('hidden');
    const manualBoothOpen = manualBoothModal && !manualBoothModal.classList.contains('hidden');

    if (e.key === 'Escape') {
      if (manualBoothOpen) {
        if (manualBoothGuestSuggestions && !manualBoothGuestSuggestions.classList.contains('hidden')) {
          manualBoothGuestSuggestions.classList.add('hidden');
        } else {
          closeManualBoothModal();
        }
      } else if (manualGbOpen) {
        closeManualGuestbookModal();
      } else if (editModalOpen) {
        closeParticipantEditModal();
      } else if (qrModalOpen) {
        closeQrModal();
      } else if (document.activeElement === gbSearchInput && gbSearchInput.value) {
        resetGuestbookFilters(true);
      } else if (document.activeElement === boothSearchInput && boothSearchInput.value) {
        resetBoothFilters(true);
      }
      return;
    }

    // 인증 통과 후 현황 탭 활성화 + 모달 닫힘 상태에서 단축키(/ 또는 Ctrl+K / Cmd+K) 지원
    if (
      adminDashboard.classList.contains('hidden') ||
      editModalOpen ||
      qrModalOpen ||
      manualGbOpen ||
      manualBoothOpen
    ) {
      return;
    }

    const targetSearchInput = getActiveTabSearchInput();
    if (!targetSearchInput) return;

    const isCtrlOrCmdK =
      (e.ctrlKey || e.metaKey) && !e.altKey && String(e.key || '').toLowerCase() === 'k';
    const isSlashShortcut =
      !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/' && !isEditableElementFocused(document.activeElement);

    if (isCtrlOrCmdK || isSlashShortcut) {
      e.preventDefault();
      targetSearchInput.focus();
      targetSearchInput.select();
    }
  });

  participantEditForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentEditTarget) return;
    hideEditModalAlert();

    const nameCheck = validateParticipantName(editParticipantName.value);
    if (!nameCheck.valid) {
      showEditModalAlert(nameCheck.message);
      editParticipantName.focus();
      return;
    }

    const birthDate = normalizeBirthDateIso(editBirthDate.value);
    if (!birthDate) {
      showEditModalAlert('올바른 생년월일(yyyy-mm-dd)을 선택해주세요.');
      editBirthDate.focus();
      return;
    }

    const gender = getSelectedEditGender();
    if (!ALLOWED_GENDERS.includes(gender)) {
      showEditModalAlert('성별(여/남)을 선택해주세요.');
      return;
    }

    const youthCategory = getSelectedEditCategory();
    if (!YOUTH_CATEGORIES.includes(youthCategory)) {
      showEditModalAlert('광주시 청년 구분을 선택해주세요.');
      return;
    }

    const organizationName =
      youthCategory === ORG_CATEGORY_VALUE ? editOrganizationName.value.trim() : '';
    if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
      showEditModalAlert('소속 기관 또는 단체명을 입력해주세요.');
      editOrganizationName.focus();
      return;
    }

    const { mode, entry } = currentEditTarget;
    const isGuestbook = mode === 'guestbook';
    const expectedOriginal = {
      attendanceDate: entry.attendanceDate,
      participantName: entry.participantName,
      birthDate: entry.birthDate,
    };

    saveEditModalBtn.disabled = true;
    deleteEntryBtn.disabled = true;
    const prevBtnText = saveEditModalBtn.textContent;
    saveEditModalBtn.textContent = '저장 중...';

    try {
      let result;
      if (isGuestbook) {
        result = await updateGuestbookEntryApi({
          rowIndex: entry.rowIndex,
          expectedOriginal,
          participantName: nameCheck.cleanedName,
          gender,
          birthDate,
          youthCategory,
          organizationName,
          privacyConsent: editPrivacyConsent.value,
        });
      } else {
        result = await updateBoothEntryApi({
          sheetName: entry.sheetName,
          rowIndex: entry.rowIndex,
          expectedOriginal,
          participantName: nameCheck.cleanedName,
          gender,
          birthDate,
          youthCategory,
          organizationName,
          privacyConsent: editPrivacyConsent.value,
          materialConsent: editMaterialConsent.value,
        });
      }

      closeParticipantEditModal();
      await loadDashboardData({ silent: true });
      showDashboardFeedback(result.message || '정보가 저장되었습니다.', 'success');
    } catch (err) {
      if (handleUnauthorizedError(err)) {
        closeParticipantEditModal();
        return;
      }
      showEditModalAlert(err.message || '수정 저장 중 오류가 발생했습니다.');
    } finally {
      saveEditModalBtn.disabled = false;
      deleteEntryBtn.disabled = false;
      saveEditModalBtn.textContent = prevBtnText;
    }
  });

  deleteEntryBtn.addEventListener('click', async () => {
    if (!currentEditTarget) return;
    const { mode, entry } = currentEditTarget;
    const isGuestbook = mode === 'guestbook';

    const confirmMsg = isGuestbook
      ? `[${entry.participantName} / ${entry.birthDate}] 방명록 기록을 삭제하시겠습니까?\n(기존 부스 출석부 기록은 삭제되지 않습니다.)`
      : `[${entry.boothName}] 부스의 [${entry.participantName} / ${entry.birthDate}] 출석 기록을 삭제하시겠습니까?`;
    if (!window.confirm(confirmMsg)) return;

    saveEditModalBtn.disabled = true;
    deleteEntryBtn.disabled = true;
    deleteEntryBtn.textContent = '삭제 중...';

    try {
      const expectedOriginal = {
        attendanceDate: entry.attendanceDate,
        participantName: entry.participantName,
        birthDate: entry.birthDate,
      };
      const result = isGuestbook
        ? await deleteGuestbookEntryApi({ rowIndex: entry.rowIndex, expectedOriginal })
        : await deleteBoothEntryApi({
            sheetName: entry.sheetName,
            rowIndex: entry.rowIndex,
            expectedOriginal,
          });

      closeParticipantEditModal();
      await loadDashboardData({ silent: true });
      showDashboardFeedback(result.message || '기록이 삭제되었습니다.', 'info');
    } catch (err) {
      if (handleUnauthorizedError(err)) {
        closeParticipantEditModal();
        return;
      }
      showEditModalAlert(err.message || '삭제 처리 중 오류가 발생했습니다.');
    } finally {
      saveEditModalBtn.disabled = false;
      deleteEntryBtn.disabled = false;
      deleteEntryBtn.textContent = '기록 삭제';
    }
  });

  // ==========================================================================
  // 탭 2: 방명록 수기 등록 모달
  // ==========================================================================

  function showManualGbAlert(message) {
    if (!manualGbAlert) return;
    manualGbAlert.textContent = message;
    manualGbAlert.classList.remove('hidden');
  }

  function hideManualGbAlert() {
    if (!manualGbAlert) return;
    manualGbAlert.textContent = '';
    manualGbAlert.classList.add('hidden');
  }

  function getSelectedManualGbGender() {
    const checked = document.querySelector('input[name="manualGbGender"]:checked');
    return checked ? normalizeGender(checked.value) : '';
  }

  function getSelectedManualGbCategory() {
    const checked = document.querySelector('input[name="manualGbYouthCategory"]:checked');
    return checked ? checked.value : '';
  }

  function syncManualGbOrgVisibility(categoryVal) {
    if (!manualGbOrganizationWrap) return;
    if (categoryVal === ORG_CATEGORY_VALUE) {
      manualGbOrganizationWrap.classList.remove('hidden');
    } else {
      manualGbOrganizationWrap.classList.add('hidden');
      if (manualGbOrganizationName) manualGbOrganizationName.value = '';
    }
  }

  function updateManualGbBirthAndYouthPreview() {
    if (!manualGbBirthDate || !manualGbYouthStatusPreview) return;
    const birthIso = normalizeFlexibleBirthDateIso(manualGbBirthDate.value);
    const refYear = extractYearFromIsoDate(formatKstDateTimeNow().split(' ')[0]);

    if (!birthIso) {
      if (manualGbBirthPreview) {
        manualGbBirthPreview.textContent = '생년월일 기준 자동 판별 청년여부';
      }
      manualGbYouthStatusPreview.className = 'badge badge--non-youth';
      manualGbYouthStatusPreview.textContent = '생년월일 입력 필요';
      return;
    }

    const status = calculateYouthStatus(birthIso, refYear);
    if (manualGbBirthPreview) {
      manualGbBirthPreview.textContent = `정규화 생년월일: ${birthIso}`;
    }
    manualGbYouthStatusPreview.className =
      status === '청년' ? 'badge badge--youth' : 'badge badge--non-youth';
    manualGbYouthStatusPreview.textContent = `${status} (${refYear}년 기준)`;
  }

  function openManualGuestbookModal() {
    if (!manualGuestbookModal || !manualGuestbookForm) return;
    pauseAutoRefreshForModal();
    manualGuestbookForm.reset();
    hideManualGbAlert();
    syncManualGbOrgVisibility('');
    updateManualGbBirthAndYouthPreview();
    manualGuestbookModal.classList.remove('hidden');
    if (manualGbName) manualGbName.focus();
  }

  function closeManualGuestbookModal() {
    if (!manualGuestbookModal) return;
    manualGuestbookModal.classList.add('hidden');
    hideManualGbAlert();
    resumeAutoRefreshAfterModal();
  }

  if (openManualGuestbookModalBtn) {
    openManualGuestbookModalBtn.addEventListener('click', openManualGuestbookModal);
  }
  if (closeManualGbModalBtn) {
    closeManualGbModalBtn.addEventListener('click', closeManualGuestbookModal);
  }
  if (cancelManualGbBtn) {
    cancelManualGbBtn.addEventListener('click', closeManualGuestbookModal);
  }
  if (manualGuestbookModal) {
    manualGuestbookModal.addEventListener('click', (e) => {
      if (e.target === manualGuestbookModal) closeManualGuestbookModal();
    });
  }

  document.querySelectorAll('input[name="manualGbGender"]').forEach((radio) => {
    radio.addEventListener('change', hideManualGbAlert);
  });
  document.querySelectorAll('input[name="manualGbYouthCategory"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      syncManualGbOrgVisibility(radio.value);
      hideManualGbAlert();
    });
  });

  if (manualGbBirthDate) {
    manualGbBirthDate.addEventListener('input', () => {
      updateManualGbBirthAndYouthPreview();
      hideManualGbAlert();
    });
    manualGbBirthDate.addEventListener('blur', () => {
      const normalized = normalizeFlexibleBirthDateIso(manualGbBirthDate.value);
      if (normalized) {
        manualGbBirthDate.value = normalized;
        updateManualGbBirthAndYouthPreview();
      }
    });
  }
  if (manualGbName) manualGbName.addEventListener('input', hideManualGbAlert);
  if (manualGbOrganizationName) manualGbOrganizationName.addEventListener('input', hideManualGbAlert);
  if (manualGbPrivacyConsent) manualGbPrivacyConsent.addEventListener('change', hideManualGbAlert);

  if (manualGuestbookForm) {
    manualGuestbookForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideManualGbAlert();

      const nameCheck = validateParticipantName(manualGbName.value);
      if (!nameCheck.valid) {
        showManualGbAlert(nameCheck.message);
        manualGbName.focus();
        return;
      }

      const birthDate = normalizeFlexibleBirthDateIso(manualGbBirthDate.value);
      if (!birthDate) {
        showManualGbAlert('올바른 생년월일(6자리 YYMMDD 또는 yyyy-mm-dd)을 입력해주세요.');
        manualGbBirthDate.focus();
        return;
      }
      manualGbBirthDate.value = birthDate;

      const gender = getSelectedManualGbGender();
      if (!ALLOWED_GENDERS.includes(gender)) {
        showManualGbAlert('성별(여/남)을 선택해주세요.');
        return;
      }

      const youthCategory = getSelectedManualGbCategory();
      if (!YOUTH_CATEGORIES.includes(youthCategory)) {
        showManualGbAlert('광주시 청년 구분을 선택해주세요.');
        return;
      }

      const organizationName =
        youthCategory === ORG_CATEGORY_VALUE ? manualGbOrganizationName.value.trim() : '';
      if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
        showManualGbAlert('소속 기관 또는 단체명을 입력해주세요.');
        manualGbOrganizationName.focus();
        return;
      }

      if (!manualGbPrivacyConsent.checked) {
        showManualGbAlert('참가자의 개인정보 수집·이용 동의를 확인해 체크해주세요.');
        manualGbPrivacyConsent.focus();
        return;
      }

      const reqPayload = {
        participantName: nameCheck.cleanedName,
        gender,
        birthDate,
        youthCategory,
        organizationName,
        privacyConsent: 'O',
        allowDuplicate: false,
      };

      submitManualGbBtn.disabled = true;
      const prevBtnText = submitManualGbBtn.textContent;
      submitManualGbBtn.textContent = '등록 중...';

      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const result = await adminRegisterGuestbookApi(reqPayload);

          if (result.status === 'duplicate') {
            const ok = window.confirm(
              `이미 당일 방명록에 동일한 참가자(${nameCheck.cleanedName} / ${birthDate}) 기록이 존재합니다.\n\n동명이인 등 현장 스태프 예외 판단으로 중복 등록하시겠습니까?`
            );
            if (!ok) {
              showManualGbAlert(result.message || '이미 방명록에 등록된 참가자입니다.');
              return;
            }
            reqPayload.allowDuplicate = true;
            continue;
          }

          if (result.status === 'success') {
            closeManualGuestbookModal();
            await loadDashboardData({ silent: true });
            showDashboardFeedback(
              result.message || `[${nameCheck.cleanedName}] 방명록 수기 등록이 완료되었습니다.`,
              'success'
            );
            return;
          }

          showManualGbAlert(result.message || '방명록 수기 등록에 실패했습니다.');
          return;
        }
      } catch (err) {
        if (handleUnauthorizedError(err)) {
          closeManualGuestbookModal();
          return;
        }
        showManualGbAlert(err.message || '방명록 수기 등록 중 오류가 발생했습니다.');
      } finally {
        submitManualGbBtn.disabled = false;
        submitManualGbBtn.textContent = prevBtnText;
      }
    });
  }

  // ==========================================================================
  // 탭 3: 부스 출석 수기 등록 모달 (방명록 자동완성 + 예외 확인 confirm)
  // ==========================================================================

  function showManualBoothAlert(message) {
    if (!manualBoothAlert) return;
    manualBoothAlert.textContent = message;
    manualBoothAlert.classList.remove('hidden');
  }

  function hideManualBoothAlert() {
    if (!manualBoothAlert) return;
    manualBoothAlert.textContent = '';
    manualBoothAlert.classList.add('hidden');
  }

  function getSelectedManualBoothGender() {
    const checked = document.querySelector('input[name="manualBoothGender"]:checked');
    return checked ? normalizeGender(checked.value) : '';
  }

  function getSelectedManualBoothCategory() {
    const checked = document.querySelector('input[name="manualBoothYouthCategory"]:checked');
    return checked ? checked.value : '';
  }

  function syncManualBoothOrgVisibility(categoryVal) {
    if (!manualBoothOrganizationWrap) return;
    if (categoryVal === ORG_CATEGORY_VALUE) {
      manualBoothOrganizationWrap.classList.remove('hidden');
    } else {
      manualBoothOrganizationWrap.classList.add('hidden');
      if (manualBoothOrganizationName) manualBoothOrganizationName.value = '';
    }
  }

  function getSelectedManualBoothOptionMeta() {
    if (!manualBoothSelect) return null;
    const opt = manualBoothSelect.options[manualBoothSelect.selectedIndex];
    if (!opt || !opt.value) return null;
    return {
      key: opt.value,
      boothCode: opt.dataset.boothCode || '',
      boothName: opt.dataset.boothName || opt.textContent || '',
      sheetName: opt.dataset.sheetName || '',
    };
  }

  function populateManualBoothSelect() {
    if (!manualBoothSelect) return;
    const items = buildBoothSummaryItems();
    const sheetMap = new Map();
    cachedBoothAttendanceEntries.forEach((e) => {
      const key = getBoothGroupKey(e.boothCode, e.boothName);
      if (!sheetMap.has(key) && e.sheetName) {
        sheetMap.set(key, e.sheetName);
      }
    });

    manualBoothSelect.innerHTML = '';

    if (items.length === 0) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '등록된 프로그램 부스가 없습니다 (탭 1에서 먼저 생성해주세요)';
      manualBoothSelect.appendChild(emptyOpt);
      manualBoothSelect.disabled = true;
      return;
    }

    manualBoothSelect.disabled = false;

    const placeholderOpt = document.createElement('option');
    placeholderOpt.value = '';
    placeholderOpt.textContent = '-- 부스를 선택하세요 --';
    manualBoothSelect.appendChild(placeholderOpt);

    items.forEach((item) => {
      const opt = document.createElement('option');
      opt.value = item.key;
      opt.dataset.boothCode = item.boothCode || '';
      opt.dataset.boothName = item.boothName || '';
      opt.dataset.sheetName = sheetMap.get(item.key) || '';
      const timePart = item.programTime ? ` (${item.programTime})` : '';
      opt.textContent = `${item.boothName}${timePart}`;
      manualBoothSelect.appendChild(opt);
    });

    // 현재 특정 부스 필터가 선택된 상태라면 해당 부스를 기본값으로 자동 선택
    if (selectedBoothFilterKey !== 'ALL' && items.some((i) => i.key === selectedBoothFilterKey)) {
      manualBoothSelect.value = selectedBoothFilterKey;
    } else if (items.length === 1) {
      manualBoothSelect.value = items[0].key;
    } else {
      manualBoothSelect.value = '';
    }
  }

  function updateManualBoothBirthAndYouthPreview() {
    if (!manualBoothBirthDate || !manualBoothYouthStatusPreview) return;
    const birthIso = normalizeFlexibleBirthDateIso(manualBoothBirthDate.value);
    const refYear = extractYearFromIsoDate(formatKstDateTimeNow().split(' ')[0]);

    if (!birthIso) {
      if (manualBoothBirthPreview) {
        manualBoothBirthPreview.textContent = '생년월일 기준 자동 판별 청년여부';
      }
      manualBoothYouthStatusPreview.className = 'badge badge--non-youth';
      manualBoothYouthStatusPreview.textContent = '생년월일 입력 필요';
      return;
    }

    const status = calculateYouthStatus(birthIso, refYear);
    if (manualBoothBirthPreview) {
      manualBoothBirthPreview.textContent = `정규화 생년월일: ${birthIso}`;
    }
    manualBoothYouthStatusPreview.className =
      status === '청년' ? 'badge badge--youth' : 'badge badge--non-youth';
    manualBoothYouthStatusPreview.textContent = `${status} (${refYear}년 기준)`;
  }

  function updateManualBoothCheckPreview() {
    if (!manualBoothCheckPreview) return;
    const cleanedName = String((manualBoothName && manualBoothName.value) || '').replace(/\s+/g, '');
    const birthIso = normalizeFlexibleBirthDateIso(manualBoothBirthDate && manualBoothBirthDate.value);

    if (!cleanedName || !birthIso) {
      manualBoothCheckPreview.innerHTML = '';
      manualBoothCheckPreview.classList.add('hidden');
      return;
    }

    const todayKst = formatKstDateTimeNow().split(' ')[0];
    const hasGuestbookToday = cachedGuestbookEntries.some(
      (g) =>
        g.attendanceDate === todayKst &&
        g.participantName === cleanedName &&
        g.birthDate === birthIso
    );
    const hasGuestbookAnyDate =
      hasGuestbookToday ||
      cachedGuestbookEntries.some(
        (g) => g.participantName === cleanedName && g.birthDate === birthIso
      );

    manualBoothCheckPreview.innerHTML = '';

    const gbPill = document.createElement('span');
    if (hasGuestbookToday) {
      gbPill.className = 'manual-check-pill manual-check-pill--ok';
      gbPill.textContent = '당일 방명록 접수 확인';
    } else if (hasGuestbookAnyDate) {
      gbPill.className = 'manual-check-pill manual-check-pill--warn';
      gbPill.textContent = '방명록 이력 있음 (당일 미접수 · 예외 확인 필요)';
    } else {
      gbPill.className = 'manual-check-pill manual-check-pill--warn';
      gbPill.textContent = '당일 방명록 미접수자 (등록 시 예외 확인)';
    }
    manualBoothCheckPreview.appendChild(gbPill);

    const boothMeta = getSelectedManualBoothOptionMeta();
    if (boothMeta) {
      const isDupToday = cachedBoothAttendanceEntries.some((a) => {
        const sameBooth = boothMeta.boothCode
          ? a.boothCode === boothMeta.boothCode
          : a.boothName === boothMeta.boothName;
        return (
          sameBooth &&
          a.attendanceDate === todayKst &&
          a.participantName === cleanedName &&
          a.birthDate === birthIso
        );
      });
      if (isDupToday) {
        const dupPill = document.createElement('span');
        dupPill.className = 'manual-check-pill manual-check-pill--danger';
        dupPill.textContent = '선택 부스 당일 중복 출석 이력 있음';
        manualBoothCheckPreview.appendChild(dupPill);
      }
    }

    manualBoothCheckPreview.classList.remove('hidden');
  }

  function getUniqueGuestbookSuggestions(rawQuery) {
    const sorted = sortEntriesNewestFirst(cachedGuestbookEntries);
    const seen = new Set();
    const unique = [];
    for (let i = 0; i < sorted.length; i++) {
      const entry = sorted[i];
      const key = `${entry.participantName}|${entry.birthDate}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!rawQuery || matchesParticipantSearch(entry, rawQuery, false)) {
        unique.push(entry);
      }
      if (unique.length >= (rawQuery ? 8 : 6)) break;
    }
    return unique;
  }

  function hideManualBoothGuestSuggestions() {
    if (manualBoothGuestSuggestions) {
      manualBoothGuestSuggestions.classList.add('hidden');
    }
  }

  function applyGuestbookEntryToManualBoothForm(entry) {
    if (!entry) return;
    manualBoothName.value = entry.participantName || '';
    manualBoothBirthDate.value = normalizeFlexibleBirthDateIso(entry.birthDate) || entry.birthDate || '';

    document.querySelectorAll('input[name="manualBoothGender"]').forEach((radio) => {
      radio.checked = radio.value === normalizeGender(entry.gender);
    });
    document.querySelectorAll('input[name="manualBoothYouthCategory"]').forEach((radio) => {
      radio.checked = radio.value === entry.youthCategory;
    });
    syncManualBoothOrgVisibility(entry.youthCategory);
    if (entry.youthCategory === ORG_CATEGORY_VALUE) {
      manualBoothOrganizationName.value = entry.organizationName || '';
    }
    if (manualBoothPrivacyConsent) {
      manualBoothPrivacyConsent.checked = formatConsentMark(entry.privacyConsent) === 'O';
    }

    if (manualBoothGuestSearch) {
      manualBoothGuestSearch.value = '';
    }
    if (manualBoothGuestClearBtn) {
      manualBoothGuestClearBtn.classList.add('hidden');
    }
    if (manualBoothSelectedChip && manualBoothSelectedChipText) {
      const catText =
        entry.youthCategory === ORG_CATEGORY_VALUE && entry.organizationName
          ? `${entry.youthCategory}(${entry.organizationName})`
          : entry.youthCategory || '-';
      manualBoothSelectedChipText.textContent = `방명록 불러옴: ${entry.participantName} (${entry.birthDate} · ${entry.gender || '-'} · ${catText})`;
      manualBoothSelectedChip.classList.remove('hidden');
    }

    hideManualBoothGuestSuggestions();
    hideManualBoothAlert();
    updateManualBoothBirthAndYouthPreview();
    updateManualBoothCheckPreview();
  }

  function renderManualBoothGuestSuggestions() {
    if (!manualBoothGuestSuggestions || !manualBoothGuestSearch) return;
    const rawQuery = manualBoothGuestSearch.value.trim();
    const tokens = tokenizeSearchQuery(rawQuery);
    if (manualBoothGuestClearBtn) {
      manualBoothGuestClearBtn.classList.toggle('hidden', !rawQuery);
    }

    const matches = getUniqueGuestbookSuggestions(rawQuery);
    manualBoothGuestSuggestions.innerHTML = '';

    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'autocomplete-empty';
      empty.textContent =
        cachedGuestbookEntries.length === 0
          ? '등록된 방명록 참가자가 없습니다. 아래 양식에 직접 입력해주세요.'
          : '일치하는 방명록 참가자가 없습니다. 아래 양식에 직접 입력해 등록할 수 있습니다.';
      manualBoothGuestSuggestions.appendChild(empty);
      manualBoothGuestSuggestions.classList.remove('hidden');
      return;
    }

    matches.forEach((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'autocomplete-item';
      btn.setAttribute('role', 'option');

      const mainRow = document.createElement('div');
      mainRow.className = 'autocomplete-item-main';
      const nameSpan = document.createElement('span');
      appendHighlightedText(nameSpan, entry.participantName, tokens);
      mainRow.appendChild(nameSpan);
      mainRow.appendChild(createGenderBadge(entry.gender));
      mainRow.appendChild(createCategoryBadge(entry.youthCategory));

      const subRow = document.createElement('div');
      subRow.className = 'autocomplete-item-sub';
      const birthSpan = document.createElement('span');
      appendHighlightedBirthDate(birthSpan, entry.birthDate, tokens);
      subRow.appendChild(birthSpan);
      if (entry.organizationName) {
        const sep = document.createTextNode(' · ');
        const orgSpan = document.createElement('span');
        appendHighlightedText(orgSpan, entry.organizationName, tokens);
        subRow.appendChild(sep);
        subRow.appendChild(orgSpan);
      }
      subRow.appendChild(document.createTextNode(` · 방문 ${entry.attendanceDate}`));

      btn.appendChild(mainRow);
      btn.appendChild(subRow);
      btn.addEventListener('click', () => applyGuestbookEntryToManualBoothForm(entry));
      manualBoothGuestSuggestions.appendChild(btn);
    });

    manualBoothGuestSuggestions.classList.remove('hidden');
  }

  function clearSelectedManualBoothGuest(clearFields = false) {
    if (manualBoothSelectedChip) manualBoothSelectedChip.classList.add('hidden');
    if (manualBoothGuestSearch) manualBoothGuestSearch.value = '';
    if (manualBoothGuestClearBtn) manualBoothGuestClearBtn.classList.add('hidden');
    hideManualBoothGuestSuggestions();
    if (clearFields) {
      manualBoothName.value = '';
      manualBoothBirthDate.value = '';
      document.querySelectorAll('input[name="manualBoothGender"]').forEach((r) => {
        r.checked = false;
      });
      document.querySelectorAll('input[name="manualBoothYouthCategory"]').forEach((r) => {
        r.checked = false;
      });
      syncManualBoothOrgVisibility('');
      if (manualBoothPrivacyConsent) manualBoothPrivacyConsent.checked = false;
      updateManualBoothBirthAndYouthPreview();
      updateManualBoothCheckPreview();
    }
  }

  function openManualBoothModal() {
    if (!manualBoothModal || !manualBoothForm) return;
    pauseAutoRefreshForModal();
    manualBoothForm.reset();
    populateManualBoothSelect();
    clearSelectedManualBoothGuest(false);
    syncManualBoothOrgVisibility('');
    hideManualBoothAlert();
    updateManualBoothBirthAndYouthPreview();
    updateManualBoothCheckPreview();
    manualBoothModal.classList.remove('hidden');
    if (manualBoothSelect && !manualBoothSelect.value && !manualBoothSelect.disabled) {
      manualBoothSelect.focus();
    } else if (manualBoothGuestSearch) {
      manualBoothGuestSearch.focus();
    }
  }

  function closeManualBoothModal() {
    if (!manualBoothModal) return;
    hideManualBoothGuestSuggestions();
    manualBoothModal.classList.add('hidden');
    hideManualBoothAlert();
    resumeAutoRefreshAfterModal();
  }

  if (openManualBoothModalBtn) {
    openManualBoothModalBtn.addEventListener('click', openManualBoothModal);
  }
  if (closeManualBoothModalBtn) {
    closeManualBoothModalBtn.addEventListener('click', closeManualBoothModal);
  }
  if (cancelManualBoothBtn) {
    cancelManualBoothBtn.addEventListener('click', closeManualBoothModal);
  }
  if (manualBoothModal) {
    manualBoothModal.addEventListener('click', (e) => {
      if (e.target === manualBoothModal) {
        closeManualBoothModal();
        return;
      }
      if (
        manualBoothAutocompleteWrap &&
        !manualBoothAutocompleteWrap.contains(e.target)
      ) {
        hideManualBoothGuestSuggestions();
      }
    });
  }

  if (manualBoothGuestSearch) {
    manualBoothGuestSearch.addEventListener('focus', renderManualBoothGuestSuggestions);
    manualBoothGuestSearch.addEventListener('input', renderManualBoothGuestSuggestions);
  }
  if (manualBoothGuestClearBtn) {
    manualBoothGuestClearBtn.addEventListener('click', () => {
      manualBoothGuestSearch.value = '';
      manualBoothGuestClearBtn.classList.add('hidden');
      renderManualBoothGuestSuggestions();
      manualBoothGuestSearch.focus();
    });
  }
  if (manualBoothClearSelectedBtn) {
    manualBoothClearSelectedBtn.addEventListener('click', () => {
      clearSelectedManualBoothGuest(true);
      if (manualBoothGuestSearch) manualBoothGuestSearch.focus();
    });
  }

  if (manualBoothSelect) {
    manualBoothSelect.addEventListener('change', () => {
      hideManualBoothAlert();
      updateManualBoothCheckPreview();
    });
  }
  if (manualBoothName) {
    manualBoothName.addEventListener('input', () => {
      hideManualBoothAlert();
      updateManualBoothCheckPreview();
    });
  }
  if (manualBoothBirthDate) {
    manualBoothBirthDate.addEventListener('input', () => {
      updateManualBoothBirthAndYouthPreview();
      updateManualBoothCheckPreview();
      hideManualBoothAlert();
    });
    manualBoothBirthDate.addEventListener('blur', () => {
      const normalized = normalizeFlexibleBirthDateIso(manualBoothBirthDate.value);
      if (normalized) {
        manualBoothBirthDate.value = normalized;
        updateManualBoothBirthAndYouthPreview();
        updateManualBoothCheckPreview();
      }
    });
  }
  document.querySelectorAll('input[name="manualBoothGender"]').forEach((radio) => {
    radio.addEventListener('change', hideManualBoothAlert);
  });
  document.querySelectorAll('input[name="manualBoothYouthCategory"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      syncManualBoothOrgVisibility(radio.value);
      hideManualBoothAlert();
    });
  });
  if (manualBoothOrganizationName) {
    manualBoothOrganizationName.addEventListener('input', hideManualBoothAlert);
  }
  if (manualBoothPrivacyConsent) {
    manualBoothPrivacyConsent.addEventListener('change', hideManualBoothAlert);
  }
  if (manualBoothMaterialConsent) {
    manualBoothMaterialConsent.addEventListener('change', hideManualBoothAlert);
  }

  if (manualBoothForm) {
    manualBoothForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideManualBoothAlert();

      const boothMeta = getSelectedManualBoothOptionMeta();
      if (!boothMeta || !boothMeta.boothName) {
        showManualBoothAlert('출석을 등록할 부스를 선택해주세요.');
        if (manualBoothSelect) manualBoothSelect.focus();
        return;
      }

      const nameCheck = validateParticipantName(manualBoothName.value);
      if (!nameCheck.valid) {
        showManualBoothAlert(nameCheck.message);
        manualBoothName.focus();
        return;
      }

      const birthDate = normalizeFlexibleBirthDateIso(manualBoothBirthDate.value);
      if (!birthDate) {
        showManualBoothAlert('올바른 생년월일(6자리 YYMMDD 또는 yyyy-mm-dd)을 입력해주세요.');
        manualBoothBirthDate.focus();
        return;
      }
      manualBoothBirthDate.value = birthDate;

      const gender = getSelectedManualBoothGender();
      if (!ALLOWED_GENDERS.includes(gender)) {
        showManualBoothAlert('성별(여/남)을 선택해주세요.');
        return;
      }

      const youthCategory = getSelectedManualBoothCategory();
      if (!YOUTH_CATEGORIES.includes(youthCategory)) {
        showManualBoothAlert('광주시 청년 구분을 선택해주세요.');
        return;
      }

      const organizationName =
        youthCategory === ORG_CATEGORY_VALUE ? manualBoothOrganizationName.value.trim() : '';
      if (youthCategory === ORG_CATEGORY_VALUE && !organizationName) {
        showManualBoothAlert('소속 기관 또는 단체명을 입력해주세요.');
        manualBoothOrganizationName.focus();
        return;
      }

      if (!manualBoothPrivacyConsent.checked) {
        showManualBoothAlert('참가자의 개인정보 수집·이용 동의를 확인해 체크해주세요.');
        manualBoothPrivacyConsent.focus();
        return;
      }

      if (!manualBoothMaterialConsent.checked) {
        showManualBoothAlert('참가자의 프로그램 체험 재료 수령 동의를 확인해 체크해주세요.');
        manualBoothMaterialConsent.focus();
        return;
      }

      const reqPayload = {
        boothCode: boothMeta.boothCode,
        boothName: boothMeta.boothName,
        sheetName: boothMeta.sheetName,
        participantName: nameCheck.cleanedName,
        gender,
        birthDate,
        youthCategory,
        organizationName,
        privacyConsent: 'O',
        materialConsent: 'O',
        allowWithoutGuestbook: false,
        allowDuplicate: false,
      };

      submitManualBoothBtn.disabled = true;
      const prevBtnText = submitManualBoothBtn.textContent;
      submitManualBoothBtn.textContent = '등록 중...';

      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const result = await adminRegisterBoothAttendanceApi(reqPayload);

          if (result.status === 'guestbook_required') {
            const ok = window.confirm(
              `[방명록 미접수자 경고]\n${nameCheck.cleanedName} (${birthDate}) 참가자의 당일 방명록 접수 기록이 확인되지 않습니다.\n\n현장 스태프 판단으로 방명록 미접수 예외 처리를 진행하여 [${boothMeta.boothName}] 부스 출석을 등록하시겠습니까?`
            );
            if (!ok) {
              showManualBoothAlert(
                '방명록 미접수자로 등록이 취소되었습니다. [방명록 현황] 탭에서 방명록을 먼저 수기 등록해 주세요.'
              );
              return;
            }
            reqPayload.allowWithoutGuestbook = true;
            continue;
          }

          if (result.status === 'duplicate') {
            const ok = window.confirm(
              `[부스 중복 참여 경고]\n[${boothMeta.boothName}] 부스에 이미 동일한 참가자(${nameCheck.cleanedName} / ${birthDate})의 당일 출석 기록이 존재합니다.\n\n현장 스태프 판단으로 중복 참여 예외 처리를 진행하여 추가 등록하시겠습니까?`
            );
            if (!ok) {
              showManualBoothAlert(
                result.message || '해당 부스에 이미 출석 기록이 존재하여 등록이 취소되었습니다.'
              );
              return;
            }
            reqPayload.allowDuplicate = true;
            continue;
          }

          if (result.status === 'success') {
            closeManualBoothModal();
            await loadDashboardData({ silent: true });
            showDashboardFeedback(
              result.message || `[${boothMeta.boothName}] ${nameCheck.cleanedName}님 부스 출석 수기 등록이 완료되었습니다.`,
              'success'
            );
            return;
          }

          showManualBoothAlert(result.message || '부스 출석 수기 등록에 실패했습니다.');
          return;
        }
      } catch (err) {
        if (handleUnauthorizedError(err)) {
          closeManualBoothModal();
          return;
        }
        showManualBoothAlert(err.message || '부스 출석 수기 등록 중 오류가 발생했습니다.');
      } finally {
        submitManualBoothBtn.disabled = false;
        submitManualBoothBtn.textContent = prevBtnText;
      }
    });
  }
});
