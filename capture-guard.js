/**
 * 광주시 청년지원센터 - 2026 연말 네트워킹 파티 <응답하라 더누림>
 * 출석 완료 화면 전용 화면 캡쳐·인쇄·복제 방지 보호 스크립트 (capture-guard.js)
 *
 * [동작 원칙]
 * - 기본값은 비활성 상태이며, 참가자 출석 완료 화면(completeSection) 노출 시에만
 *   window.CaptureGuard.enableProtection()을 호출해 화면 보호 모드를 활성화합니다.
 * - 관리자 페이지 및 참가자 입력/안내 화면에서는 동작하지 않습니다.
 *
 * [적용 보호 조치 (활성화 시)]
 * 1. 인쇄 및 PDF 저장 차단 (@media print + beforeprint + Ctrl/Cmd+P)
 * 2. 화면 캡쳐/저장/개발자도구 단축키 차단 및 즉시 화면 블라인드 처리
 *    (PrintScreen, Win/Cmd+Shift+S, Cmd+Shift+3/4/5, Ctrl/Cmd+S, F12, Ctrl/Cmd+Shift+I/J/C, Ctrl/Cmd+U)
 * 3. 탭 전환·앱 전환기(visibilitychange) 및 데스크톱 창 포커스 이탈(blur: 캡처 도구 호출 등) 시 즉시 화면 가림막 표시
 * 4. 우클릭 메뉴(이미지 저장/검사), 드래그, 텍스트 무단 복사 차단
 */
(function initCaptureGuard() {
  if (window.__GJYOUTH_CAPTURE_GUARD_INSTALLED__) return;
  window.__GJYOUTH_CAPTURE_GUARD_INSTALLED__ = true;

  const SHIELD_ID = 'captureShieldOverlay';
  const GUARD_ACTIVE_CLASS = 'is-capture-guard-active';
  const SHIELD_ACTIVE_CLASS = 'is-capture-shielded';
  const DEFAULT_REASON = '출석 인증 화면 위조 방지를 위해 화면 캡쳐·인쇄가 제한되어 있습니다.';

  let isProtectionEnabled = false;
  let shieldEl = null;
  let shieldDescEl = null;
  let flashTimerId = null;
  let isPersistentShield = false;

  function isEditableTarget(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
  }

  function isTouchDevice() {
    return (
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0
    );
  }

  function ensureShieldElement() {
    if (shieldEl && document.body && document.body.contains(shieldEl)) {
      return shieldEl;
    }
    if (!document.body) return null;

    const overlay = document.createElement('div');
    overlay.id = SHIELD_ID;
    overlay.className = 'capture-shield-overlay';
    overlay.setAttribute('aria-hidden', 'true');

    const card = document.createElement('div');
    card.className = 'capture-shield-card';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'capture-shield-icon';
    iconWrap.innerHTML =
      '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>' +
      '<line x1="9" y1="9" x2="15" y2="15"></line>' +
      '<line x1="15" y1="9" x2="9" y2="15"></line>' +
      '</svg>';

    const title = document.createElement('p');
    title.className = 'capture-shield-title';
    title.textContent = '화면 보호 모드 작동 중';

    const desc = document.createElement('p');
    desc.className = 'capture-shield-desc';
    desc.textContent = DEFAULT_REASON;

    card.appendChild(iconWrap);
    card.appendChild(title);
    card.appendChild(desc);
    overlay.appendChild(card);
    overlay.addEventListener('pointerdown', () => {
      if (!document.hidden && document.hasFocus()) {
        deactivateShield(true);
      }
    });
    document.body.appendChild(overlay);

    shieldEl = overlay;
    shieldDescEl = desc;
    return shieldEl;
  }

  function activateShield(reason, persistent) {
    if (!isProtectionEnabled) return;
    const el = ensureShieldElement();
    if (!el) return;

    if (shieldDescEl) {
      shieldDescEl.textContent = reason || DEFAULT_REASON;
    }

    document.documentElement.classList.add(SHIELD_ACTIVE_CLASS);
    el.classList.add('is-visible');

    if (persistent) {
      isPersistentShield = true;
      if (flashTimerId) {
        clearTimeout(flashTimerId);
        flashTimerId = null;
      }
      return;
    }

    if (flashTimerId) {
      clearTimeout(flashTimerId);
    }
    flashTimerId = setTimeout(() => {
      flashTimerId = null;
      if (!isPersistentShield && !document.hidden) {
        deactivateShield(true);
      }
    }, 2200);
  }

  function deactivateShield(force) {
    if (!force && isPersistentShield) return;
    isPersistentShield = false;
    if (flashTimerId) {
      clearTimeout(flashTimerId);
      flashTimerId = null;
    }
    document.documentElement.classList.remove(SHIELD_ACTIVE_CLASS);
    if (shieldEl) {
      shieldEl.classList.remove('is-visible');
    }
  }

  function clearClipboardSafely() {
    try {
      if (navigator.clipboard && window.isSecureContext && navigator.clipboard.writeText) {
        navigator.clipboard.writeText('').catch(() => {});
      }
    } catch (err) {}
  }

  function handleBlockedCaptureAttempt(e, reason) {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
      e.stopPropagation();
    }
    clearClipboardSafely();
    activateShield(reason || DEFAULT_REASON, false);
  }

  function enableProtection() {
    if (isProtectionEnabled) return;
    isProtectionEnabled = true;
    document.documentElement.classList.add(GUARD_ACTIVE_CLASS);
    ensureShieldElement();
    if (document.hidden) {
      activateShield('다른 화면으로 전환되어 표시 내용을 보호하고 있습니다.', true);
    }
  }

  function disableProtection() {
    isProtectionEnabled = false;
    document.documentElement.classList.remove(GUARD_ACTIVE_CLASS);
    deactivateShield(true);
  }

  // 1. 키보드 캡쳐·인쇄·저장·개발자도구 단축키 차단 (keydown & keyup)
  function isPrintScreenEvent(e) {
    const key = String(e.key || '').toLowerCase();
    const code = String(e.code || '').toLowerCase();
    return key === 'printscreen' || code === 'printscreen' || e.keyCode === 44;
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (!isProtectionEnabled) return;
      const key = String(e.key || '').toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      // PrintScreen 키 (Alt+PrintScreen 포함)
      if (isPrintScreenEvent(e)) {
        handleBlockedCaptureAttempt(e, '화면 캡쳐(PrintScreen)가 감지되어 화면을 보호했습니다.');
        return;
      }

      // Windows Snipping Tool(Win+Shift+S) / macOS(Cmd+Shift+3/4/5):
      // OS가 화면을 동결하기 직전(Meta+Shift 동시 입력 시점)에 즉시 선제 가림막 적용
      if (e.metaKey && e.shiftKey) {
        handleBlockedCaptureAttempt(e, '화면 캡쳐 단축키가 감지되어 화면을 보호했습니다.');
        return;
      }

      // Alt+Shift 기반 캡쳐 단축키 (Alt+Shift+S 등 외부/브라우저 캡쳐 도구)
      if (e.altKey && e.shiftKey && ['s', 'a', 'c', 'd', 'p', 'r', 'w'].includes(key)) {
        handleBlockedCaptureAttempt(e, '화면 캡쳐 단축키가 감지되어 화면을 보호했습니다.');
        return;
      }

      // 인쇄 (Ctrl/Cmd + P)
      if (ctrlOrMeta && !e.altKey && key === 'p') {
        handleBlockedCaptureAttempt(e, '보안 정책에 따라 페이지 인쇄 및 PDF 저장이 차단되었습니다.');
        return;
      }

      // 페이지 저장 (Ctrl/Cmd + S) 및 브라우저/외부 캡쳐 단축키 (Ctrl+Shift+S/A/X/D/W)
      if (ctrlOrMeta && !e.altKey && key === 's') {
        handleBlockedCaptureAttempt(
          e,
          e.shiftKey
            ? '화면 캡쳐 단축키가 감지되어 화면을 보호했습니다.'
            : '보안 정책에 따라 페이지 저장이 제한되어 있습니다.'
        );
        return;
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey && ['a', 'd', 'w', 'x'].includes(key)) {
        handleBlockedCaptureAttempt(e, '화면 캡쳐 단축키가 감지되어 화면을 보호했습니다.');
        return;
      }

      // 개발자 도구 / 소스 보기 차단 (F12, Ctrl/Cmd+Shift+I/J/C, Ctrl/Cmd+U)
      if (
        e.key === 'F12' ||
        e.keyCode === 123 ||
        (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        (ctrlOrMeta && !e.shiftKey && !e.altKey && key === 'u')
      ) {
        handleBlockedCaptureAttempt(e, '보안 정책에 따라 개발자 도구 및 소스 보기가 제한되어 있습니다.');
      }
    },
    true
  );

  // 일부 브라우저/OS는 PrintScreen을 keyup으로만 전달
  document.addEventListener(
    'keyup',
    (e) => {
      if (!isProtectionEnabled) return;
      if (isPrintScreenEvent(e)) {
        handleBlockedCaptureAttempt(e, '화면 캡쳐(PrintScreen)가 감지되어 화면을 보호했습니다.');
      }
    },
    true
  );

  // 2. 인쇄 이벤트 차단
  window.addEventListener('beforeprint', () => {
    if (!isProtectionEnabled) return;
    activateShield('보안 정책에 따라 페이지 인쇄 및 PDF 저장이 차단되었습니다.', true);
  });
  window.addEventListener('afterprint', () => {
    if (!isProtectionEnabled) return;
    deactivateShield(true);
  });

  // 3. 우클릭 메뉴 / 드래그 / 무단 복사 차단 (입력 폼은 예외)
  document.addEventListener(
    'contextmenu',
    (e) => {
      if (!isProtectionEnabled) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
    },
    true
  );

  document.addEventListener(
    'dragstart',
    (e) => {
      if (!isProtectionEnabled) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
    },
    true
  );

  document.addEventListener(
    'copy',
    (e) => {
      if (!isProtectionEnabled) return;
      if (isEditableTarget(e.target)) return;
      if (document.activeElement && isEditableTarget(document.activeElement)) return;
      e.preventDefault();
    },
    true
  );

  // 4. 탭 전환·앱 전환기(visibilitychange) 시 즉시 화면 가림막 적용
  document.addEventListener('visibilitychange', () => {
    if (!isProtectionEnabled) return;
    if (document.hidden) {
      activateShield('다른 화면으로 전환되어 표시 내용을 보호하고 있습니다.', true);
    } else {
      deactivateShield(true);
    }
  });

  // 5. 데스크톱에서 창 포커스 이탈(Windows 캡처 도구 Win+Shift+S 등) 시 화면 가림막 적용
  window.addEventListener('blur', () => {
    if (!isProtectionEnabled || isTouchDevice()) return;
    activateShield('창 포커스가 벗어나 화면 내용을 일시적으로 보호하고 있습니다.', true);
  });

  window.addEventListener('focus', () => {
    if (!isProtectionEnabled) return;
    if (!document.hidden) {
      deactivateShield(true);
    }
  });

  // 6. 공용 대각선 워터마크 렌더링 유틸 (완료 화면 출석시간 워터마크 / 관리자 페이지 워터마크 공용)
  const PAGE_WATERMARK_ID = 'pageSecurityWatermark';

  function escapeSvgText(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildWatermarkDataUri(options = {}) {
    const rawLine1 = String(options.line1 || '');
    const rawLine2 = String(options.line2 || '');
    const color = String(options.color || '#047857');
    const opacity1 = typeof options.opacity1 === 'number' ? options.opacity1 : 0.19;
    const opacity2 = typeof options.opacity2 === 'number' ? options.opacity2 : 0.14;
    const width = Number(options.width) || 240;
    const height = Number(options.height) || 145;

    // SVG 반복 타일 대신 1회성 Canvas PNG 비트맵 타일 생성 -> GPU 합성 부하 최소화
    try {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = document.createElement('canvas');
        if (canvas && typeof canvas.getContext === 'function') {
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.scale(dpr, dpr);
            ctx.translate(width / 2, height / 2);
            ctx.rotate((-24 * Math.PI) / 180);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = color;

            ctx.globalAlpha = opacity1;
            ctx.font = "800 14px -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', sans-serif";
            ctx.fillText(rawLine1, 0, rawLine2 ? -9 : 0);

            if (rawLine2) {
              ctx.globalAlpha = opacity2;
              ctx.font = "700 12px -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', sans-serif";
              ctx.fillText(rawLine2, 0, 11);
            }

            const pngUrl = canvas.toDataURL('image/png');
            if (pngUrl && pngUrl.startsWith('data:image/png')) {
              return `url("${pngUrl}")`;
            }
          }
        }
      }
    } catch (err) {}

    const line1 = escapeSvgText(rawLine1);
    const line2 = escapeSvgText(rawLine2);
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);

    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<g transform="translate(${cx},${cy}) rotate(-24)">` +
      `<text x="0" y="${line2 ? -6 : 4}" text-anchor="middle" fill="${color}" fill-opacity="${opacity1}" ` +
      `font-family="-apple-system,'Apple SD Gothic Neo','Noto Sans KR','Malgun Gothic',sans-serif" font-size="14" font-weight="800" letter-spacing="0.4">${line1}</text>` +
      (line2
        ? `<text x="0" y="14" text-anchor="middle" fill="${color}" fill-opacity="${opacity2}" ` +
          `font-family="-apple-system,'Apple SD Gothic Neo','Noto Sans KR','Malgun Gothic',sans-serif" font-size="12" font-weight="700">${line2}</text>`
        : '') +
      '</g></svg>';

    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  function ensurePageWatermarkElement() {
    let el = document.getElementById(PAGE_WATERMARK_ID);
    if (!el && document.body) {
      el = document.createElement('div');
      el.id = PAGE_WATERMARK_ID;
      el.className = 'page-security-watermark hidden';
      el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el);
    }
    return el;
  }

  function setWatermark(options = {}) {
    const targetEl = options.targetEl || ensurePageWatermarkElement();
    if (!targetEl) return;
    const width = Number(options.width) || 240;
    const height = Number(options.height) || 145;
    targetEl.style.backgroundImage = buildWatermarkDataUri(options);
    targetEl.style.backgroundSize = `${width}px ${height}px`;
    targetEl.classList.remove('hidden');
  }

  function clearWatermark(targetEl) {
    const el = targetEl || document.getElementById(PAGE_WATERMARK_ID);
    if (!el) return;
    el.style.backgroundImage = '';
    el.classList.add('hidden');
  }

  window.CaptureGuard = {
    enableProtection,
    disableProtection,
    isProtectionEnabled: () => isProtectionEnabled,
    buildWatermarkDataUri,
    setWatermark,
    clearWatermark,
  };
})();
